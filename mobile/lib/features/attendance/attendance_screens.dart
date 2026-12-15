import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api_client.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'attendance_data.dart';

const _days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _two(int n) => n.toString().padLeft(2, '0');
String _clock(DateTime? t) => t == null ? '—' : '${_two(t.hour)}:${_two(t.minute)}';
String _hm(double? hours) {
  final m = ((hours ?? 0) * 60).round();
  return '${m ~/ 60}h ${_two(m % 60)}m';
}

/// A work date (a UTC midnight) as "Wed 09 Dec".
String _dayLabel(String? workDate) {
  final d = DateTime.tryParse((workDate ?? '').substring(0, (workDate ?? '').length >= 10 ? 10 : 0));
  if (d == null) return '—';
  return '${_days[d.weekday - 1]} ${_two(d.day)} ${_months[d.month - 1]}';
}

double _overtime(Json r) => (r.number('overtimeHours') ?? 0) + (r.number('weekendOvertimeHours') ?? 0) + (r.number('holidayOvertimeHours') ?? 0);

Color _statusColor(String? s) => switch (s) {
      'PRESENT' => Accents.green,
      'LATE' || 'EARLY_DEPARTURE' || 'HALF_DAY' => Accents.amber,
      'ABSENT' => Accents.red,
      'ON_LEAVE' || 'SICK' => Accents.blue,
      _ => Accents.slate,
    };

/// My attendance: today with the clock buttons, this month's figures and days.
class MyAttendanceScreen extends ConsumerWidget {
  const MyAttendanceScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final today = ref.watch(myAttendanceTodayProvider);
    final month = ref.watch(myAttendanceMonthProvider);
    final summary = ref.watch(myAttendanceSummaryProvider);

    Future<void> refresh() async {
      ref.invalidate(myAttendanceTodayProvider);
      ref.invalidate(myAttendanceMonthProvider);
      ref.invalidate(myAttendanceSummaryProvider);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('My attendance'))),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          today.when(
            loading: () => const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
            data: (rec) => _TodayCard(record: rec, onChanged: refresh),
          ),
          const SizedBox(height: 14),
          month.when(
            loading: () => const SizedBox.shrink(),
            error: (e, _) => AlertStrip(message: '$e', tone: AlertTone.error),
            data: (rows) {
              const presentStatuses = {'PRESENT', 'LATE', 'EARLY_DEPARTURE', 'HALF_DAY', 'FIELD_WORK', 'BUSINESS_TRIP'};
              final present = rows.where((r) => presentStatuses.contains(r.str('status'))).length;
              final ot = rows.fold<double>(0, (a, r) => a + _overtime(r));
              final working = summary.value?.number('workingDays');
              final sorted = [...rows]..sort((a, b) => (b.str('workDate') ?? '').compareTo(a.str('workDate') ?? ''));
              return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                KpiGrid(children: [
                  KpiTile(
                    label: tr('Days present this month'),
                    value: present,
                    icon: Iconsax.calendar_tick,
                    color: Accents.green,
                    caption: working != null ? '${tr('of')} ${working.round()} ${tr('working days')}' : null,
                  ),
                  KpiTile(label: tr('Overtime hours'), value: ot, decimals: 2, suffix: ' h', icon: Iconsax.timer_1, color: Accents.amber, caption: tr('This month')),
                ]),
                const SizedBox(height: 16),
                Text(tr('This month'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const SizedBox(height: 8),
                if (sorted.isEmpty) AlertStrip(message: tr('No attendance this month yet.')),
                for (final r in sorted)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(
                      icon: Iconsax.calendar_1,
                      iconColor: _statusColor(r.str('status')),
                      title: _dayLabel(r.str('workDate')),
                      subtitle: '${_clock(r.date('clockIn'))} – ${_clock(r.date('clockOut'))} · ${tr('Worked')} ${_hm(r.number('workedHours'))}'
                          '${_overtime(r) > 0 ? ' · ${tr('Overtime')} ${_hm(_overtime(r))}' : ''}',
                      trailing: Tag(tr.code(r.str('status')), color: _statusColor(r.str('status'))),
                    ),
                  ),
              ]);
            },
          ),
        ]),
      ),
    );
  }
}

class _TodayCard extends ConsumerStatefulWidget {
  const _TodayCard({required this.record, required this.onChanged});
  final Json? record;
  final Future<void> Function() onChanged;

  @override
  ConsumerState<_TodayCard> createState() => _TodayCardState();
}

class _TodayCardState extends ConsumerState<_TodayCard> {
  bool _busy = false;

  Future<void> _break(String type) async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/attendance/punch', {'type': type, 'source': 'MOBILE'});
      if (mounted) showMessage(context, tr(type == 'BREAK_START' ? 'Break started' : 'Back at work'));
      await widget.onChanged();
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _clockFlow(String type) async {
    final tr = ref.read(trProvider);
    final result = await openClockSheet(context, type);
    if (result == null || !mounted) return;
    final where = result.obj('location')?.str('name');
    showMessage(context, '${tr(type == 'CLOCK_OUT' ? 'Clocked out' : 'Clocked in')}${where != null ? ' · $where' : ''}');
    await widget.onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final r = widget.record;
    final state = dayStateOf(r);
    final now = DateTime.now();
    final label = switch (state) {
      DayState.notIn => tr('Not clocked in'),
      DayState.working => tr('Clocked in'),
      DayState.onBreak => tr('On break'),
      DayState.done => tr('Clocked out'),
    };
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${tr('Today')}, ${_days[now.weekday - 1]} ${_two(now.day)} ${_months[now.month - 1]} ${now.year}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 4),
        Text(label, key: const Key('attendance-state'), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
        const SizedBox(height: 4),
        Text('${tr('In')} ${_clock(r?.date('clockIn'))}  ·  ${tr('Out')} ${_clock(r?.date('clockOut'))}'
            '${r?['breakStart'] != null ? '  ·  ${tr('Break')} ${_clock(r?.date('breakStart'))}${r?['breakEnd'] != null ? '–${_clock(r?.date('breakEnd'))}' : ''}' : ''}'),
        const SizedBox(height: 14),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.icon(onPressed: _busy || state != DayState.notIn ? null : () => _clockFlow('CLOCK_IN'), icon: const Icon(Iconsax.login), label: Text(tr('Clock in'))),
          OutlinedButton.icon(onPressed: _busy || state != DayState.working ? null : () => _break('BREAK_START'), icon: const Icon(Iconsax.coffee), label: Text(tr('Break'))),
          OutlinedButton.icon(onPressed: _busy || state != DayState.onBreak ? null : () => _break('BREAK_END'), icon: const Icon(Iconsax.play), label: Text(tr('Resume'))),
          FilledButton.tonalIcon(onPressed: _busy || state != DayState.working ? null : () => _clockFlow('CLOCK_OUT'), icon: const Icon(Iconsax.logout), label: Text(tr('Clock out'))),
        ]),
        const SizedBox(height: 10),
        Text(tr('Clock in and out need a selfie and your location at an approved place.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ]),
    );
  }
}

/// Opens the clock sheet; returns the server's answer once attendance is recorded.
Future<Json?> openClockSheet(BuildContext context, String type) => showModalBottomSheet<Json>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => ClockSheet(type: type),
    );

enum _Step { locating, blocked, ready, checking, review, sending }

/// Location first, then a live selfie with one face, then send. Nothing is
/// recorded unless the server accepts both.
class ClockSheet extends ConsumerStatefulWidget {
  const ClockSheet({super.key, required this.type});
  final String type;

  @override
  ConsumerState<ClockSheet> createState() => _ClockSheetState();
}

class _ClockSheetState extends ConsumerState<ClockSheet> {
  _Step _step = _Step.locating;
  String? _problem;
  GpsFix? _fix;
  NearestPlace? _place;
  String? _networkLocationName;
  XFile? _selfie;
  Uint8List? _bytes;
  Map<String, Object?>? _liveness;

  @override
  void initState() {
    super.initState();
    _locate();
  }

  Future<void> _locate() async {
    final tr = ref.read(trProvider);
    setState(() {
      _step = _Step.locating;
      _problem = null;
      _place = null;
      _fix = null;
      _networkLocationName = null;
    });
    try {
      final locations = await ref.refresh(myAttendanceLocationsProvider.future);
      if (!mounted) return;
      if (locations.networkLocationName != null) {
        setState(() {
          _networkLocationName = locations.networkLocationName;
          _step = _Step.ready;
        });
        return;
      }
      if (locations.places.isEmpty) {
        setState(() { _problem = tr('HR has not set up an attendance location yet, so attendance cannot be recorded. Contact HR.'); _step = _Step.blocked; });
        return;
      }
      final fix = await ref.read(clockToolsProvider).locate();
      if (!mounted) return;
      if (!fix.isPrecise) {
        setState(() {
          _problem = _impreciseLocation(fix);
          _step = _Step.blocked;
        });
        return;
      }
      final place = nearestPlace(locations.places, fix.lat, fix.lng);
      setState(() { _fix = fix; _place = place; });
      if (place == null || !place.inside) {
        setState(() {
          _problem = place == null
              ? tr('HR has not set up an attendance location yet, so attendance cannot be recorded. Contact HR.')
              : '${tr('You are')} ${formatDistance(place.distance)} ${tr('from')} ${place.name} (GPS ±${formatDistance(fix.accuracy)}). ${tr('Clock in and out only from an approved location')} (${place.radius} m).';
          _step = _Step.blocked;
        });
        return;
      }
      setState(() => _step = _Step.ready);
    } on ClockProblem catch (e) {
      if (mounted) setState(() { _problem = tr(e.message); _step = _Step.blocked; });
    } on ApiException catch (e) {
      if (mounted) setState(() { _problem = e.message; _step = _Step.blocked; });
    }
  }

  String _impreciseLocation(GpsFix fix) {
    final tr = ref.read(trProvider);
    return '${tr('GPS accuracy')} ±${formatDistance(fix.accuracy)}. ${tr('Your location is not precise enough. Turn on precise location or move to an open area and try again.')}';
  }

  Future<void> _takeSelfie() async {
    final tr = ref.read(trProvider);
    final tools = ref.read(clockToolsProvider);
    final shot = await tools.takeLiveSelfie(context);
    if (shot == null || !mounted) return;
    final photo = shot.photo;
    _liveness = shot.liveness;
    setState(() { _step = _Step.checking; _problem = null; });
    try {
      final verdict = await tools.checkFace(photo);
      if (!mounted) return;
      if (!verdict.ok) {
        setState(() { _problem = tr(verdict.message); _step = _Step.ready; });
        return;
      }
      final bytes = await photo.readAsBytes();
      setState(() { _selfie = photo; _bytes = bytes; _step = _Step.review; });
    } catch (_) {
      if (mounted) setState(() { _problem = tr('The selfie could not be checked. Take it again.'); _step = _Step.ready; });
    }
  }

  Future<void> _send() async {
    final tools = ref.read(clockToolsProvider);
    setState(() { _step = _Step.sending; _problem = null; });
    try {
      // The server verifies the office network again when it receives the punch.
      final fix = _networkLocationName == null ? await tools.locate() : null;
      if (!mounted) return;
      if (fix != null && !fix.isPrecise) throw ClockProblem(_impreciseLocation(fix));
      final result = await tools.send(ref.read(sessionProvider), type: widget.type, selfie: _selfie!, fix: fix, liveness: _liveness ?? const {});
      if (mounted) Navigator.of(context).pop(result);
    } on ApiException catch (e) {
      if (mounted) setState(() { _problem = e.message; _step = _Step.review; });
    } on ClockProblem catch (e) {
      if (mounted) setState(() { _problem = ref.read(trProvider)(e.message); _step = _Step.review; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final title = tr(widget.type == 'CLOCK_OUT' ? 'Clock out' : 'Clock in');
    final networkName = _networkLocationName;
    final ok = (networkName != null || _place?.inside == true) && _step != _Step.blocked;
    final locationLabel = networkName != null
        ? '${tr('At')} $networkName · ${tr('Approved office network')}'
        : _place != null && _fix != null
            ? '${tr('At')} ${_place!.name} · ${formatDistance(_place!.distance)} (±${formatDistance(_fix!.accuracy)})'
            : '';
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        Text(tr('A selfie and your location are needed to record attendance.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 14),
        Row(children: [
          if (_step == _Step.locating)
            const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
          else
            Icon(ok ? Iconsax.location_tick : Iconsax.location_cross, color: ok ? Accents.green : Accents.red),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              _step == _Step.locating
                  ? tr('Checking your location…')
                  : ok
                      ? locationLabel
                      : tr('Location check needs attention'),
              key: const Key('clock-location'),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
          ),
        ]),
        if (_problem != null) ...[const SizedBox(height: 12), AlertStrip(message: _problem!, tone: AlertTone.error)],
        if (_bytes != null && (_step == _Step.review || _step == _Step.sending)) ...[
          const SizedBox(height: 12),
          ClipRRect(borderRadius: BorderRadius.circular(16), child: AspectRatio(aspectRatio: 3 / 4, child: Image.memory(_bytes!, fit: BoxFit.cover))),
        ],
        if (_step == _Step.checking) ...[
          const SizedBox(height: 16),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
            const SizedBox(width: 10),
            Text(tr('Checking your face…')),
          ]),
        ],
        const SizedBox(height: 16),
        if (_step == _Step.blocked) OutlinedButton(onPressed: _locate, child: Text(tr('Try again'))),
        if (_step == _Step.ready) FilledButton.icon(onPressed: _takeSelfie, icon: const Icon(Iconsax.camera), label: Text(tr('Take selfie'))),
        if (_step == _Step.review || _step == _Step.sending)
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: _step == _Step.sending ? null : _takeSelfie, icon: const Icon(Iconsax.refresh), label: Text(tr('Retake')))),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton(
                onPressed: _step == _Step.sending ? null : _send,
                child: _step == _Step.sending
                    ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text('${tr('Confirm')} ${title.toLowerCase()}'),
              ),
            ),
          ]),
      ]),
    );
  }
}

/// The entry tile on the Me tabs.
class AttendanceTile extends ConsumerWidget {
  const AttendanceTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    if (!ref.watch(sessionProvider).attendanceOn) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TileCard(
        icon: Iconsax.finger_scan,
        iconColor: Accents.violet,
        title: tr('My attendance'),
        subtitle: tr('Clock in and out with a selfie at an approved location'),
        trailing: const Icon(Iconsax.arrow_right_3, size: 18),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MyAttendanceScreen())),
      ),
    );
  }
}
