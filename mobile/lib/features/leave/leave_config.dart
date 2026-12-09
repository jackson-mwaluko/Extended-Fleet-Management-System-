import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../driver/forms/form_scaffold.dart';
import 'leave_data.dart';

/// Leave configuration on the phone, the same as the web page: leave types,
/// policies, work calendars, holidays and delegations. Each tab lists its
/// items with a search, a "New …" button and a menu per item (edit,
/// activate / deactivate, remove). Leave types get their own sheet with an
/// icon, a colour, the paid switch and a description; the icon is kept per
/// company at /leave/type-icons. The server checks every permission.

extension LeaveConfigAccess on Session {
  bool get leaveConfigure => moduleOn('hr') && hrCan('leave.policy.manage');
}

/// Leave type icons, by the key the server stores (same keys as the web).
const leaveIcons = <String, (String, IconData)>{
  'calendar': ('Calendar', Icons.event_note_outlined),
  'medical': ('Medical', Icons.medical_services_outlined),
  'mother': ('Maternity', Icons.pregnant_woman_outlined),
  'family': ('Family', Icons.family_restroom_outlined),
  'heart': ('Compassion', Icons.favorite_border),
  'plane': ('Travel', Icons.flight_takeoff_outlined),
  'study': ('Study', Icons.school_outlined),
  'home': ('Home', Icons.home_outlined),
  'beach': ('Holiday', Icons.beach_access_outlined),
  'star': ('Special', Icons.star_border),
};
const _firstIcons = ['calendar', 'medical', 'plane', 'family', 'heart'];

const leaveColours = <(String, String)>[
  ('Purple', '#7c3aed'), ('Indigo', '#4f46e5'), ('Blue', '#2563eb'), ('Teal', '#0d9488'), ('Green', '#16a34a'),
  ('Amber', '#d97706'), ('Orange', '#ea580c'), ('Red', '#dc2626'), ('Pink', '#db2777'), ('Slate', '#475569'),
];

/// An icon for a type with none saved, from its name.
String guessLeaveIcon(String? name) {
  final n = (name ?? '').toLowerCase();
  if (RegExp('sick|medical|hospital|health').hasMatch(n)) return 'medical';
  if (RegExp('matern|pregnan').hasMatch(n)) return 'mother';
  if (RegExp('patern|family|child|parent').hasMatch(n)) return 'family';
  if (RegExp('bereave|compassion|funeral|death').hasMatch(n)) return 'heart';
  if (RegExp('unpaid|travel|trip').hasMatch(n)) return 'plane';
  if (RegExp('study|exam|school|training').hasMatch(n)) return 'study';
  if (RegExp('home|remote').hasMatch(n)) return 'home';
  if (RegExp('holiday|vacation').hasMatch(n)) return 'beach';
  return 'calendar';
}

/// "Compassionate Leave" → "CL".
String suggestLeaveCode(String name) {
  final s = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).map((w) => w[0]).join().toUpperCase();
  return s.length > 6 ? s.substring(0, 6) : s;
}

Color hexColor(String? hex, [Color fallback = Accents.violet]) {
  final h = (hex ?? '').replaceAll('#', '');
  final v = int.tryParse(h, radix: 16);
  return h.length == 6 && v != null ? Color(0xFF000000 | v) : fallback;
}

/* ── Data ───────────────────────────────────────────────────────────────── */

/// Every row of one configuration list (active and inactive).
final leaveConfigListProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, endpoint) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get(endpoint, cache: false));
});

/// Saved icons: leave type id → icon key.
final leaveTypeIconsProvider = FutureProvider.autoDispose<Map<String, String>>((ref) async {
  ref.watch(actingCompanyProvider);
  final data = await ref.watch(apiProvider).get('/leave/type-icons', cache: false);
  return data is Map ? {for (final e in data.entries) '${e.key}': '${e.value}'} : {};
});

/// People a delegation can go to; empty when the caller cannot list users.
final leaveDelegatesProvider = FutureProvider.autoDispose<List<(String, String)>>((ref) async {
  try {
    final rows = asJsonList(await ref.watch(apiProvider).get('/users'));
    return [for (final u in rows) if (u.str('id') != null) (u.str('id')!, u.str('name') ?? [u.str('firstName'), u.str('lastName')].whereType<String>().join(' '))];
  } catch (_) {
    return const [];
  }
});

/* ── What each tab holds ───────────────────────────────────────────────── */

enum _Kind { text, number, multiline, choice, toggle, date, weekdays }

class _Field {
  const _Field(this.name, this.label, [this.kind = _Kind.text, this.options = const [], this.required = false, this.source]);
  final String name;
  final String label;
  final _Kind kind;
  final List<(String, String)> options;
  final bool required;

  /// 'types' or 'users': the options come from the server.
  final String? source;
}

const _weekdays = [(1, 'Mon'), (2, 'Tue'), (3, 'Wed'), (4, 'Thu'), (5, 'Fri'), (6, 'Sat'), (7, 'Sun')];

class _Resource {
  const _Resource({required this.key, required this.endpoint, required this.label, required this.one, required this.noun, required this.icon, required this.subtitle, this.sections = const [], this.defaults = const {}, this.noEdit = false, this.noStatus = false});
  final String key;
  final String endpoint;
  final String label;
  final String one;
  final String noun;
  final IconData icon;
  final String subtitle;
  final List<(String, List<_Field>)> sections;
  final Map<String, dynamic> defaults;
  final bool noEdit;
  final bool noStatus;
}

const _resources = [
  _Resource(key: 'types', endpoint: '/leave/types', label: 'Leave Types', one: 'Leave Type', noun: 'leave types', icon: Icons.event_note_outlined, subtitle: 'Leave categories configured for your organisation.'),
  _Resource(
    key: 'policies', endpoint: '/leave/policies', label: 'Policies', one: 'Policy', noun: 'policies', icon: Icons.policy_outlined,
    subtitle: 'Entitlement, notice, carry-forward and approval rules for each leave type.',
    sections: [
      ('Policy', [_Field('name', 'Policy name', _Kind.text, [], true), _Field('leaveTypeId', 'Leave type', _Kind.choice, [], true, 'types')]),
      ('Entitlement', [
        _Field('entitledDays', 'Entitled days per year', _Kind.number),
        _Field('accrualFrequency', 'Accrual', _Kind.choice, [('NONE', 'None'), ('MONTHLY', 'Monthly'), ('ANNUAL', 'Annual')]),
        _Field('carryForwardLimit', 'Carry-forward limit (days)', _Kind.number),
        _Field('carryForwardExpiryMonths', 'Carry-forward expires after (months)', _Kind.number),
      ]),
      ('Request rules', [
        _Field('minNoticeDays', 'Minimum notice (days)', _Kind.number),
        _Field('maxConsecutiveDays', 'Maximum consecutive days', _Kind.number),
        _Field('minRequestDays', 'Minimum request (days)', _Kind.number),
        _Field('genderEligibility', 'Only for', _Kind.choice, [('', 'Everyone'), ('MALE', 'Men'), ('FEMALE', 'Women')]),
        _Field('approvalSlaHours', 'Approval deadline (hours)', _Kind.number),
      ]),
      ('Options', [
        _Field('allowHalfDay', 'Allow half days', _Kind.toggle),
        _Field('requiresDocument', 'Needs a supporting document', _Kind.toggle),
        _Field('probationRestricted', 'Not during probation', _Kind.toggle),
        _Field('includeWeekends', 'Count weekends', _Kind.toggle),
        _Field('includePublicHolidays', 'Count public holidays', _Kind.toggle),
        _Field('allowNegativeBalance', 'Allow a negative balance', _Kind.toggle),
        _Field('encashable', 'Can be paid out', _Kind.toggle),
      ]),
      ('Approvals', [_Field('requiresManagerApproval', 'Manager approves', _Kind.toggle), _Field('requiresHrApproval', 'HR approves', _Kind.toggle), _Field('requiresFinalApproval', 'Final approval', _Kind.toggle)]),
    ],
    defaults: {'allowHalfDay': true, 'requiresManagerApproval': true, 'accrualFrequency': 'ANNUAL'},
  ),
  _Resource(
    key: 'work-calendars', endpoint: '/leave/work-calendars', label: 'Work Calendars', one: 'Work Calendar', noun: 'calendars', icon: Icons.date_range_outlined,
    subtitle: 'Which days count as working days when leave is calculated.',
    sections: [('Calendar', [_Field('name', 'Calendar name', _Kind.text, [], true), _Field('workingDays', 'Working days', _Kind.weekdays), _Field('isDefault', 'Default calendar', _Kind.toggle)])],
    defaults: {'workingDays': [1, 2, 3, 4, 5]},
  ),
  _Resource(
    key: 'holidays', endpoint: '/leave/holidays', label: 'Holidays', one: 'Holiday', noun: 'holidays', icon: Icons.umbrella_outlined,
    subtitle: 'Public and company holidays that are not counted as leave.',
    sections: [('Holiday', [_Field('name', 'Holiday name', _Kind.text, [], true), _Field('date', 'Date', _Kind.date, [], true), _Field('type', 'Type', _Kind.choice, [('PUBLIC', 'Public'), ('COMPANY', 'Company'), ('REGIONAL', 'Regional')]), _Field('isRecurring', 'Repeats every year', _Kind.toggle)])],
    defaults: {'type': 'PUBLIC'},
  ),
  _Resource(
    key: 'delegations', endpoint: '/leave/delegations', label: 'Delegations', one: 'Delegation', noun: 'delegations', icon: Icons.supervisor_account_outlined,
    subtitle: 'Who approves leave on your behalf while you are away.',
    sections: [('Delegation', [_Field('delegateId', 'Delegate to', _Kind.choice, [], true, 'users'), _Field('startDate', 'From', _Kind.date, [], true), _Field('endDate', 'To', _Kind.date, [], true), _Field('reason', 'Reason')])],
    noEdit: true,
    noStatus: true,
  ),
];

String _cap(String? s) => s == null || s.isEmpty ? '—' : s[0] + s.substring(1).toLowerCase();

/* ── Small pieces ───────────────────────────────────────────────────────── */

class LeaveTypeBadge extends StatelessWidget {
  const LeaveTypeBadge({super.key, required this.icon, required this.color, this.size = 46});
  final String icon;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: color.withValues(alpha: .13), borderRadius: BorderRadius.circular(14)),
        child: Icon((leaveIcons[icon] ?? leaveIcons['calendar']!).$2, color: color, size: size * .55),
      );
}

class _YesNo extends ConsumerWidget {
  const _YesNo(this.value, {this.label});
  final bool value;
  final String? label;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(value ? Icons.check_circle_outline : Icons.cancel_outlined, size: 17, color: value ? Accents.green : Accents.red),
      const SizedBox(width: 4),
      Text(label == null ? tr(value ? 'Yes' : 'No') : '${tr(label!)}: ${tr(value ? 'Yes' : 'No')}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
    ]);
  }
}

class _Hero extends ConsumerWidget {
  const _Hero();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 18, 12, 18),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        gradient: LinearGradient(
          colors: dark ? [Accents.violet.withValues(alpha: .25), const Color(0xFF4C1D95).withValues(alpha: .45)] : [const Color(0xFFF5F3FF), const Color(0xFFDDD6FE)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
      ),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(color: scheme.surface.withValues(alpha: .9), borderRadius: BorderRadius.circular(14)),
              child: const Icon(Icons.event_available_outlined, color: Accents.violet, size: 26),
            ),
            const SizedBox(height: 12),
            Text(tr('Leave Configuration'), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900, letterSpacing: -.4)),
            const SizedBox(height: 4),
            Text(tr('Manage leave types, policies, work calendars, holidays and delegations.'), style: TextStyle(color: scheme.onSurfaceVariant, height: 1.3)),
          ]),
        ),
        const SizedBox(width: 8),
        // Calendar with a tick between two leaves.
        SizedBox(
          width: 96,
          height: 84,
          child: Stack(children: [
            Positioned(left: 0, bottom: 0, child: Transform.rotate(angle: -.45, child: const Icon(Icons.spa_outlined, size: 34, color: Color(0xFF22C55E)))),
            Positioned(right: 0, bottom: 0, child: Transform.rotate(angle: .45, child: const Icon(Icons.spa_outlined, size: 34, color: Color(0xFF16A34A)))),
            Positioned(
              left: 20,
              top: 0,
              child: Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(16), boxShadow: [BoxShadow(color: Accents.violet.withValues(alpha: .22), blurRadius: 16, offset: const Offset(0, 6))]),
                child: const Icon(Icons.event_available_outlined, color: Accents.violet, size: 34),
              ),
            ),
            Positioned(
              left: 62,
              top: 40,
              child: Container(
                width: 24,
                height: 24,
                decoration: BoxDecoration(color: Accents.violet, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2.5)),
                child: const Icon(Icons.check_rounded, size: 14, color: Colors.white),
              ),
            ),
          ]),
        ),
      ]),
    );
  }
}

/* ── Screen ─────────────────────────────────────────────────────────────── */

class LeaveConfigScreen extends ConsumerStatefulWidget {
  const LeaveConfigScreen({super.key});

  @override
  ConsumerState<LeaveConfigScreen> createState() => _LeaveConfigScreenState();
}

class _LeaveConfigScreenState extends ConsumerState<LeaveConfigScreen> {
  String _tab = 'types';
  String _q = '';
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  _Resource get _resource => _resources.firstWhere((r) => r.key == _tab);

  Future<void> _refresh() async {
    ref.invalidate(leaveConfigListProvider(_resource.endpoint));
    if (_tab == 'types') {
      ref.invalidate(leaveTypeIconsProvider);
      ref.invalidate(leaveTypesProvider);
    }
  }

  String _iconOf(Map<String, String> icons, String? id, String? name) => icons[id] ?? guessLeaveIcon(name);

  Future<void> _open(Json? row) async {
    final r = _resource;
    bool saved;
    if (r.key == 'types') {
      final icons = ref.read(leaveTypeIconsProvider).value ?? const {};
      saved = await showActionSheet<bool>(
            context,
            title: ref.read(trProvider)(row == null ? 'Create New Leave Type' : 'Edit Leave Type'),
            builder: (_) => LeaveTypeSheet(initial: row, icon: row == null ? null : _iconOf(icons, row.str('id'), row.str('name'))),
          ) ==
          true;
    } else {
      saved = await showActionSheet<bool>(context, title: ref.read(trProvider)(row == null ? 'New ${r.one}' : 'Edit ${r.one}'), builder: (_) => _ResourceSheet(resource: r, initial: row)) == true;
    }
    if (saved) await _refresh();
  }

  Future<void> _act(Json row, String action) async {
    final api = ref.read(apiProvider);
    final tr = ref.read(trProvider);
    final messenger = ScaffoldMessenger.of(context);
    try {
      if (action == 'edit') return await _open(row);
      if (action == 'toggle') {
        await api.patch('${_resource.endpoint}/${row.str('id')}', {'isActive': row['isActive'] == false});
        messenger.showSnackBar(SnackBar(content: Text(tr(row['isActive'] == false ? 'Activated' : 'Deactivated'))));
      }
      if (action == 'remove') {
        if (!mounted) return;
        final ok = await showDialog<bool>(
          context: context,
          builder: (c) => AlertDialog(
            title: Text(tr('Remove this?')),
            content: Text(row.str('name') ?? tr(_resource.one)),
            actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(tr('Cancel'))), FilledButton(onPressed: () => Navigator.pop(c, true), style: FilledButton.styleFrom(backgroundColor: Accents.red), child: Text(tr('Remove')))],
          ),
        );
        if (ok != true) return;
        await api.delete('${_resource.endpoint}/${row.str('id')}');
        messenger.showSnackBar(SnackBar(content: Text(tr('Removed'))));
      }
      await _refresh();
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = _resource;
    final rows = ref.watch(leaveConfigListProvider(r.endpoint));
    final icons = ref.watch(leaveTypeIconsProvider).value ?? const <String, String>{};
    final types = r.key == 'policies' ? (ref.watch(leaveConfigListProvider('/leave/types')).value ?? const <Json>[]) : const <Json>[];
    final users = r.key == 'delegations' ? (ref.watch(leaveDelegatesProvider).value ?? const <(String, String)>[]) : const <(String, String)>[];
    final scheme = Theme.of(context).colorScheme;

    String userName(String? id) => users.where((u) => u.$1 == id).map((u) => u.$2).firstOrNull ?? tr('Someone');
    String searchText(Json x) => switch (r.key) {
          'types' => '${x.str('name')} ${x.str('code')} ${x.str('description')}',
          'policies' => '${x.str('name')} ${x.obj('leaveType')?.str('name')}',
          'delegations' => '${userName(x.str('delegateId'))} ${x.str('reason')}',
          _ => '${x.str('name')} ${x.str('type')}',
        };

    return Scaffold(
      appBar: AppBar(title: Text(tr('Leave Configuration'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('leave-config-new'),
        onPressed: () => _open(null),
        icon: const Icon(Icons.add_rounded),
        label: Text(tr('New ${r.one}')),
      ),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          const _Hero().animateIn(0),
          const SizedBox(height: 14),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final x in _resources)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    key: Key('leave-tab-${x.key}'),
                    avatar: Icon(x.icon, size: 18, color: x.key == _tab ? Accents.violet : scheme.onSurfaceVariant),
                    label: Text(tr(x.label)),
                    selected: x.key == _tab,
                    showCheckmark: false,
                    selectedColor: Accents.violet.withValues(alpha: .14),
                    labelStyle: TextStyle(fontWeight: x.key == _tab ? FontWeight.w800 : FontWeight.w600, color: x.key == _tab ? Accents.violet : null),
                    onSelected: (_) => setState(() {
                      _tab = x.key;
                      _q = '';
                      _search.clear();
                    }),
                  ),
                ),
            ]),
          ),
          const SizedBox(height: 16),
          Text(rows.value == null ? tr(r.label) : '${tr(r.label)} (${rows.value!.length})', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
          const SizedBox(height: 2),
          Text(tr(r.subtitle), style: TextStyle(color: scheme.onSurfaceVariant)),
          const SizedBox(height: 12),
          SearchField(controller: _search, hint: '${tr('Search')} ${tr(r.noun)}…', onChanged: (v) => setState(() => _q = v)),
          const SizedBox(height: 12),
          rows.when(
            loading: () => const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
            data: (all) {
              final shown = all.where((x) => _q.isEmpty || searchText(x).toLowerCase().contains(_q.toLowerCase())).toList();
              if (shown.isEmpty) return EmptyView(title: _q.isEmpty ? '${tr('No')} ${tr(r.noun)} ${tr('yet')}' : tr('Nothing matches'), icon: r.icon);
              return Column(children: [
                for (final (i, x) in shown.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _RowCard(
                      resource: r,
                      row: x,
                      leading: switch (r.key) {
                        'types' => LeaveTypeBadge(icon: _iconOf(icons, x.str('id'), x.str('name')), color: hexColor(x.str('colorHex'))),
                        'policies' => LeaveTypeBadge(
                            icon: _iconOf(icons, x.str('leaveTypeId'), x.obj('leaveType')?.str('name')),
                            color: hexColor(types.where((t) => t.str('id') == x.str('leaveTypeId')).map((t) => t.str('colorHex')).firstOrNull),
                          ),
                        _ => LeaveTypeBadge(icon: r.key == 'holidays' ? 'beach' : 'calendar', color: r.key == 'delegations' ? Accents.blue : Accents.teal),
                      },
                      title: r.key == 'delegations' ? userName(x.str('delegateId')) : (x.str('name') ?? '—'),
                      details: _details(r.key, x, tr),
                      onAction: (a) => _act(x, a),
                    ).animateIn(i + 1),
                  ),
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text('${tr('Showing')} ${shown.length} ${tr('of')} ${all.length} ${tr(r.noun)}', textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12.5)),
                ),
              ]);
            },
          ),
        ]),
      ),
    );
  }

  List<Widget> _details(String key, Json x, Tr tr) {
    final lang = tr.lang;
    switch (key) {
      case 'types':
        return [
          if (x.str('code') != null) Tag(x.str('code')!, color: Accents.slate),
          _YesNo(x['isPaid'] != false, label: 'Paid'),
          if (x.str('description') != null) SizedBox(width: double.infinity, child: Text(x.str('description')!, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5))),
        ];
      case 'policies':
        return [
          Text(x.obj('leaveType')?.str('name') ?? '—', style: const TextStyle(fontSize: 12.5)),
          if (x['entitledDays'] != null) Tag('${fmtNum(x.number('entitledDays'), decimals: 1)} ${tr('days / year')}', color: Accents.teal),
          Tag(tr(_cap(x.str('accrualFrequency'))), color: Accents.slate),
          if (x['requiresManagerApproval'] == true) Tag(tr('Manager'), color: Accents.blue),
          if (x['requiresHrApproval'] == true) Tag(tr('HR'), color: Accents.violet),
          if (x['requiresFinalApproval'] == true) Tag(tr('Final'), color: Accents.amber),
        ];
      case 'work-calendars':
        final days = (x['workingDays'] as List?)?.map((e) => (e as num).toInt()).toSet() ?? const <int>{};
        return [
          Wrap(spacing: 4, children: [
            for (final (n, l) in _weekdays)
              Container(
                width: 34,
                padding: const EdgeInsets.symmetric(vertical: 3),
                alignment: Alignment.center,
                decoration: BoxDecoration(color: days.contains(n) ? Accents.violet : Accents.slate.withValues(alpha: .08), borderRadius: BorderRadius.circular(8)),
                child: Text(tr(l), style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: days.contains(n) ? Colors.white : Accents.slate)),
              ),
          ]),
          if (x['isDefault'] == true) Tag(tr('Default'), color: Accents.green),
        ];
      case 'holidays':
        final type = x.str('type');
        return [
          Text(fmtDate(x.date('date'), lang: lang), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          Tag(tr(_cap(type)), color: type == 'PUBLIC' ? Accents.blue : type == 'COMPANY' ? Accents.green : Accents.amber),
          if (x['isRecurring'] == true) Tag(tr('Every year'), color: Accents.violet),
        ];
      default:
        return [
          Text('${fmtDate(x.date('startDate'), lang: lang)} – ${fmtDate(x.date('endDate'), lang: lang)}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          if (x.str('reason') != null) Text(x.str('reason')!, style: const TextStyle(fontSize: 12.5)),
        ];
    }
  }
}

class _RowCard extends ConsumerWidget {
  const _RowCard({required this.resource, required this.row, required this.leading, required this.title, required this.details, required this.onAction});
  final _Resource resource;
  final Json row;
  final Widget leading;
  final String title;
  final List<Widget> details;
  final ValueChanged<String> onAction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final active = row['isActive'] != false;
    return Pressable(
      onTap: resource.noEdit ? null : () => onAction('edit'),
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 12, 4, 12),
        decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(20), border: Border.all(color: scheme.outlineVariant.withValues(alpha: .5))),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          leading,
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5))),
                if (!resource.noStatus) Tag(tr(active ? 'Active' : 'Inactive'), color: active ? Accents.green : Accents.slate),
              ]),
              const SizedBox(height: 6),
              Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: details),
            ]),
          ),
          PopupMenuButton<String>(
            key: Key('leave-row-menu-${row.str('id')}'),
            icon: const Icon(Icons.more_vert_rounded),
            tooltip: tr('Actions'),
            onSelected: onAction,
            itemBuilder: (_) => [
              if (!resource.noEdit) PopupMenuItem(value: 'edit', child: ListTile(dense: true, leading: const Icon(Icons.edit_outlined), title: Text(tr('Edit')))),
              if (!resource.noStatus) PopupMenuItem(value: 'toggle', child: ListTile(dense: true, leading: const Icon(Icons.toggle_on_outlined), title: Text(tr(active ? 'Deactivate' : 'Activate')))),
              PopupMenuItem(value: 'remove', child: ListTile(dense: true, leading: const Icon(Icons.delete_outline, color: Accents.red), title: Text(tr('Remove'), style: const TextStyle(color: Accents.red)))),
            ],
          ),
        ]),
      ),
    );
  }
}

/* ── Leave type sheet ───────────────────────────────────────────────────── */

/// Create or edit a leave type: name, code, icon, colour, paid, description.
class LeaveTypeSheet extends ConsumerStatefulWidget {
  const LeaveTypeSheet({super.key, this.initial, this.icon});
  final Json? initial;
  final String? icon;

  @override
  ConsumerState<LeaveTypeSheet> createState() => _LeaveTypeSheetState();
}

class _LeaveTypeSheetState extends ConsumerState<LeaveTypeSheet> with SheetSubmit {
  late final _name = TextEditingController(text: widget.initial?.str('name') ?? '');
  late final _code = TextEditingController(text: widget.initial?.str('code') ?? '');
  late final _description = TextEditingController(text: widget.initial?.str('description') ?? '');
  late String _icon = widget.icon ?? 'calendar';
  late String _colour = (widget.initial?.str('colorHex') ?? leaveColours.first.$2).toLowerCase();
  late bool _paid = widget.initial?['isPaid'] != false;
  late bool _codeTouched = widget.initial != null;
  late bool _allIcons = !_firstIcons.contains(_icon);

  @override
  void dispose() {
    _name.dispose();
    _code.dispose();
    _description.dispose();
    super.dispose();
  }

  void _submit() {
    final tr = ref.read(trProvider);
    if (_name.text.trim().isEmpty || _code.text.trim().isEmpty) return fail(tr('Give the leave type a name and a code'));
    final id = widget.initial?.str('id');
    final api = ref.read(apiProvider);
    submitWith(() async {
      final body = {'name': _name.text.trim(), 'code': _code.text.trim().toUpperCase(), 'colorHex': _colour, 'isPaid': _paid, 'description': _description.text.trim().isEmpty ? null : _description.text.trim()};
      final saved = id == null ? await api.post('/leave/types', body) : await api.patch('/leave/types/$id', body);
      final typeId = id ?? (saved is Map ? saved['id'] as String? : null);
      if (typeId != null) {
        try {
          await api.put('/leave/type-icons', {'leaveTypeId': typeId, 'icon': _icon});
        } catch (_) {/* the type is saved; the icon falls back to a guess */}
      }
      return saved;
    }, successMessage: tr(id == null ? 'Leave type created' : 'Leave type saved'));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final colour = hexColor(_colour);
    final known = leaveColours.any((c) => c.$2 == _colour);
    final icons = _allIcons ? leaveIcons.keys.toList() : _firstIcons;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr(widget.initial == null ? 'Add a new leave category to your organisation.' : 'Change how this leave category works.'), style: TextStyle(color: scheme.onSurfaceVariant)),
      const SizedBox(height: 16),
      TextField(
        key: const Key('leave-type-name'),
        controller: _name,
        textCapitalization: TextCapitalization.words,
        decoration: InputDecoration(labelText: '${tr('Leave name')} *'),
        onChanged: (v) {
          if (!_codeTouched) setState(() => _code.text = suggestLeaveCode(v));
        },
      ),
      const SizedBox(height: 14),
      TextField(
        key: const Key('leave-type-code'),
        controller: _code,
        textCapitalization: TextCapitalization.characters,
        maxLength: 40,
        decoration: InputDecoration(labelText: '${tr('Code')} *', counterText: ''),
        onChanged: (_) => _codeTouched = true,
      ),
      const SizedBox(height: 16),
      Text(tr('Leave icon'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 10, children: [
        for (final k in icons)
          Semantics(
            label: tr(leaveIcons[k]!.$1),
            selected: _icon == k,
            button: true,
            child: InkWell(
              key: Key('leave-icon-$k'),
              borderRadius: BorderRadius.circular(14),
              onTap: () => setState(() => _icon = k),
              child: Stack(clipBehavior: Clip.none, children: [
                Container(
                  width: 50,
                  height: 50,
                  decoration: BoxDecoration(
                    color: _icon == k ? colour.withValues(alpha: .1) : scheme.surface,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: _icon == k ? colour : scheme.outlineVariant, width: 1.5),
                  ),
                  child: Icon(leaveIcons[k]!.$2, color: _icon == k ? colour : scheme.onSurfaceVariant),
                ),
                if (_icon == k)
                  Positioned(top: -5, right: -5, child: Container(width: 18, height: 18, decoration: BoxDecoration(color: colour, shape: BoxShape.circle), child: const Icon(Icons.check_rounded, size: 12, color: Colors.white))),
              ]),
            ),
          ),
        if (!_allIcons)
          InkWell(
            key: const Key('leave-icon-more'),
            borderRadius: BorderRadius.circular(14),
            onTap: () => setState(() => _allIcons = true),
            child: Container(
              width: 50,
              height: 50,
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: scheme.outlineVariant, width: 1.5)),
              child: Icon(Icons.more_horiz_rounded, color: scheme.onSurfaceVariant),
            ),
          ),
      ]),
      const SizedBox(height: 16),
      Text(tr('Colour'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 10, children: [
        for (final (label, hex) in [...leaveColours, if (!known) ('Custom', _colour)])
          Tooltip(
            message: tr(label),
            child: InkWell(
              key: Key('leave-colour-$label'),
              customBorder: const CircleBorder(),
              onTap: () => setState(() => _colour = hex),
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(color: hexColor(hex), shape: BoxShape.circle, border: Border.all(color: _colour == hex ? scheme.onSurface : Colors.transparent, width: 2.5)),
                child: _colour == hex ? const Icon(Icons.check_rounded, size: 18, color: Colors.white) : null,
              ),
            ),
          ),
      ]),
      const SizedBox(height: 4),
      Text(tr(leaveColours.where((c) => c.$2 == _colour).map((c) => c.$1).firstOrNull ?? 'Custom'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 8),
      SwitchListTile(
        key: const Key('leave-type-paid'),
        contentPadding: EdgeInsets.zero,
        value: _paid,
        onChanged: (v) => setState(() => _paid = v),
        title: Text(tr('Paid leave'), style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text(tr('Switch on when this leave is paid.')),
      ),
      const SizedBox(height: 8),
      TextField(controller: _description, minLines: 3, maxLines: 5, maxLength: 500, decoration: InputDecoration(labelText: tr('Description (optional)'), hintText: tr('e.g. Leave granted for bereavement or family emergencies.'))),
      const SizedBox(height: 10),
      submitArea(tr('Save Leave Type'), _submit),
    ]);
  }
}

/* ── Any other setting ──────────────────────────────────────────────────── */

class _ResourceSheet extends ConsumerStatefulWidget {
  const _ResourceSheet({required this.resource, this.initial});
  final _Resource resource;
  final Json? initial;

  @override
  ConsumerState<_ResourceSheet> createState() => _ResourceSheetState();
}

class _ResourceSheetState extends ConsumerState<_ResourceSheet> with SheetSubmit {
  final _values = <String, dynamic>{};
  final _text = <String, TextEditingController>{};

  List<_Field> get _fields => [for (final s in widget.resource.sections) ...s.$2];
  bool get _editing => widget.initial?.str('id') != null;

  @override
  void initState() {
    super.initState();
    _values.addAll(widget.resource.defaults);
    for (final f in _fields) {
      final v = widget.initial?[f.name];
      if (_editing) {
        _values[f.name] = switch (f.kind) {
          _Kind.toggle => v == true,
          _Kind.date => v == null ? null : DateTime.tryParse('$v')?.toLocal(),
          _Kind.weekdays => (v as List?)?.map((e) => (e as num).toInt()).toList() ?? <int>[],
          _ => v,
        };
      }
      if (const {_Kind.text, _Kind.number, _Kind.multiline}.contains(f.kind)) {
        final init = _values[f.name];
        _text[f.name] = TextEditingController(text: init == null ? '' : (init is num && init == init.roundToDouble() ? '${init.round()}' : '$init'));
      }
    }
  }

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _submit() {
    final tr = ref.read(trProvider);
    final body = <String, dynamic>{};
    for (final f in _fields) {
      dynamic v = _text.containsKey(f.name) ? _text[f.name]!.text.trim() : _values[f.name];
      if (f.kind == _Kind.toggle) {
        body[f.name] = v == true;
        continue;
      }
      if (v == null || v == '') {
        if (f.required) return fail('${tr('Fill in')}: ${tr(f.label)}');
        // Clearing an optional number or choice on edit stores "none".
        if (_editing && (f.kind == _Kind.number || f.kind == _Kind.choice) && f.name != 'accrualFrequency' && f.name != 'type') body[f.name] = null;
        continue;
      }
      if (f.kind == _Kind.number) {
        final n = num.tryParse('$v'.replaceAll(',', ''));
        if (n == null) return fail('${tr('Enter a number')}: ${tr(f.label)}');
        v = n;
      }
      if (f.kind == _Kind.date) v = leaveDay(v as DateTime);
      body[f.name] = v;
    }
    final r = widget.resource;
    final api = ref.read(apiProvider);
    submitWith(
      () => _editing ? api.patch('${r.endpoint}/${widget.initial!.str('id')}', body) : api.post(r.endpoint, body),
      successMessage: tr(_editing ? '${r.one} saved' : '${r.one} created'),
    );
  }

  Widget _input(_Field f) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final label = '${tr(f.label)}${f.required ? ' *' : ''}';
    switch (f.kind) {
      case _Kind.toggle:
        return SwitchListTile(
          key: Key('leave-field-${f.name}'),
          contentPadding: EdgeInsets.zero,
          dense: true,
          value: _values[f.name] == true,
          onChanged: (v) => setState(() => _values[f.name] = v),
          title: Text(tr(f.label), style: const TextStyle(fontWeight: FontWeight.w600)),
        );
      case _Kind.weekdays:
        final chosen = List<int>.from(_values[f.name] as List? ?? const []);
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final (n, l) in _weekdays)
              FilterChip(
                key: Key('leave-day-$n'),
                label: Text(tr(l)),
                selected: chosen.contains(n),
                showCheckmark: false,
                selectedColor: Accents.violet.withValues(alpha: .18),
                onSelected: (on) => setState(() => _values[f.name] = (on ? [...chosen, n] : chosen.where((x) => x != n).toList())..sort()),
              ),
          ]),
        ]);
      case _Kind.date:
        final d = _values[f.name] as DateTime?;
        return OutlinedButton.icon(
          key: Key('leave-field-${f.name}'),
          style: OutlinedButton.styleFrom(alignment: Alignment.centerLeft, padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14)),
          icon: const Icon(Icons.calendar_today_outlined, size: 18),
          label: Text(d == null ? label : '${tr(f.label)}: ${fmtDate(d, lang: tr.lang)}'),
          onPressed: () async {
            final now = DateTime.now();
            final picked = await showDatePicker(context: context, initialDate: d ?? now, firstDate: DateTime(now.year - 2), lastDate: DateTime(now.year + 5));
            if (picked != null) setState(() => _values[f.name] = picked);
          },
        );
      case _Kind.choice:
        final options = switch (f.source) {
          'types' => [for (final t in ref.watch(leaveConfigListProvider('/leave/types')).value ?? const <Json>[]) (t.str('id') ?? '', t.str('name') ?? '')],
          'users' => ref.watch(leaveDelegatesProvider).value ?? const <(String, String)>[],
          _ => f.options,
        };
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          if (options.isEmpty)
            Text(tr('Nothing to choose from'), style: TextStyle(color: scheme.onSurfaceVariant))
          else
            ChoicePills<String>(
              options: options.map((o) => o.$1).toList(),
              value: (_values[f.name] as String?) ?? (f.options.any((o) => o.$1 == '') ? '' : null),
              label: (v) => tr(options.firstWhere((o) => o.$1 == v).$2),
              onChanged: (v) => setState(() => _values[f.name] = v),
            ),
        ]);
      default:
        return TextField(
          key: Key('leave-field-${f.name}'),
          controller: _text[f.name],
          keyboardType: f.kind == _Kind.number ? const TextInputType.numberWithOptions(decimal: true) : null,
          minLines: f.kind == _Kind.multiline ? 2 : 1,
          maxLines: f.kind == _Kind.multiline ? 5 : 1,
          decoration: InputDecoration(labelText: label),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = widget.resource;
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr(r.subtitle), style: TextStyle(color: scheme.onSurfaceVariant)),
      const SizedBox(height: 14),
      for (final (title, list) in r.sections) ...[
        if (r.sections.length > 1) Padding(padding: const EdgeInsets.only(top: 4, bottom: 8), child: Text(tr(title).toUpperCase(), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, letterSpacing: .8, color: scheme.onSurfaceVariant))),
        for (final f in list) Padding(padding: EdgeInsets.only(bottom: f.kind == _Kind.toggle ? 0 : 14), child: _input(f)),
      ],
      const SizedBox(height: 6),
      submitArea(tr('Save ${r.one}'), _submit),
    ]);
  }
}
