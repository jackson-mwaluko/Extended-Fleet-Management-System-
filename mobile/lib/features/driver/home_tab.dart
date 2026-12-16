import '../../widgets/trip_route.dart';
import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/sync.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import '../chat/chat_data.dart';
import '../chat/chat_screen.dart';
import '../common/sync_status.dart';
import 'driver_data.dart';
import 'my_pay_screen.dart';
import 'me_tab.dart';
import 'forms/claims_forms.dart';
import 'forms/delay_form.dart';
import 'forms/fuel_form.dart';
import 'forms/odometer_form.dart';
import 'forms/road_assistance_form.dart';
import 'forms/workshop_form.dart';
import 'journey.dart';
import 'journey_actions.dart';
import 'post_trip_inspection_screen.dart';
import 'trip_timeline_screen.dart';
import '../ops/trip_plan_screen.dart';
import '../ops/trip_dates.dart';
import '../ops/trip_budget.dart';
import '../../core/theme.dart';

class DriverHomeTab extends ConsumerWidget {
  const DriverHomeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final home = ref.watch(driverHomeProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(
          tr('My Truck'),
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
        actions: [
          IconButton(
            onPressed: () => ref.invalidate(driverHomeProvider),
            icon: const Icon(Iconsax.refresh),
          ),
          const AlertsBell(),
        ],
      ),
      body: home.when(
        skipLoadingOnRefresh: true,
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorView(
          message: e.toString(),
          onRetry: () => ref.invalidate(driverHomeProvider),
        ),
        data: (data) => RefreshIndicator(
          onRefresh: () => ref.refresh(driverHomeProvider.future),
          child: _HomeBody(home: data),
        ),
      ),
    );
  }
}

class _HomeBody extends ConsumerWidget {
  const _HomeBody({required this.home});
  final DriverHome home;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final vehicle = home.vehicle;
    final trip = home.trip;
    const gap = SizedBox(height: 12);

    if (vehicle == null) {
      return ListView(
        padding: const EdgeInsets.all(16),
        children: [
          AlertStrip(
            message: tr(
              'No truck is currently assigned to your driver profile. When Fleet assigns or changes your truck, the new truck will appear here automatically at your next login.',
            ),
          ),
          gap,
          const _DriverPayLeaveCard(),
          gap,
          if (home.coordinator != null)
            _CoordinatorCard(coordinator: home.coordinator!),
        ],
      );
    }

    final alerts = _alerts(context, ref, tr);
    final sections = <Widget>[
      _TruckHeader(home: home),
      gap,
      const _DriverPayLeaveCard(),
      gap,
      if (alerts.isNotEmpty) ...[_AttentionStrip(alerts: alerts), gap],
      if (home.pendingInspection != null &&
          !ref
              .watch(syncProvider)
              .entries
              .any(
                (e) =>
                    e.kind == 'inspection' &&
                    e.refId == home.pendingInspection!.str('id'),
              )) ...[
        _InspectionRequiredCard(inspection: home.pendingInspection!),
        gap,
      ],
      if (trip == null)
        const _NoTripCard()
      else if (trip.str('status') == 'OFFERED_TO_DRIVER')
        _OfferCard(trip: trip)
      else ...[
        _TripCard(trip: trip),
        gap,
        if (!home.driverBlocked) _JourneyCard(trip: trip),
        // What the trip is planned to cost on the road, and whether Finance has released the mileage.
        if (trip.str('id') != null) TripBudgetLoader(tripId: trip.str('id')!),
        // Border in / out at each post on the route (Tunduma, Nakonde…); hidden on a local trip.
        if (!home.driverBlocked && trip.str('id') != null) ...[gap, TripDatesCard(tripId: trip.str('id')!, bordersOnly: true)],
      ],
      SectionHeader(tr('Quick actions')),
      _QuickActions(home: home),
      if (trip != null) ...[gap, _FuelCard(home: home)],
      if (home.coordinator != null) ...[
        gap,
        _CoordinatorCard(coordinator: home.coordinator!),
      ],
    ];
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 120),
      children: [
        for (var i = 0; i < sections.length; i++)
          sections[i] is SizedBox ? sections[i] : sections[i].animateIn(i ~/ 2),
      ],
    );
  }

  List<Widget> _alerts(BuildContext context, WidgetRef ref, Tr tr) {
    final out = <Widget>[];
    final restriction = home.activeRestriction;
    if (restriction != null) {
      out.add(
        AlertStrip(
          tone: AlertTone.error,
          message:
              '${tr.code(restriction.str('newStatus'))}: ${restriction.str('reason') ?? ''}${restriction.str('progressNote') != null ? ' — ${restriction.str('progressNote')}' : ''}',
        ),
      );
    }
    final hold = home.truckSheqHold;
    if (hold != null) {
      final label = hold.str('categoryLabel');
      out.add(
        AlertStrip(
          tone: AlertTone.error,
          message: '${tr('Truck on SHEQ hold')}: ${hold.str('reportNumber') ?? ''}${label != null ? ' · $label' : ''}. ${tr('No new trip until SHEQ resolves the case.')}',
        ),
      );
    }
    final readiness = home.readiness;
    if (readiness != null &&
        !(readiness.flag('eligible') && readiness.str('status') == 'READY')) {
      final blockers = readiness.list('blockers');
      final warnings = readiness.list('warnings');
      final reason =
          (blockers.isNotEmpty
                  ? blockers.first
                  : (warnings.isNotEmpty ? warnings.first : null))
              ?.str('reason');
      out.add(
        AlertStrip(
          tone: readiness.flag('eligible')
              ? AlertTone.warning
              : AlertTone.error,
          action: _needsLicenceUpdate(home.driver)
              ? TextButton(
                  onPressed: () => _editDriverDetails(context, ref),
                  child: Text(tr('Update now')),
                )
              : null,
          message:
              '${tr('Operational readiness')}: ${readiness.number('score')?.round() ?? '—'}/100${reason != null ? ' · $reason' : ''}',
        ),
      );
    }
    final overstay = home.trip?.obj('overstay');
    final overstayStatus = overstay?.str('status');
    if (overstay != null &&
        overstay.flag('configured') &&
        overstayStatus != 'ON_TRACK' &&
        overstayStatus != 'NOT_STARTED') {
      final review = overstay.str('reviewStatus');
      var message = tr.code(overstayStatus);
      if (review == 'PENDING_REVIEW')
        message += ' — ${tr('Explanation submitted, awaiting TC review')}';
      if (review == 'ACCEPTED')
        message += ' — ${tr('Explanation accepted by TC')}';
      if (review == 'RETURNED')
        message +=
            ' — ${tr('TC asked for more detail')}: ${overstay.str('reviewNote') ?? ''}';
      out.add(
        AlertStrip(
          tone: overstayStatus == 'WARNING'
              ? AlertTone.warning
              : AlertTone.error,
          icon: Iconsax.timer_1,
          message: message,
          action: overstay.flag('needsExplanation')
              ? TextButton(
                  onPressed: () => openDelayForm(context, ref, home.trip!),
                  child: Text(tr('Explain delay')),
                )
              : null,
        ),
      );
    }
    return out;
  }

  bool _needsLicenceUpdate(Json? driver) {
    if (driver == null) return false;
    final number = driver.str('licenceNumber')?.trim();
    final expiry = driver.date('licenceExpiry');
    return number == null || number.isEmpty || expiry == null ||
        !expiry.isAfter(DateTime.now());
  }

  Future<void> _editDriverDetails(BuildContext context, WidgetRef ref) async {
    final driver = home.driver;
    if (driver == null) return;
    final tr = ref.read(trProvider);
    final saved = await showActionSheet<bool>(
      context,
      title: tr('Update my Fleet details'),
      builder: (_) => DriverProfileForm(driver: driver),
    );
    if (saved == true) ref.invalidate(driverHomeProvider);
  }
}

class _DriverPayLeaveCard extends ConsumerWidget {
  const _DriverPayLeaveCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final payroll = ref.watch(myPayrollProvider);
    void openPay() => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MyPayScreen()));
    return SectionCard(
      title: tr('Pay, leave and loans'),
      icon: Iconsax.wallet_money,
      child: payroll.when(
        loading: () => const LinearProgressIndicator(),
        error: (_, __) => Row(children: [
          Expanded(child: Text(tr('Payroll and leave details are not linked yet.'))),
          IconButton(onPressed: () => ref.invalidate(myPayrollProvider), icon: const Icon(Iconsax.refresh)),
        ]),
        data: (data) {
          final salary = data.obj('salary');
          final history = data.list('payrollHistory');
          final balances = data.list('leaveBalances');
          final loans = data.list('loans');
          final currency = salary?.str('currency') ?? (history.isNotEmpty ? history.first.str('currency') : null) ?? 'TZS';
          final debt = loans.where((x) => !['SETTLED', 'REJECTED', 'CANCELLED'].contains(x.str('status'))).fold<double>(0, (sum, x) => sum + (x.number('outstanding') ?? 0));
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Wrap(spacing: 8, runSpacing: 8, children: [
              _MiniPayMetric(label: tr('Basic salary'), value: salary == null ? tr('Unavailable') : fmtMoney(salary.number('basicSalary'), currency), onTap: openPay),
              _MiniPayMetric(label: tr('Latest net pay'), value: history.isEmpty ? tr('No payslip') : fmtMoney(history.first.number('netPay'), history.first.str('currency')), onTap: openPay),
              _MiniPayMetric(label: tr('Loan balance'), value: fmtMoney(debt, currency), onTap: openPay),
              _MiniPayMetric(label: tr('Leave balance'), value: balances.isEmpty ? tr('No balance on file') : balances.map((b) => '${b.obj('leaveType')?.str('name') ?? ''}: ${fmtNum(b.number('available'), decimals: 1)}').join(' · '), onTap: openPay),
            ]),
            const SizedBox(height: 8),
            Align(alignment: Alignment.centerRight, child: TextButton.icon(
              onPressed: openPay,
              icon: const Icon(Iconsax.arrow_right_3), label: Text(tr('Open pay and leave')),
            )),
          ]);
        },
      ),
    );
  }
}

class _MiniPayMetric extends StatelessWidget {
  const _MiniPayMetric({required this.label, required this.value, required this.onTap});
  final String label;
  final String value;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Pressable(onTap: onTap, child: Container(
    constraints: const BoxConstraints(minWidth: 140, maxWidth: 220),
    padding: const EdgeInsets.all(10),
    decoration: BoxDecoration(color: Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha: .35), borderRadius: BorderRadius.circular(12)),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(mainAxisSize: MainAxisSize.min, children: [
        Flexible(child: Text(label, style: Theme.of(context).textTheme.labelSmall)),
        const SizedBox(width: 4),
        const Icon(Iconsax.arrow_right_3, size: 12),
      ]),
      Text(value, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800)),
    ]),
  ));
}

class _TruckHeader extends ConsumerWidget {
  const _TruckHeader({required this.home});
  final DriverHome home;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final v = home.vehicle!;
    final trip = home.trip;
    final fuel = home.fuel;
    final imageUrl = v.str('imageUrl');
    final makeModel = [v.str('make'), v.str('model')].whereType<String>().join(' ');
    // Bento spotlight in the card colour picked in Settings → Colours. A truck
    // photo keeps a dark overlay, so its text stays white with an accent number.
    final brand = BrandColors.of(context);
    final onCard = imageUrl != null ? Colors.white : brand.onCard;
    final number = imageUrl != null ? brand.accent : brand.cardNumber;
    final score = home.readiness?.number('score')?.round();
    final tripStatus = trip == null ? tr('No active trip') : tr.code(trip.str('status'));

    Widget stat(IconData icon, String text) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(color: onCard.withValues(alpha: .1), borderRadius: BorderRadius.circular(999)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 15, color: onCard.withValues(alpha: .75)),
            const SizedBox(width: 6),
            Text(text, style: TextStyle(color: onCard, fontWeight: FontWeight.w700, fontSize: 12.5)),
          ]),
        );

    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(28),
        color: brand.card,
        image: imageUrl != null
            ? DecorationImage(image: NetworkImage(imageUrl), fit: BoxFit.cover, colorFilter: ColorFilter.mode(Colors.black.withValues(alpha: .55), BlendMode.darken))
            : null,
      ),
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text(tr('MY TRUCK'), style: TextStyle(color: onCard.withValues(alpha: .6), fontWeight: FontWeight.w800, fontSize: 11.5, letterSpacing: 1.2)),
          const Spacer(),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: trip == null ? onCard.withValues(alpha: .1) : brand.accent,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Text(tripStatus,
                style: TextStyle(color: trip == null ? onCard : AppTheme.ink, fontWeight: FontWeight.w800, fontSize: 11.5)),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          PlateChip(v.str('registrationNumber') ?? '—'),
          if (home.trailer?.str('registrationNumber') != null) ...[
            Padding(padding: const EdgeInsets.symmetric(horizontal: 6), child: Icon(Iconsax.link_21, size: 18, color: onCard.withValues(alpha: .6))),
            PlateChip(home.trailer!.str('registrationNumber')!),
          ],
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              makeModel.isEmpty ? tr('Fleet vehicle') : makeModel,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: onCard.withValues(alpha: .75), fontWeight: FontWeight.w600),
            ),
          ),
        ]),
        const SizedBox(height: 16),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(score?.toString() ?? '—', style: headingStyle(46, color: number, height: .95, letterSpacing: -2)),
          const SizedBox(width: 8),
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text('/100 ${tr('Readiness').toLowerCase()}', style: TextStyle(color: onCard.withValues(alpha: .7), fontWeight: FontWeight.w700)),
          ),
        ]),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: LinearProgressIndicator(
            value: ((score ?? 0) / 100).clamp(0, 1).toDouble(),
            minHeight: 8,
            color: number,
            backgroundColor: onCard.withValues(alpha: .12),
          ),
        ),
        const SizedBox(height: 14),
        Wrap(spacing: 8, runSpacing: 8, children: [
          stat(Iconsax.speedometer, '${fmtNum(v.number('currentOdometer'))} km'),
          if (trip != null)
            stat(Iconsax.gas_station, '${fmtNum(fuel.number('issuedLitres'), decimals: 0)}/${fmtNum(fuel.number('allocatedLitres'), decimals: 0)} L'),
        ]),
        const SizedBox(height: 10),
        _HrDriverBadge(onCard: onCard),
      ]),
    );
  }
}

class _HrDriverBadge extends ConsumerWidget {
  const _HrDriverBadge({required this.onCard});
  final Color onCard;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final payroll = ref.watch(myPayrollProvider).value;
    final emp = payroll?.obj('employee');
    if (emp == null) return const SizedBox.shrink();
    final name = [emp.str('first_name'), emp.str('last_name')].whereType<String>().join(' ').trim();
    final code = emp.str('employee_code');
    if (name.isEmpty && code == null) return const SizedBox.shrink();
    return Row(children: [
      Icon(Iconsax.user_tag, size: 13, color: onCard.withValues(alpha: .55)),
      const SizedBox(width: 5),
      Text(
        [if (name.isNotEmpty) name, ?code].join(' · '),
        style: TextStyle(color: onCard.withValues(alpha: .65), fontSize: 12, fontWeight: FontWeight.w600),
      ),
    ]);
  }
}

/// All warnings collapsed into one tappable strip; the sheet lists each one.
class _AttentionStrip extends ConsumerWidget {
  const _AttentionStrip({required this.alerts});
  final List<Widget> alerts;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final title = alerts.length == 1 ? tr('1 thing needs you') : '${alerts.length} ${tr('things need you')}';
    return Material(
      color: scheme.errorContainer,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: () => showActionSheet<void>(
          context,
          title: title,
          builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final a in alerts) Padding(padding: const EdgeInsets.only(bottom: 10), child: a),
          ]),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(color: scheme.error, shape: BoxShape.circle),
              child: Icon(Iconsax.danger, size: 18, color: scheme.onError),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: TextStyle(fontWeight: FontWeight.w800, color: scheme.onErrorContainer)),
                Text(tr('Tap to see what blocks your next trip'), style: TextStyle(fontSize: 12.5, color: scheme.onErrorContainer.withValues(alpha: .8))),
              ]),
            ),
            Icon(Iconsax.arrow_right_3, size: 18, color: scheme.onErrorContainer),
          ]),
        ),
      ),
    );
  }
}

class _NoTripCard extends ConsumerWidget {
  const _NoTripCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: cardDecoration(context),
      child: Row(children: [
        Container(
          width: 46,
          height: 46,
          decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: .06), borderRadius: BorderRadius.circular(16)),
          child: Icon(Iconsax.routing, color: scheme.onSurfaceVariant),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('No active trip'), style: headingStyle(15, color: scheme.onSurface)),
            const SizedBox(height: 2),
            Text(tr('Your next assigned trip will appear here.'), style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13)),
          ]),
        ),
      ]),
    );
  }
}

class _InspectionRequiredCard extends ConsumerWidget {
  const _InspectionRequiredCard({required this.inspection});
  final Json inspection;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: cardDecoration(context, borderColor: scheme.error.withValues(alpha: .35)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(tr('DO NOW'), style: TextStyle(color: scheme.error, fontWeight: FontWeight.w800, fontSize: 11.5, letterSpacing: 1.2)),
        const SizedBox(height: 6),
        Row(children: [
          Icon(Iconsax.clipboard_close, color: scheme.error),
          const SizedBox(width: 10),
          Expanded(child: Text(tr('Truck condition check required'), style: headingStyle(16, color: scheme.onSurface))),
        ]),
        const SizedBox(height: 6),
        Text(
          tr('This truck stays unavailable until you submit the condition report and SHEQ reviews it.'),
          style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13.5),
        ),
        const SizedBox(height: 12),
        FilledButton.icon(
          style: FilledButton.styleFrom(backgroundColor: brand.accent, foregroundColor: AppTheme.ink, minimumSize: const Size.fromHeight(48)),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PostTripInspectionScreen(inspection: inspection))),
          icon: const Icon(Iconsax.task_square),
          label: Text(tr('Start check')),
        ),
      ]),
    );
  }
}

class _OfferCard extends ConsumerWidget {
  const _OfferCard({required this.trip});
  final Json trip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final detail = ref.watch(tripDetailProvider(trip.str('id')!));
    final pending = detail.value
        ?.list('offers')
        .where((o) => o.str('status') == 'PENDING')
        .firstOrNull;
    return SectionCard(
      title: tr('New trip offer'),
      icon: Iconsax.notification_bing,
      color: Colors.orange.withValues(alpha: .08),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            trip.str('number') ?? '',
            style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 4),
          Text(
            '${trip.str('origin') ?? '—'} → ${trip.str('destination') ?? '—'}',
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (trip.obj('client')?.str('name') != null)
                Chip(
                  avatar: const Icon(Iconsax.briefcase, size: 16),
                  label: Text(
                    '${tr('Client')}: ${trip.obj('client')!.str('name')}',
                  ),
                ),
              if ((trip.str('cargoDescription') ?? trip.str('cargoCategory')) !=
                  null)
                Chip(
                  label: Text(
                    trip.str('cargoDescription') ?? trip.str('cargoCategory')!,
                  ),
                ),
              if (trip.date('expectedDeparture') != null)
                Chip(
                  label: Text(
                    fmtDateTime(trip.date('expectedDeparture'), lang: tr.lang),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 14),
          if (detail.isLoading) const LinearProgressIndicator(),
          if (detail.hasError)
            Text(
              detail.error.toString(),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          if (!detail.isLoading && pending == null && !detail.hasError)
            Text(tr('Waiting for the office to send the offer.')),
          if (pending != null)
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => respondToOffer(
                      context,
                      ref,
                      pending.str('id')!,
                      accept: false,
                    ),
                    child: Text(tr('Decline')),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: FilledButton.icon(
                    onPressed: () => respondToOffer(
                      context,
                      ref,
                      pending.str('id')!,
                      accept: true,
                    ),
                    icon: const Icon(Icons.check),
                    label: Text(tr('Accept trip')),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _TripCard extends ConsumerWidget {
  const _TripCard({required this.trip});
  final Json trip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final metrics = trip.obj('cargoMetrics') ?? const {};
    final loaded =
        metrics.number('loadedTonnes') ?? trip.number('loadedTonnes');
    final offloaded =
        metrics.number('offloadedTonnes') ?? trip.number('offloadedTonnes');
    final tatStart = metrics.date('tatStartAt');
    final tatHours = metrics.flag('tatRunning') && tatStart != null
        ? DateTime.now().difference(tatStart).inMinutes / 60
        : metrics.number('tatHours');
    return InkWell(
      borderRadius: BorderRadius.circular(18),
      onTap: () => Navigator.of(
        context,
      ).push(MaterialPageRoute(builder: (_) => TripTimelineScreen(trip: trip))),
      child: SectionCard(
        title: tr('Current trip'),
        icon: Iconsax.routing,
        trailing: StatusChip(trip.str('status')),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              trip.str('number') ?? '',
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 12),
            TripRoute(trip: trip),
            const SizedBox(height: 12),
            InfoGrid(
              children: [
                InfoTile(
                  label: tr('Cargo'),
                  value:
                      trip.str('cargoDescription') ??
                      trip.str('cargoCategory') ??
                      '—',
                  icon: Iconsax.box,
                ),
                InfoTile(
                  label: tr('Loaded tonnes'),
                  value: loaded == null
                      ? '—'
                      : '${fmtNum(loaded, decimals: 2)} t',
                  icon: Iconsax.weight,
                ),
                InfoTile(
                  label: tr('Offloaded tonnes'),
                  value: offloaded == null
                      ? '—'
                      : '${fmtNum(offloaded, decimals: 2)} t',
                  icon: Iconsax.weight,
                ),
                InfoTile(
                  label: 'TAT',
                  value: tatHours == null
                      ? '—'
                      : '${tatHours.toStringAsFixed(1)} h${metrics.flag('tatRunning') ? ' · ${tr('Running')}' : ''}',
                  icon: Iconsax.timer_1,
                ),
                InfoTile(
                  label: tr('Expected arrival'),
                  value: fmtDateTime(
                    trip.date('expectedArrival'),
                    lang: tr.lang,
                  ),
                  icon: Iconsax.calendar_1,
                ),
              ],
            ),
            if (trip.str('id') != null) ...[
              const SizedBox(height: 12),
              // The trip as planned: route, days per stage, refuel stops, rest points and nights.
              OutlinedButton.icon(
                onPressed: () => openTripPlan(context, trip.str('id')!),
                icon: const Icon(Iconsax.map_1, size: 18),
                label: Text(tr('My trip plan: route, stops and days')),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _JourneyCard extends ConsumerWidget {
  const _JourneyCard({required this.trip});
  final Json trip;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sync = ref.watch(syncProvider);
    return ListenableBuilder(
      listenable: sync,
      builder: (context, _) => _card(context, ref, sync),
    );
  }

  Widget _card(BuildContext context, WidgetRef ref, SyncService sync) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final status = trip.str('status') ?? '';
    if (closedTripStatuses.contains(status)) return const SizedBox.shrink();

    // Steps saved on the phone but not yet on the server still count as done,
    // so a driver without signal is not asked to repeat them.
    final queued = sync.entries
        .where((e) => e.kind == 'journey' && e.refId == trip.str('id'))
        .map((e) => stageIndexOf(e.code ?? ''))
        .toSet();
    final current = [
      currentStageIndex(trip),
      ...queued,
    ].reduce((a, b) => a > b ? a : b);
    final next = current + 1 < journeyStages.length
        ? journeyStages[current + 1]
        : null;
    final skipBorder = next?.code == 'BORDER_ARRIVAL'
        ? journeyStages[stageIndexOf('ARRIVED_OFFLOADING_SITE')]
        : null;

    return SectionCard(
      title: tr('Journey progress'),
      icon: Iconsax.routing_2,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (next == null)
            AlertStrip(
              message: tr('All done for this trip'),
              tone: AlertTone.success,
            )
          else ...[
            Text(
              tr('Next step').toUpperCase(),
              style: TextStyle(
                color: scheme.primary,
                fontWeight: FontWeight.w900,
                fontSize: 12,
                letterSpacing: .6,
              ),
            ),
            const SizedBox(height: 8),
            SizedBox(
              height: 64,
              child: FilledButton.icon(
                onPressed: () => runJourneyStage(context, ref, trip, next),
                icon: Icon(next.icon, size: 26),
                label: Text(
                  tr(next.label),
                  style: const TextStyle(
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
            if (skipBorder != null) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () =>
                    runJourneyStage(context, ref, trip, skipBorder),
                icon: const Icon(Iconsax.forward),
                label: Text(
                  '${tr('No border on this trip')} → ${tr(skipBorder.label)}',
                ),
              ),
            ],
          ],
          const SizedBox(height: 16),
          for (var i = 0; i < journeyStages.length; i++)
            _StageRow(
              stage: journeyStages[i],
              queued: queued.contains(i),
              done: i <= current,
              isNext: i == current + 1,
              last: i == journeyStages.length - 1,
              // Forward jumps are allowed (domestic trips skip the border);
              // the backend rejects anything backward.
              onTap: i > current
                  ? () => runJourneyStage(context, ref, trip, journeyStages[i])
                  : null,
            ),
          const Divider(height: 28),
          Text(
            tr('Report on the road'),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final event in roadEvents)
                ActionChip(
                  avatar: Icon(
                    event.icon,
                    size: 18,
                    color: event.danger ? scheme.error : scheme.primary,
                  ),
                  label: Text(tr(event.label)),
                  onPressed: () => reportRoadEvent(context, ref, trip, event),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _StageRow extends ConsumerWidget {
  const _StageRow({
    required this.stage,
    required this.done,
    required this.isNext,
    required this.last,
    this.onTap,
    this.queued = false,
  });
  final JourneyStage stage;
  final bool queued;
  final bool done;
  final bool isNext;
  final bool last;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final color = done
        ? Colors.green.shade600
        : (isNext ? scheme.primary : scheme.outline);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 34,
              child: Column(
                children: [
                  Container(
                    width: 28,
                    height: 28,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: done
                          ? color
                          : (isNext
                                ? color.withValues(alpha: .15)
                                : Colors.transparent),
                      border: Border.all(color: color, width: 2),
                    ),
                    child: Icon(
                      done ? Icons.check : stage.icon,
                      size: 15,
                      color: done ? Colors.white : color,
                    ),
                  ),
                  if (!last)
                    Expanded(
                      child: Container(
                        width: 2,
                        color: done ? color : scheme.outlineVariant,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(top: 4, bottom: 14),
                child: Text(
                  tr(stage.label),
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: isNext ? FontWeight.w800 : FontWeight.w500,
                    color: done || isNext
                        ? scheme.onSurface
                        : scheme.onSurfaceVariant,
                  ),
                ),
              ),
            ),
            if (queued)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Tag(
                  tr('Waiting to send'),
                  color: Colors.orange.shade800,
                  icon: Iconsax.cloud_change,
                ),
              ),
            if (onTap != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Icon(Iconsax.arrow_right_3, color: scheme.outline),
              ),
          ],
        ),
      ),
    );
  }
}

class _QuickActions extends ConsumerWidget {
  const _QuickActions({required this.home});
  final DriverHome home;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final trip = home.trip;
    final blocked = home.driverBlocked;
    // Claims (fuel, mileage, expenses, fines, delay) only exist on an active trip.
    final active =
        trip != null && !closedTripStatuses.contains(trip.str('status'));
    final actions = <(IconData, String, Color?, VoidCallback?)>[
      (
        Iconsax.call_calling,
        tr('Road Assistance'),
        scheme.error,
        () => openRoadAssistanceForm(context, ref),
      ),
      (
        Iconsax.gas_station,
        tr('Fuel request'),
        null,
        !active || blocked ? null : () => openFuelForm(context, ref, home),
      ),
      if (active) ...[
        (
          Iconsax.money_send,
          tr('Mileage request'),
          Accents.teal,
          () => openMileageForm(context, ref, trip),
        ),
        (
          Iconsax.arrow_left_3,
          tr('Return mileage'),
          Accents.teal,
          () => openMileageForm(context, ref, trip, kind: 'RETURN_MILEAGE'),
        ),
        (
          Iconsax.receipt_2,
          tr('Parking & other costs'),
          Accents.violet,
          () => openExpenseForm(context, ref, trip),
        ),
        (
          Iconsax.judge,
          tr('Record fine'),
          Accents.red,
          () => openDriverFineForm(
            context,
            ref,
            trip,
            vehicleId: home.vehicle?.str('id'),
          ),
        ),
        (
          Iconsax.clock,
          tr('Explain delay / overstay'),
          Accents.amber,
          () => openDelayForm(context, ref, trip),
        ),
      ],
      (
        Iconsax.speedometer,
        tr('Update odometer'),
        null,
        () => openOdometerForm(context, ref, home),
      ),
      (
        Iconsax.setting_2,
        tr('Request Workshop item'),
        null,
        blocked ? null : () => openWorkshopForm(context, ref, home),
      ),
    ];
    // Bento tiles: icon in a tinted circle, label underneath; unavailable actions fade out.
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      padding: EdgeInsets.zero,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 10,
      crossAxisSpacing: 10,
      childAspectRatio: 1.55,
      children: [
        for (final (icon, label, color, onTap) in actions)
          Opacity(
            opacity: onTap == null ? .45 : 1,
            child: Container(
              decoration: cardDecoration(context, radius: 22),
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: onTap,
                  borderRadius: BorderRadius.circular(22),
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(color: (color ?? scheme.onSurface).withValues(alpha: .1), shape: BoxShape.circle),
                        child: Icon(icon, size: 20, color: color ?? scheme.onSurface),
                      ),
                      Text(label, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5, height: 1.15)),
                    ]),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _FuelCard extends ConsumerWidget {
  const _FuelCard({required this.home});
  final DriverHome home;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final fuel = home.fuel;
    final allocated = fuel.number('allocatedLitres') ?? 0;
    final issued =
        fuel.number('issuedLitres') ?? fuel.number('usedLitres') ?? 0;
    final points = home.trip?.list('fuelPoints') ?? const [];
    return SectionCard(
      title: tr('Fuel'),
      icon: Iconsax.gas_station,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '${fmtNum(issued, decimals: 0)} / ${fmtNum(allocated, decimals: 0)} L ${tr('allocated')}',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(
              value: allocated > 0
                  ? (issued / allocated).clamp(0, 1).toDouble()
                  : 0,
              minHeight: 10,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            '${fmtNum(fuel.number('remainingLitres') ?? (allocated - issued), decimals: 0)} L ${tr('remaining')}',
          ),
          if (points.isNotEmpty) ...[
            const Divider(height: 24),
            Text(
              tr('My refuelling plan'),
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            for (final p in points)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: CircleAvatar(
                  radius: 14,
                  child: Text(
                    '${p.number('sequence')?.round() ?? ''}',
                    style: const TextStyle(fontSize: 12),
                  ),
                ),
                title: Text(
                  p.str('locationName') ?? '—',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text(
                  '${p.str('stationName') ?? tr('Station not specified')} · ${p.number('expectedLitres') != null ? '${fmtNum(p.number('expectedLitres'), decimals: 0)} L' : tr('Litres as allocated')}',
                ),
              ),
          ],
        ],
      ),
    );
  }
}

class _CoordinatorCard extends ConsumerWidget {
  const _CoordinatorCard({required this.coordinator});
  final Json coordinator;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final phone = coordinator.str('personalPhone');
    final name = [
      coordinator.str('firstName'),
      coordinator.str('lastName'),
    ].whereType<String>().join(' ');
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
      decoration: cardDecoration(context),
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        leading: CircleAvatar(backgroundColor: BrandColors.of(context).accent, foregroundColor: AppTheme.ink, child: const Icon(Iconsax.headphone)),
        title: Text(name, style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text(tr('Your Transport Coordinator')),
        trailing: ContactButtons(
          name: name,
          phone: phone,
          role: tr('Transport Coordinator'),
          onMessage: () => openChatVia(
            context,
            ref,
            () => openCoordinatorThread(ref.read(apiProvider)),
          ),
        ),
      ),
    );
  }
}
