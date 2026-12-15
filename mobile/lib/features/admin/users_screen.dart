import 'dart:async';
import '../../core/role_ladder.dart';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// Every role in the system (Role enum in backend/prisma/schema.prisma).
/// Every role, in the ladder's picker order (core/role_ladder.dart).
final allRoles = allRoleCodes;

enum _Kind { all, staff, drivers }

/// All users (GET /users, paged), for Super Admin and ICT Admin.
class UsersScreen extends ConsumerStatefulWidget {
  const UsersScreen({super.key});

  @override
  ConsumerState<UsersScreen> createState() => _UsersScreenState();
}

class _UsersScreenState extends ConsumerState<UsersScreen> {
  _Kind _kind = _Kind.all;
  String _search = '';
  final _rows = <Json>[];
  int _page = 1;
  int _total = 0;
  Json _counts = const {};
  bool _loading = false;
  bool _hasMore = true;
  String? _error;
  Timer? _debounce;
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 400) _load();
    });
    _load(reset: true);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool reset = false}) async {
    if (_loading || (!reset && !_hasMore)) return;
    setState(() {
      _loading = true;
      _error = null;
      if (reset) {
        _page = 1;
        _hasMore = true;
      }
    });
    try {
      final raw = await ref.read(apiProvider).getRaw('/users', query: {
        'page': _page,
        'limit': 50,
        'counts': 1,
        if (_kind != _Kind.all) 'kind': _kind.name,
        if (_search.isNotEmpty) 'search': _search,
      });
      final rows = asJsonList(raw['data']);
      final meta = asJson(raw['meta']);
      if (!mounted) return;
      setState(() {
        if (reset) _rows.clear();
        _rows.addAll(rows);
        _total = meta.number('total')?.round() ?? _rows.length;
        _counts = meta.obj('counts') ?? _counts;
        _hasMore = _rows.length < _total && rows.isNotEmpty;
        _page += 1;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _onSearch(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () {
      _search = v.trim();
      _load(reset: true);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Users'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const CreateUserScreen()));
          if (created == true) _load(reset: true);
        },
        icon: const Icon(Iconsax.user_add),
        label: Text(tr('New user')),
      ),
      body: RefreshIndicator(
        onRefresh: () => _load(reset: true),
        child: ListView(controller: _scroll, padding: const EdgeInsets.fromLTRB(16, 4, 16, 100), children: [
          KpiGrid(children: [
            KpiTile(label: tr('Staff'), value: _counts.number('staff'), icon: Iconsax.people, color: Accents.blue, onTap: () {
              setState(() => _kind = _Kind.staff);
              _load(reset: true);
            }),
            KpiTile(label: tr('Drivers'), value: _counts.number('drivers'), icon: Iconsax.driving, color: Accents.teal, caption: _counts.number('reserve') == null ? null : '${_counts.number('reserve')!.round()} ${tr('reserve')}', onTap: () {
              setState(() => _kind = _Kind.drivers);
              _load(reset: true);
            }),
          ]),
          const SizedBox(height: 14),
          SearchField(hint: tr('Search name, email, role, company…'), onChanged: _onSearch),
          const SizedBox(height: 12),
          FilterPills<_Kind>(
            options: _Kind.values,
            value: _kind,
            label: (k) => tr(switch (k) { _Kind.all => 'All', _Kind.staff => 'Staff', _Kind.drivers => 'Drivers' }),
            onChanged: (k) {
              setState(() => _kind = k);
              _load(reset: true);
            },
          ),
          const SizedBox(height: 8),
          Text('${fmtNum(_total, decimals: 0)} ${tr('users')}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 12.5)),
          const SizedBox(height: 8),
          if (_error != null) AlertStrip(message: _error!, tone: AlertTone.error, action: TextButton(onPressed: () => _load(reset: true), child: Text(tr('Retry')))),
          if (_rows.isEmpty && !_loading && _error == null) EmptyView(title: tr('No users match'), icon: Iconsax.people),
          for (var i = 0; i < _rows.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: _UserRow(
                user: _rows[i],
                onChanged: (updated) => setState(() => _rows[i] = {..._rows[i], ...updated}),
              ).animateIn(i % 12),
            ),
          if (_loading) const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
        ]),
      ),
    );
  }
}

String userName(Json u) => [u.str('firstName'), u.str('lastName')].whereType<String>().join(' ');

class _UserRow extends ConsumerWidget {
  const _UserRow({required this.user, required this.onChanged});
  final Json user;
  final ValueChanged<Json> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final active = user['isActive'] != false;
    final truck = user.obj('driverProfile')?.obj('assignedVehicle')?.str('registrationNumber');
    final avatar = ref.watch(apiProvider).absoluteUrl(user.str('avatarUrl'));
    final name = userName(user);
    return Pressable(
      onTap: () => showActionSheet<void>(context, title: name, builder: (_) => _UserSheet(user: user, onChanged: onChanged)),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: Theme.of(context).colorScheme.outlineVariant.withValues(alpha: .45)),
        ),
        child: Row(children: [
          CircleAvatar(
            radius: 22,
            backgroundImage: avatar != null ? NetworkImage(avatar) : null,
            child: avatar == null ? Text(name.isEmpty ? '?' : name[0], style: const TextStyle(fontWeight: FontWeight.w800)) : null,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w800, decoration: active ? null : TextDecoration.lineThrough)),
              Text(
                [tr.code(user.str('role')), user.obj('company')?.str('shortName'), truck].whereType<String>().join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant),
              ),
            ]),
          ),
          if (!active) Tag(tr('Inactive'), color: Accents.red),
        ]),
      ),
    );
  }
}

/// Details and admin actions for one user (PATCH /users/:id).
class _UserSheet extends ConsumerStatefulWidget {
  const _UserSheet({required this.user, required this.onChanged});
  final Json user;
  final ValueChanged<Json> onChanged;

  @override
  ConsumerState<_UserSheet> createState() => _UserSheetState();
}

class _UserSheetState extends ConsumerState<_UserSheet> {
  late Json _user = widget.user;
  bool _busy = false;

  Future<void> _patch(Map<String, dynamic> body, String done) async {
    setState(() => _busy = true);
    try {
      final updated = asJson(await ref.read(apiProvider).patch('/users/${_user.str('id')}', body));
      final changes = {...body..remove('password'), ...updated};
      setState(() => _user = {..._user, ...changes});
      widget.onChanged(changes);
      if (mounted) showMessage(context, done);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final me = ref.watch(sessionProvider).user?.str('id') == _user.str('id');
    final active = _user['isActive'] != false;
    final driver = _user.obj('driverProfile');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Role'), value: tr.code(_user.str('role')), icon: Iconsax.user_tag),
        InfoTile(label: tr('Company'), value: _user.obj('company')?.str('shortName') ?? _user.obj('company')?.str('name') ?? (_user.flag('allCompanies') ? tr('All companies') : '—'), icon: Iconsax.building_4),
        InfoTile(label: 'Email', value: _user.str('email') ?? '—', icon: Iconsax.sms),
        InfoTile(label: tr('Phone number'), value: _user.str('phone') ?? '—', icon: Iconsax.call),
        InfoTile(label: tr('Last sign-in'), value: _user.date('lastLoginAt') == null ? tr('Never') : fmtAgo(_user.date('lastLoginAt')), icon: Iconsax.clock),
        if (driver != null) InfoTile(label: tr('Truck'), value: driver.obj('assignedVehicle')?.str('registrationNumber') ?? tr('No truck'), icon: Iconsax.truck),
      ]),
      const SizedBox(height: 16),
      if (_busy)
        const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator()))
      else ...[
        DropdownButtonFormField<String>(
          initialValue: allRoles.contains(_user.str('role')) ? _user.str('role') : null,
          isExpanded: true,
          decoration: InputDecoration(labelText: tr('Role'), prefixIcon: const Icon(Iconsax.user_tag)),
          items: [
            for (final (group, roles) in roleGroups) ...[
              DropdownMenuItem<String>(enabled: false, value: '#$group', child: Text(tr(group), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12))),
              for (final r in roles) DropdownMenuItem(value: r, child: Padding(padding: const EdgeInsets.only(left: 12), child: Text(tr.code(r)))),
            ],
          ],
          onChanged: me ? null : (r) => r == null || r == _user.str('role') ? null : _patch({'role': r}, '${tr('Role')}: ${tr.code(r)}'),
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () async {
            final password = await askText(context, title: tr('New password (at least 8 characters)'), confirm: tr('Save'), initial: generatePassword());
            if (password == null) return;
            if (password.trim().length < 8) {
              if (context.mounted) showMessage(context, tr('New password must be at least 8 characters'), error: true);
              return;
            }
            await _patch({'password': password.trim()}, tr('Password updated'));
            await Clipboard.setData(ClipboardData(text: password.trim()));
          },
          icon: const Icon(Iconsax.key),
          label: Text(tr('Set new password')),
        ),
        const SizedBox(height: 10),
        if (!me)
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: active ? Accents.red : Accents.green),
            onPressed: () => _patch({'isActive': !active}, active ? tr('User deactivated') : tr('User activated')),
            icon: Icon(active ? Iconsax.user_remove : Iconsax.user_tick),
            label: Text(active ? tr('Deactivate user') : tr('Activate user')),
          ),
      ],
    ]);
  }
}

/// Readable temporary password, e.g. `Fleet-7Q4K-82`.
String generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final r = Random.secure();
  String pick(int n) => List.generate(n, (_) => chars[r.nextInt(chars.length)]).join();
  return 'Fleet-${pick(4)}-${r.nextInt(90) + 10}';
}

/// Create a user (POST /auth/register — SUPER_ADMIN / ICT_ADMIN).
class CreateUserScreen extends ConsumerStatefulWidget {
  const CreateUserScreen({super.key});

  @override
  ConsumerState<CreateUserScreen> createState() => _CreateUserScreenState();
}

class _CreateUserScreenState extends ConsumerState<CreateUserScreen> {
  final _first = TextEditingController();
  final _last = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _title = TextEditingController();
  final _password = TextEditingController(text: generatePassword());
  String _role = 'EMPLOYEE';
  String? _companyId;
  bool _allCompanies = false;
  String _driverPool = 'regular';
  List<Json> _companies = const [];
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _companyId = ref.read(sessionProvider).user?.str('companyId');
    ref.read(apiProvider).get('/companies').then((v) {
      if (mounted) setState(() => _companies = asJsonList(v));
    }).catchError((_) {});
  }

  @override
  void dispose() {
    for (final c in [_first, _last, _email, _phone, _title, _password]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_first.text.trim().isEmpty || _last.text.trim().isEmpty) return setState(() => _error = tr('Enter first and last name'));
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(_email.text.trim())) return setState(() => _error = tr('Enter a valid email address'));
    if (_password.text.length < 8) return setState(() => _error = tr('New password must be at least 8 characters'));
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/auth/register', {
        'firstName': _first.text.trim(),
        'lastName': _last.text.trim(),
        'email': _email.text.trim().toLowerCase(),
        'password': _password.text,
        'role': _role,
        if (_phone.text.trim().isNotEmpty) 'phone': _phone.text.trim(),
        if (_title.text.trim().isNotEmpty) 'jobTitle': _title.text.trim(),
        if (_allCompanies) 'allCompanies': true else 'companyId': ?_companyId,
        if (_role == 'DRIVER') 'driverPool': _driverPool,
      });
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Iconsax.tick_circle, color: Accents.green, size: 36),
          title: Text(tr('User created')),
          content: SelectableText('${tr('Share these sign-in details securely')}:\n\n${_email.text.trim().toLowerCase()}\n${_password.text}'),
          actions: [
            TextButton(
              onPressed: () => Clipboard.setData(ClipboardData(text: '${_email.text.trim().toLowerCase()} / ${_password.text}')),
              child: Text(tr('Copy')),
            ),
            FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Done'))),
          ],
        ),
      );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final superAdmin = ref.watch(sessionProvider).role == 'SUPER_ADMIN';
    return Scaffold(
      appBar: AppBar(title: Text(tr('New user'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        Row(children: [
          Expanded(child: TextField(controller: _first, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: '${tr('First name')} *'))),
          const SizedBox(width: 10),
          Expanded(child: TextField(controller: _last, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: '${tr('Last name')} *'))),
        ]),
        const SizedBox(height: 12),
        TextField(
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autocorrect: false,
          decoration: const InputDecoration(labelText: 'Email *', prefixIcon: Icon(Iconsax.sms)),
        ),
        const SizedBox(height: 12),
        TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Phone number'), prefixIcon: const Icon(Iconsax.call))),
        const SizedBox(height: 12),
        TextField(controller: _title, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: tr('Job title'), prefixIcon: const Icon(Iconsax.briefcase))),
        const SizedBox(height: 12),
        DropdownButtonFormField<String>(
          initialValue: _role,
          isExpanded: true,
          decoration: InputDecoration(labelText: '${tr('Role')} *', prefixIcon: const Icon(Iconsax.user_tag)),
          items: [for (final r in allRoles) if (superAdmin || r != 'SUPER_ADMIN') DropdownMenuItem(value: r, child: Text(tr.code(r)))],
          onChanged: (v) => setState(() => _role = v ?? _role),
        ),
        if (_role == 'DRIVER') ...[
          const SizedBox(height: 12),
          FilterPills<String>(options: const ['regular', 'reserve'], value: _driverPool, label: (p) => tr(p == 'regular' ? 'Regular driver' : 'Reserve driver'), onChanged: (v) => setState(() => _driverPool = v)),
        ],
        const SizedBox(height: 12),
        if (superAdmin)
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _allCompanies,
            onChanged: (v) => setState(() => _allCompanies = v),
            title: Text(tr('Access to all companies')),
          ),
        if (!_allCompanies)
          DropdownButtonFormField<String>(
            initialValue: _companies.any((c) => c.str('id') == _companyId) ? _companyId : null,
            isExpanded: true,
            decoration: InputDecoration(labelText: tr('Company'), prefixIcon: const Icon(Iconsax.building_4)),
            items: [for (final c in _companies) DropdownMenuItem(value: c.str('id'), child: Text(c.str('name') ?? c.str('shortName') ?? ''))],
            onChanged: (v) => setState(() => _companyId = v),
          ),
        const SizedBox(height: 12),
        TextField(
          controller: _password,
          decoration: InputDecoration(
            labelText: '${tr('Temporary password')} *',
            prefixIcon: const Icon(Iconsax.key),
            suffixIcon: IconButton(tooltip: tr('Generate'), onPressed: () => setState(() => _password.text = generatePassword()), icon: const Icon(Iconsax.refresh)),
          ),
        ),
        if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
        const SizedBox(height: 18),
        FilledButton.icon(
          onPressed: _saving ? null : _submit,
          icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.user_add),
          label: Text(_saving ? tr('Saving…') : tr('Create user')),
        ),
      ]),
    );
  }
}
