// Drivers, as on the web Drivers page:
//   • truck history: who replaced whom on each truck, and where the driver who
//     came off went (GET /fleet/driver-exchanges)
//   • the reserve pool: reserve drivers with no truck that any TC can pick
//     (POST /fleet/drivers/:id/reserve), kept by the Driver Pool duty
//   • add a driver (POST /fleet/drivers) and create a driver login
//     (POST /fleet/drivers/:id/create-login)
import 'dart:async';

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
import 'add_driver_form.dart';

/// May add drivers and keep the reserve pool (full driver management or the Driver Pool duty).
bool canKeepDriverPool(Session session) => session.canAny(['fleet.driver.manage', 'fleet.driver.pool.manage']);

/// May create a driver login.
bool canCreateDriverLogin(Session session) => session.canAny(['fleet.driver.manage', 'fleet.driver.password.reset', 'fleet.driver.pool.manage']);

/// "Last: T 100 AAA · 14 Nov" for a driver without a truck, or null.
String? lastTruckLine(Json driver, Tr tr) {
  final last = driver.obj('lastTruck');
  final reg = last?.str('registrationNumber');
  if (reg == null) return null;
  final until = last?.date('until');
  return '${tr('Last truck')}: $reg${until == null ? '' : ' · ${fmtDateTime(until, lang: tr.lang).split(',').first}'}';
}

// ── Truck history ───────────────────────────────────────────────────────────

final _exchangesProvider = FutureProvider.autoDispose.family<List<Json>, ({String? driverId, int days})>((ref, q) async {
  return asJsonList(await ref.watch(apiProvider).get('/fleet/driver-exchanges', query: {
    'days': '${q.days}',
    if (q.driverId != null) 'driverId': q.driverId!,
  }));
});

/// Opens the exchange history: one driver's every truck, or every truck in view.
Future<void> openDriverHistory(BuildContext context, {String? driverId, String? title}) => Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => DriverHistoryScreen(driverId: driverId, title: title)),
    );

class DriverHistoryScreen extends ConsumerStatefulWidget {
  const DriverHistoryScreen({super.key, this.driverId, this.title});
  final String? driverId;
  final String? title;

  @override
  ConsumerState<DriverHistoryScreen> createState() => _DriverHistoryScreenState();
}

class _DriverHistoryScreenState extends ConsumerState<DriverHistoryScreen> {
  int _days = 365;
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final key = (driverId: widget.driverId, days: _days);
    return Scaffold(
      appBar: AppBar(title: Text(widget.title == null ? tr('Driver exchange history') : '${tr('Truck history')} · ${widget.title}')),
      body: AsyncBody<List<Json>>(
        value: ref.watch(_exchangesProvider(key)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_exchangesProvider(key).future).then((_) {}),
        builder: (events) {
          final q = _query.toLowerCase();
          final rows = events.where((e) {
            if (q.isEmpty) return true;
            return [e.str('truck'), e.obj('incoming')?.str('name'), e.obj('outgoing')?.str('name'), e.obj('outgoing')?.obj('wentTo')?.str('label'), e.str('reason'), e.str('by')]
                .whereType<String>()
                .any((s) => s.toLowerCase().contains(q));
          }).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
            Text(tr('Who replaced whom on each truck, and where the driver who came off went'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, fontSize: 13)),
            const SizedBox(height: 12),
            SearchField(hint: tr('Search truck, driver, reason…'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 10),
            FilterPills<int>(
              options: const [30, 90, 365, 3650],
              value: _days,
              label: (d) => switch (d) { 30 => tr('30 days'), 90 => tr('3 months'), 365 => tr('12 months'), _ => tr('Everything') },
              onChanged: (d) => setState(() => _days = d),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('No driver changes in this period'), icon: Iconsax.arrow_swap_horizontal),
            for (final e in rows) Padding(padding: const EdgeInsets.only(bottom: 8), child: _ExchangeCard(event: e)),
          ]);
        },
      ),
    );
  }
}

const _wentColour = {'TRUCK': Accents.blue, 'POOL': Accents.teal, 'FORMER': Accents.red, 'NONE': Accents.slate, 'NEW': Accents.slate};

class _ExchangeCard extends ConsumerWidget {
  const _ExchangeCard({required this.event});
  final Json event;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final type = event.str('type');
    final (label, colour, icon) = switch (type) {
      'EXCHANGE' => (tr('Driver changed'), Accents.violet, Iconsax.arrow_swap_horizontal),
      'REMOVED' => (tr('Driver taken off'), Accents.amber, Iconsax.logout),
      _ => (tr('Driver put on'), Accents.green, Iconsax.login),
    };
    final incoming = event.obj('incoming');
    final outgoing = event.obj('outgoing');
    final went = outgoing?.obj('wentTo');
    final from = incoming?.obj('from');
    final at = event.date('at');
    return TileCard(
      title: '$label · ${event.str('truck') ?? ''}',
      subtitle: at == null ? null : fmtDateTime(at, lang: tr.lang),
      icon: icon,
      iconColor: colour,
      footer: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (incoming != null) ...[
          Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            Text('${tr('On')}: ${incoming.str('name') ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w700)),
            if (from != null) Tag('${tr('from')} ${tr(from.str('label') ?? '')}', color: _wentColour[from.str('kind')] ?? Accents.slate),
          ]),
          const SizedBox(height: 6),
        ],
        if (outgoing != null) ...[
          Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            Text('${tr('Off')}: ${outgoing.str('name') ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w700)),
            if (went != null) Tag('${tr('went to')} ${tr(went.str('label') ?? '')}', color: _wentColour[went.str('kind')] ?? Accents.slate),
          ]),
          const SizedBox(height: 6),
        ],
        if (event.str('reason') != null || event.str('by') != null)
          Text([event.str('reason'), if (event.str('by') != null) '${tr('by')} ${event.str('by')}'].whereType<String>().join(' · '),
              style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ]),
    );
  }
}

// ── Reserve pool ────────────────────────────────────────────────────────────

/// Puts a driver into the reserve pool or takes them out. Returns true when done.
Future<bool> setDriverReserve(BuildContext context, WidgetRef ref, Json driver, {required bool reserve}) async {
  final tr = ref.read(trProvider);
  final name = driver.str('displayName') ?? tr('This driver');
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      icon: Icon(reserve ? Iconsax.people : Iconsax.user_remove, size: 32, color: Accents.teal),
      title: Text(reserve ? tr('Put in the reserve pool?') : tr('Take out of the reserve pool?')),
      content: Text(reserve
          ? '$name ${tr('leaves their TC and becomes a reserve driver that any Transport Coordinator can pick for a truck.')}'
          : '$name ${tr('goes back to a normal (General) driver and no longer shows to every TC.')}'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(reserve ? tr('Put in pool') : tr('Take out'))),
      ],
    ),
  );
  if (ok != true) return false;
  try {
    await ref.read(apiProvider).post('/fleet/drivers/${driver.str('id')}/reserve', {'reserve': reserve});
    if (context.mounted) showMessage(context, reserve ? tr('Driver is in the reserve pool') : tr('Driver taken out of the reserve pool'));
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
}

// ── Driver login ────────────────────────────────────────────────────────────

/// Creates a login for a driver who has none and shows the details once.
Future<bool> createDriverLogin(BuildContext context, WidgetRef ref, Json driver) async {
  final tr = ref.read(trProvider);
  final name = driver.str('displayName') ?? tr('This driver');
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      icon: const Icon(Iconsax.user_add, size: 32),
      title: Text(tr('Create a login?')),
      content: Text('$name ${tr('gets a FleetOps login for the driver app, so you can chat.')}'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Create login'))),
      ],
    ),
  );
  if (ok != true) return false;
  try {
    final result = asJson(await ref.read(apiProvider).post('/fleet/drivers/${driver.str('id')}/create-login', {}));
    final username = result.str('loginIdentifier') ?? '—';
    final password = result.str('temporaryPassword') ?? '—';
    if (!context.mounted) return true;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Iconsax.tick_circle, color: Accents.green, size: 32),
        title: Text('${tr('Login created')}: $name'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Give these to the driver now; they are shown only once. The driver changes the password at first sign-in.')),
          const SizedBox(height: 12),
          InfoTile(label: tr('Username'), value: username, icon: Iconsax.user),
          const SizedBox(height: 8),
          InfoTile(label: tr('Temporary password'), value: password, icon: Iconsax.key),
        ]),
        actions: [
          TextButton(onPressed: () => Clipboard.setData(ClipboardData(text: '$username / $password')), child: Text(tr('Copy'))),
          FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Done'))),
        ],
      ),
    );
    return true;
  } catch (e) {
    if (context.mounted) showMessage(context, e.toString(), error: true);
    return false;
  }
}

// ── Add a driver ────────────────────────────────────────────────────────────

/// The add-driver form (add_driver_form.dart). Returns true when a driver was added.
Future<bool> addDriver(BuildContext context, {required String title}) => openAddDriverForm(context, title: title);
