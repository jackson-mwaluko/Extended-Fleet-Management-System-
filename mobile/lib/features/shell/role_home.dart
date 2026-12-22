import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/session.dart';
import '../chat/chat_data.dart';
import '../chat/chats_tab.dart';
import '../common/desk_tab.dart';
import '../common/staff_me_tab.dart';
import '../issues/issues_data.dart';
import '../issues/issues_tab.dart';
import '../approvals/approvals_data.dart';
import '../finance/finance_home.dart';
import '../leadership/cfo_tab.dart';
import '../leadership/executive_tab.dart';
import '../leadership/leadership_data.dart';
import '../ops/approvals_tab.dart';
import '../ops/fleet_board_tab.dart';
import '../ops/ops_data.dart';
import '../ops/ops_overview_tab.dart';
import '../ops/tc_tasks_tab.dart';
import '../roadpatrol/roadpatrol.dart';
import '../sheq/sheq_actions_tab.dart';
import '../sheq/sheq_data.dart';
import '../sheq/sheq_desk_tab.dart';
import '../workshop/workshop_data.dart';
import '../workshop/workshop_tabs.dart';
import 'role_shell.dart';
import '../compliance/compliance_actions_tab.dart';
import '../compliance/compliance_data.dart';
import '../compliance/compliance_home_tab.dart';
import '../compliance/compliance_registers.dart';
import '../ops/trips_screens.dart';
import '../ops/bookings.dart';
import '../fuel/fuel_boards.dart';
import '../fuel/fuel_data.dart';
import '../fuel/fuel_loss.dart';
import '../hr/hr_approvals_tab.dart';
import '../hr/hr_data.dart';
import '../hr/hr_home_tab.dart';
import '../hr/hr_people_tab.dart';
import '../leave/leave_data.dart';
import '../procurement/procurement_data.dart';
import '../procurement/procurement_home.dart';
import '../procurement/procurement_screens.dart';
import '../procurement/receiving_screens.dart';

/// Which experience a signed-in staff member gets.
enum Persona { compliance, coordinator, opsManager, executive, finance, sheq, booking, fuel, roadPatrol, workshop, hr, procurement, general }

Persona personaFor(Session s) {
  switch (s.role) {
    case 'TRANSPORT_COORDINATOR':
      return Persona.coordinator;
    case 'TRANSPORT_MANAGER':
    case 'OPERATIONS_MANAGER':
      return Persona.opsManager;
    case 'GCEO':
    case 'GENERAL_MANAGER':
    case 'SUPER_ADMIN':
      return Persona.executive;
    case 'GCFO':
    case 'FINANCE_MANAGER':
    case 'FINANCE_OFFICER':
    case 'FINANCE_ASSISTANT':
    case 'TREASURY':
      return Persona.finance;
    case 'SHEQ_OFFICER':
    case 'SHEQ_MANAGER':
      return Persona.sheq;
    // The procurement team: the request queue, receiving at the store, and (manager) approvals.
    case 'PROCUREMENT_MANAGER':
    case 'PROCUREMENT_OFFICER':
    case 'PROCUREMENT_TRAINEE':
      if (s.procurementOn) return Persona.procurement;
  }
  // HR Manager: the HR workspace, when the company has HR & Payroll on.
  if (s.role == 'HR_MANAGER' && s.moduleOn('hr')) return Persona.hr;
  // Booking Officer: a duty bundle on any staff role — bookings are their work.
  if (s.can('fleet.booking.manage') && s.role != 'SUPER_ADMIN') return Persona.booking;
  // Fuel Manager / Fuel Officer: preparing fuel and following up losses is their work.
  if (s.fuelDesk && s.moduleOn('fuel')) return Persona.fuel;
  // Compliance Manager, and anyone holding the Compliance Officer bundle.
  if (s.role == 'COMPLIANCE_MANAGER' || s.role == 'COMPLIANCE_OFFICER' || s.can('fleet.compliance.manage')) return Persona.compliance;
  // Road Patrol is a fleet access bundle granted to field officers.
  if (s.can('fleet.roadpatrol.inspect')) return Persona.roadPatrol;
  // Workshop is a permission bundle, not a role: a department manager or
  // anyone granted the WORKSHOP_MANAGER bundle runs the workshop.
  if (s.role == 'DEPARTMENT_MANAGER' || s.role == 'WORKSHOP_MANAGER' || s.can('fleet.workshop.job.manage')) return Persona.workshop;
  return Persona.general;
}

class RoleHome extends ConsumerWidget {
  const RoleHome({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final persona = personaFor(session);

    // Alerts live in each home tab's bell; the freed slot is Issues.
    final issues = RoleTab(label: tr('Issues'), icon: Iconsax.message_question, builder: (_) => const IssuesTab());
    final me = RoleTab(label: tr('Me'), icon: Iconsax.profile_circle, builder: (_) => const StaffMeTab());
    final approvals = RoleTab(label: tr('Approvals'), icon: Iconsax.task_square, builder: (_) => const ApprovalsTab(), badge: approvalsCountProvider);
    final desk = RoleTab(label: tr('My Work'), icon: Iconsax.clipboard_text, builder: (_) => const DeskTab(), badge: deskCountProvider);
    final fleet = RoleTab(label: tr('Fleet'), icon: Iconsax.truck, builder: (_) => const FleetBoardTab(showGreeting: false));

    final tabs = switch (persona) {
      Persona.compliance => [
          RoleTab(label: tr('Compliance'), icon: Iconsax.shield_tick, builder: (_) => const ComplianceHomeTab()),
          RoleTab(label: tr('Registers'), icon: Iconsax.document_text, builder: (_) => const ComplianceRegistersScreen(asTab: true)),
          RoleTab(label: tr('Actions'), icon: Iconsax.task_square, builder: (_) => const ComplianceActionsTab(), badge: complianceDeskCountProvider),
          issues,
          me,
        ],
      Persona.coordinator => [
          RoleTab(label: tr('My Fleet'), icon: Iconsax.truck, builder: (_) => const FleetBoardTab()),
          RoleTab(label: tr('Tasks'), icon: Iconsax.task_square, builder: (_) => const TcTasksTab(), badge: tcTasksCountProvider),
          RoleTab(label: tr('Chats'), icon: Iconsax.messages_2, builder: (_) => const ChatsTab(), badge: chatUnreadProvider),
          issues,
          me,
        ],
      // Issues moved to a shortcut on Overview so Trips gets a tab.
      Persona.opsManager => [
          RoleTab(label: tr('Overview'), icon: Iconsax.home_2, builder: (_) => const OpsOverviewTab()),
          if (session.can('fleet.trip.view')) RoleTab(label: tr('Trips'), icon: Iconsax.routing, builder: (_) => const TripsTab()) else issues,
          fleet,
          // Approvals: the OM's fleet decisions, and expense approval-chain
          // levels (Super Admin can put a TM on a chain).
          approvals,
          me,
        ],
      Persona.executive => [
          RoleTab(label: tr('Pulse'), icon: Iconsax.activity, builder: (_) => const ExecutiveTab()),
          if (session.can('fleet.myfleet.view')) fleet,
          // GM / GCEO sit on expense approval chains, whatever their fleet permissions.
          approvals,
          issues,
          me,
        ],
      Persona.finance => [
          // The Finance module can be switched off in Settings.
          // GCFO / Finance Manager get the CFO dashboard; Finance Officers,
          // Assistants and Treasury the Financial Overview (/dashboard/cfo is theirs only).
          if ((session.user?['modules'] as Map?)?['finance'] != false)
            RoleTab(
              label: tr('Finance'),
              icon: Iconsax.wallet_money,
              builder: (_) => const {'GCFO', 'FINANCE_MANAGER'}.contains(session.role) ? const CfoTab() : const FinanceDeskTab(),
            ),
          if (session.role == 'GCFO') RoleTab(label: tr('Pulse'), icon: Iconsax.activity, builder: (_) => const ExecutiveTab()),
          // Expense approval chains (FM, GCFO, named people), mileage and fines.
          approvals,
          issues,
          me,
        ],
      Persona.sheq => [
          RoleTab(label: tr('Desk'), icon: Iconsax.shield_tick, builder: (_) => const SheqDeskTab()),
          issues,
          RoleTab(label: tr('Actions'), icon: Iconsax.clipboard_tick, builder: (_) => const SheqActionsTab()),
          me,
        ],
      Persona.booking => [
          RoleTab(label: tr('Bookings'), icon: Iconsax.calendar_tick, builder: (_) => const BookingsScreen(asTab: true)),
          fleet,
          RoleTab(label: tr('Chats'), icon: Iconsax.messages_2, builder: (_) => const ChatsTab(), badge: chatUnreadProvider),
          issues,
          me,
        ],
      Persona.fuel => [
          RoleTab(label: tr('Fuel'), icon: Iconsax.gas_station, builder: (_) => const FuelHomeTab()),
          RoleTab(label: tr('Prep'), icon: Iconsax.box_tick, builder: (_) => const FuelPrepScreen(asTab: true)),
          if (session.fuelLoss) RoleTab(label: tr('Loss'), icon: Iconsax.warning_2, builder: (_) => const LossCasesScreen(asTab: true)),
          issues,
          me,
        ],
      Persona.roadPatrol => [
          RoleTab(label: tr('Patrol'), icon: Iconsax.radar_2, builder: (_) => const PatrolHomeTab()),
          RoleTab(label: tr('Trucks'), icon: Iconsax.truck, builder: (_) => const PatrolTrucksTab()),
          RoleTab(label: tr('Cases'), icon: Iconsax.support, builder: (_) => const PatrolCasesTab(), badge: patrolCasesCountProvider),
          issues,
          me,
        ],
      Persona.workshop => [
          RoleTab(label: tr('Workshop'), icon: Iconsax.home_2, builder: (_) => const WorkshopOverviewTab()),
          RoleTab(label: tr('Jobs'), icon: Iconsax.setting_2, builder: (_) => const WorkshopJobsTab()),
          RoleTab(label: tr('Requests'), icon: Iconsax.box, builder: (_) => const WorkshopRequestsTab(), badge: workshopInboxCountProvider),
          issues,
          me,
        ],
      Persona.hr => [
          RoleTab(label: tr('HR'), icon: Iconsax.home_2, builder: (_) => const HrHomeTab()),
          if (session.hrPeople) RoleTab(label: tr('People'), icon: Iconsax.people, builder: (_) => const HrPeopleTab()),
          RoleTab(label: tr('Approvals'), icon: Iconsax.task_square, builder: (_) => const HrApprovalsTab(), badge: hrPendingCountProvider),
          RoleTab(label: tr('Chats'), icon: Iconsax.messages_2, builder: (_) => const ChatsTab(), badge: chatUnreadProvider),
          me,
        ],
      Persona.procurement => [
          RoleTab(label: tr('Procurement'), icon: Iconsax.home_2, builder: (_) => const ProcurementHomeTab()),
          RoleTab(label: tr('Queue'), icon: Iconsax.box, builder: (_) => const PurchaseQueueScreen(asTab: true)),
          if (session.goodsReceiving) RoleTab(label: tr('Receive'), icon: Iconsax.box_tick, builder: (_) => const GoodsReceivingScreen(asTab: true)),
          // The Procurement Manager can sit on purchase approval chains.
          if (session.role == 'PROCUREMENT_MANAGER') approvals else RoleTab(label: tr('Requests'), icon: Iconsax.shopping_cart, builder: (_) => const MyPurchaseRequestsScreen(asTab: true)),
          // Five tabs at most: Issues stays reachable from Me when Receive is shown.
          if (!session.goodsReceiving) issues,
          me,
        ],
      Persona.general => [
          desk,
          RoleTab(label: tr('Chats'), icon: Iconsax.messages_2, builder: (_) => const ChatsTab(), badge: chatUnreadProvider),
          issues,
          me,
        ],
    };

    return RoleShell(
      // Rebuild the shell when the role's tab set changes (e.g. company switch).
      key: ValueKey('${persona.name}-${tabs.length}'),
      tabs: tabs,
      onResume: (ref) {
        ref.invalidate(approvalsProvider);
        ref.invalidate(chainInboxProvider);
        ref.invalidate(financeDashboardProvider);
        ref.invalidate(complianceDashboardProvider);
        ref.invalidate(complianceDeskProvider);
        ref.invalidate(controlCentreProvider);
        ref.invalidate(tripsProvider);
        ref.invalidate(activeOverstayProvider);
        ref.invalidate(deskProvider);
        ref.invalidate(myFleetProvider);
        ref.invalidate(sheqDeskProvider);
        ref.invalidate(workshopQueueProvider);
        ref.invalidate(myIssuesProvider);
        ref.invalidate(bookingsProvider);
        ref.invalidate(fuelOverviewProvider);
        ref.invalidate(fuelPrepProvider);
        ref.invalidate(lossCasesProvider);
        ref.invalidate(hrDashboardProvider);
        ref.invalidate(hrPayrollProvider);
        ref.invalidate(leaveApprovalsProvider);
        ref.invalidate(advanceApprovalsProvider);
        ref.invalidate(procurementQueueProvider);
        ref.invalidate(openOrdersProvider);
      },
    );
  }
}
