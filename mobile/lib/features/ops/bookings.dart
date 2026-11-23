import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';
import 'trips_screens.dart' show openTrip;

/// Truck bookings: a truck promised to a client from its ETA — the day it is
/// free of its current route. Booking Officers (and TM / OM) make them; once
/// the truck is free the booking becomes the client's allocated shipment and
/// the TC adds the route.
final bookingsProvider = FutureProvider.autoDispose.family<Json, String>((ref, status) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/bookings', query: {if (status.isNotEmpty) 'status': status}, fresh: true));
});

/// The truck's (or driver's) current booking, or null.
final bookingForProvider = FutureProvider.autoDispose.family<Json?, String>((ref, vehicleId) async {
  final data = await ref.watch(apiProvider).get('/fleet/bookings/for', query: {'vehicleId': vehicleId}, fresh: true);
  return data == null ? null : asJson(data);
});

bool canSeeBookings(Session s) => s.canAny(['fleet.booking.view', 'fleet.booking.manage']);
bool canMakeBookings(Session s) => s.can('fleet.booking.manage');

const _statusLook = {
  'BOOKED': ('Booked', Accents.blue),
  'CONFIRMED': ('Confirmed', Accents.violet),
  'ALLOCATED': ('Allocated', Accents.teal),
  'COMPLETED': ('Completed', Accents.green),
  'CANCELLED': ('Cancelled', Accents.slate),
};

const _filters = [('ACTIVE', 'Active'), ('BOOKED', 'Booked'), ('ALLOCATED', 'Allocated'), ('COMPLETED', 'Completed'), ('CANCELLED', 'Cancelled')];

/// The Booking Officer's home: what is booked, when each truck is free, and
/// which trucks still have compliance problems before they load.
class BookingsScreen extends ConsumerStatefulWidget {
  const BookingsScreen({super.key, this.asTab = false});
  final bool asTab;

  @override
  ConsumerState<BookingsScreen> createState() => _BookingsScreenState();
}

class _BookingsScreenState extends ConsumerState<BookingsScreen> {
  String _status = 'ACTIVE';
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final value = ref.watch(bookingsProvider(_status));
    final body = AsyncBody<Json>(
      value: value,
      skeletonHeader: false,
      onRefresh: () => ref.refresh(bookingsProvider(_status).future).then((_) {}),
      builder: (data) {
        final s = data.obj('summary') ?? const {};
        final q = _query.toLowerCase();
        final rows = data.list('rows').where((b) {
          if (q.isEmpty) return true;
          return [b.str('number'), b.str('horseReg'), b.str('trailerReg'), b.str('driverName'), b.str('clientName'), b.str('tcName'), b.str('tripNumber')]
              .whereType<String>()
              .any((v) => v.toLowerCase().contains(q));
        }).toList();
        var i = 0;
        return ListView(padding: EdgeInsets.fromLTRB(16, widget.asTab ? 12 : 4, 16, 90), children: [
          if (widget.asTab) ...[
            Text(tr('Truck bookings'), style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
            Text(tr('Trucks booked for clients, from the day they are free'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 12),
          ],
          KpiGrid(children: [
            KpiTile(label: tr('Active bookings'), value: s.number('active'), icon: Iconsax.calendar_tick, color: Accents.blue, onTap: () => setState(() => _status = 'ACTIVE')),
            KpiTile(label: tr('Allocated'), value: s.number('allocated'), icon: Iconsax.truck_tick, color: Accents.teal, onTap: () => setState(() => _status = 'ALLOCATED')),
            KpiTile(label: tr('Free today'), value: s.number('freeNow'), icon: Iconsax.clock, color: Accents.green),
            KpiTile(label: tr('Free this week'), value: s.number('freeThisWeek'), icon: Iconsax.calendar_1, color: Accents.violet),
            KpiTile(label: tr('Not ready'), value: s.number('notReady'), icon: Iconsax.shield_cross, color: Accents.red, highlight: (s.number('notReady') ?? 0) > 0),
            KpiTile(label: tr('Clients'), value: s.number('clients'), icon: Iconsax.building, color: Accents.amber),
          ]),
          const SizedBox(height: 12),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final (k, label) in _filters)
                Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: ChoiceChip(label: Text(tr(label)), selected: _status == k, onSelected: (_) => setState(() => _status = k)),
                ),
            ]),
          ),
          const SizedBox(height: 10),
          SearchField(hint: tr('Search truck, driver, client, TC…'), onChanged: (v) => setState(() => _query = v.trim())),
          const SizedBox(height: 12),
          if (rows.isEmpty) EmptyView(title: tr('No bookings here'), icon: Iconsax.calendar_remove),
          for (final b in rows)
            Padding(padding: const EdgeInsets.only(bottom: 10), child: BookingCard(booking: b).animateIn(i++)),
        ]);
      },
    );
    final fab = canMakeBookings(session)
        ? FloatingActionButton.extended(
            heroTag: 'new-booking',
            onPressed: () async {
              final done = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const CreateBookingScreen()));
              if (done == true) ref.invalidate(bookingsProvider);
            },
            icon: const Icon(Iconsax.add),
            label: Text(tr('Create booking')),
          )
        : null;
    if (widget.asTab) return Scaffold(body: SafeArea(child: body), floatingActionButton: fab);
    return Scaffold(appBar: AppBar(title: Text(tr('Truck bookings'))), body: body, floatingActionButton: fab);
  }
}

class BookingCard extends ConsumerWidget {
  const BookingCard({super.key, required this.booking});
  final Json booking;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final b = booking;
    final look = _statusLook[b.str('status')] ?? ('—', Accents.slate);
    final notReady = b.obj('compliance')?['ready'] == false;
    final eta = b.date('eta');
    return TileCard(
      icon: Iconsax.truck,
      iconColor: look.$2,
      title: '${PlateChip.format(b.str('horseReg') ?? '')} · ${b.str('clientName') ?? tr('No client')}',
      subtitle: [
        b.str('number'),
        b.str('driverName'),
        if (b.str('tcName') != null) '${tr('TC')} ${b.str('tcName')}',
      ].whereType<String>().join(' · '),
      trailing: Tag(tr(look.$1), color: look.$2),
      onTap: () => showBooking(context, b),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag('ETA ${fmtDate(eta, lang: tr.lang)}', color: eta != null && eta.isBefore(DateTime.now()) ? Accents.amber : Accents.slate, icon: Iconsax.calendar_1),
        if (b.str('trailerReg') != null) Tag(PlateChip.format(b.str('trailerReg')!), color: Accents.slate, icon: Iconsax.box),
        if (b.str('tripNumber') != null) Tag(b.str('tripNumber')!, color: Accents.teal, icon: Iconsax.routing),
        if (b.str('waitingFor') != null) Tag('${tr('Waiting for')} ${b.str('waitingFor')}', color: Accents.amber, icon: Iconsax.timer_1),
        if (notReady) Tag(tr('Compliance not ready'), color: Accents.red, icon: Iconsax.shield_cross),
      ]),
    );
  }
}

/// One booking in a sheet: the truck, people, ETA, compliance, the shipment it
/// became — and cancel with a reason for whoever may.
Future<void> showBooking(BuildContext context, Json booking) => showActionSheet<void>(
      context,
      title: '${booking.str('number') ?? ''} · ${PlateChip.format(booking.str('horseReg') ?? '')}',
      builder: (_) => _BookingSheet(booking: booking),
    );

class _BookingSheet extends ConsumerWidget {
  const _BookingSheet({required this.booking});
  final Json booking;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final b = booking;
    // What stops the truck loading: "Insurance expired", "Driver passport missing"…
    final blockerText = (b.obj('compliance')?.list('blockers') ?? const <Json>[])
        .map((x) => x.str('message') ?? [x.str('ownerType'), x.str('kind'), x.str('status')].whereType<String>().join(' ').replaceAll('_', ' ').toLowerCase())
        .where((x) => x.isNotEmpty)
        .toList();
    final live = const {'BOOKED', 'CONFIRMED', 'ALLOCATED'}.contains(b.str('status'));
    final mayCancel = live && (b['canCancel'] == true || canMakeBookings(session));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Client'), value: b.str('clientName') ?? '—', icon: Iconsax.building),
        InfoTile(label: 'ETA', value: fmtDate(b.date('eta'), lang: tr.lang), icon: Iconsax.calendar_1),
        InfoTile(label: tr('Trailer'), value: b.str('trailerReg') ?? '—', icon: Iconsax.box),
        InfoTile(label: tr('Trailer type'), value: b.str('trailerType') ?? '—', icon: Iconsax.box_1),
        InfoTile(label: tr('Driver'), value: b.str('driverName') ?? '—', icon: Iconsax.user),
        InfoTile(label: tr('Licence'), value: b.str('licenceNumber') ?? '—', icon: Iconsax.card),
        InfoTile(label: tr('Passport'), value: b.str('passportNumber') ?? '—', icon: Iconsax.document),
        InfoTile(label: tr('Weight'), value: b.number('weightKg') == null ? '—' : '${fmtNum(b.number('weightKg'), decimals: 0)} kg', icon: Iconsax.weight),
        InfoTile(label: tr('Current location'), value: b.str('currentLocation') ?? '—', icon: Iconsax.location),
        InfoTile(label: tr('Transporter'), value: b.str('transporter') ?? '—', icon: Iconsax.truck),
      ]),
      if (b.str('tcName') != null) ...[
        const SizedBox(height: 10),
        TileCard(
          icon: Iconsax.headphone,
          title: b.str('tcName')!,
          subtitle: tr('Transport Coordinator'),
          trailing: ContactButtons(name: b.str('tcName')!, phone: b.str('tcPhone'), role: tr('Transport Coordinator')),
        ),
      ],
      if (blockerText.isNotEmpty) ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.error, icon: Iconsax.shield_cross, message: '${tr('Not ready')}: ${blockerText.join(', ')}'),
      ],
      if (b.str('cancelReason') != null) ...[
        const SizedBox(height: 10),
        AlertStrip(tone: AlertTone.info, message: '${tr('Cancelled')}: ${b.str('cancelReason')}'),
      ],
      if (b.str('notes') != null) ...[
        const SizedBox(height: 10),
        Text(b.str('notes')!, style: const TextStyle(fontSize: 13)),
      ],
      const SizedBox(height: 14),
      if (b.str('tripId') != null)
        FilledButton.icon(
          onPressed: () {
            Navigator.of(context).pop();
            openTrip(context, b.str('tripId')!);
          },
          icon: const Icon(Iconsax.routing, size: 18),
          label: Text('${tr('Open shipment')} ${b.str('tripNumber') ?? ''}'),
        ),
      if (mayCancel) ...[
        const SizedBox(height: 8),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Accents.red),
          onPressed: () async {
            if (await cancelBooking(context, ref, b) && context.mounted) Navigator.of(context).pop();
          },
          icon: const Icon(Iconsax.close_circle, size: 18),
          label: Text(tr('Cancel booking')),
        ),
      ],
    ]);
  }
}

/// Cancel with a reason (at least 5 characters). An allocated booking that has
/// not loaded is cancelled together with its shipment.
Future<bool> cancelBooking(BuildContext context, WidgetRef ref, Json b) async {
  final tr = ref.read(trProvider);
  final reason = await askText(context, title: tr('Why is this booking cancelled?'), confirm: tr('Cancel booking'));
  if (reason == null) return false;
  if (reason.trim().length < 5) {
    if (context.mounted) showMessage(context, tr('Say why the booking is cancelled'), error: true);
    return false;
  }
  try {
    final res = asJson(await ref.read(apiProvider).post('/fleet/bookings/${b.str('id')}/cancel', {'reason': reason.trim()}));
    ref.invalidate(bookingsProvider);
    ref.invalidate(bookingForProvider);
    if (context.mounted) {
      showMessage(context, res.str('shipmentCancelled') != null ? '${tr('Booking cancelled')} · ${tr('shipment')} ${res.str('shipmentCancelled')} ${tr('cancelled too')}' : tr('Booking cancelled'));
    }
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
}

/// On a truck's page: "Booked for ACME from 26 Nov" — with cancel for its TC.
class BookedTruckBanner extends ConsumerWidget {
  const BookedTruckBanner({super.key, required this.vehicleId});
  final String vehicleId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final b = ref.watch(bookingForProvider(vehicleId)).asData?.value;
    if (b == null) return const SizedBox.shrink();
    final allocated = b.str('status') == 'ALLOCATED';
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: AlertStrip(
        tone: b.obj('compliance')?['ready'] == false ? AlertTone.warning : AlertTone.info,
        icon: Iconsax.calendar_tick,
        message: [
          '${allocated ? tr('Allocated to') : tr('Booked for')} ${b.str('clientName') ?? tr('a client')}',
          'ETA ${fmtDate(b.date('eta'), lang: tr.lang)}',
          if (b.str('tripNumber') != null) b.str('tripNumber')!,
        ].join(' · '),
        action: TextButton(onPressed: () => showBooking(context, b), child: Text(tr('Details'))),
      ),
    );
  }
}

// ── Create a booking: one client, one or more trucks, an ETA per truck ──────

final _bookingTrucksProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/bookings/trucks', fresh: true));
});

final _clientsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/fleet/cargo/clients')).where((c) => c['isActive'] != false).toList();
});

class _Line {
  String? vehicleId;
  DateTime? eta;
  final weight = TextEditingController();
  final location = TextEditingController();
}

class CreateBookingScreen extends ConsumerStatefulWidget {
  const CreateBookingScreen({super.key});

  @override
  ConsumerState<CreateBookingScreen> createState() => _CreateBookingScreenState();
}

class _CreateBookingScreenState extends ConsumerState<CreateBookingScreen> {
  String? _clientId;
  String _operation = 'TRANSIT';
  final _notes = TextEditingController();
  final _lines = [_Line()];
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _notes.dispose();
    for (final l in _lines) {
      l.weight.dispose();
      l.location.dispose();
    }
    super.dispose();
  }

  Future<void> _pickEta(_Line line) async {
    final now = DateTime.now();
    final day = await showDatePicker(context: context, initialDate: line.eta ?? now, firstDate: now.subtract(const Duration(days: 7)), lastDate: now.add(const Duration(days: 180)));
    if (day != null) setState(() => line.eta = day);
  }

  Future<void> _save(List<Json> trucks) async {
    final tr = ref.read(trProvider);
    String? problem;
    if (_clientId == null) problem = tr('Pick the client');
    for (final (i, l) in _lines.indexed) {
      if (problem != null) break;
      if (l.vehicleId == null) problem = '${tr('Truck')} ${i + 1}: ${tr('pick the truck')}';
      if (l.vehicleId != null && l.eta == null) problem = '${tr('Truck')} ${i + 1}: ${tr('enter the ETA')}';
    }
    final ids = _lines.map((l) => l.vehicleId).whereType<String>().toList();
    if (problem == null && ids.toSet().length != ids.length) problem = tr('Each truck once per booking');
    if (problem != null) return setState(() => _error = problem);
    setState(() {
      _saving = true;
      _error = null;
    });
    final api = ref.read(apiProvider);
    final made = <Json>[];
    final failed = <String>[];
    for (final l in _lines) {
      final reg = trucks.where((t) => t.str('id') == l.vehicleId).firstOrNull?.str('registrationNumber') ?? '';
      try {
        final eta = l.eta!;
        made.add(asJson(await api.post('/fleet/bookings', {
          'vehicleId': l.vehicleId,
          'clientId': _clientId,
          'operation': _operation,
          // Date only: noon UTC keeps the day the same in every time zone.
          'eta': DateTime.utc(eta.year, eta.month, eta.day, 12).toIso8601String(),
          if (double.tryParse(l.weight.text.replaceAll(',', '')) != null) 'weightKg': double.parse(l.weight.text.replaceAll(',', '')),
          if (l.location.text.trim().isNotEmpty) 'currentLocation': l.location.text.trim(),
          if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        })));
      } catch (e) {
        failed.add('$reg: $e');
      }
    }
    if (!mounted) return;
    setState(() => _saving = false);
    if (failed.isNotEmpty) {
      setState(() => _error = [if (made.isNotEmpty) '${made.length} ${tr('booked')}.', ...failed].join('\n'));
      ref.invalidate(bookingsProvider);
      return;
    }
    final issues = made.where((b) => (b['complianceIssues'] as List?)?.isNotEmpty == true).length;
    showMessage(context, [
      '${made.length} ${made.length == 1 ? tr('truck booked') : tr('trucks booked')}',
      tr('TC and driver notified'),
      if (issues > 0) '$issues ${tr('with compliance problems — Compliance told')}',
    ].join(' · '));
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final trucksValue = ref.watch(_bookingTrucksProvider);
    final clients = ref.watch(_clientsProvider).asData?.value ?? const <Json>[];
    return Scaffold(
      appBar: AppBar(title: Text(tr('Create booking'))),
      body: AsyncBody<List<Json>>(
        value: trucksValue,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_bookingTrucksProvider.future).then((_) {}),
        builder: (trucks) {
          final picked = _lines.map((l) => l.vehicleId).toSet();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            SearchPickerField<String>(
              label: '${tr('Client')} *',
              icon: Iconsax.building,
              value: _clientId,
              options: [for (final c in clients) PickerOption(c.str('id')!, c.str('name') ?? '')],
              onChanged: (v) => setState(() => _clientId = v),
            ),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'TRANSIT', label: Text(tr('Transit')), icon: const Icon(Iconsax.global, size: 18)),
                ButtonSegment(value: 'LOCAL', label: Text(tr('Local')), icon: const Icon(Iconsax.location, size: 18)),
              ],
              selected: {_operation},
              showSelectedIcon: false,
              onSelectionChanged: (s) => setState(() => _operation = s.first),
            ),
            const SizedBox(height: 6),
            Text(tr('Which compliance the trucks are checked against'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            SectionHeader(tr('Trucks'), count: _lines.length),
            for (final (i, l) in _lines.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SectionCard(
                  title: '${tr('Truck')} ${i + 1}',
                  icon: Iconsax.truck,
                  trailing: _lines.length == 1
                      ? null
                      : IconButton(
                          tooltip: tr('Remove'),
                          onPressed: () => setState(() => _lines.removeAt(i)),
                          icon: const Icon(Iconsax.trash, size: 18),
                        ),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    SearchPickerField<String>(
                      label: '${tr('Truck')} *',
                      icon: Iconsax.truck,
                      searchHint: tr('Search truck, driver or trailer'),
                      value: l.vehicleId,
                      options: [
                        for (final t in trucks)
                          if (t['booking'] == null && (t.str('id') == l.vehicleId || !picked.contains(t.str('id'))))
                            PickerOption(
                              t.str('id')!,
                              PlateChip.format(t.str('registrationNumber') ?? ''),
                              subtitle: [
                                t.str('assignedTrailerRegistration'),
                                t.str('assignedDriverName'),
                                if (t.str('coordinatorName') != null) '${tr('TC')} ${t.str('coordinatorName')}',
                                if (t['onTrip'] == true) '${tr('on a trip')}${t.date('freeAt') != null ? ' · ${tr('free')} ${fmtDate(t.date('freeAt'), lang: tr.lang)}' : ''}',
                              ].whereType<String>().join(' · '),
                              keywords: [t.str('assignedTrailerRegistration'), t.str('assignedDriverName'), t.str('coordinatorName')].whereType<String>().join(' '),
                            ),
                      ],
                      onChanged: (v) => setState(() {
                        l.vehicleId = v;
                        // A truck on a trip is free when that trip is due to arrive.
                        final t = trucks.where((x) => x.str('id') == v).firstOrNull;
                        if (l.eta == null && t?.date('freeAt') != null) l.eta = t!.date('freeAt')!.toLocal();
                      }),
                    ),
                    if (l.vehicleId != null)
                      Builder(builder: (context) {
                        final t = trucks.where((x) => x.str('id') == l.vehicleId).firstOrNull;
                        if (t == null) return const SizedBox.shrink();
                        return Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Wrap(spacing: 6, runSpacing: 6, children: [
                            Tag(t.str('assignedTrailerRegistration') ?? tr('No trailer hooked'), color: t.str('assignedTrailerRegistration') == null ? Accents.red : Accents.slate, icon: Iconsax.box),
                            Tag(t.str('assignedDriverName') ?? tr('No driver'), color: t.str('assignedDriverName') == null ? Accents.red : Accents.slate, icon: Iconsax.user),
                            if (t.str('coordinatorName') != null) Tag('${tr('TC')} ${t.str('coordinatorName')}', color: Accents.blue, icon: Iconsax.headphone),
                          ]),
                        );
                      }),
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: () => _pickEta(l),
                      icon: const Icon(Iconsax.calendar_1, size: 18),
                      label: Text(l.eta == null ? '${tr('ETA — when the truck is free')} *' : 'ETA ${fmtDate(l.eta, lang: tr.lang)}'),
                    ),
                    const SizedBox(height: 10),
                    Row(children: [
                      Expanded(child: TextField(controller: l.weight, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: tr('Weight (kg)')))),
                      const SizedBox(width: 10),
                      Expanded(child: TextField(controller: l.location, decoration: InputDecoration(labelText: tr('Current location')))),
                    ]),
                  ]),
                ),
              ),
            OutlinedButton.icon(
              onPressed: _lines.length >= 20 ? null : () => setState(() => _lines.add(_Line())),
              icon: const Icon(Iconsax.add, size: 18),
              label: Text(tr('Add another truck')),
            ),
            const SizedBox(height: 12),
            TextField(controller: _notes, minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Notes (optional)'))),
            if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _saving ? null : () => _save(trucks),
              child: Text(_saving ? tr('Saving…') : (_lines.length == 1 ? tr('Book truck') : '${tr('Book')} ${_lines.length} ${tr('trucks')}')),
            ),
          ]);
        },
      ),
    );
  }
}
