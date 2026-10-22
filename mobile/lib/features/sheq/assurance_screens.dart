import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';

// ── Who may do what (mirrors the guards in backend/src/routes/index.js) ──────

/// sheqOpsAccess: view assurance, assign a course, issue PPE, record results,
/// thank attendees, inspect emergency equipment.
const assuranceViewRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER',
  'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GCEO', 'GCFO',
};

/// sheqManage: ad hoc (bulk) training assignments.
const _adHocTrainingRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'};

/// sheqLead: new catalogue course, PPE stock item, emergency equipment.
const _assuranceLeadRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'};

const _ppeTypes = ['HELMET', 'REFLECTIVE_VEST', 'SAFETY_BOOTS', 'GLOVES', 'EYE_PROTECTION', 'HEARING_PROTECTION', 'RESPIRATOR', 'COVERALLS', 'FALL_PROTECTION', 'RAIN_GEAR', 'OTHER'];
const _equipmentTypes = ['FIRE_EXTINGUISHER', 'FIRST_AID_KIT', 'SPILL_KIT', 'FIRE_HOSE', 'SMOKE_DETECTOR', 'ALARM', 'EMERGENCY_LIGHT', 'EYE_WASH', 'SAFETY_SHOWER', 'DEFIBRILLATOR', 'OTHER'];
const _equipmentStatuses = ['SERVICEABLE', 'DUE_INSPECTION', 'DEFECTIVE', 'OUT_OF_SERVICE', 'EXPIRED'];

// ── Data ─────────────────────────────────────────────────────────────────────

Future<List<Json>> _list(Ref ref, String path) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get(path, cache: false));
}

/// GET /sheq/training-matrix — rows carry personName, employeeNo and currentStatus
/// (PENDING / VALID / EXPIRING / EXPIRED); the envelope summary is recounted here.
final trainingMatrixProvider = FutureProvider.autoDispose<List<Json>>((ref) => _list(ref, '/sheq/training-matrix'));
final trainingCoursesProvider = FutureProvider.autoDispose<List<Json>>((ref) => _list(ref, '/sheq/training-courses'));
final ppeStockProvider = FutureProvider.autoDispose<List<Json>>((ref) => _list(ref, '/sheq/ppe-stock'));
final ppeIssuesProvider = FutureProvider.autoDispose<List<Json>>((ref) => _list(ref, '/sheq/ppe-issues'));
final emergencyEquipmentProvider = FutureProvider.autoDispose<List<Json>>((ref) => _list(ref, '/sheq/emergency-equipment'));

/// GET /sheq/training-people — employees with a login and drivers linked to one.
class TrainingPeople {
  const TrainingPeople({this.employees = const [], this.drivers = const []});
  final List<Json> employees; // {id, userId, name, employeeNo}
  final List<Json> drivers; // {id, name, truck}
}

final trainingPeopleProvider = FutureProvider.autoDispose<TrainingPeople>((ref) async {
  ref.watch(actingCompanyProvider);
  final data = asJson(await ref.watch(apiProvider).get('/sheq/training-people', cache: false));
  return TrainingPeople(employees: data.list('employees'), drivers: data.list('drivers'));
});

void _refreshAll(WidgetRef ref) {
  for (final p in [trainingMatrixProvider, trainingCoursesProvider, ppeStockProvider, ppeIssuesProvider, emergencyEquipmentProvider]) {
    ref.invalidate(p);
  }
}

bool _equipmentNeedsAttention(Json e) => e.flag('overdue') || const {'DEFECTIVE', 'OUT_OF_SERVICE', 'EXPIRED'}.contains(e.str('status'));

Color _trainingColor(String? status) => switch (status) {
  'VALID' => Accents.green,
  'EXPIRING' => Accents.amber,
  'EXPIRED' => Accents.red,
  _ => Accents.blue,
};

String _trainingLabel(Tr tr, String? status) => switch (status) {
  'VALID' => tr('Completed'),
  'EXPIRING' => tr('Expiring'),
  'EXPIRED' => tr('Expired'),
  _ => tr('Pending'),
};

String _date(DateTime? d) => d == null ? '—' : '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}/${d.year}';

// ── People picker (reusable) ─────────────────────────────────────────────────

/// What [pickPeople] returns: employee ids, driver ids, and the login user ids
/// behind the chosen employees (trainers are notified by user id).
class PeopleSelection {
  const PeopleSelection({this.employeeIds = const [], this.driverIds = const [], this.userIds = const []});
  final List<String> employeeIds;
  final List<String> driverIds;
  final List<String> userIds;
  int get count => employeeIds.length + driverIds.length;
  bool get isEmpty => count == 0;
}

/// Searchable people sheet over /sheq/training-people. `single` returns as soon
/// as one person is tapped; `employeesOnly` hides drivers (e.g. trainers).
Future<PeopleSelection?> pickPeople(
  BuildContext context, {
  required TrainingPeople people,
  required String title,
  PeopleSelection initial = const PeopleSelection(),
  bool single = false,
  bool employeesOnly = false,
}) {
  return showModalBottomSheet<PeopleSelection>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (_) => FractionallySizedBox(
      heightFactor: .88,
      child: PeoplePickerSheet(people: people, title: title, initial: initial, single: single, employeesOnly: employeesOnly),
    ),
  );
}

class PeoplePickerSheet extends ConsumerStatefulWidget {
  const PeoplePickerSheet({super.key, required this.people, required this.title, this.initial = const PeopleSelection(), this.single = false, this.employeesOnly = false});
  final TrainingPeople people;
  final String title;
  final PeopleSelection initial;
  final bool single;
  final bool employeesOnly;

  @override
  ConsumerState<PeoplePickerSheet> createState() => _PeoplePickerSheetState();
}

class _PeoplePickerSheetState extends ConsumerState<PeoplePickerSheet> {
  late final Set<String> _employees = {...widget.initial.employeeIds};
  late final Set<String> _drivers = {...widget.initial.driverIds};
  bool _showDrivers = false;
  String _q = '';

  PeopleSelection _result() => PeopleSelection(
        employeeIds: _employees.toList(),
        driverIds: _drivers.toList(),
        userIds: widget.people.employees.where((e) => _employees.contains(e.str('id'))).map((e) => e.str('userId')).whereType<String>().toList(),
      );

  void _toggle(Json p, bool driver) {
    final id = p.str('id')!;
    final set = driver ? _drivers : _employees;
    if (widget.single) {
      _employees.clear();
      _drivers.clear();
      set.add(id);
      Navigator.of(context).pop(_result());
      return;
    }
    setState(() => set.contains(id) ? set.remove(id) : set.add(id));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final drivers = _showDrivers && !widget.employeesOnly;
    final q = _q.trim().toLowerCase();
    final source = drivers ? widget.people.drivers : widget.people.employees;
    final rows = source.where((p) => q.isEmpty || [p.str('name'), p.str('employeeNo'), p.str('truck')].whereType<String>().join(' ').toLowerCase().contains(q)).toList();
    final chosen = drivers ? _drivers : _employees;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(widget.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
        const SizedBox(height: 12),
        if (!widget.employeesOnly) ...[
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: false, icon: const Icon(Iconsax.people, size: 18), label: Text('${tr('Employees')} (${_employees.length})')),
              ButtonSegment(value: true, icon: const Icon(Iconsax.driving, size: 18), label: Text('${tr('Drivers')} (${_drivers.length})')),
            ],
            selected: {_showDrivers},
            onSelectionChanged: (v) => setState(() => _showDrivers = v.first),
          ),
          const SizedBox(height: 10),
        ],
        SearchField(hint: drivers ? tr('Search driver name or truck') : tr('Search name or employee ID'), onChanged: (v) => setState(() => _q = v)),
        const SizedBox(height: 8),
        Expanded(
          child: rows.isEmpty
              ? EmptyView(title: tr('No one matches'), icon: Iconsax.user_search)
              : ListView.builder(
                  itemCount: rows.length,
                  itemBuilder: (_, i) {
                    final p = rows[i];
                    final selected = chosen.contains(p.str('id'));
                    final sub = drivers ? p.str('truck') : p.str('employeeNo');
                    return ListTile(
                      contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                      leading: Icon(selected ? Iconsax.tick_square : (widget.single ? Iconsax.user : Iconsax.stop), color: selected ? scheme.primary : scheme.outline),
                      title: Text(p.str('name') ?? '—', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: sub == null || sub.isEmpty ? null : Text(sub),
                      onTap: () => _toggle(p, drivers),
                    );
                  },
                ),
        ),
        if (!widget.single)
          FilledButton(
            onPressed: () => Navigator.of(context).pop(_result()),
            child: Text('${tr('Done')} · ${_employees.length + _drivers.length} ${tr('selected')}'),
          ),
      ]),
    );
  }
}

/// A button that opens [pickPeople] and shows who is chosen.
class _PeopleField extends ConsumerWidget {
  const _PeopleField({required this.label, required this.icon, required this.selection, required this.onTap, this.names = const []});
  final String label;
  final IconData icon;
  final PeopleSelection selection;
  final VoidCallback onTap;
  final List<String> names;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: onTap,
      child: InputDecorator(
        decoration: InputDecoration(labelText: label, prefixIcon: Icon(icon, size: 20), suffixIcon: const Icon(Iconsax.arrow_down_1, size: 18)),
        child: Text(
          selection.isEmpty ? tr('Tap to choose') : names.isEmpty ? '${selection.count} ${tr('selected')}' : '${names.take(3).join(', ')}${names.length > 3 ? ' +${names.length - 3}' : ''}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }
}

List<String> _namesOf(TrainingPeople people, PeopleSelection s) => [
      ...people.employees.where((e) => s.employeeIds.contains(e.str('id'))).map((e) => e.str('name') ?? ''),
      ...people.drivers.where((d) => s.driverIds.contains(d.str('id'))).map((d) => d.str('name') ?? ''),
    ];

Future<DateTime?> _pickDate(BuildContext context, DateTime? initial) {
  final now = DateTime.now();
  return showDatePicker(context: context, initialDate: initial ?? now, firstDate: DateTime(now.year - 5), lastDate: DateTime(now.year + 5));
}

Future<DateTime?> _pickDateTime(BuildContext context, DateTime? initial) async {
  final day = await _pickDate(context, initial);
  if (day == null || !context.mounted) return null;
  final time = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(initial ?? DateTime(day.year, day.month, day.day, 9)));
  return DateTime(day.year, day.month, day.day, time?.hour ?? 9, time?.minute ?? 0);
}

class _DateField extends StatelessWidget {
  const _DateField({required this.label, required this.value, required this.onPick, this.withTime = false, this.onClear});
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime> onPick;
  final bool withTime;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) => InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () async {
          final picked = withTime ? await _pickDateTime(context, value) : await _pickDate(context, value);
          if (picked != null) onPick(picked);
        },
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: label,
            prefixIcon: Icon(withTime ? Iconsax.calendar_tick : Iconsax.calendar_1, size: 20),
            suffixIcon: value != null && onClear != null ? IconButton(icon: const Icon(Iconsax.close_circle, size: 18), onPressed: onClear) : null,
          ),
          child: Text(value == null ? '—' : withTime ? fmtDateTime(value) : _date(value)),
        ),
      );
}

// ── Entry screen ─────────────────────────────────────────────────────────────

/// SHEQ Assurance: competency & training, PPE stock & issue, emergency equipment.
class AssuranceScreen extends ConsumerStatefulWidget {
  const AssuranceScreen({super.key, this.initialTab = 0});

  /// 0 training, 1 PPE, 2 emergency equipment.
  final int initialTab;

  @override
  ConsumerState<AssuranceScreen> createState() => _AssuranceScreenState();
}

class _AssuranceScreenState extends ConsumerState<AssuranceScreen> with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 3, vsync: this, initialIndex: widget.initialTab.clamp(0, 2))..addListener(() => setState(() {}));

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final role = ref.watch(sessionProvider).role;
    final lead = _assuranceLeadRoles.contains(role);
    final matrix = ref.watch(trainingMatrixProvider).value ?? const <Json>[];
    final ppe = ref.watch(ppeStockProvider).value ?? const <Json>[];
    final equipment = ref.watch(emergencyEquipmentProvider).value ?? const <Json>[];
    final low = ppe.where((p) => p.flag('lowStock')).length;
    final expired = matrix.where((r) => r.str('currentStatus') == 'EXPIRED').length;
    final pending = matrix.where((r) => r.str('currentStatus') == 'PENDING').length;
    final attention = equipment.where(_equipmentNeedsAttention).length;

    Widget? fab;
    if (_tabs.index == 0 && assuranceViewRoles.contains(role)) {
      fab = FloatingActionButton.extended(heroTag: 'new-training', onPressed: () => _newTraining(context, role), icon: const Icon(Iconsax.add), label: Text(tr('New training')));
    } else if (_tabs.index == 1 && lead) {
      fab = FloatingActionButton.extended(heroTag: 'add-ppe', onPressed: () => showActionSheet<void>(context, title: tr('Add PPE stock'), builder: (_) => const _AddPpeStockSheet()), icon: const Icon(Iconsax.add), label: Text(tr('Add stock')));
    } else if (_tabs.index == 2 && lead) {
      fab = FloatingActionButton.extended(heroTag: 'add-equipment', onPressed: () => showActionSheet<void>(context, title: tr('Add emergency equipment'), builder: (_) => const _AddEquipmentSheet()), icon: const Icon(Iconsax.add), label: Text(tr('Add equipment')));
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Assurance')),
        actions: [IconButton(tooltip: tr('Refresh'), onPressed: () => _refreshAll(ref), icon: const Icon(Iconsax.refresh))],
        bottom: TabBar(controller: _tabs, tabs: [
          Tab(text: tr('Training')),
          Tab(text: tr('PPE')),
          Tab(text: tr('Emergency equipment')),
        ]),
      ),
      floatingActionButton: fab,
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: Row(children: [
            _MiniStat(label: tr('PPE low stock'), value: low, color: low > 0 ? Accents.amber : Accents.green, onTap: () => _tabs.animateTo(1)),
            _MiniStat(label: tr('Training expired'), value: expired, color: expired > 0 ? Accents.red : Accents.green, onTap: () => _tabs.animateTo(0)),
            _MiniStat(label: tr('Training pending'), value: pending, color: pending > 0 ? Accents.amber : Accents.green, onTap: () => _tabs.animateTo(0)),
            _MiniStat(label: tr('Equipment attention'), value: attention, color: attention > 0 ? Accents.red : Accents.green, onTap: () => _tabs.animateTo(2)),
          ]),
        ),
        Expanded(
          child: TabBarView(controller: _tabs, children: const [_TrainingTab(), _PpeTab(), _EquipmentTab()]),
        ),
      ]),
    );
  }

  Future<void> _newTraining(BuildContext context, String role) async {
    final tr = ref.read(trProvider);
    final choice = await showActionSheet<String>(context, title: tr('New training'), builder: (ctx) => Column(children: [
          ListTile(
            leading: const Icon(Iconsax.book_1, color: Accents.blue),
            title: Text(tr('Assign a catalogue course'), style: const TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(tr('Pick a course, the trainees and the session')),
            onTap: () => Navigator.of(ctx).pop('course'),
          ),
          if (_adHocTrainingRoles.contains(role))
            ListTile(
              leading: const Icon(Iconsax.teacher, color: Accents.violet),
              title: Text(tr('Ad hoc training'), style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(tr('Any training name, not in the catalogue')),
              onTap: () => Navigator.of(ctx).pop('adhoc'),
            ),
          if (_assuranceLeadRoles.contains(role))
            ListTile(
              leading: const Icon(Iconsax.add_square, color: Accents.teal),
              title: Text(tr('New catalogue course'), style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(tr('Add a course others can be assigned to')),
              onTap: () => Navigator.of(ctx).pop('newCourse'),
            ),
        ]));
    if (choice == null || !context.mounted) return;
    if (choice == 'newCourse') {
      await showActionSheet<void>(context, title: tr('New catalogue course'), builder: (_) => const _NewCourseSheet());
      return;
    }
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TrainingFormScreen(adHoc: choice == 'adhoc')));
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({required this.label, required this.value, required this.color, this.onTap});
  final String label;
  final int value;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 3),
          child: Material(
            color: color.withValues(alpha: .10),
            borderRadius: BorderRadius.circular(16),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
                child: Column(children: [
                  AnimatedCount(value, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 20, color: color)),
                  const SizedBox(height: 2),
                  Text(label, textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, height: 1.15)),
                ]),
              ),
            ),
          ),
        ),
      );
}

// ── Training tab ─────────────────────────────────────────────────────────────

class _TrainingTab extends ConsumerStatefulWidget {
  const _TrainingTab();

  @override
  ConsumerState<_TrainingTab> createState() => _TrainingTabState();
}

class _TrainingTabState extends ConsumerState<_TrainingTab> {
  String _filter = 'ALL';
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return AsyncBody<List<Json>>(
      value: ref.watch(trainingMatrixProvider),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(trainingMatrixProvider.future).then((_) {}),
      builder: (rows) {
        const filters = ['ALL', 'PENDING', 'EXPIRING', 'EXPIRED', 'VALID'];
        final counts = {for (final f in filters) f: f == 'ALL' ? rows.length : rows.where((r) => r.str('currentStatus') == f).length};
        final q = _q.trim().toLowerCase();
        final visible = rows
            .where((r) => _filter == 'ALL' || r.str('currentStatus') == _filter)
            .where((r) => q.isEmpty || [r.str('personName'), r.str('employeeNo'), r.str('trainingName'), r.str('trainerName'), r.str('sessionLocation')].whereType<String>().join(' ').toLowerCase().contains(q))
            .toList()
          // Upcoming sessions first, then the rest as the server ordered them.
          ..sort((a, b) {
            final sa = a.date('sessionAt'), sb = b.date('sessionAt');
            if (sa != null && sb != null) return sa.compareTo(sb);
            if (sa != null) return -1;
            if (sb != null) return 1;
            return 0;
          });
        return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          SearchField(hint: tr('Search person, training or trainer'), onChanged: (v) => setState(() => _q = v)),
          const SizedBox(height: 10),
          FilterPills<String>(
            options: filters,
            value: _filter,
            counts: counts,
            label: (f) => f == 'ALL' ? tr('All') : _trainingLabel(tr, f),
            onChanged: (f) => setState(() => _filter = f),
          ),
          const SizedBox(height: 12),
          if (visible.isEmpty) EmptyView(title: tr('No training assignments'), icon: Iconsax.teacher),
          for (var i = 0; i < visible.length && i < 400; i++)
            Padding(padding: const EdgeInsets.only(bottom: 8), child: _TrainingCard(row: visible[i]).animateIn(i < 12 ? i : 12)),
        ]);
      },
    );
  }
}

class _TrainingCard extends ConsumerWidget {
  const _TrainingCard({required this.row});
  final Json row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = row.str('currentStatus');
    final color = _trainingColor(status);
    final session = row.date('sessionAt');
    final upcoming = session != null && session.isAfter(DateTime.now()) && status == 'PENDING';
    return TileCard(
      icon: Iconsax.teacher,
      iconColor: color,
      title: row.str('personName') ?? '—',
      subtitle: [
        row.str('trainingName'),
        if (row.str('trainerName') != null) '${tr('Trainer')}: ${row.str('trainerName')}',
        if (row.date('completedAt') != null) '${tr('Completed')} ${_date(row.date('completedAt'))}',
        if (row.date('expiryDate') != null) '${tr('Expires')} ${_date(row.date('expiryDate'))}',
      ].whereType<String>().join('\n'),
      trailing: Tag(_trainingLabel(tr, status), color: color),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        if (session != null)
          Tag('${fmtDateTime(session, lang: tr.lang)}${row.str('sessionLocation') != null ? ' · ${row.str('sessionLocation')}' : ''}', color: upcoming ? Accents.violet : Accents.slate, icon: Iconsax.calendar_tick),
        if (row.str('score') != null || row.number('score') != null) Tag('${fmtNum(row.number('score'), decimals: 0)}%', color: Accents.teal, icon: Iconsax.chart_success),
        if (row.str('recognitionSentAt') != null) Tag(tr('Thanked'), color: Accents.green, icon: Iconsax.heart),
      ]),
      onTap: () => _trainingActions(context, ref, row),
    );
  }
}

Future<void> _trainingActions(BuildContext context, WidgetRef ref, Json row) async {
  final tr = ref.read(trProvider);
  if (!assuranceViewRoles.contains(ref.read(sessionProvider).role)) return;
  final canThank = row.str('currentStatus') == 'VALID' && row.str('recognitionSentAt') == null;
  final choice = await showActionSheet<String>(context, title: '${row.str('personName') ?? ''} · ${row.str('trainingName') ?? ''}', builder: (ctx) => Column(children: [
        ListTile(leading: const Icon(Iconsax.edit, color: Accents.blue), title: Text(tr('Record result')), subtitle: Text(tr('Completion, expiry, score, trainer, session')), onTap: () => Navigator.of(ctx).pop('record')),
        if (canThank) ListTile(leading: const Icon(Iconsax.heart, color: Accents.green), title: Text(tr('Thank attendee')), subtitle: Text(tr('Send a thank-you recognition')), onTap: () => Navigator.of(ctx).pop('thank')),
      ]));
  if (choice == null || !context.mounted) return;
  if (choice == 'record') {
    await showActionSheet<void>(context, title: tr('Record result'), builder: (_) => _TrainingRecordSheet(row: row));
  } else if (choice == 'thank') {
    try {
      await ref.read(apiProvider).post('/sheq/training-records/${row.str('id')}/recognize', {});
      ref.invalidate(trainingMatrixProvider);
      if (context.mounted) showMessage(context, tr('Thank-you recognition sent'));
    } catch (e) {
      if (context.mounted) showMessage(context, e.toString(), error: true);
    }
  }
}

/// PATCH /sheq/training-records/:id — result, validity, trainer and session.
class _TrainingRecordSheet extends ConsumerStatefulWidget {
  const _TrainingRecordSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_TrainingRecordSheet> createState() => _TrainingRecordSheetState();
}

class _TrainingRecordSheetState extends ConsumerState<_TrainingRecordSheet> {
  late DateTime? _completed = widget.row.date('completedAt');
  late DateTime? _expiry = widget.row.date('expiryDate');
  late DateTime? _session = widget.row.date('sessionAt');
  late final _score = TextEditingController(text: widget.row.number('score') == null ? '' : fmtNum(widget.row.number('score'), decimals: 0));
  late final _level = TextEditingController(text: widget.row.str('competencyLevel') ?? '');
  late final _trainer = TextEditingController(text: widget.row.str('trainerName') ?? '');
  late final _place = TextEditingController(text: widget.row.str('sessionLocation') ?? '');
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_score, _level, _trainer, _place]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/training-records/${widget.row.str('id')}', {
        'completedAt': _completed?.toUtc().toIso8601String(),
        'expiryDate': _expiry?.toUtc().toIso8601String(),
        'score': _score.text.trim().isEmpty ? null : num.tryParse(_score.text.trim()),
        'competencyLevel': _level.text.trim(),
        'trainerName': _trainer.text.trim(),
        'sessionAt': _session?.toUtc().toIso8601String(),
        'sessionLocation': _place.text.trim(),
      });
      ref.invalidate(trainingMatrixProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('Training record updated'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _DateField(label: tr('Completed on'), value: _completed, onPick: (d) => setState(() => _completed = d), onClear: () => setState(() => _completed = null)),
      const SizedBox(height: 12),
      _DateField(label: tr('Expiry date (blank = from course validity)'), value: _expiry, onPick: (d) => setState(() => _expiry = d), onClear: () => setState(() => _expiry = null)),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _score, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Score %')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _level, decoration: InputDecoration(labelText: tr('Competency level')))),
      ]),
      const SizedBox(height: 12),
      TextField(controller: _trainer, decoration: InputDecoration(labelText: tr('Speaker / trainer(s)'), prefixIcon: const Icon(Iconsax.teacher, size: 20))),
      const SizedBox(height: 12),
      _DateField(label: tr('Session date & time'), value: _session, withTime: true, onPick: (d) => setState(() => _session = d), onClear: () => setState(() => _session = null)),
      const SizedBox(height: 12),
      TextField(controller: _place, decoration: InputDecoration(labelText: tr('Session location'), prefixIcon: const Icon(Iconsax.location, size: 20))),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _save, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Save'))),
    ]);
  }
}

/// Create training: assign a catalogue course (POST /sheq/training-courses/:id/assign)
/// or an ad hoc training (POST /sheq/training/bulk). Trainees and trainers are
/// notified; with a session date they are reminded the day before.
class TrainingFormScreen extends ConsumerStatefulWidget {
  const TrainingFormScreen({super.key, this.adHoc = false, this.course});
  final bool adHoc;

  /// Pre-selected course when opened from the catalogue.
  final Json? course;

  @override
  ConsumerState<TrainingFormScreen> createState() => _TrainingFormScreenState();
}

class _TrainingFormScreenState extends ConsumerState<TrainingFormScreen> {
  late String? _courseId = widget.course?.str('id');
  final _name = TextEditingController();
  late final _externalTrainer = TextEditingController(text: widget.course?.str('provider') ?? '');
  final _place = TextEditingController();
  PeopleSelection _trainees = const PeopleSelection();
  PeopleSelection _trainers = const PeopleSelection();
  DateTime? _session;
  DateTime? _completed;
  DateTime? _expiry;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _externalTrainer, _place]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit(TrainingPeople people, List<Json> courses) async {
    final tr = ref.read(trProvider);
    if (!widget.adHoc && _courseId == null) return showMessage(context, tr('Choose a course'), error: true);
    if (widget.adHoc && _name.text.trim().isEmpty) return showMessage(context, tr('Enter the training name'), error: true);
    if (_trainees.isEmpty) return showMessage(context, tr('Choose at least one employee or driver'), error: true);
    final trainerName = [
      ...people.employees.where((e) => _trainers.employeeIds.contains(e.str('id'))).map((e) => e.str('name')),
      _externalTrainer.text.trim(),
    ].whereType<String>().where((s) => s.isNotEmpty).join(', ');
    final body = <String, dynamic>{
      'employeeIds': _trainees.employeeIds,
      'driverIds': _trainees.driverIds,
      'trainerUserIds': _trainers.userIds,
      'trainerName': trainerName,
      'sessionAt': _session?.toUtc().toIso8601String(),
      'sessionLocation': _place.text.trim().isEmpty ? null : _place.text.trim(),
      if (widget.adHoc) ...{
        'trainingName': _name.text.trim(),
        'completedAt': _completed?.toUtc().toIso8601String(),
        'expiryDate': _expiry?.toUtc().toIso8601String(),
        'status': _completed != null ? 'COMPLETED' : 'PENDING',
      },
    };
    setState(() => _busy = true);
    try {
      final api = ref.read(apiProvider);
      if (widget.adHoc) {
        await api.post('/sheq/training/bulk', body);
      } else {
        await api.post('/sheq/training-courses/$_courseId/assign', body);
      }
      ref.invalidate(trainingMatrixProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, '${tr('Training assigned to')} ${_trainees.count} · ${_session != null ? tr('everyone is reminded the day before') : tr('trainees and trainers notified')}');
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final peopleAsync = ref.watch(trainingPeopleProvider);
    final coursesAsync = widget.adHoc ? const AsyncValue<List<Json>>.data(<Json>[]) : ref.watch(trainingCoursesProvider);
    return Scaffold(
      appBar: AppBar(title: Text(widget.adHoc ? tr('Ad hoc training') : tr('Assign training'))),
      body: AsyncBody<TrainingPeople>(
        value: peopleAsync,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(trainingPeopleProvider.future).then((_) {}),
        builder: (people) {
          final courses = coursesAsync.value ?? const <Json>[];
          final course = courses.where((c) => c.str('id') == _courseId).firstOrNull;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            if (widget.adHoc)
              TextField(controller: _name, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Training name')} *', prefixIcon: const Icon(Iconsax.teacher, size: 20)))
            else
              SearchPickerField<String>(
                label: '${tr('Course')} *',
                icon: Iconsax.book_1,
                value: _courseId,
                options: [
                  for (final c in courses)
                    PickerOption(c.str('id')!, '${c.str('courseCode') ?? ''} · ${c.str('name') ?? ''}',
                        subtitle: [
                          c.number('validityMonths') != null ? '${fmtNum(c.number('validityMonths'), decimals: 0)} ${tr('months validity')}' : tr('No expiry'),
                          if (c.flag('mandatoryForDrivers')) tr('Mandatory for drivers'),
                          if (c.str('provider') != null) c.str('provider')!,
                        ].join(' · '),
                        keywords: c.str('category') ?? ''),
                ],
                onChanged: (v) => setState(() {
                  _courseId = v;
                  final picked = courses.where((c) => c.str('id') == v).firstOrNull;
                  if (_externalTrainer.text.trim().isEmpty && picked?.str('provider') != null) _externalTrainer.text = picked!.str('provider')!;
                }),
              ),
            if (course != null && course.str('description') != null)
              Padding(padding: const EdgeInsets.only(top: 6, left: 4), child: Text(course.str('description')!, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 12.5))),
            SectionHeader(tr('Who')),
            _PeopleField(
              label: '${tr('Trainees')} *',
              icon: Iconsax.people,
              selection: _trainees,
              names: _namesOf(people, _trainees),
              onTap: () async {
                final picked = await pickPeople(context, people: people, title: tr('Choose trainees'), initial: _trainees);
                if (picked != null) setState(() => _trainees = picked);
              },
            ),
            const SizedBox(height: 12),
            _PeopleField(
              label: tr('Employee trainer(s)'),
              icon: Iconsax.teacher,
              selection: _trainers,
              names: _namesOf(people, _trainers),
              onTap: () async {
                final picked = await pickPeople(context, people: people, title: tr('Choose trainers'), initial: _trainers, employeesOnly: true);
                if (picked != null) setState(() => _trainers = picked);
              },
            ),
            const SizedBox(height: 12),
            TextField(controller: _externalTrainer, decoration: InputDecoration(labelText: tr('External trainer(s) / provider (optional)'), prefixIcon: const Icon(Iconsax.building, size: 20))),
            SectionHeader(tr('Session')),
            _DateField(label: tr('Session date & time (optional)'), value: _session, withTime: true, onPick: (d) => setState(() => _session = d), onClear: () => setState(() => _session = null)),
            const SizedBox(height: 12),
            TextField(controller: _place, decoration: InputDecoration(labelText: tr('Session location (optional)'), prefixIcon: const Icon(Iconsax.location, size: 20))),
            Padding(
              padding: const EdgeInsets.only(top: 6, left: 4),
              child: Text(tr('Trainees and trainers are notified now; with a session date they are reminded the day before.'),
                  style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ),
            if (widget.adHoc) ...[
              SectionHeader(tr('Already done? (optional)')),
              _DateField(label: tr('Completed on'), value: _completed, onPick: (d) => setState(() => _completed = d), onClear: () => setState(() => _completed = null)),
              const SizedBox(height: 12),
              _DateField(label: tr('Expiry date'), value: _expiry, onPick: (d) => setState(() => _expiry = d), onClear: () => setState(() => _expiry = null)),
            ],
            const SizedBox(height: 20),
            if (_busy)
              const Center(child: CircularProgressIndicator())
            else
              FilledButton.icon(
                onPressed: () => _submit(people, courses),
                icon: const Icon(Iconsax.send_2),
                label: Text('${tr('Assign training')}${_trainees.isEmpty ? '' : ' · ${_trainees.count}'}'),
              ),
          ]);
        },
      ),
    );
  }
}

/// POST /sheq/training-courses (SHEQ lead).
class _NewCourseSheet extends ConsumerStatefulWidget {
  const _NewCourseSheet();

  @override
  ConsumerState<_NewCourseSheet> createState() => _NewCourseSheetState();
}

class _NewCourseSheetState extends ConsumerState<_NewCourseSheet> {
  final _name = TextEditingController();
  final _code = TextEditingController();
  final _category = TextEditingController(text: 'SAFETY');
  final _validity = TextEditingController(text: '12');
  final _pass = TextEditingController();
  final _provider = TextEditingController();
  bool _driversMandatory = false;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _code, _category, _validity, _pass, _provider]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_name.text.trim().isEmpty) return showMessage(context, tr('Enter the course name'), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/training-courses', {
        'name': _name.text.trim(),
        if (_code.text.trim().isNotEmpty) 'courseCode': _code.text.trim(),
        if (_category.text.trim().isNotEmpty) 'category': _category.text.trim(),
        if (_validity.text.trim().isNotEmpty) 'validityMonths': num.tryParse(_validity.text.trim()),
        if (_pass.text.trim().isNotEmpty) 'passMark': num.tryParse(_pass.text.trim()),
        if (_provider.text.trim().isNotEmpty) 'provider': _provider.text.trim(),
        'mandatoryForDrivers': _driversMandatory,
      });
      ref.invalidate(trainingCoursesProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('Course added'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(controller: _name, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Course name')} *')),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _code, decoration: InputDecoration(labelText: tr('Course code (optional)')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _category, decoration: InputDecoration(labelText: tr('Category')))),
      ]),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _validity, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Validity months')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _pass, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Pass mark %')))),
      ]),
      const SizedBox(height: 12),
      TextField(controller: _provider, decoration: InputDecoration(labelText: tr('Provider / trainer(s)'))),
      SwitchListTile(contentPadding: EdgeInsets.zero, value: _driversMandatory, onChanged: (v) => setState(() => _driversMandatory = v), title: Text(tr('Mandatory for drivers'))),
      const SizedBox(height: 8),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _save, icon: const Icon(Iconsax.add), label: Text(tr('Add course'))),
    ]);
  }
}

// ── PPE tab ──────────────────────────────────────────────────────────────────

class _PpeTab extends ConsumerWidget {
  const _PpeTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final canIssue = assuranceViewRoles.contains(ref.watch(sessionProvider).role);
    final issues = ref.watch(ppeIssuesProvider).value ?? const <Json>[];
    return AsyncBody<List<Json>>(
      value: ref.watch(ppeStockProvider),
      skeletonHeader: false,
      onRefresh: () async {
        ref.invalidate(ppeIssuesProvider);
        await ref.refresh(ppeStockProvider.future).then((_) {});
      },
      builder: (stock) {
        final sorted = [...stock]..sort((a, b) => (b.flag('lowStock') ? 1 : 0) - (a.flag('lowStock') ? 1 : 0));
        var i = 0;
        return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          SectionHeader(tr('PPE stock'), count: stock.length),
          if (stock.isEmpty) EmptyView(title: tr('No PPE stock configured'), icon: Iconsax.box),
          for (final s in sorted)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.box,
                iconColor: s.flag('lowStock') ? Accents.amber : Accents.green,
                title: s.str('itemName') ?? s.str('itemCode') ?? '—',
                subtitle: [
                  '${s.str('itemCode') ?? ''} · ${tr.code(s.str('ppeType'))}${s.str('sizeCode') != null ? ' · ${s.str('sizeCode')}' : ''}',
                  '${fmtNum(s.number('quantityOnHand'), decimals: 0)} ${s.str('unitOfIssue') ?? ''} ${tr('on hand')} · ${tr('reorder at')} ${fmtNum(s.number('reorderLevel'), decimals: 0)}',
                  if (s.str('storageLocation') != null) s.str('storageLocation')!,
                ].join('\n'),
                trailing: canIssue && (s.number('quantityOnHand') ?? 0) > 0
                    ? FilledButton.tonal(onPressed: () => showActionSheet<void>(context, title: '${tr('Issue PPE')} · ${s.str('itemName') ?? ''}', builder: (_) => _IssuePpeSheet(stock: s)), child: Text(tr('Issue')))
                    : Tag(s.flag('lowStock') ? tr('Reorder') : tr('Available'), color: s.flag('lowStock') ? Accents.amber : Accents.green),
                footer: s.flag('lowStock') ? Tag(tr('Low stock — reorder'), color: Accents.amber, icon: Iconsax.warning_2) : null,
              ).animateIn(i++),
            ),
          SectionHeader(tr('PPE issue history'), count: issues.length),
          if (issues.isEmpty) EmptyView(title: tr('No PPE issues recorded'), icon: Iconsax.receipt_item),
          for (final r in issues.take(60))
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TileCard(
                icon: Iconsax.user_tick,
                iconColor: Accents.blue,
                title: r.str('personName') ?? '—',
                subtitle: [
                  '${tr.code(r.str('ppeType'))} × ${fmtNum(r.number('quantity'), decimals: 0)}${r.str('size') != null ? ' · ${r.str('size')}' : ''}',
                  '${tr('Issued')} ${_date(r.date('issuedAt'))}${r.date('replacementDue') != null ? ' · ${tr('replace by')} ${_date(r.date('replacementDue'))}' : ''}',
                  if (r.str('issuedFor') != null) r.str('issuedFor')!,
                ].join('\n'),
              ),
            ),
        ]);
      },
    );
  }
}

/// POST /sheq/ppe-stock/:id/issue — exactly one employee or driver.
class _IssuePpeSheet extends ConsumerStatefulWidget {
  const _IssuePpeSheet({required this.stock});
  final Json stock;

  @override
  ConsumerState<_IssuePpeSheet> createState() => _IssuePpeSheetState();
}

class _IssuePpeSheetState extends ConsumerState<_IssuePpeSheet> {
  final _qty = TextEditingController(text: '1');
  final _reason = TextEditingController();
  PeopleSelection _person = const PeopleSelection();
  bool _busy = false;

  @override
  void dispose() {
    _qty.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _issue() async {
    final tr = ref.read(trProvider);
    if (_person.isEmpty) return showMessage(context, tr('Select an employee or driver'), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/ppe-stock/${widget.stock.str('id')}/issue', {
        'quantity': int.tryParse(_qty.text.trim()) ?? 1,
        if (_person.employeeIds.isNotEmpty) 'employeeId': _person.employeeIds.first,
        if (_person.driverIds.isNotEmpty) 'driverId': _person.driverIds.first,
        if (_reason.text.trim().isNotEmpty) 'issuedFor': _reason.text.trim(),
      });
      ref.invalidate(ppeStockProvider);
      ref.invalidate(ppeIssuesProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('PPE issued and stock updated'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final people = ref.watch(trainingPeopleProvider).value;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(tone: AlertTone.info, icon: Iconsax.box, message: '${tr('Available')}: ${fmtNum(widget.stock.number('quantityOnHand'), decimals: 0)} ${widget.stock.str('unitOfIssue') ?? ''}'),
      const SizedBox(height: 12),
      TextField(controller: _qty, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Quantity'))),
      const SizedBox(height: 12),
      if (people == null)
        const Center(child: Padding(padding: EdgeInsets.all(8), child: CircularProgressIndicator()))
      else
        _PeopleField(
          label: '${tr('Issue to')} *',
          icon: Iconsax.user,
          selection: _person,
          names: _namesOf(people, _person),
          onTap: () async {
            final picked = await pickPeople(context, people: people, title: tr('Issue to'), single: true);
            if (picked != null) setState(() => _person = picked);
          },
        ),
      const SizedBox(height: 12),
      TextField(controller: _reason, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Issued for / reason'))),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _issue, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Issue PPE'))),
    ]);
  }
}

/// POST /sheq/ppe-stock (SHEQ lead).
class _AddPpeStockSheet extends ConsumerStatefulWidget {
  const _AddPpeStockSheet();

  @override
  ConsumerState<_AddPpeStockSheet> createState() => _AddPpeStockSheetState();
}

class _AddPpeStockSheetState extends ConsumerState<_AddPpeStockSheet> {
  String _type = 'HELMET';
  final _name = TextEditingController();
  final _code = TextEditingController();
  final _qty = TextEditingController(text: '0');
  final _reorder = TextEditingController(text: '5');
  final _size = TextEditingController();
  final _store = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_name, _code, _qty, _reorder, _size, _store]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_name.text.trim().isEmpty) return showMessage(context, tr('Enter the item name'), error: true);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/ppe-stock', {
        'ppeType': _type,
        'itemName': _name.text.trim(),
        if (_code.text.trim().isNotEmpty) 'itemCode': _code.text.trim(),
        'quantityOnHand': int.tryParse(_qty.text.trim()) ?? 0,
        'reorderLevel': int.tryParse(_reorder.text.trim()) ?? 0,
        if (_size.text.trim().isNotEmpty) 'sizeCode': _size.text.trim(),
        if (_store.text.trim().isNotEmpty) 'storageLocation': _store.text.trim(),
      });
      ref.invalidate(ppeStockProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('Saved'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      DropdownButtonFormField<String>(
        initialValue: _type,
        decoration: InputDecoration(labelText: tr('PPE type')),
        items: [for (final t in _ppeTypes) DropdownMenuItem(value: t, child: Text(tr.code(t)))],
        onChanged: (v) => setState(() => _type = v ?? _type),
      ),
      const SizedBox(height: 12),
      TextField(controller: _name, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: '${tr('Item name')} *')),
      const SizedBox(height: 12),
      TextField(controller: _code, decoration: InputDecoration(labelText: tr('Item code (optional)'))),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _qty, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Quantity on hand')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _reorder, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: tr('Reorder level')))),
      ]),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _size, decoration: InputDecoration(labelText: tr('Size')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _store, decoration: InputDecoration(labelText: tr('Storage location')))),
      ]),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _save, icon: const Icon(Iconsax.add), label: Text(tr('Add stock'))),
    ]);
  }
}

// ── Emergency equipment tab ──────────────────────────────────────────────────

class _EquipmentTab extends ConsumerWidget {
  const _EquipmentTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final canInspect = assuranceViewRoles.contains(ref.watch(sessionProvider).role);
    return AsyncBody<List<Json>>(
      value: ref.watch(emergencyEquipmentProvider),
      skeletonHeader: false,
      onRefresh: () => ref.refresh(emergencyEquipmentProvider.future).then((_) {}),
      builder: (rows) {
        final sorted = [...rows]..sort((a, b) => (_equipmentNeedsAttention(b) ? 1 : 0) - (_equipmentNeedsAttention(a) ? 1 : 0));
        return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
          SectionHeader(tr('Emergency equipment'), count: rows.length),
          if (rows.isEmpty) EmptyView(title: tr('No emergency equipment registered'), icon: Iconsax.danger),
          for (var i = 0; i < sorted.length; i++)
            Builder(builder: (context) {
              final e = sorted[i];
              final overdue = e.flag('overdue');
              final bad = _equipmentNeedsAttention(e);
              final color = !bad ? Accents.green : (overdue || e.str('status') != 'SERVICEABLE') ? Accents.red : Accents.amber;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TileCard(
                  icon: Iconsax.shield_tick,
                  iconColor: color,
                  title: '${e.str('equipmentNumber') ?? ''} · ${tr.code(e.str('type'))}',
                  subtitle: [
                    if (e.str('description') != null) e.str('description')!,
                    [e.str('location'), if (e.str('serialNumber') != null) 'S/N ${e.str('serialNumber')}'].whereType<String>().join(' · '),
                    '${tr('Last inspected')} ${_date(e.date('lastInspectedAt'))} · ${tr('next')} ${_date(e.date('nextInspectionAt'))}',
                  ].where((s) => s.isNotEmpty).join('\n'),
                  trailing: canInspect
                      ? FilledButton.tonal(onPressed: () => showActionSheet<void>(context, title: '${tr('Inspect')} · ${e.str('equipmentNumber') ?? ''}', builder: (_) => _InspectSheet(row: e)), child: Text(tr('Inspect')))
                      : null,
                  footer: Tag(overdue ? tr('Inspection overdue') : tr.code(e.str('status')), color: color, icon: overdue ? Iconsax.timer_1 : null),
                ).animateIn(i < 12 ? i : 12),
              );
            }),
        ]);
      },
    );
  }
}

/// PATCH /sheq/emergency-equipment/:id/inspect {status, nextInspectionAt, inspectionNotes}.
class _InspectSheet extends ConsumerStatefulWidget {
  const _InspectSheet({required this.row});
  final Json row;

  @override
  ConsumerState<_InspectSheet> createState() => _InspectSheetState();
}

class _InspectSheetState extends ConsumerState<_InspectSheet> {
  String _status = 'SERVICEABLE';
  DateTime _next = DateTime.now().add(const Duration(days: 30));
  final _notes = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).patch('/sheq/emergency-equipment/${widget.row.str('id')}/inspect', {
        'status': _status,
        'nextInspectionAt': _next.toUtc().toIso8601String(),
        if (_notes.text.trim().isNotEmpty) 'inspectionNotes': _notes.text.trim(),
      });
      ref.invalidate(emergencyEquipmentProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('Inspection recorded'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(tr('Condition found'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final s in _equipmentStatuses)
          ChoiceChip(label: Text(tr.code(s)), selected: _status == s, onSelected: (_) => setState(() => _status = s)),
      ]),
      const SizedBox(height: 12),
      _DateField(label: tr('Next inspection'), value: _next, onPick: (d) => setState(() => _next = d)),
      const SizedBox(height: 12),
      TextField(controller: _notes, maxLines: 3, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Notes'))),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _save, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Record inspection'))),
    ]);
  }
}

/// POST /sheq/emergency-equipment (SHEQ lead).
class _AddEquipmentSheet extends ConsumerStatefulWidget {
  const _AddEquipmentSheet();

  @override
  ConsumerState<_AddEquipmentSheet> createState() => _AddEquipmentSheetState();
}

class _AddEquipmentSheetState extends ConsumerState<_AddEquipmentSheet> {
  String _type = 'FIRE_EXTINGUISHER';
  final _number = TextEditingController();
  final _description = TextEditingController();
  final _location = TextEditingController();
  final _serial = TextEditingController();
  DateTime? _next;
  DateTime? _expiry;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_number, _description, _location, _serial]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/sheq/emergency-equipment', {
        'type': _type,
        'status': 'SERVICEABLE',
        if (_number.text.trim().isNotEmpty) 'equipmentNumber': _number.text.trim(),
        if (_description.text.trim().isNotEmpty) 'description': _description.text.trim(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        if (_serial.text.trim().isNotEmpty) 'serialNumber': _serial.text.trim(),
        'nextInspectionAt': _next?.toUtc().toIso8601String(),
        'expiryDate': _expiry?.toUtc().toIso8601String(),
      });
      ref.invalidate(emergencyEquipmentProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, tr('Saved'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      DropdownButtonFormField<String>(
        initialValue: _type,
        decoration: InputDecoration(labelText: tr('Equipment type')),
        items: [for (final t in _equipmentTypes) DropdownMenuItem(value: t, child: Text(tr.code(t)))],
        onChanged: (v) => setState(() => _type = v ?? _type),
      ),
      const SizedBox(height: 12),
      TextField(controller: _number, decoration: InputDecoration(labelText: tr('Equipment number (optional)'))),
      const SizedBox(height: 12),
      TextField(controller: _description, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: tr('Description'))),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _location, decoration: InputDecoration(labelText: tr('Location')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _serial, decoration: InputDecoration(labelText: tr('Serial number')))),
      ]),
      const SizedBox(height: 12),
      _DateField(label: tr('Next inspection'), value: _next, onPick: (d) => setState(() => _next = d), onClear: () => setState(() => _next = null)),
      const SizedBox(height: 12),
      _DateField(label: tr('Expiry date'), value: _expiry, onPick: (d) => setState(() => _expiry = d), onClear: () => setState(() => _expiry = null)),
      const SizedBox(height: 16),
      if (_busy) const Center(child: CircularProgressIndicator()) else FilledButton.icon(onPressed: _save, icon: const Icon(Iconsax.add), label: Text(tr('Add equipment'))),
    ]);
  }
}
