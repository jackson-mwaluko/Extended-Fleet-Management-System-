// The two special-duty dashboards, as on the web — each only for its duty:
//
//   Fleet Register (Fleet Asset Officer, fleet.register.view)
//     trucks and trailers with their pictures, what was added and when, who
//     added it, its driver or hooked truck, and whether Compliance has its
//     documents. GET /fleet/register/summary
//     Add a truck or trailer from the phone (POST /fleet/vehicles, /fleet/trailers),
//     with a photo; Compliance is told about every new one.
//
//   Driver Pool (Driver Pool Officer, fleet.driver.pool.manage)
//     the reserve pool with avatars and last trucks, new drivers, drivers who
//     cannot sign in, and the latest driver changes.
//     GET /fleet/driver-pool/summary, /fleet/driver-exchanges
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_field.dart';
import '../../widgets/document_field.dart';
import 'pool_requests.dart';
import '../../widgets/ui.dart';
import 'driver_pool.dart';

bool canSeeFleetRegister(Session s) => s.can('fleet.register.view');
bool canSeeDriverPoolBoard(Session s) => s.can('fleet.driver.pool.manage');

const _truckPicture = 'assets/images/fleet-truck-tractor.webp';
const _trailerPicture = 'assets/images/fleet-trailer-side.webp';
const _driverPicture = 'assets/images/driver-avatar.webp';
const _trailerColour = Color(0xFF0891B2);

String _date(BuildContext context, Tr tr, Object? v) {
  final d = v is DateTime ? v : DateTime.tryParse('${v ?? ''}');
  return d == null ? '—' : fmtDateTime(d, lang: tr.lang).split(',').first;
}

/// A truck or trailer picture: its own photo, or the standard one.
class AssetPic extends ConsumerWidget {
  const AssetPic({super.key, this.trailer = false, this.photoUrl, this.height = 90, this.width});
  final bool trailer;
  final String? photoUrl;
  final double height;
  final double? width;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheme = Theme.of(context).colorScheme;
    final url = ref.watch(apiProvider).absoluteUrl(photoUrl);
    final fallback = Image.asset(trailer ? _trailerPicture : _truckPicture, fit: BoxFit.contain);
    return Container(
      height: height,
      width: width,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: scheme.primary.withValues(alpha: .06), borderRadius: BorderRadius.circular(14)),
      padding: url == null ? const EdgeInsets.all(6) : EdgeInsets.zero,
      child: url == null
          ? fallback
          : Image.network(url, fit: BoxFit.cover, errorBuilder: (_, _, _) => Padding(padding: const EdgeInsets.all(6), child: fallback)),
    );
  }
}

/// A round driver photo, or the standard avatar, with a coloured ring.
class DriverPic extends ConsumerWidget {
  const DriverPic({super.key, this.photoUrl, this.size = 44, this.ring, this.grey = false});
  final String? photoUrl;
  final double size;
  final Color? ring;
  final bool grey;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final url = ref.watch(apiProvider).absoluteUrl(photoUrl);
    final ImageProvider image = url == null ? const AssetImage(_driverPicture) : NetworkImage(url);
    Widget pic = CircleAvatar(radius: size / 2, backgroundImage: image, onBackgroundImageError: (_, _) {}, backgroundColor: Theme.of(context).colorScheme.surface);
    if (grey) pic = ColorFiltered(colorFilter: const ColorFilter.matrix([0.33, 0.33, 0.33, 0, 0, 0.33, 0.33, 0.33, 0, 0, 0.33, 0.33, 0.33, 0, 0, 0, 0, 0, 1, 0]), child: pic);
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: ring ?? Theme.of(context).colorScheme.primary.withValues(alpha: .4), width: 2)),
      child: pic,
    );
  }
}

class _Locked extends ConsumerWidget {
  const _Locked({required this.title, required this.duty});
  final String title;
  final String duty;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr(title))),
      body: EmptyView(title: '${tr('This page is for')} ${tr(duty)}', icon: Iconsax.lock),
    );
  }
}

// ── Fleet Register ──────────────────────────────────────────────────────────

final _registerProvider = FutureProvider.autoDispose.family<Json, int>((ref, days) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/register/summary', query: {'days': '$days'}, cache: false));
});

class FleetRegisterScreen extends ConsumerStatefulWidget {
  const FleetRegisterScreen({super.key});

  @override
  ConsumerState<FleetRegisterScreen> createState() => _FleetRegisterScreenState();
}

class _FleetRegisterScreenState extends ConsumerState<FleetRegisterScreen> {
  int _days = 90;
  String _filter = 'ALL';
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    if (!canSeeFleetRegister(ref.watch(sessionProvider))) return const _Locked(title: 'Fleet Register', duty: 'Fleet Asset Officers');
    final session = ref.watch(sessionProvider);
    final canTruck = session.can('fleet.vehicle.create');
    final canTrailer = session.can('fleet.trailer.create');
    Future<void> add(bool trailer) async {
      if (await addFleetAsset(context, trailer: trailer, title: trailer ? tr('Add trailer') : tr('Add truck'))) ref.invalidate(_registerProvider);
    }
    return Scaffold(
      appBar: AppBar(title: Text(tr('Fleet Register'))),
      floatingActionButton: canTruck || canTrailer
          ? FloatingActionButton.extended(
              icon: const Icon(Iconsax.add),
              label: Text(tr('Add')),
              onPressed: () async {
                if (canTruck != canTrailer) return add(canTrailer);
                final pick = await showActionSheet<bool>(context, title: tr('Add to the fleet'), builder: (ctx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  ListTile(contentPadding: EdgeInsets.zero, leading: const AssetPic(height: 40, width: 64), title: Text(tr('Add truck'), style: const TextStyle(fontWeight: FontWeight.w800)), onTap: () => Navigator.pop(ctx, false)),
                  ListTile(contentPadding: EdgeInsets.zero, leading: const AssetPic(trailer: true, height: 40, width: 64), title: Text(tr('Add trailer'), style: const TextStyle(fontWeight: FontWeight.w800)), onTap: () => Navigator.pop(ctx, true)),
                ]));
                if (pick != null) await add(pick);
              },
            )
          : null,
      body: AsyncBody<Json>(
        value: ref.watch(_registerProvider(_days)),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_registerProvider(_days).future).then((_) {}),
        builder: (data) {
          final t = data.obj('totals') ?? const {};
          final a = data.obj('added') ?? const {};
          final g = data.obj('gaps') ?? const {};
          final q = _query.toLowerCase().replaceAll(' ', '');
          final rows = data.list('recent').where((r) {
            if (_filter == 'TRUCK' && r.str('kind') != 'TRUCK') return false;
            if (_filter == 'TRAILER' && r.str('kind') != 'TRAILER') return false;
            if (_filter == 'MISSING' && (r.number('complianceDocuments') ?? 0) > 0) return false;
            if (q.isEmpty) return true;
            return [r.str('registrationNumber'), r.str('description'), r.str('addedBy'), r.str('hookedTo'), r.obj('driver')?.str('name')]
                .whereType<String>()
                .any((s) => s.toLowerCase().replaceAll(' ', '').contains(q));
          }).toList();
          int n(Json m, String k) => (m.number(k) ?? 0).toInt();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 96), children: [
            Text(tr('Every truck and trailer on the books, what was added and when, and what Compliance still needs.'),
                style: TextStyle(fontSize: 13, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: _FleetTotal(trailer: false, total: n(t, 'trucks'), status: t.obj('truckStatus') ?? const {}, onTap: () => setState(() => _filter = _filter == 'TRUCK' ? 'ALL' : 'TRUCK'))),
              const SizedBox(width: 10),
              Expanded(child: _FleetTotal(trailer: true, total: n(t, 'trailers'), status: t.obj('trailerStatus') ?? const {}, onTap: () => setState(() => _filter = _filter == 'TRAILER' ? 'ALL' : 'TRAILER'))),
            ]).animateIn(0),
            const SizedBox(height: 12),
            KpiGrid(children: [
              KpiTile(label: tr('Added in 30 days'), value: n(a, 'trucks30') + n(a, 'trailers30'), icon: Iconsax.add_circle, color: Accents.green),
              KpiTile(label: tr('Added this month'), value: n(a, 'trucksMonth') + n(a, 'trailersMonth'), icon: Iconsax.calendar_1, color: Accents.violet),
              KpiTile(label: tr('No compliance documents'), value: n(g, 'withoutCompliance'), icon: Iconsax.shield_cross, color: Accents.red, onTap: () => setState(() => _filter = 'MISSING')),
              KpiTile(label: tr('Trucks without a TC'), value: n(g, 'trucksNoTc'), icon: Iconsax.user_minus, color: Accents.amber),
            ]),
            const SizedBox(height: 14),
            Text(tr('Latest additions'), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
            const SizedBox(height: 8),
            SearchField(hint: tr('Search plate, make, driver, who added…'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 8),
            FilterPills<String>(
              options: const ['ALL', 'TRUCK', 'TRAILER', 'MISSING'],
              value: _filter,
              label: (k) => switch (k) { 'TRUCK' => tr('Trucks'), 'TRAILER' => tr('Trailers'), 'MISSING' => tr('No documents'), _ => tr('All') },
              onChanged: (k) => setState(() => _filter = k),
            ),
            const SizedBox(height: 8),
            FilterPills<int>(
              options: const [30, 90, 180, 365],
              value: _days,
              label: (d) => switch (d) { 30 => tr('30 days'), 90 => tr('3 months'), 180 => tr('6 months'), _ => tr('12 months') },
              onChanged: (d) => setState(() => _days = d),
            ),
            const SizedBox(height: 12),
            if (rows.isEmpty) EmptyView(title: tr('Nothing added in this period matches.'), icon: Iconsax.truck),
            for (var i = 0; i < rows.length; i++) Padding(padding: const EdgeInsets.only(bottom: 10), child: _AdditionCard(r: rows[i]).animateIn(i % 10)),
          ]);
        },
      ),
    );
  }
}

class _FleetTotal extends ConsumerWidget {
  const _FleetTotal({required this.trailer, required this.total, required this.status, required this.onTap});
  final bool trailer;
  final int total;
  final Json status;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final colour = trailer ? _trailerColour : Theme.of(context).colorScheme.primary;
    final top = status.entries.toList()..sort((x, y) => ((y.value as num?) ?? 0).compareTo((x.value as num?) ?? 0));
    return Material(
      color: Theme.of(context).colorScheme.surface,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), border: Border.all(color: Theme.of(context).dividerColor)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            AssetPic(trailer: trailer, height: 70),
            const SizedBox(height: 8),
            Text(trailer ? tr('Total trailers') : tr('Total trucks'), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            Text('$total', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w900, color: colour, height: 1.1)),
            const SizedBox(height: 4),
            for (final e in top.take(3))
              Text('${tr.code(e.key)} ${e.value}', style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.onSurfaceVariant), maxLines: 1, overflow: TextOverflow.ellipsis),
          ]),
        ),
      ),
    );
  }
}

class _AdditionCard extends ConsumerWidget {
  const _AdditionCard({required this.r});
  final Json r;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final truck = r.str('kind') == 'TRUCK';
    final docs = (r.number('complianceDocuments') ?? 0).toInt();
    final driver = r.obj('driver');
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: Theme.of(context).dividerColor)),
      child: Row(children: [
        Stack(children: [
          AssetPic(trailer: !truck, photoUrl: r.str('photoUrl'), height: 78, width: 108),
          Positioned(
            left: 6, bottom: 6,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(color: const Color(0xC70F172A), borderRadius: BorderRadius.circular(6)),
              child: Text(r.str('registrationNumber') ?? '', style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w900)),
            ),
          ),
        ]),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(r.str('description') ?? tr('No make / model yet'), style: const TextStyle(fontWeight: FontWeight.w800), maxLines: 1, overflow: TextOverflow.ellipsis)),
              Tag(truck ? tr('Truck') : tr('Trailer'), color: truck ? scheme.primary : _trailerColour),
            ]),
            Text('${tr('Added')} ${_date(context, tr, r['createdAt'])}${r.str('addedBy') == null ? '' : ' · ${r.str('addedBy')}'}',
                style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant), maxLines: 1, overflow: TextOverflow.ellipsis),
            const SizedBox(height: 6),
            Row(children: [
              if (truck && driver != null) ...[
                DriverPic(photoUrl: driver.str('photoUrl'), size: 22),
                const SizedBox(width: 6),
                Expanded(child: Text(driver.str('name') ?? '', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700), maxLines: 1, overflow: TextOverflow.ellipsis)),
              ] else if (truck)
                Expanded(child: Text(tr('No driver yet'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Accents.amber)))
              else
                Expanded(child: Text(r.str('hookedTo') == null ? tr('Not hooked') : '${tr('On')} ${r.str('hookedTo')}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700), maxLines: 1)),
              Tag(docs == 0 ? tr('No documents') : '$docs ${tr('docs')}', color: docs == 0 ? Accents.red : Accents.green),
            ]),
          ]),
        ),
      ]),
    );
  }
}

// ── Driver Pool ─────────────────────────────────────────────────────────────

final _poolProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/fleet/driver-pool/summary', cache: false));
});
final _changesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  try {
    return asJsonList(await ref.watch(apiProvider).get('/fleet/driver-exchanges', query: {'days': '30'}, cache: false)).take(8).toList();
  } catch (_) {
    return const [];
  }
});

class DriverPoolScreen extends ConsumerWidget {
  const DriverPoolScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    if (!canSeeDriverPoolBoard(session)) return const _Locked(title: 'Driver Pool', duty: 'Driver Pool Officers');
    void reload() {
      ref.invalidate(_poolProvider);
      ref.invalidate(_changesProvider);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('Driver Pool')), actions: [
        IconButton(tooltip: tr('Driver requests'), onPressed: () => openPoolRequests(context), icon: const Icon(Iconsax.directbox_receive)),
        IconButton(tooltip: tr('Driver exchange history'), onPressed: () => openDriverHistory(context), icon: const Icon(Iconsax.arrow_swap_horizontal)),
      ]),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          if (await addDriver(context, title: tr('Add driver'))) reload();
        },
        icon: const Icon(Iconsax.user_add),
        label: Text(tr('Add driver')),
      ),
      body: AsyncBody<Json>(
        value: ref.watch(_poolProvider),
        skeletonHeader: false,
        onRefresh: () async {
          reload();
          await ref.read(_poolProvider.future);
        },
        builder: (data) {
          final t = data.obj('totals') ?? const {};
          final a = data.obj('added') ?? const {};
          final pool = data.list('pool');
          final recent = data.list('recent');
          final noLogin = data.list('noLogin');
          final changes = ref.watch(_changesProvider).value ?? const <Json>[];
          int n(Json m, String k) => (m.number(k) ?? 0).toInt();
          Widget heading(String text, {String? sub, Color? colour}) => Padding(
                padding: const EdgeInsets.only(top: 16, bottom: 8),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(text, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: colour)),
                  if (sub != null) Text(sub, style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
                ]),
              );
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 96), children: [
            Text(tr('Your drivers at a glance: the reserve pool every TC can pick from, new drivers, logins and the latest driver changes.'),
                style: TextStyle(fontSize: 13, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            const SizedBox(height: 12),
            KpiGrid(children: [
              KpiTile(label: tr('Active drivers'), value: n(t, 'drivers'), icon: Iconsax.driving, color: Accents.violet),
              KpiTile(label: tr('Reserve pool'), value: n(t, 'inPool'), icon: Iconsax.people, color: Accents.teal),
              KpiTile(label: tr('Without a truck'), value: n(t, 'noTruck'), icon: Iconsax.truck_remove, color: Accents.amber),
              KpiTile(label: tr('No login'), value: n(t, 'noLogin'), icon: Iconsax.key_square, color: Accents.violet),
              KpiTile(label: tr('Added in 30 days'), value: n(a, 'added30'), icon: Iconsax.user_add, color: Accents.green),
              KpiTile(label: tr('Licence ending'), value: n(t, 'licenceExpiring'), icon: Iconsax.calendar_remove, color: Accents.red),
            ]),

            heading(tr('Reserve pool'), sub: tr('Reserve drivers with no truck. Every Transport Coordinator can pick them for a truck.'), colour: Accents.teal),
            if (pool.isEmpty) Text(tr('The pool is empty.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            if (pool.isNotEmpty)
              SizedBox(
                height: 212,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: pool.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 10),
                  itemBuilder: (_, i) => SizedBox(
                    width: 220,
                    child: _DriverCard(d: pool[i], ring: Accents.teal, actions: [
                      Expanded(child: OutlinedButton(onPressed: () => openDriverHistory(context, driverId: pool[i].str('id'), title: pool[i].str('name')), child: Text(tr('History')))),
                      const SizedBox(width: 6),
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () async {
                            if (await setDriverReserve(context, ref, {'id': pool[i].str('id'), 'displayName': pool[i].str('name')}, reserve: false)) reload();
                          },
                          child: Text(tr('Take out')),
                        ),
                      ),
                    ]),
                  ),
                ),
              ),

            heading(tr('Recently added'), colour: Accents.green),
            for (final d in recent.take(8))
              Padding(padding: const EdgeInsets.only(bottom: 8), child: _DriverRow(d: d)),

            heading(tr('Cannot sign in yet'), sub: '${n(t, 'noLogin')} ${tr('drivers without a login')}', colour: Accents.violet),
            if (noLogin.isEmpty) Text(tr('Every driver has a login.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            for (final d in noLogin.take(6))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: _DriverRow(
                  d: d,
                  grey: true,
                  trailing: TextButton(
                    onPressed: () async {
                      if (await createDriverLogin(context, ref, {'id': d.str('id'), 'displayName': d.str('name')})) reload();
                    },
                    child: Text(tr('Create login')),
                  ),
                ),
              ),

            heading(tr('Latest driver changes'), sub: tr('Last 30 days')),
            if (changes.isEmpty) Text(tr('No driver changes in the last 30 days.'), style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            for (final e in changes)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: Theme.of(context).dividerColor)),
                  child: Row(children: [
                    const AssetPic(height: 36, width: 56),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('${e.str('truck') ?? ''} · ${_date(context, tr, e['at'])}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                        Text('${e.obj('outgoing')?.str('name') ?? '—'} → ${e.obj('incoming')?.str('name') ?? tr('nobody')}',
                            style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant), maxLines: 1, overflow: TextOverflow.ellipsis),
                      ]),
                    ),
                    if (e.obj('outgoing')?.obj('wentTo') != null) Tag(tr(e.obj('outgoing')!.obj('wentTo')!.str('label') ?? ''), color: Accents.teal),
                  ]),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

class _DriverCard extends ConsumerWidget {
  const _DriverCard({required this.d, required this.ring, required this.actions});
  final Json d;
  final Color ring;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final last = d.obj('lastTruck');
    final truck = d.obj('truck');
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: Theme.of(context).dividerColor)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          DriverPic(photoUrl: d.str('photoUrl'), size: 44, ring: ring),
          const SizedBox(width: 8),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(d.str('name') ?? '', style: const TextStyle(fontWeight: FontWeight.w900), maxLines: 1, overflow: TextOverflow.ellipsis),
              Text(d.str('phone') ?? tr('No phone'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
            ]),
          ),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          AssetPic(photoUrl: truck?.str('photoUrl'), height: 36, width: 56),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              truck != null ? truck.str('registrationNumber') ?? '' : last?.str('registrationNumber') != null ? '${tr('Last truck')}: ${last!.str('registrationNumber')}' : tr('Never had a truck'),
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800), maxLines: 2,
            ),
          ),
        ]),
        const Spacer(),
        Row(children: actions),
      ]),
    );
  }
}

class _DriverRow extends ConsumerWidget {
  const _DriverRow({required this.d, this.grey = false, this.trailing});
  final Json d;
  final bool grey;
  final Widget? trailing;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final login = d['hasLogin'] == true;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Theme.of(context).dividerColor)),
      child: Row(children: [
        DriverPic(photoUrl: d.str('photoUrl'), size: 40, grey: grey, ring: login ? Accents.green : const Color(0xFFCBD5E1)),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Flexible(child: Text(d.str('name') ?? '', style: const TextStyle(fontWeight: FontWeight.w800), maxLines: 1, overflow: TextOverflow.ellipsis)),
              if (d['inPool'] == true) ...[const SizedBox(width: 6), Tag(tr('Pool'), color: Accents.teal)],
            ]),
            Text(
              [d.obj('truck')?.str('registrationNumber') ?? tr('No truck'), '${tr('Added')} ${_date(context, tr, d['createdAt'])}'].join(' · '),
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant), maxLines: 1, overflow: TextOverflow.ellipsis,
            ),
          ]),
        ),
        ?trailing,
      ]),
    );
  }
}

// ── Add a truck or trailer ──────────────────────────────────────────────────

/// Opens the form; true when one was added.
Future<bool> addFleetAsset(BuildContext context, {required bool trailer, required String title}) async =>
    await showActionSheet<bool>(context, title: title, builder: (_) => _AddAssetForm(trailer: trailer)) == true;

const _ownership = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];

class _AddAssetForm extends ConsumerStatefulWidget {
  const _AddAssetForm({required this.trailer});
  final bool trailer;

  @override
  ConsumerState<_AddAssetForm> createState() => _AddAssetFormState();
}

class _AddAssetFormState extends ConsumerState<_AddAssetForm> {
  final _c = {for (final k in ['plate', 'make', 'model', 'year', 'chassis', 'owner', 'type', 'axles', 'payload']) k: TextEditingController()};
  String _ownershipType = 'OWNED';
  XFile? _photo;
  XFile? _card; // the registration card: photo or PDF
  bool _saving = false;

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  String _t(String k) => _c[k]!.text.trim();

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    if (_t('plate').length < 3) {
      showMessage(context, tr('Enter the registration number'), error: true);
      return;
    }
    setState(() => _saving = true);
    try {
      final api = ref.read(apiProvider);
      Map<String, dynamic>? up;
      if (_photo != null) up = await api.upload(_photo!, path: '/fleet/uploads/vehicle-photo');
      final year = int.tryParse(_t('year'));
      final body = <String, Object?>{
        'registrationNumber': _t('plate'),
        if (_t('make').isNotEmpty) 'make': _t('make'),
        if (_t('model').isNotEmpty) 'model': _t('model'),
        'year': ?year,
        if (_t('chassis').isNotEmpty) 'chassisNumber': _t('chassis'),
        'ownershipType': _ownershipType,
        if (_ownershipType != 'OWNED' && _t('owner').isNotEmpty) 'ownerName': _t('owner'),
        if (widget.trailer && _t('type').isNotEmpty) 'trailerType': _t('type'),
        if (widget.trailer) 'axles': ?int.tryParse(_t('axles')),
        'payloadCapacity': ?num.tryParse(_t('payload')),
        if (up != null) 'photoUrl': up['url'],
        if (up != null) 'photoKey': up['key'],
      };
      final created = await api.post(widget.trailer ? '/fleet/trailers' : '/fleet/vehicles', body);
      // The registration card goes to the Compliance register, for Compliance to check.
      final newId = created is Map ? created['id']?.toString() : null;
      String note = tr('added. Compliance has been told to add its documents.');
      if (_card != null && newId != null) {
        try {
          final up = await api.upload(_card!);
          await api.put('/fleet/${widget.trailer ? 'trailers' : 'vehicles'}/$newId/card', {'fileUrl': up['url'], 'fileKey': up['key'], 'fileName': up['fileName'] ?? _card!.name, 'number': _t('plate').toUpperCase()});
          note = tr('added with its registration card. Compliance will check it.');
        } catch (e) {
          note = '${tr('added, but the card did not upload')}: $e';
        }
      }
      if (!mounted) return;
      showMessage(context, '${_t('plate').toUpperCase()} $note');
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    Widget field(String k, String label, {bool number = false, bool caps = false}) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(
            controller: _c[k],
            keyboardType: number ? TextInputType.number : TextInputType.text,
            textCapitalization: caps ? TextCapitalization.characters : TextCapitalization.words,
            decoration: InputDecoration(labelText: label, isDense: true),
          ),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Center(child: AssetPic(trailer: widget.trailer, height: 80, width: 150)),
      const SizedBox(height: 12),
      field('plate', '${tr('Registration number')} *', caps: true),
      Row(children: [
        Expanded(child: field('make', tr('Make'))),
        const SizedBox(width: 8),
        Expanded(child: field('model', tr('Model'))),
      ]),
      Row(children: [
        Expanded(child: field('year', tr('Year'), number: true)),
        const SizedBox(width: 8),
        Expanded(flex: 2, child: field('chassis', tr('Chassis number'), caps: true)),
      ]),
      if (widget.trailer)
        Row(children: [
          Expanded(flex: 2, child: field('type', tr('Trailer type (e.g. flatbed, skeletal)'))),
          const SizedBox(width: 8),
          Expanded(child: field('axles', tr('Axles'), number: true)),
        ]),
      field('payload', tr('Payload capacity (tonnes)'), number: true),
      Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: DropdownButtonFormField<String>(
          initialValue: _ownershipType,
          decoration: InputDecoration(labelText: tr('Ownership'), isDense: true),
          items: [for (final o in _ownership) DropdownMenuItem(value: o, child: Text(tr.code(o)))],
          onChanged: (v) => setState(() => _ownershipType = v ?? 'OWNED'),
        ),
      ),
      if (_ownershipType != 'OWNED') field('owner', tr('Owner / leasing company')),
      PhotoField(label: tr('Photo (optional)'), file: _photo, onChanged: (f) => setState(() => _photo = f)),
      const SizedBox(height: 12),
      DocumentField(label: widget.trailer ? 'Trailer registration card (photo or PDF)' : 'Truck registration card (photo or PDF)', file: _card, onChanged: (f) => setState(() => _card = f)),
      const SizedBox(height: 8),
      Text(tr('Compliance is told about every new truck and trailer so they add its documents.'), style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 12),
      FilledButton.icon(
        onPressed: _saving ? null : _save,
        icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.add_circle),
        label: Text(_saving ? tr('Saving…') : widget.trailer ? tr('Add trailer') : tr('Add truck')),
      ),
    ]);
  }
}
