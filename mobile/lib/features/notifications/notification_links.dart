import 'package:flutter/material.dart';

import '../admin/drivers_screen.dart';
import '../chat/chat_screen.dart';
import '../ops/duty_dashboards.dart';
import '../ops/pool_requests.dart';
import '../ops/truck_link_screen.dart';
import '../compliance/compliance_asset_screen.dart';
import '../compliance/compliance_registers.dart';
import '../compliance/new_assets.dart';
import '../issues/issue_detail_screen.dart';
import '../ops/trips_screens.dart';
import '../sheq/assurance_screens.dart';
import '../sheq/fleet_safety_screens.dart';
import '../sheq/my_sheq_screen.dart';
import '../sheq/observations_screen.dart';
import '../sheq/permit_screens.dart';
import '../sheq/post_trip_reviews_screen.dart';
import '../sheq/sheq_actions_tab.dart';
import '../sheq/sheq_lists.dart';
import '../sheq/toolbox_screens.dart';
import '../sheq/workshop_releases_screen.dart';
import '../ops/bookings.dart';
import '../sheq/driver_tests.dart';
import '../fuel/fuel_boards.dart';
import '../fuel/fuel_loss.dart';
import '../fuel/fuel_stations.dart';
import '../leave/leave_screens.dart';
import '../sheq/incident_report.dart';
import '../finance/journals_screen.dart';
import '../finance/invoices_screen.dart';
import '../payments/payment_requests_screen.dart';
import '../treasury/treasury_screen.dart';
import '../ops/approvals_tab.dart';
import '../procurement/procurement_data.dart';
import '../procurement/procurement_screens.dart';
import '../procurement/receiving_screens.dart';
import '../docs/e_office.dart';
import '../../core/session.dart';

/// Roles the server lets into the SHEQ operations screens (sheqOpsAccess).
const _sheqScreenRoles = {
  'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER',
  'GCEO', 'GCFO',
};

/// Roles that read Finance lists (FINANCE_VIEW_ROLES on the server).
const _financeRoles = {'SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'};

/// Opens the screen a notification's web `link` points to. Returns false when
/// the phone has no screen for it (or the user may not open it) — the caller
/// then just shows the message. [can] checks a Fleet permission, when given.
bool openNotificationLink(BuildContext context, String? link, {required String role, bool Function(String permission)? can, Session? session}) {
  final uri = Uri.tryParse(link ?? '');
  if (uri == null) return false;
  final nav = Navigator.of(context);
  void push(Widget screen) => nav.push(MaterialPageRoute(builder: (_) => screen));
  final path = uri.path;

  // E-Office: signing requests, tasks and appointments (when the module is on).
  if (session != null && path.startsWith('/doc-centre') && openOfficeLink(context, uri, session)) return true;

  final thread = uri.queryParameters['thread'];
  if (thread != null) {
    openChat(context, thread);
    return true;
  }
  // Trip cancelled / new trip for a driver: their home shows the current trip.
  if (path == '/fleet/driver') {
    nav.popUntil((r) => r.isFirst);
    return true;
  }
  // A booked truck's shipment (/fleet/trips?shipment=…) opens that trip.
  if (path == '/fleet/trips' && uri.queryParameters['shipment'] != null) {
    openTrip(context, uri.queryParameters['shipment']!);
    return true;
  }
  if (path == '/fleet/bookings') {
    push(const BookingsScreen());
    return true;
  }
  // Driver test results: the list, opening the one in the link.
  if (path == '/fleet/driver-tests' || path == '/sheq/driver-tests') {
    push(DriverTestsScreen(openTestId: uri.queryParameters['test']));
    return true;
  }
  final trip = RegExp(r'^/fleet/trips/([^/]+)').firstMatch(path);
  if (trip != null) {
    openTrip(context, trip.group(1)!);
    return true;
  }
  // New truck / trailer / driver for Compliance: one opens its page, a batch opens the new list.
  const complianceOwner = {'trucks': 'VEHICLE', 'trailers': 'TRAILER', 'drivers': 'DRIVER'};
  final complianceAsset = RegExp(r'^/compliance/(trucks|trailers|drivers)/([^/]+)$').firstMatch(path);
  if (complianceAsset != null) {
    openComplianceAsset(context, complianceOwner[complianceAsset.group(1)]!, complianceAsset.group(2)!);
    return true;
  }
  // Operations / HR document alerts: the documents blocking dispatch, or the
  // driver register. The message itself lists every document, so someone
  // without Compliance access just reads it.
  if (path == '/compliance/dispatch' || (path == '/compliance/drivers' && uri.queryParameters['new'] != '1')) {
    if (can == null || !can('fleet.compliance.view')) return false;
    push(ComplianceRegistersScreen(initialOwner: path == '/compliance/drivers' ? 'DRIVER' : 'VEHICLE'));
    return true;
  }
  final complianceList = RegExp(r'^/compliance/(trucks|trailers|drivers)$').firstMatch(path);
  if (complianceList != null && uri.queryParameters['new'] == '1') {
    openNewAssets(context, complianceOwner[complianceList.group(1)]);
    return true;
  }
  // Fleet: new trucks, trailers and drivers, reserve-driver requests, the duty dashboards.
  final truck = RegExp(r'^/fleet/vehicles/([^/?]+)').firstMatch(path);
  if (truck != null) {
    push(TruckLinkScreen(vehicleId: truck.group(1)!));
    return true;
  }
  final trailer = RegExp(r'^/fleet/trailers/([^/]+)$').firstMatch(path);
  if (trailer != null) {
    openComplianceAsset(context, 'TRAILER', trailer.group(1)!);
    return true;
  }
  if (path == '/fleet/driver-requests') {
    openPoolRequests(context);
    return true;
  }
  if (path == '/fleet/driver-pool') {
    push(const DriverPoolScreen());
    return true;
  }
  if (path == '/fleet/register') {
    push(const FleetRegisterScreen());
    return true;
  }
  if (path == '/fleet/drivers' || path.startsWith('/fleet/drivers/')) {
    push(const DriversScreen());
    return true;
  }
  // Treasury: alerts, releases, payments and transfers open the Treasury screen (its roles only).
  if ((path == '/treasury' || path.startsWith('/treasury/')) && treasuryViewers.contains(role)) {
    push(const TreasuryScreen());
    return true;
  }
  // Approval chain (trip expenses and payment requests): "your turn" and decisions (link /approvals?case=…).
  // Payment requests: an approval step, an amendment, a payment or a failed line opens the request.
  if (path == '/payment-requests') {
    final id = uri.queryParameters['id'];
    push(PaymentRequestsScreen(openId: id, initialTab: uri.queryParameters['tab'] ?? 'mine'));
    return true;
  }
  if (path == '/approvals') {
    push(const ApprovalsTab());
    return true;
  }
  // Finance lists: only for the roles the server lets read them.
  if ((path == '/finance/journals' || path == '/finance/receivables') && !_financeRoles.contains(role)) return false;
  // Manual journals waiting to be posted, rejected or reversed.
  if (path == '/finance/journals') {
    push(const JournalsScreen(initialView: ''));
    return true;
  }
  if (path == '/finance/receivables') {
    push(InvoicesScreen(initialView: uri.queryParameters['view'] == 'OVERDUE' ? 'OVERDUE' : 'OPEN'));
    return true;
  }
  // Procurement: a request's notices open it (every department), the queue opens for buyers and Stores.
  if (path == '/procurement/requests' || path.startsWith('/procurement/requests/')) {
    final open = uri.queryParameters['open'];
    push(open != null ? PurchaseRequestScreen(id: open) : const MyPurchaseRequestsScreen());
    return true;
  }
  // Goods to receive, or rejected goods to send back: the receiving screen at the store.
  if ((path == '/stores/receipts' || path == '/stores/purchasing') && goodsReceivingRoles.contains(role)) {
    push(const GoodsReceivingScreen());
    return true;
  }
  if (path == '/stores/requests' && procurementQueueRoles.contains(role)) {
    push(const PurchaseQueueScreen());
    return true;
  }
  // A SHEQ incident report shared with this person.
  final incident = RegExp(r'^/incident-reports/([^/?#]+)').firstMatch(path);
  if (incident != null) {
    push(IncidentReportViewScreen(id: incident.group(1)!));
    return true;
  }
  // Leave (in-app HR): approvals for approvers, otherwise my leave.
  if (path == '/leave/approvals') {
    push(const LeaveApprovalsScreen());
    return true;
  }
  if (path == '/leave' || path.startsWith('/leave/')) {
    push(const MyLeaveScreen());
    return true;
  }
  // Fuel module (/fuel?tab=…&case=…): a loss case, or the tab's board.
  if (path == '/fuel') {
    final caseId = uri.queryParameters['case'];
    push(caseId != null
        ? LossCaseScreen(id: caseId)
        : switch (uri.queryParameters['tab']) {
            'loss' => const LossCasesScreen(),
            'prep' => const FuelPrepScreen(),
            'loaded' => const LoadedNoFuelScreen(),
            'onroute' => const OnRouteScreen(),
            'stations' || 'prices' => const StationsScreen(),
            _ => const FuelHomeTab(standalone: true),
          });
    return true;
  }
  final issue = RegExp(r'^/(?:sheq/cases|issues)/([^/]+)$').firstMatch(path);
  if (issue != null && issue.group(1) != 'my') {
    push(IssueDetailScreen(issueId: issue.group(1)!));
    return true;
  }
  // Invitations and reminders (training, toolbox talks, meetings, documents):
  // everyone else sees them on "My training & invitations".
  const personal = {'/sheq/assurance', '/sheq/toolbox-talks', '/sheq/governance', '/sheq/registers', '/sheq/documents'};
  if (!_sheqScreenRoles.contains(role)) {
    if (!personal.contains(path)) return false;
    push(const MySheqScreen());
    return true;
  }
  if (const {'/sheq/governance', '/sheq/registers', '/sheq/documents'}.contains(path)) {
    push(const MySheqScreen());
    return true;
  }
  final screen = switch (path) {
    '/sheq/workshop-releases' => const WorkshopReleasesScreen() as Widget,
    '/sheq/post-trip-reviews' => const PostTripReviewsScreen(),
    '/sheq/assurance' => const AssuranceScreen(),
    '/sheq/toolbox-talks' => const ToolboxTalksScreen(),
    '/sheq/actions' => const SheqActionsTab(),
    '/sheq/inspections' => const SheqInspectionsScreen(),
    '/sheq/permits' => const PermitsScreen(),
    '/sheq/observations' => const ObservationsScreen(),
    '/sheq/driver-coaching' => const CoachingScreen(),
    '/sheq/fleet-safety' => const FleetSafetyScreen(),
    _ => null,
  };
  if (screen == null) return false;
  push(screen);
  return true;
}
