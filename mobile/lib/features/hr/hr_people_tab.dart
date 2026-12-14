import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import '../chat/chat_screen.dart' show ChatAvatar;
import 'hr_data.dart';

/// The employee directory (GET /hr/employees): search, type and status
/// filters, 25 at a time with "Load more". Read-only on the phone.
class HrPeopleTab extends ConsumerStatefulWidget {
  const HrPeopleTab({super.key});

  @override
  ConsumerState<HrPeopleTab> createState() => _HrPeopleTabState();
}

class _HrPeopleTabState extends ConsumerState<HrPeopleTab> {
  String _search = '';
  String _type = '';
  String _status = '';
  int _pages = 1;
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  HrEmployeeQuery _query(int page) => (search: _search, status: _status.isEmpty ? null : _status, staffType: _type.isEmpty ? null : _type, page: page);

  void _onSearch(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      if (!mounted) return;
      setState(() {
        _search = v;
        _pages = 1;
      });
    });
  }

  Future<void> _refresh() async {
    for (var p = 1; p <= _pages; p++) {
      ref.invalidate(hrEmployeesPageProvider(_query(p)));
    }
    setState(() => _pages = 1);
    await ref.read(hrEmployeesPageProvider(_query(1)).future);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final first = ref.watch(hrEmployeesPageProvider(_query(1)));
    final pages = [for (var p = 1; p <= _pages; p++) ref.watch(hrEmployeesPageProvider(_query(p)))];
    final rows = [for (final page in pages) ...?page.value?.items];
    final total = first.value?.total;
    final loadingMore = pages.length > 1 && pages.last.isLoading;
    final hasMore = total != null && rows.length < total && !loadingMore && pages.last.hasValue;

    final children = <Widget>[
      AuroraHero(
        caption: total == null ? tr('Employee directory') : '${fmtNum(total, decimals: 0)} ${tr('employees')}',
        title: tr('People'),
        overlap: SearchField(hint: tr('Search name, number, phone or email'), onChanged: _onSearch),
      ),
      const SizedBox(height: 12),
      FilterPills<String>(
        options: const ['', ...hrStaffTypes],
        value: _type,
        label: (t) => t.isEmpty ? tr('Everyone') : tr.code(t),
        onChanged: (t) => setState(() {
          _type = t;
          _pages = 1;
        }),
      ),
      const SizedBox(height: 6),
      FilterPills<String>(
        options: const ['', ...hrEmployeeStatuses],
        value: _status,
        label: (s) => s.isEmpty ? tr('Any status') : tr.code(s),
        onChanged: (s) => setState(() {
          _status = s;
          _pages = 1;
        }),
      ),
      const SizedBox(height: 10),
    ];

    if (first.isLoading && !first.hasValue) {
      children.add(const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())));
    } else if (first.hasError) {
      children.add(SizedBox(height: 320, child: ErrorView(message: '${first.error}', onRetry: _refresh)));
    } else if (rows.isEmpty) {
      children.add(EmptyView(title: tr('No employees found'), subtitle: _search.isEmpty ? null : tr('Try another name or filter.'), icon: Iconsax.people));
    } else {
      for (final (i, e) in rows.indexed) {
        children.add(Padding(padding: const EdgeInsets.only(bottom: 8), child: EmployeeRow(employee: e).animateIn(i % hrEmployeePageSize)));
      }
      if (pages.last.hasError) children.add(AlertStrip(message: '${pages.last.error}', tone: AlertTone.error));
      if (loadingMore) children.add(const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())));
      if (hasMore) {
        children.add(Padding(
          padding: const EdgeInsets.only(top: 4),
          child: OutlinedButton.icon(
            icon: const Icon(Iconsax.arrow_down_1, size: 18),
            label: Text('${tr('Load more')} (${rows.length} / $total)'),
            onPressed: () => setState(() => _pages++),
          ),
        ));
      }
    }

    return Scaffold(body: RefreshIndicator(onRefresh: _refresh, child: AuroraListView(children: children)));
  }
}

/// A directory row: photo or initials, name, job and department, status.
class EmployeeRow extends ConsumerWidget {
  const EmployeeRow({super.key, required this.employee});
  final Json employee;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final e = employee;
    final name = employeeName(e);
    final job = [e.obj('position')?.str('title'), e.obj('department')?.str('name')].whereType<String>().join(' · ');
    final status = e.str('status');
    return Pressable(
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => HrEmployeeScreen(id: e.str('id') ?? '', initial: e))),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(22)),
        child: Row(children: [
          ChatAvatar(name: name.isEmpty ? '?' : name, imageUrl: employeePhoto(e), size: 46),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              const SizedBox(height: 2),
              Text(
                job.isEmpty ? '${e.str('employeeNo') ?? ''} · ${tr.code(e.str('staffType'))}' : job,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 13, color: scheme.onSurfaceVariant),
              ),
            ]),
          ),
          const SizedBox(width: 8),
          Tag(tr.code(status), color: employeeStatusColor(status)),
        ]),
      ),
    );
  }
}

/// One employee (GET /hr/employees/:id): contact with call / email, job,
/// employment dates, manager, driver's fleet picture and emergency contacts.
class HrEmployeeScreen extends ConsumerWidget {
  const HrEmployeeScreen({super.key, required this.id, this.initial});
  final String id;

  /// The directory row, shown while the full record loads.
  final Json? initial;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(hrEmployeeProvider(id));
    final title = employeeName(value.value ?? initial);
    return Scaffold(
      appBar: AppBar(title: Text(title.isEmpty ? tr('Employee') : title)),
      body: AsyncBody<Json>(
        value: value,
        skeletonHeader: false,
        onRefresh: () async {
          ref.invalidate(hrEmployeeProvider(id));
          await ref.read(hrEmployeeProvider(id).future);
        },
        builder: (e) => _EmployeeDetail(e: e),
      ),
    );
  }
}

class _EmployeeDetail extends ConsumerWidget {
  const _EmployeeDetail({required this.e});
  final Json e;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final lang = tr.lang;
    final scheme = Theme.of(context).colorScheme;
    final name = employeeName(e);
    final job = e.obj('position')?.str('title');
    final status = e.str('status');
    final phone = e.str('personalPhone');
    final altPhone = e.str('alternativePhone');
    final emails = {e.str('companyEmail'), e.str('personalEmail'), e.obj('user')?.str('email')}.whereType<String>().toList();
    final manager = e.obj('manager');
    final fleet = e.obj('fleet');
    String day(String key) => fmtDate(hrDay(e.str(key)), lang: lang);
    var i = 0;

    Widget info(String label, String? value, IconData icon) => InfoTile(label: tr(label), value: value ?? '—', icon: icon);

    return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
      SectionCard(
        child: Column(children: [
          ChatAvatar(name: name.isEmpty ? '?' : name, imageUrl: employeePhoto(e), size: 84),
          const SizedBox(height: 10),
          Text(name, textAlign: TextAlign.center, style: headingStyle(20, color: scheme.onSurface)),
          if (job != null) ...[const SizedBox(height: 2), Text(job, textAlign: TextAlign.center, style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600))],
          const SizedBox(height: 8),
          Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 6, children: [
            Tag(tr.code(status), color: employeeStatusColor(status)),
            if (e.str('employeeNo') != null) Tag(e.str('employeeNo')!, color: Accents.slate),
            Tag(tr.code(e.str('staffType')), color: Accents.violet),
          ]),
          if (phone != null) ...[const SizedBox(height: 10), ContactButtons(name: name, phone: phone, role: job)],
        ]),
      ).animateIn(i++),
      SectionHeader(tr('Contact')),
      SectionCard(
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
        // Own Material so the rows' ink shows on the card.
        child: Material(type: MaterialType.transparency, child: Column(children: [
          if (phone == null && altPhone == null && emails.isEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(tr('No contact details on record.'))),
          for (final p in [phone, altPhone].whereType<String>())
            ListTile(
              leading: const Icon(Iconsax.call),
              title: Text(p),
              subtitle: Text(tr(p == phone ? 'Phone' : 'Alternative phone')),
              trailing: const Icon(Iconsax.arrow_right_3, size: 18),
              onTap: () => showContactSheet(context, ref, name: name, phone: p, role: job),
            ),
          for (final m in emails)
            ListTile(
              leading: const Icon(Iconsax.sms),
              title: Text(m),
              subtitle: Text(tr(m == e.str('companyEmail') ? 'Work email' : 'Email')),
              trailing: const Icon(Iconsax.arrow_right_3, size: 18),
              onTap: () => launchUrl(Uri(scheme: 'mailto', path: m)),
            ),
        ])),
      ).animateIn(i++),
      SectionHeader(tr('Job')),
      InfoGrid(children: [
        info('Position', job, Iconsax.briefcase),
        info('Department', e.obj('department')?.str('name'), Iconsax.hierarchy),
        info('Company', e.obj('company')?.str('name'), Iconsax.building_4),
        info('Branch', e.obj('branch')?.str('name'), Iconsax.location),
        if (e.obj('employmentType') != null) info('Employment type', e.obj('employmentType')?.str('name'), Iconsax.document_text),
        if (e.obj('jobGrade') != null) info('Job grade', e.obj('jobGrade')?.str('name'), Iconsax.ranking),
        if (e.obj('workLocation') != null) info('Work location', e.obj('workLocation')?.str('name'), Iconsax.map),
        if (e.obj('site') != null) info('Site', e.obj('site')?.str('name'), Iconsax.location),
      ]),
      SectionHeader(tr('Employment')),
      InfoGrid(children: [
        info('Started', day('employmentStartDate'), Iconsax.calendar_tick),
        if (e.str('probationEndDate') != null) info('Probation ends', day('probationEndDate'), Iconsax.timer_1),
        if (e.str('confirmationDate') != null) info('Confirmed', day('confirmationDate'), Iconsax.verify),
        if (e.str('contractStartDate') != null) info('Contract start', day('contractStartDate'), Iconsax.calendar_1),
        if (e.str('contractEndDate') != null) info('Contract end', day('contractEndDate'), Iconsax.calendar_remove),
        if (e.str('terminationDate') != null) info('Left', day('terminationDate'), Iconsax.logout),
      ]),
      if (manager != null) ...[
        SectionHeader(tr('Manager')),
        TileCard(
          icon: Iconsax.user_octagon,
          iconColor: Accents.blue,
          title: employeeName(manager),
          subtitle: manager.str('employeeNo'),
          trailing: const Icon(Iconsax.arrow_right_3, size: 18),
          onTap: manager.str('id') == null ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => HrEmployeeScreen(id: manager.str('id')!, initial: manager))),
        ),
      ],
      if (fleet != null) ...[
        SectionHeader(tr('Fleet')),
        InfoGrid(children: [
          info('Driver code', fleet.str('driverCode'), Iconsax.personalcard),
          info('Truck', fleet.obj('truck')?.str('registrationNumber'), Iconsax.truck),
          info('Licence expiry', fmtDate(hrDay(fleet.obj('licence')?.str('expiry')), lang: lang), Iconsax.card),
          info('Coordinator', fleet.obj('coordinator')?.str('name'), Iconsax.user),
        ]),
      ],
      if (e.list('emergencyContacts').isNotEmpty) ...[
        SectionHeader(tr('Emergency contacts')),
        for (final c in e.list('emergencyContacts'))
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: TileCard(
              icon: Iconsax.call,
              iconColor: Accents.red,
              title: c.str('name') ?? '',
              subtitle: [c.str('relationship'), c.str('phone')].whereType<String>().join(' · '),
              onTap: c.str('phone') == null ? null : () => showContactSheet(context, ref, name: c.str('name') ?? '', phone: c.str('phone')!),
            ),
          ),
      ],
    ]);
  }
}
