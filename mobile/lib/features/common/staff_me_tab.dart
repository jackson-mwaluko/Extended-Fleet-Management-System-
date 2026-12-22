import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/settings.dart';
import '../../widgets/ui.dart';
import '../admin/drivers_screen.dart';
import '../admin/users_screen.dart';
import '../auth/change_password_screen.dart';
import 'colours_screen.dart';
import 'currency_setting.dart';
import '../fx/exchange_rates_screen.dart';
import '../docs/doc_centre.dart';
import '../payments/payment_requests_screen.dart';
import '../treasury/treasury_screen.dart';
import 'notes_screen.dart';
import 'profile_widgets.dart';
import 'sync_status.dart';
import '../leave/leave_data.dart';
import '../leave/leave_config.dart';
import '../attendance/attendance_data.dart';
import '../attendance/attendance_screens.dart';
import '../leave/leave_screens.dart';
import '../hr/hr_approvals_tab.dart';
import '../hr/hr_data.dart';
import '../hr/my_advances_screen.dart';
import '../hr/my_payslips_screen.dart';
import '../hr/self_service_data.dart';
import '../compliance/closeout_screens.dart';
import '../compliance/compliance_data.dart';
import '../compliance/compliance_home_tab.dart';
import '../compliance/dispatch_check_screen.dart';
import '../compliance/insurance_review_screen.dart';
import '../compliance/my_compliance_screen.dart';
import '../sheq/my_sheq_screen.dart';
import '../ops/duty_dashboards.dart';
import '../ops/bookings.dart';
import '../sheq/driver_tests.dart';
import '../procurement/procurement_data.dart';
import '../procurement/procurement_screens.dart';
import '../procurement/receiving_screens.dart';

final _companiesProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isMultiCompany) return session.companies;
  try {
    return asJsonList(await ref.watch(apiProvider).get('/companies'));
  } catch (_) {
    return session.companies;
  }
});

/// Settings for office staff: profile card, then grouped settings that pop
/// in one after another.
class StaffMeTab extends ConsumerWidget {
  const StaffMeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    // Rebuild when the profile changes (e.g. a new photo).
    return ListenableBuilder(listenable: session, builder: (context, _) => _build(context, ref, session));
  }

  Widget _build(BuildContext context, WidgetRef ref, Session session) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final user = session.user ?? const {};
    final initials = [user.str('firstName'), user.str('lastName')].whereType<String>().where((s) => s.isNotEmpty).map((s) => s[0]).join();
    final top = MediaQuery.paddingOf(context).top;
    void open(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    var g = 2;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: scheme.brightness == Brightness.dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Scaffold(
        body: ListView(padding: EdgeInsets.fromLTRB(16, top + 14, 16, 120), children: [
          // ---- title
          Padding(
            padding: const EdgeInsets.only(left: 4),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(tr('Profile & preferences'), style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w700, fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(tr('Settings'), style: headingStyle(28, color: scheme.onSurface, height: 1.1, letterSpacing: -1)),
                ]),
              ),
              const AlertsBell(onHero: true),
            ]),
          ).animateIn(0),
          const SizedBox(height: 16),

          // ---- profile card in the user's card colour
          AuroraBackground(
            borderRadius: BorderRadius.circular(28),
            padding: const EdgeInsets.all(18),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                EditableAvatar(imageUrl: user.str('avatarUrl'), initials: initials, radius: 34, onDark: !brand.cardIsLight, onPicked: (file) => uploadStaffAvatar(ref, file)),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(session.displayName, maxLines: 2, overflow: TextOverflow.ellipsis, style: headingStyle(20, color: brand.onCard, height: 1.15)),
                    const SizedBox(height: 4),
                    Text(tr.code(session.role), style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5, color: brand.onCard.withValues(alpha: .72))),
                  ]),
                ),
              ]),
              const SizedBox(height: 14),
              Wrap(spacing: 8, runSpacing: 8, children: [
                if (user.str('email') != null) HeroStat(icon: Iconsax.sms, text: user.str('email')!),
                if (user.obj('company')?.str('name') != null) HeroStat(icon: Iconsax.building_4, text: user.obj('company')!.str('name')!),
              ]),
            ]),
          ).animateIn(1),

          if (session.isMultiCompany) const _CompanyGroup(index: 2),

          // Money and documents first: easy to find for everyone who uses them.
          if (session.role != 'DRIVER' || session.documentsOn || session.treasuryOn)
            SettingsGroup(title: tr('Requests & documents'), index: g++, children: [
              if (session.role != 'DRIVER')
                SettingsRow(key: const Key('me-payment-requests'), icon: Iconsax.receipt_2, color: Accents.amber, title: tr('Payment requests'), subtitle: tr('Follow your requests and approve the ones waiting for you'), onTap: () => open(const PaymentRequestsScreen())),
              if (session.documentsOn)
                SettingsRow(
                  key: const Key('me-doc-centre'),
                  icon: Iconsax.edit_2, color: Accents.blue,
                  title: tr('E-Office'),
                  subtitle: tr('Signing, tasks, appointments and your signature'),
                  trailing: Builder(builder: (_) {
                    final c = ref.watch(docCountsProvider).value;
                    final n = (c?.sign ?? 0) + (c?.stamp ?? 0);
                    return n > 0 ? Tag('$n', color: Accents.amber) : const Icon(Iconsax.arrow_right_3, size: 18);
                  }),
                  onTap: () => open(const DocCentreScreen()),
                ),
              if (session.treasuryOn)
                SettingsRow(icon: Iconsax.bank, color: Accents.green, title: tr('Treasury'), subtitle: tr('Cash, alerts, releases, payments and reports'), onTap: () => open(const TreasuryScreen())),
            ]),

          // Procurement: every department asks for purchases and follows them; buyers and Stores work the queue.
          if (session.procurementOn)
            SettingsGroup(title: tr('Procurement'), index: g++, children: [
              SettingsRow(icon: Iconsax.shopping_cart, color: Accents.blue, title: tr('My purchase requests'), subtitle: tr('Ask Procurement to buy something and follow it to handover'), onTap: () => open(const MyPurchaseRequestsScreen())),
              if (session.goodsReceiving)
                SettingsRow(icon: Iconsax.box_tick, color: Accents.green, title: tr('Receive goods'), subtitle: tr('Inspect deliveries at the store: accept, reject and return'), onTap: () => open(const GoodsReceivingScreen())),
              if (session.procurementQueue)
                SettingsRow(icon: Iconsax.box, color: Accents.teal, title: tr('Procurement queue'), subtitle: tr("Every department's purchase requests and where each one stands"), onTap: () => open(const PurchaseQueueScreen())),
            ]),

          // In-app HR (only where HR & Payroll is switched on): my leave, my pay, and leave to approve.
          if (session.leaveOn || session.leaveApprove || session.leaveConfigure || session.attendanceOn || session.payslipsOn || session.selfPayOn || session.advanceReview)
            SettingsGroup(title: tr('HR'), index: g++, children: [
              if (session.attendanceOn)
                SettingsRow(icon: Iconsax.finger_scan, color: Accents.violet, title: tr('My attendance'), subtitle: tr('Clock in and out with a selfie at an approved location'), onTap: () => open(const MyAttendanceScreen())),
              if (session.leaveOn)
                SettingsRow(icon: Iconsax.calendar_1, color: Accents.teal, title: tr('My leave'), subtitle: tr('Balance, requests and requesting leave'), onTap: () => open(const MyLeaveScreen())),
              if (session.payslipsOn)
                SettingsRow(icon: Iconsax.receipt_2, color: Accents.green, title: tr('My payslips'), subtitle: tr('Earnings, deductions and net pay, with the PDF'), onTap: () => open(const MyPayslipsScreen())),
              if (session.selfPayOn)
                SettingsRow(icon: Iconsax.money_send, color: Accents.amber, title: tr('My advances & loans'), subtitle: tr('Balances, status and requesting an advance or loan'), onTap: () => open(const MyAdvancesScreen())),
              if (session.leaveApprove)
                SettingsRow(icon: Iconsax.task_square, color: Accents.blue, title: tr('Leave to approve'), subtitle: tr('Requests from my team waiting for my decision'), onTap: () => open(const LeaveApprovalsScreen())),
              if (session.advanceReview)
                SettingsRow(icon: Iconsax.money_tick, color: Accents.green, title: tr('Advances to approve'), subtitle: tr('Salary advance requests waiting for my decision'), onTap: () => open(const AdvanceApprovalsScreen())),
              if (session.leaveConfigure)
                SettingsRow(icon: Iconsax.setting_4, color: Accents.violet, title: tr('Leave Configuration'), subtitle: tr('Leave types, policies, calendars, holidays and delegations'), onTap: () => open(const LeaveConfigScreen())),
            ]),

          if (const {'SUPER_ADMIN', 'ICT_ADMIN'}.contains(session.role))
            SettingsGroup(title: tr('Administration'), index: g++, children: [
              SettingsRow(icon: Iconsax.people, color: Accents.violet, title: tr('Users'), subtitle: tr('See everyone, change roles, activate or deactivate, create users'), onTap: () => open(const UsersScreen())),
              SettingsRow(icon: Iconsax.driving, color: Accents.teal, title: tr('Drivers'), subtitle: tr('All drivers, their trucks, coordinators and status'), onTap: () => open(const DriversScreen())),
              // Install-wide switch — Super Admin only, matching the server route.
            ]),

          if (canSeeMyCompliance(session) || canSeeCloseouts(session) || canDecideInsurance(session))
            SettingsGroup(title: tr('Compliance'), index: g++, children: [
              if (canViewCompliance(session))
                SettingsRow(icon: Iconsax.shield_tick, color: Accents.violet, title: tr('Compliance dashboard'), subtitle: tr('Registers, expiring documents and dispatch holds'), onTap: () => openComplianceHome(context))
              else if (canSeeMyCompliance(session))
                SettingsRow(icon: Iconsax.shield_tick, color: Accents.violet, title: tr('My fleet compliance'), subtitle: tr('Documents on the trucks you run'), onTap: () => open(const MyComplianceScreen())),
              if (canSeeCloseouts(session))
                SettingsRow(icon: Iconsax.flag, color: Accents.teal, title: tr('Trip closeouts'), subtitle: tr('Sign off trip safety records'), onTap: () => open(const CloseoutListScreen())),
              if (canDecideInsurance(session))
                SettingsRow(icon: Iconsax.shield_search, color: Accents.amber, title: tr('Insurance review'), subtitle: tr('Company or insurance — who pays for repairs'), onTap: () => open(const InsuranceReviewScreen())),
              if (canCheckDispatch(session))
                SettingsRow(icon: Iconsax.truck_tick, color: Accents.green, title: tr('Dispatch check'), subtitle: tr('Can this truck go on this route?'), onTap: () => open(const DispatchCheckScreen())),
            ]),

          // Special duties: each dashboard only for its holder.
          if (canSeeFleetRegister(session) || canSeeDriverPoolBoard(session) || canSeeBookings(session) || canSeeDriverTests(session))
            SettingsGroup(title: tr('My special duties'), index: g++, children: [
              if (canSeeFleetRegister(session))
                SettingsRow(icon: Iconsax.box, color: Accents.blue, title: tr('Fleet Register'), subtitle: tr('Trucks and trailers added, and what Compliance still needs'), onTap: () => open(const FleetRegisterScreen())),
              if (canSeeDriverPoolBoard(session))
                SettingsRow(icon: Iconsax.people, color: Accents.teal, title: tr('Driver Pool'), subtitle: tr('Reserve pool, new drivers, logins and driver changes'), onTap: () => open(const DriverPoolScreen())),
              if (canSeeBookings(session))
                SettingsRow(icon: Iconsax.calendar_tick, color: Accents.blue, title: tr('Truck bookings'), subtitle: tr('Trucks booked for clients, from the day they are free'), onTap: () => open(const BookingsScreen())),
              if (canSeeDriverTests(session))
                SettingsRow(icon: Iconsax.clipboard_tick, color: Accents.violet, title: canRunDriverTests(session) ? tr('Driver tests') : tr('Driver test scores'), subtitle: tr('Driving, reversing, parking and manoeuvring'), onTap: () => open(const DriverTestsScreen())),
            ]),

          SettingsGroup(title: tr('Personal'), index: g++, children: [
            SettingsRow(
              icon: Iconsax.teacher, color: Accents.teal,
              title: tr('My training & invitations'),
              subtitle: tr('Training, toolbox talks, meetings and documents to read'),
              trailing: Builder(builder: (_) {
              final n = ref.watch(mySheqAttentionProvider);
              return n > 0 ? Tag('$n', color: Accents.red) : const Icon(Iconsax.arrow_right_3, size: 18);
            }),
              onTap: () => open(const MySheqScreen()),
            ),
            SettingsRow(icon: Iconsax.note_2, color: Accents.amber, title: tr(session.documentsOn ? 'Notes' : 'Notes & reminders'), subtitle: tr(session.documentsOn ? 'Your notes and reminders' : 'Your notes, to-dos and reminders'), onTap: () => open(const NotesScreen())),
            if (user['canChooseCurrency'] == true) const CurrencySettingRow(),
            if (session.fxOn)
              SettingsRow(
                icon: Iconsax.money_change, color: Accents.green,
                title: tr('Exchange rates'),
                subtitle: tr('The company rates Finance converts every currency with'),
                onTap: () => open(const ExchangeRatesScreen()),
              ),
          ]),

          SettingsGroup(title: tr('Appearance'), index: g++, children: [
            const ThemeModePicker(),
            SettingsRow(
              icon: Iconsax.colorfilter,
              color: Accents.blue,
              title: tr('Colours'),
              subtitle: tr('Accent, secondary and card colour'),
              onTap: () => open(const ColoursScreen()),
              trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                _Swatch(brand.accent),
                Transform.translate(offset: const Offset(-6, 0), child: _Swatch(brand.card)),
                Icon(Iconsax.arrow_right_3, size: 18, color: scheme.onSurfaceVariant),
              ]),
            ),
          ]),

          SettingsGroup(title: tr('Language'), index: g++, children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: SlidingToggle<String>(
                options: const ['en', 'sw'],
                value: tr.lang,
                label: (l) => l == 'en' ? 'English' : 'Kiswahili',
                onChanged: (l) => ref.read(languageProvider.notifier).set(l),
              ),
            ),
          ]),

          SettingsGroup(title: tr('Account'), index: g++, children: [
            SettingsRow(icon: Iconsax.lock, color: Accents.slate, title: tr('Change password'), onTap: () => open(const ChangePasswordScreen())),
            SettingsRow(icon: Iconsax.logout, title: tr('Sign out'), destructive: true, onTap: () => confirmSignOut(context, ref)),
          ]),

          const SizedBox(height: 24),
          Center(
            child: Column(children: [
              Opacity(opacity: .55, child: Text('FleetOps', style: headingStyle(14, color: scheme.onSurfaceVariant))),
              const SizedBox(height: 2),
              Text(tr('Fleet operations, in your pocket'), style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant.withValues(alpha: .7))),
            ]),
          ).animate().fadeIn(delay: 700.ms),
        ]),
      ),
    );
  }
}

class _Swatch extends StatelessWidget {
  const _Swatch(this.color);
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        width: 22,
        height: 22,
        margin: const EdgeInsets.only(right: 2),
        decoration: BoxDecoration(color: color, shape: BoxShape.circle, border: Border.all(color: Theme.of(context).colorScheme.surface, width: 2.5)),
      );
}

/// Which company the app shows ("All companies" or one), with an animated tick.
class _CompanyGroup extends ConsumerWidget {
  const _CompanyGroup({required this.index});
  final int index;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final acting = ref.watch(actingCompanyProvider) ?? 'ALL';
    final companies = ref.watch(_companiesProvider).value ?? const <Json>[];
    final brand = BrandColors.of(context);
    final options = [
      ('ALL', tr('All companies')),
      for (final c in companies) (c.str('id')!, c.str('shortName') ?? c.str('name') ?? ''),
    ];
    return SettingsGroup(title: tr('Company focus'), index: index, children: [
      for (final (id, name) in options)
        SettingsRow(
          icon: id == 'ALL' ? Iconsax.global : Iconsax.building_4,
          color: id == acting ? Accents.green : Accents.slate,
          title: name,
          onTap: () => ref.read(actingCompanyProvider.notifier).set(id),
          trailing: AnimatedScale(
            scale: id == acting ? 1 : 0,
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutBack,
            child: Container(
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(color: brand.accent, shape: BoxShape.circle),
              child: const Icon(Icons.check_rounded, size: 16, color: AppTheme.ink),
            ),
          ),
        ),
    ]);
  }
}
