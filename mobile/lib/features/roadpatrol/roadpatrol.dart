import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/location.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/ui.dart';
import '../common/sync_status.dart';

// ── Data ────────────────────────────────────────────────────────────────────

const patrolDashboardResource = Resource('/fleet/roadpatrol/dashboard', freshOnRefresh: false);
final patrolDashboardProvider = FutureProvider.autoDispose<Json>((ref) async => asJson(await loadResource(ref, patrolDashboardResource)));

final _assistanceProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/roadpatrol/assistance', query: {'open': 1}));
});
final _emergenciesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/roadpatrol/emergencies'));
});
final _followUpsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/roadpatrol/inspections', query: {'followUp': 1}));
});
final _patrolTrucksProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, q) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/roadpatrol/trucks', query: {if (q.isNotEmpty) 'q': q}, timeout: const Duration(seconds: 60)));
});
final _patrolTruckProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async => asJson(await ref.watch(apiProvider).get('/fleet/roadpatrol/trucks/$id')));

final patrolCasesCountProvider = Provider.autoDispose<int>((ref) =>
    (ref.watch(_assistanceProvider).value?.where((c) => c.str('status') == 'REQUESTED').length ?? 0) + (ref.watch(_emergenciesProvider).value?.where((e) => e.str('status') == 'NEW').length ?? 0));

/// Assistance case flow (RoadPatrolAssistanceCase.status). First entry is the usual next step.
const assistanceNext = <String, List<String>>{
  'REQUESTED': ['ACKNOWLEDGED', 'CANCELLED'],
  'ACKNOWLEDGED': ['EN_ROUTE', 'ON_SCENE', 'WAITING_SUPPORT'],
  'EN_ROUTE': ['ON_SCENE'],
  'ON_SCENE': ['IN_PROGRESS', 'RESOLVED', 'WAITING_SUPPORT'],
  'IN_PROGRESS': ['RESOLVED', 'WAITING_SUPPORT'],
  'WAITING_SUPPORT': ['IN_PROGRESS', 'RESOLVED'],
  'RESOLVED': ['CLOSED'],
};

void _openMap(Object? lat, Object? lng) {
  if (lat == null || lng == null) return;
  launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=$lat,$lng'), mode: LaunchMode.externalApplication);
}

void _call(String? phone) {
  if (phone == null || phone.isEmpty) return;
  launchUrl(Uri(scheme: 'tel', path: phone));
}

// ── Home ────────────────────────────────────────────────────────────────────

class PatrolHomeTab extends ConsumerWidget {
  const PatrolHomeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Road Patrol')), actions: const [AlertsBell()]),
      body: AsyncBody<Json>(
        value: ref.watch(patrolDashboardProvider),
        resource: patrolDashboardResource,
        provider: patrolDashboardProvider,
        onRefresh: () => ref.refresh(patrolDashboardProvider.future).then((_) {}),
        builder: (d) {
          final s = d.obj('summary') ?? const {};
          final shift = d.obj('shift');
          void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            _ShiftCard(shift: shift, assignments: d.list('assignments')),
            if (d.obj('meta')?.str('message') != null) ...[const SizedBox(height: 10), AlertStrip(message: d.obj('meta')!.str('message')!)],
            const SizedBox(height: 14),
            KpiGrid(children: [
              KpiTile(label: tr('On the road'), value: s.number('companyOnRoad'), icon: Iconsax.truck_fast, color: Accents.blue, caption: s.number('inMyArea') == null ? null : '${s.number('inMyArea')!.round()} ${tr('in my area')}', onTap: () => open(const PatrolTrucksTab())),
              KpiTile(label: tr('Need attention'), value: s.number('needsAttention'), icon: Iconsax.danger, color: Accents.amber, onTap: () => showActionSheet<void>(context, title: tr('Priority trucks'), builder: (_) => Column(children: [
                if (d.list('priority').isEmpty) EmptyView(title: tr('All clear'), icon: Iconsax.tick_circle),
                for (final truck in d.list('priority')) Padding(padding: const EdgeInsets.only(bottom: 8), child: PatrolTruckCard(truck: truck)),
              ]))),
              KpiTile(label: tr('Emergencies'), value: s.number('emergencies'), icon: Iconsax.call_calling, color: Accents.red, onTap: () => open(const PatrolCasesTab(section: PatrolCaseSection.emergencies))),
              KpiTile(label: tr('Open assistance'), value: s.number('assistanceOpen'), icon: Iconsax.support, color: Accents.violet, onTap: () => open(const PatrolCasesTab(section: PatrolCaseSection.assistance))),
              KpiTile(label: tr('Inspections today'), value: s.number('inspectionsToday'), icon: Iconsax.clipboard_tick, color: Accents.teal),
              KpiTile(label: tr('Follow-ups'), value: s.number('followUps'), icon: Iconsax.repeat_circle, color: Accents.slate, onTap: () => open(const PatrolCasesTab(section: PatrolCaseSection.followUps))),
            ]),
            if (d.list('emergencies').isNotEmpty) ...[
              SectionHeader(tr('Emergencies'), count: d.list('emergencies').length),
              for (final e in d.list('emergencies')) Padding(padding: const EdgeInsets.only(bottom: 10), child: _EmergencyCard(e: e).animateIn(i++)),
            ],
            if (d.list('priority').isNotEmpty) ...[
              SectionHeader(tr('Priority trucks'), count: d.list('priority').length),
              for (final t in d.list('priority')) Padding(padding: const EdgeInsets.only(bottom: 10), child: PatrolTruckCard(truck: t).animateIn(i++)),
            ],
            if (d.list('assistance').isNotEmpty) ...[
              SectionHeader(tr('Assistance'), count: d.list('assistance').length),
              for (final c in d.list('assistance')) Padding(padding: const EdgeInsets.only(bottom: 10), child: AssistanceCard(c: c).animateIn(i++)),
            ],
          ]);
        },
      ),
    );
  }
}

class _ShiftCard extends ConsumerStatefulWidget {
  const _ShiftCard({required this.shift, required this.assignments});
  final Json? shift;
  final List<Json> assignments;

  @override
  ConsumerState<_ShiftCard> createState() => _ShiftCardState();
}

class _ShiftCardState extends ConsumerState<_ShiftCard> {
  bool _busy = false;

  Future<void> _toggle() async {
    final tr = ref.read(trProvider);
    final on = widget.shift != null;
    String? assignmentId;
    if (!on && widget.assignments.length > 1) {
      assignmentId = await showModalBottomSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            for (final a in widget.assignments)
              ListTile(
                leading: const Icon(Iconsax.routing),
                title: Text(a.str('title') ?? ''),
                subtitle: Text([a.obj('route')?.str('name'), a.str('region'), a.str('corridorStart'), a.str('corridorEnd')].whereType<String>().join(' · ')),
                onTap: () => Navigator.pop(ctx, a.str('id')),
              ),
          ]),
        ),
      );
      if (assignmentId == null) return;
    } else if (!on && widget.assignments.length == 1) {
      assignmentId = widget.assignments.first.str('id');
    }
    setState(() => _busy = true);
    try {
      final gps = await gpsPayload();
      await ref.read(apiProvider).post(on ? '/fleet/roadpatrol/shift/end' : '/fleet/roadpatrol/shift/start', {...gps, 'assignmentId': ?assignmentId});
      HapticFeedback.mediumImpact();
      unawaited(reloadAfterChange(ref, patrolDashboardResource, patrolDashboardProvider));
      if (mounted) showMessage(context, on ? tr('Shift ended') : tr('Shift started — you are on duty'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final shift = widget.shift;
    final on = shift != null;
    return HeroHeader(
      subtitle: '${greeting(tr)} · ${tr('Road Patrol')}',
      title: on ? tr('On duty') : tr('Off duty'),
      trailing: Container(
        width: 14,
        height: 14,
        decoration: BoxDecoration(shape: BoxShape.circle, color: on ? Colors.greenAccent : Colors.white38),
      ).animate(onPlay: (c) => on ? c.repeat(reverse: true) : null).scaleXY(begin: 1, end: on ? 1.5 : 1, duration: 900.ms),
      bottom: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (on)
          Wrap(spacing: 8, runSpacing: 8, children: [
            HeroStat(icon: Iconsax.clock, text: '${tr('since')} ${fmtDateTime(shift.date('startedAt') ?? shift.date('createdAt'), lang: tr.lang)}'),
            HeroStat(icon: Iconsax.clipboard_tick, text: '${shift.obj('metrics')?.number('inspections')?.round() ?? 0} ${tr('inspections')}'),
            HeroStat(icon: Iconsax.support, text: '${shift.obj('metrics')?.number('assistance')?.round() ?? 0} ${tr('assists')}'),
          ]),
        const SizedBox(height: 12),
        FilledButton.icon(
          style: FilledButton.styleFrom(backgroundColor: on ? Colors.white : Colors.greenAccent.shade700, foregroundColor: on ? Accents.red : Colors.white),
          onPressed: _busy ? null : _toggle,
          icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(on ? Iconsax.stop_circle : Iconsax.play_circle),
          label: Text(on ? tr('End shift') : tr('Start shift')),
        ),
      ]),
    );
  }
}

// ── Trucks ──────────────────────────────────────────────────────────────────

class PatrolTrucksTab extends ConsumerStatefulWidget {
  const PatrolTrucksTab({super.key});

  @override
  ConsumerState<PatrolTrucksTab> createState() => _PatrolTrucksTabState();
}

class _PatrolTrucksTabState extends ConsumerState<PatrolTrucksTab> {
  String _q = '';
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Trucks'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: SearchField(
            hint: tr('Truck, trailer, driver, trip, client…'),
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 450), () => setState(() => _q = v.trim()));
            },
          ),
        ),
        Expanded(
          child: AsyncBody<List<Json>>(
            value: ref.watch(_patrolTrucksProvider(_q)),
            skeletonHeader: false,
            onRefresh: () => ref.refresh(_patrolTrucksProvider(_q).future).then((_) {}),
            builder: (rows) => ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
              if (rows.isEmpty) EmptyView(title: tr('No trucks match'), icon: Iconsax.truck),
              for (var i = 0; i < rows.length; i++) Padding(padding: const EdgeInsets.only(bottom: 10), child: PatrolTruckCard(truck: rows[i]).animateIn(i % 12)),
            ]),
          ),
        ),
      ]),
    );
  }
}

class PatrolTruckCard extends ConsumerWidget {
  const PatrolTruckCard({super.key, required this.truck});
  final Json truck;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final trip = truck.obj('trip');
    final holds = truck.list('holds');
    final loc = truck.obj('lastLocation');
    return TileCard(
      icon: Iconsax.truck,
      iconColor: holds.isNotEmpty ? Accents.red : Accents.blue,
      title: '${truck.str('registrationNumber') ?? ''}${truck.obj('trailer') != null ? ' · ${truck.obj('trailer')!.str('registrationNumber')}' : ''}',
      subtitle: [
        truck.obj('driver')?.str('name'),
        if (trip != null) '${trip.str('number') ?? ''} → ${trip.str('destination') ?? ''}',
      ].whereType<String>().join(' · '),
      trailing: StatusChip(trip?.str('status') ?? truck.str('operationalState')),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PatrolTruckScreen(vehicleId: truck.str('id')!, title: truck.str('registrationNumber') ?? ''))),
      footer: (holds.isNotEmpty || loc != null || (truck.number('openAssistance') ?? 0) > 0)
          ? Wrap(spacing: 6, runSpacing: 6, children: [
              for (final h in holds.take(2)) Tag(tr.code(h.str('type')), color: Accents.red, icon: Iconsax.lock),
              if ((truck.number('openAssistance') ?? 0) > 0) Tag('${truck.number('openAssistance')!.round()} ${tr('open assistance')}', color: Accents.violet, icon: Iconsax.support),
              if (loc != null) Tag(fmtAgo(loc.date('at')), color: Accents.slate, icon: Iconsax.location),
            ])
          : null,
    );
  }
}

class PatrolTruckScreen extends ConsumerWidget {
  const PatrolTruckScreen({super.key, required this.vehicleId, required this.title});
  final String vehicleId;
  final String title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: AsyncBody<Json>(
        value: ref.watch(_patrolTruckProvider(vehicleId)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_patrolTruckProvider(vehicleId).future).then((_) {}),
        builder: (d) {
          final driver = d.obj('driver');
          final trip = d.obj('trip');
          final loc = d.obj('lastLocation');
          final docs = d.list('documents');
          final readiness = d.obj('readiness');
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
            Row(children: [
              Expanded(
                child: FilledButton.icon(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => InspectionScreen(vehicleId: vehicleId, truck: title, hasTrailer: d.obj('trailer') != null))),
                  icon: const Icon(Iconsax.clipboard_tick),
                  label: Text(tr('Inspect')),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => openAssistance(context, ref, vehicleId: vehicleId, truck: title),
                  icon: const Icon(Iconsax.support),
                  label: Text(tr('Assist')),
                ),
              ),
            ]).animateIn(i++),
            const SizedBox(height: 12),
            if (readiness != null)
              AlertStrip(
                tone: readiness['eligible'] == false ? AlertTone.error : (readiness.str('status') == 'WARNING' ? AlertTone.warning : AlertTone.success),
                message: '${tr('Readiness')} ${readiness.number('score')?.round() ?? '—'} · ${tr.code(readiness.str('status'))}',
              ).animateIn(i++),
            if (driver != null) ...[
              const SizedBox(height: 10),
              TileCard(
                icon: Iconsax.user,
                title: driver.str('name') ?? '',
                subtitle: [driver.str('licenceNumber'), if (driver.date('licenceExpiry') != null) '${tr('Licence')} ${fmtDateTime(driver.date('licenceExpiry'), lang: tr.lang).split(',').first}'].whereType<String>().join(' · '),
                trailing: IconButton.filled(onPressed: () => _call(driver.str('phone')), style: IconButton.styleFrom(backgroundColor: Accents.green, foregroundColor: Colors.white), icon: const Icon(Iconsax.call, size: 20)),
              ).animateIn(i++),
            ],
            if (d.obj('coordinator') != null) ...[
              const SizedBox(height: 10),
              TileCard(
                icon: Iconsax.headphone,
                iconColor: Accents.teal,
                title: d.obj('coordinator')!.str('name') ?? '',
                subtitle: tr('Coordinator'),
                trailing: IconButton.filledTonal(onPressed: () => _call(d.obj('coordinator')!.str('phone')), icon: const Icon(Iconsax.call, size: 20)),
              ).animateIn(i++),
            ],
            if (trip != null) ...[
              SectionHeader(tr('Current trip')),
              TileCard(
                icon: Iconsax.routing,
                title: '${trip.str('number') ?? ''} · ${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}',
                subtitle: [trip.obj('client')?.str('name'), trip.str('cargo') ?? trip.str('cargoDescription')].whereType<String>().join(' · '),
                trailing: StatusChip(trip.str('status')),
              ).animateIn(i++),
            ],
            if (loc != null) ...[
              const SizedBox(height: 10),
              TileCard(
                icon: Iconsax.location,
                iconColor: Accents.teal,
                title: '${loc['lat']}, ${loc['lng']}',
                subtitle: '${tr('Updated')} ${fmtAgo(loc.date('at'))}${loc.number('speed') != null ? ' · ${loc.number('speed')!.round()} km/h' : ''}',
                trailing: const Icon(Iconsax.map),
                onTap: () => _openMap(loc['lat'], loc['lng']),
              ).animateIn(i++),
            ],
            if (docs.isNotEmpty) ...[
              SectionHeader(tr('Documents'), count: docs.length),
              for (final doc in docs)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: Iconsax.document_text,
                    iconColor: statusColor(context, doc.str('status') ?? doc.str('expiryStatus')),
                    title: doc.str('label') ?? doc.str('kind') ?? '',
                    subtitle: doc.date('expiryDate') == null ? null : '${tr('Expires')} ${fmtDateTime(doc.date('expiryDate'), lang: tr.lang).split(',').first}',
                    trailing: StatusChip(doc.str('status') ?? doc.str('expiryStatus')),
                  ).animateIn(i++),
                ),
            ],
            if (d.list('recentInspections').isNotEmpty) ...[
              SectionHeader(tr('Recent inspections')),
              for (final ins in d.list('recentInspections').take(5))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TileCard(
                    icon: Iconsax.clipboard_text,
                    iconColor: ins.str('outcome') == 'CLEAR' ? Accents.green : Accents.amber,
                    title: tr.code(ins.str('outcome')),
                    subtitle: [ins.str('checkpoint') ?? ins.str('locationText'), fmtAgo(ins.date('createdAt'))].whereType<String>().join(' · '),
                  ).animateIn(i++),
                ),
            ],
          ]);
        },
      ),
    );
  }
}

// ── Inspection ──────────────────────────────────────────────────────────────

const _checklist = <String, List<String>>{
  'driver': ['identity', 'licence', 'fitness', 'ppe'],
  'truck': ['frontLeftTyre', 'frontRightTyre', 'rearTyres', 'brakes', 'steering', 'lights', 'engine', 'leaks', 'visibleDamage'],
  'trailer': ['tyres', 'lights', 'coupling', 'airElectrical', 'body', 'loadSecurity'],
  'safety': ['fireExtinguisher', 'triangles', 'firstAid', 'reflectiveVest'],
  'documents': ['truckDocuments', 'driverDocuments', 'cargoDocuments'],
  'cargo': ['secured', 'seal'],
};

const _labels = {
  'identity': 'Driver identity', 'licence': 'Driving licence', 'fitness': 'Driver fit to drive', 'ppe': 'PPE',
  'frontLeftTyre': 'Front-left tyre', 'frontRightTyre': 'Front-right tyre', 'rearTyres': 'Rear tyres', 'brakes': 'Brakes', 'steering': 'Steering',
  'lights': 'Lights', 'engine': 'Engine', 'leaks': 'Leaks', 'visibleDamage': 'Visible damage', 'tyres': 'Trailer tyres', 'coupling': 'Coupling',
  'airElectrical': 'Air & electrical lines', 'body': 'Trailer body', 'loadSecurity': 'Load security', 'fireExtinguisher': 'Fire extinguisher',
  'triangles': 'Reflective triangles', 'firstAid': 'First aid kit', 'reflectiveVest': 'Reflective vest', 'truckDocuments': 'Truck documents',
  'driverDocuments': 'Driver documents', 'cargoDocuments': 'Cargo documents', 'secured': 'Cargo secured', 'seal': 'Cargo seal',
};

/// Roadside inspection (POST /fleet/roadpatrol/trucks/:id/inspect, checklist v2).
/// The server decides CLEAR / OBSERVATION / HELD from the answers.
class InspectionScreen extends ConsumerStatefulWidget {
  const InspectionScreen({super.key, required this.vehicleId, required this.truck, required this.hasTrailer});
  final String vehicleId;
  final String truck;
  final bool hasTrailer;

  @override
  ConsumerState<InspectionScreen> createState() => _InspectionScreenState();
}

class _InspectionScreenState extends ConsumerState<InspectionScreen> {
  late final Map<String, Map<String, String?>> _answers = {
    for (final e in _checklist.entries)
      if (e.key != 'trailer' || widget.hasTrailer) e.key: {for (final item in e.value) item: null},
  };
  final _checkpoint = TextEditingController();
  final _observations = TextEditingController();
  XFile? _photo;
  bool _saving = false;

  int get _total => _answers.values.fold(0, (n, m) => n + m.length);
  int get _done => _answers.values.fold(0, (n, m) => n + m.values.where((v) => v != null).length);
  int _count(String v) => _answers.values.fold(0, (n, m) => n + m.values.where((x) => x == v).length);

  @override
  void dispose() {
    _checkpoint.dispose();
    _observations.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_done < _total) return showMessage(context, tr('Answer every item first'), error: true);
    setState(() => _saving = true);
    try {
      final gps = await gpsPayload();
      final result = await ref.read(syncProvider).submit(
            path: '/fleet/roadpatrol/trucks/${widget.vehicleId}/inspect',
            body: {
              ...gps,
              if (_checkpoint.text.trim().isNotEmpty) 'checkpoint': _checkpoint.text.trim(),
              if (_observations.text.trim().isNotEmpty) 'observations': _observations.text.trim(),
              'inspectionDetails': {'version': 2, 'checklist': _answers},
            },
            label: '${tr('Inspection')} · ${widget.truck}',
            kind: 'patrol-inspection',
            photo: _photo,
            photoField: 'photos[]',
          );
      HapticFeedback.heavyImpact();
      if (!mounted) return;
      final unsafe = _count('UNSAFE');
      showMessage(
        context,
        result == SubmitResult.queued
            ? tr('Saved on phone — will send when online')
            : unsafe > 0
                ? tr('Inspection saved: truck HELD and the right teams were alerted.')
                : tr('Inspection saved.'),
      );
      Navigator.of(context).pop();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final unsafe = _count('UNSAFE');
    final attention = _count('ATTENTION');
    final verdict = unsafe > 0 ? (tr('Will be HELD'), Accents.red) : attention > 0 ? (tr('Continue with attention'), Accents.amber) : (tr('Clear to continue'), Accents.green);
    return Scaffold(
      appBar: AppBar(
        title: Text('${tr('Inspect')} · ${widget.truck}'),
        bottom: PreferredSize(preferredSize: const Size.fromHeight(4), child: LinearProgressIndicator(value: _total == 0 ? 0 : _done / _total)),
      ),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
        TextField(controller: _checkpoint, decoration: InputDecoration(labelText: tr('Checkpoint / location'), prefixIcon: const Icon(Iconsax.location))),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: () => setState(() {
            for (final m in _answers.values) {
              for (final k in m.keys) {
                m[k] ??= 'GOOD';
              }
            }
          }),
          icon: const Icon(Iconsax.tick_circle),
          label: Text(tr('Mark remaining items as good')),
        ),
        for (final section in _answers.keys) ...[
          SectionHeader(tr(section[0].toUpperCase() + section.substring(1))),
          for (final item in _answers[section]!.keys)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: _answers[section]![item] == 'UNSAFE' ? Accents.red.withValues(alpha: .07) : scheme.surface,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: scheme.outlineVariant.withValues(alpha: .45)),
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(tr(_labels[item] ?? item), style: const TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  Row(children: [
                    for (final (v, c) in [('GOOD', Accents.green), ('ATTENTION', Accents.amber), ('UNSAFE', Accents.red), ('NOT_APPLICABLE', Accents.slate)]) ...[
                      Expanded(
                        child: GestureDetector(
                          onTap: () => setState(() => _answers[section]![item] = v),
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 180),
                            height: 38,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: _answers[section]![item] == v ? c : c.withValues(alpha: .08),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              v == 'NOT_APPLICABLE' ? 'N/A' : tr.code(v),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: _answers[section]![item] == v ? Colors.white : c),
                            ),
                          ),
                        ),
                      ),
                      if (v != 'NOT_APPLICABLE') const SizedBox(width: 6),
                    ],
                  ]),
                ]),
              ),
            ),
        ],
        const SizedBox(height: 10),
        TextField(controller: _observations, minLines: 2, maxLines: 5, decoration: InputDecoration(labelText: tr('Observations'))),
        const SizedBox(height: 12),
        PhotoField(label: 'Evidence photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
      ]),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (_done > 0) Padding(padding: const EdgeInsets.only(bottom: 8), child: Tag(verdict.$1, color: verdict.$2, icon: Iconsax.shield_tick)),
            FilledButton(onPressed: _saving ? null : _submit, child: Text(_saving ? tr('Saving…') : '${tr('Submit inspection')} ($_done/$_total)')),
          ]),
        ),
      ),
    );
  }
}

// ── Cases ───────────────────────────────────────────────────────────────────

enum PatrolCaseSection { emergencies, assistance, followUps }

class PatrolCasesTab extends ConsumerWidget {
  const PatrolCasesTab({super.key, this.section});
  final PatrolCaseSection? section;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final assistance = ref.watch(_assistanceProvider);
    final emergencies = ref.watch(_emergenciesProvider).value ?? const <Json>[];
    final followUps = ref.watch(_followUpsProvider).value ?? const <Json>[];
    return Scaffold(
      appBar: AppBar(title: Text(tr(switch (section) {
        PatrolCaseSection.emergencies => 'Emergencies',
        PatrolCaseSection.assistance => 'Open assistance',
        PatrolCaseSection.followUps => 'Follow-ups',
        null => 'Cases',
      }))),
      body: AsyncBody<List<Json>>(
        value: assistance,
        skeletonHeader: false,
        onRefresh: () {
          ref.invalidate(_emergenciesProvider);
          ref.invalidate(_followUpsProvider);
          return ref.refresh(_assistanceProvider.future).then((_) {});
        },
        builder: (cases) {
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            if (section == PatrolCaseSection.emergencies || (section == null && emergencies.isNotEmpty)) ...[
              SectionHeader(tr('Emergencies'), count: emergencies.length),
              if (emergencies.isEmpty) EmptyView(title: tr('All clear'), icon: Iconsax.tick_circle),
              for (final e in emergencies) Padding(padding: const EdgeInsets.only(bottom: 10), child: _EmergencyCard(e: e).animateIn(i++)),
            ],
            if (section == null || section == PatrolCaseSection.assistance) ...[
              SectionHeader(tr('Assistance'), count: cases.length),
              if (cases.isEmpty) EmptyView(title: tr('No open assistance'), icon: Iconsax.support),
              for (final c in cases) Padding(padding: const EdgeInsets.only(bottom: 10), child: AssistanceCard(c: c).animateIn(i++)),
            ],
            if (section == PatrolCaseSection.followUps || (section == null && followUps.isNotEmpty)) ...[
              SectionHeader(tr('Follow-ups'), count: followUps.length),
              if (followUps.isEmpty) EmptyView(title: tr('All clear'), icon: Iconsax.tick_circle),
              for (final f in followUps) Padding(padding: const EdgeInsets.only(bottom: 10), child: _FollowUpCard(f: f).animateIn(i++)),
            ],
          ]);
        },
      ),
    );
  }
}

class AssistanceCard extends ConsumerWidget {
  const AssistanceCard({super.key, required this.c});
  final Json c;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = c.str('status') ?? '';
    final next = assistanceNext[status] ?? const [];
    final critical = const {'SERIOUS', 'CRITICAL'}.contains(c.str('severity'));
    return TileCard(
      icon: Iconsax.support,
      iconColor: critical ? Accents.red : Accents.violet,
      title: '${c.str('reference') ?? ''} · ${tr.code(c.str('assistanceType'))}',
      subtitle: [c.str('registrationNumber'), c.str('driverName'), c.str('locationText'), c.str('description')].whereType<String>().join(' · '),
      trailing: StatusChip(status),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (c.str('severity') != null) Tag(tr.code(c.str('severity')), color: critical ? Accents.red : Accents.amber, icon: Iconsax.danger),
          Tag(fmtAgo(c.date('createdAt')), color: Accents.slate, icon: Iconsax.clock),
          if (c['driverCanContinue'] == false) Tag(tr('Truck cannot continue'), color: Accents.red, icon: Iconsax.truck_remove),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          if (c.str('driverPhone') != null) IconButton.filledTonal(onPressed: () => _call(c.str('driverPhone')), icon: const Icon(Iconsax.call, size: 18)),
          if (c['gpsLat'] != null) IconButton.filledTonal(onPressed: () => _openMap(c['gpsLat'], c['gpsLng']), icon: const Icon(Iconsax.map, size: 18)),
          if (!const {'RESOLVED', 'CLOSED', 'CANCELLED'}.contains(status))
            IconButton.filledTonal(
              tooltip: tr('Request emergency money'),
              onPressed: () => showActionSheet<void>(context, title: '${tr('Emergency cost request')} · ${c.str('reference') ?? ''}', builder: (_) => _CostRequestForm(caseId: c.str('id')!)),
              icon: const Icon(Iconsax.money_send, size: 18),
            ),
          const Spacer(),
          if (next.isNotEmpty)
            FilledButton.tonal(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
              onPressed: () => _moveCase(context, ref, c, next.first),
              child: Text(tr.code(next.first)),
            ),
          if (next.length > 1)
            PopupMenuButton<String>(
              icon: const Icon(Iconsax.more),
              onSelected: (s) => _moveCase(context, ref, c, s),
              itemBuilder: (_) => [for (final s in next.skip(1)) PopupMenuItem(value: s, child: Text(tr.code(s)))],
            ),
        ]),
      ]),
    );
  }
}

/// Emergency roadside money (towing, tyre, mechanic): sent to Treasury for
/// approval (POST /fleet/roadpatrol/assistance/:id/cost-request).
class _CostRequestForm extends ConsumerStatefulWidget {
  const _CostRequestForm({required this.caseId});
  final String caseId;

  @override
  ConsumerState<_CostRequestForm> createState() => _CostRequestFormState();
}

class _CostRequestFormState extends ConsumerState<_CostRequestForm> {
  final _amount = TextEditingController();
  final _reason = TextEditingController();
  final _recipient = TextEditingController();
  final _phone = TextEditingController();
  String _priority = 'HIGH';
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_amount, _reason, _recipient, _phone]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _send() async {
    final tr = ref.read(trProvider);
    final amount = double.tryParse(_amount.text.replaceAll(',', '').trim());
    if (amount == null || amount <= 0 || _reason.text.trim().isEmpty) {
      showMessage(context, tr('Enter the amount and what it is for'), error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      String? text(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
      await ref.read(apiProvider).post('/fleet/roadpatrol/assistance/${widget.caseId}/cost-request', {
        'amount': amount,
        'currency': 'TZS',
        'reason': _reason.text.trim(),
        'priority': _priority,
        'recipient': text(_recipient),
        'phone': text(_phone),
      });
      if (!mounted) return;
      showMessage(context, tr('Sent to Treasury for approval'));
      Navigator.of(context).pop();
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
      TextField(controller: _amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: '${tr('Amount')} (TZS) *')),
      const SizedBox(height: 12),
      TextField(controller: _reason, maxLines: 2, decoration: InputDecoration(labelText: tr('What is the money for? *'))),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: TextField(controller: _recipient, decoration: InputDecoration(labelText: tr('Pay to (name)')))),
        const SizedBox(width: 10),
        Expanded(child: TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Phone')))),
      ]),
      const SizedBox(height: 12),
      FilterPills<String>(options: const ['CRITICAL', 'HIGH', 'MEDIUM'], value: _priority, label: tr.code, onChanged: (v) => setState(() => _priority = v)),
      const SizedBox(height: 16),
      GradientButton(label: _busy ? tr('Sending…') : tr('Send for approval'), onPressed: _busy ? null : _send),
    ]);
  }
}

Future<void> _moveCase(BuildContext context, WidgetRef ref, Json c, String status) async {
  final tr = ref.read(trProvider);
  String? note;
  if (const {'RESOLVED', 'CLOSED', 'WAITING_SUPPORT', 'CANCELLED'}.contains(status)) {
    note = await askText(context, title: status == 'RESOLVED' ? tr('What was done?') : tr('Note'), confirm: tr.code(status));
    if (note == null) return;
  }
  try {
    await ref.read(apiProvider).patch('/fleet/roadpatrol/assistance/${c.str('id')}', {
      'status': status,
      if (note != null && note.trim().isNotEmpty) (status == 'RESOLVED' || status == 'CLOSED' ? 'resolutionNote' : 'responseNote'): note.trim(),
    });
    ref.invalidate(_assistanceProvider);
    unawaited(reloadAfterChange(ref, patrolDashboardResource, patrolDashboardProvider));
    if (context.mounted) showMessage(context, '${tr.code(status)} ✓');
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
  }
}

class _EmergencyCard extends ConsumerWidget {
  const _EmergencyCard({required this.e});
  final Json e;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = e.str('status') ?? 'NEW';
    final next = switch (status) { 'NEW' => 'ACKNOWLEDGED', 'ACKNOWLEDGED' => 'IN_REVIEW', 'IN_REVIEW' => 'RESOLVED', _ => null };
    return TileCard(
      icon: Iconsax.call_calling,
      iconColor: Accents.red,
      title: '${e.obj('vehicle')?.str('registrationNumber') ?? ''} · ${tr.code(e.str('type') ?? e.str('category') ?? 'EMERGENCY')}',
      subtitle: [e.obj('driver')?.str('name'), e.str('description') ?? e.str('message'), e.str('locationText') ?? e.str('location')].whereType<String>().join(' · '),
      trailing: StatusChip(status),
      footer: Row(children: [
        if (e.obj('driver')?.str('phone') != null) IconButton.filledTonal(onPressed: () => _call(e.obj('driver')!.str('phone')), icon: const Icon(Iconsax.call, size: 18)),
        if (e.obj('coordinator')?.str('phone') != null) IconButton.filledTonal(onPressed: () => _call(e.obj('coordinator')!.str('phone')), icon: const Icon(Iconsax.headphone, size: 18)),
        if (e['gpsLat'] != null) IconButton.filledTonal(onPressed: () => _openMap(e['gpsLat'], e['gpsLng']), icon: const Icon(Iconsax.map, size: 18)),
        const Spacer(),
        if (next != null)
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 40), backgroundColor: Accents.red),
            onPressed: () async {
              try {
                await ref.read(apiProvider).patch('/fleet/roadpatrol/emergencies/${e.str('id')}', {'status': next});
                ref.invalidate(_emergenciesProvider);
                unawaited(reloadAfterChange(ref, patrolDashboardResource, patrolDashboardProvider));
              } catch (err) {
                if (context.mounted) showMessage(context, err.toString(), error: true);
              }
            },
            child: Text(tr.code(next)),
          ),
      ]),
    );
  }
}

class _FollowUpCard extends ConsumerWidget {
  const _FollowUpCard({required this.f});
  final Json f;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    Future<void> verify(String status) async {
      final note = await askText(context, title: tr('Note'), confirm: tr.code(status));
      if (note == null) return;
      try {
        await ref.read(apiProvider).post('/fleet/roadpatrol/inspections/${f.str('id')}/follow-up', {'status': status, if (note.trim().isNotEmpty) 'note': note.trim()});
        ref.invalidate(_followUpsProvider);
      } catch (e) {
        if (context.mounted) showMessage(context, e.toString(), error: true);
      }
    }

    return TileCard(
      icon: Iconsax.repeat_circle,
      iconColor: Accents.amber,
      title: '${f.str('registrationNumber') ?? ''} · ${tr.code(f.str('outcome'))}',
      subtitle: [f.str('observations') ?? f.str('observedViolation'), if (f.date('followUpDueAt') != null) '${tr('Due')} ${fmtAgo(f.date('followUpDueAt'))}'].whereType<String>().join(' · '),
      footer: Row(children: [
        Expanded(child: OutlinedButton(onPressed: () => verify('STILL_OPEN'), child: Text(tr('Still open')))),
        const SizedBox(width: 8),
        Expanded(child: FilledButton(style: FilledButton.styleFrom(backgroundColor: Accents.green), onPressed: () => verify('VERIFIED_FIXED'), child: Text(tr('Fixed')))),
      ]),
    );
  }
}

/// Officer opens an assistance case for a truck they found on the road.
Future<void> openAssistance(BuildContext context, WidgetRef ref, {required String vehicleId, required String truck}) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: '${tr('Assist')} · $truck', builder: (_) => _AssistForm(vehicleId: vehicleId));
  if (saved == true) ref.invalidate(_assistanceProvider);
}

class _AssistForm extends ConsumerStatefulWidget {
  const _AssistForm({required this.vehicleId});
  final String vehicleId;

  @override
  ConsumerState<_AssistForm> createState() => _AssistFormState();
}

class _AssistFormState extends ConsumerState<_AssistForm> {
  String _type = 'BREAKDOWN';
  String _severity = 'MODERATE';
  final _desc = TextEditingController();
  final _loc = TextEditingController();
  bool? _canContinue;
  XFile? _photo;
  bool _saving = false;

  @override
  void dispose() {
    _desc.dispose();
    _loc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final t in const ['BREAKDOWN', 'TYRE', 'ACCIDENT', 'FUEL', 'POLICE_AUTHORITY', 'BORDER', 'COMPLIANCE', 'DRIVER_ILLNESS', 'CARGO', 'SECURITY', 'MECHANICAL', 'OTHER'])
          ChoiceChip(label: Text(tr.code(t)), selected: _type == t, onSelected: (_) => setState(() => _type = t)),
      ]),
      const SizedBox(height: 12),
      FilterPills<String>(options: const ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'], value: _severity, label: tr.code, onChanged: (v) => setState(() => _severity = v)),
      const SizedBox(height: 12),
      TextField(controller: _loc, decoration: InputDecoration(labelText: tr('Location / landmark'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 10),
      TextField(controller: _desc, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Describe the problem / help needed'))),
      const SizedBox(height: 12),
      Text(tr('Can the driver continue the journey?'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      ChoicePills<bool>(options: const [true, false], value: _canContinue, label: (v) => v ? tr('Yes') : tr('No'), onChanged: (v) => setState(() => _canContinue = v)),
      const SizedBox(height: 12),
      PhotoField(label: 'Evidence photo (optional)', file: _photo, onChanged: (f) => setState(() => _photo = f)),
      const SizedBox(height: 14),
      FilledButton(
        onPressed: _saving
            ? null
            : () async {
                setState(() => _saving = true);
                try {
                  final gps = await gpsPayload();
                  await ref.read(syncProvider).submit(
                        path: '/fleet/roadpatrol/assistance',
                        body: {
                          'vehicleId': widget.vehicleId,
                          'assistanceType': _type,
                          'severity': _severity,
                          if (_desc.text.trim().isNotEmpty) 'description': _desc.text.trim(),
                          if (_loc.text.trim().isNotEmpty) 'locationText': _loc.text.trim(),
                          'driverCanContinue': ?_canContinue,
                          ...gps,
                        },
                        label: '${tr('Assistance')} · ${tr.code(_type)}',
                        kind: 'patrol-assistance',
                        photo: _photo,
                        photoField: 'photos[]',
                      );
                  if (context.mounted) Navigator.of(context).pop(true);
                } catch (e) {
                  if (context.mounted) showMessage(context, e.toString(), error: true);
                } finally {
                  if (mounted) setState(() => _saving = false);
                }
              },
        child: Text(_saving ? tr('Sending…') : tr('Open assistance case')),
      ),
    ]);
  }
}
