import { Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useParams, useLocation, useSearchParams } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import BrandSync from './components/layout/BrandSync.jsx';
import { MODULE_CONFIGS } from './pages/moduleConfigs.jsx';
import { useAuth } from './context/AuthContext.jsx';
import { usePermissions } from './utils/permissions.js';
import IdleSessionGuard from './components/auth/IdleSessionGuard.jsx';
import { lazyWithRetry } from './navigation/lazyWithRetry.js';
import { NavigationProvider } from './navigation/navigationController.jsx';
import PageErrorBoundary from './navigation/PageErrorBoundary.jsx';
import RouteFallback from './navigation/RouteFallback.jsx';
import PageLoadError from './navigation/PageLoadError.jsx';
import { useFleetPermissions } from './utils/fleetPermissions.js';
import AccessDenied from './navigation/AccessDenied.jsx';
import { usePayrollPermissions } from './utils/payrollPermissions.js';

// Every page below is fetched on demand instead of bundled into the app's
// first download. Login is the only screen most visits ever need, so it stays
// a static import — everything else (roughly 130 routes covering HR, Payroll,
// Treasury, Fleet, SHEQ, Workshop, ICT…) used to ship in that same bundle
// whether or not the signed-in user could even reach it. Vite turns each of
// these dynamic imports into its own chunk, so a route's code only downloads
// the first time someone actually navigates to it.
const ResetPassword = lazyWithRetry(() => import('./pages/ResetPassword.jsx'));
const PublicAsset = lazyWithRetry(() => import('./pages/PublicAsset.jsx'));
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard.jsx'));
const IctIssueQueue = lazyWithRetry(() => import('./pages/IctIssueQueue.jsx'));
const IctIssueDetail = lazyWithRetry(() => import('./pages/IctIssueDetail.jsx'));
const MyIctQueue = lazyWithRetry(() => import('./pages/MyIctQueue.jsx'));
const IctPurchasing = lazyWithRetry(() => import('./pages/ict/IctPurchasing.jsx'));
const IctRenewals = lazyWithRetry(() => import('./pages/ict/IctRenewals.jsx'));
const IctMobileDevices = lazyWithRetry(() => import('./pages/ict/IctMobileDevices.jsx'));
const Settings = lazyWithRetry(() => import('./pages/Settings.jsx'));
const Companies = lazyWithRetry(() => import('./pages/Companies.jsx'));
const AssetCategories = lazyWithRetry(() => import('./pages/AssetCategories.jsx'));
const ActivityLog = lazyWithRetry(() => import('./pages/ActivityLog.jsx'));
const Assets = lazyWithRetry(() => import('./pages/Assets.jsx'));
const Requests = lazyWithRetry(() => import('./pages/Requests.jsx'));
const Assignments = lazyWithRetry(() => import('./pages/Assignments.jsx'));
const Printers = lazyWithRetry(() => import('./pages/Printers.jsx'));
const Inventory = lazyWithRetry(() => import('./pages/Inventory.jsx'));
const Maintenance = lazyWithRetry(() => import('./pages/Maintenance.jsx'));
const Knowledge = lazyWithRetry(() => import('./pages/Knowledge.jsx'));
const Projects = lazyWithRetry(() => import('./pages/Projects.jsx'));
const ProjectDetail = lazyWithRetry(() => import('./pages/ProjectDetail.jsx'));
const Reports = lazyWithRetry(() => import('./pages/Reports.jsx'));
const Portal = lazyWithRetry(() => import('./pages/Portal.jsx'));
const MyNotes = lazyWithRetry(() => import('./pages/MyNotes.jsx'));
const MyProfile = lazyWithRetry(() => import('./pages/MyProfile.jsx'));
const Notifications = lazyWithRetry(() => import('./pages/Notifications.jsx'));
const Chats = lazyWithRetry(() => import('./pages/Chats.jsx'));
const MyWork = lazyWithRetry(() => import('./pages/MyWork.jsx'));
const Users = lazyWithRetry(() => import('./pages/Users.jsx'));
const ResourcePage = lazyWithRetry(() => import('./pages/ResourcePage.jsx'));
const FleetDashboard = lazyWithRetry(() => import('./pages/fleet/FleetDashboard.jsx'));
const FleetControlCentre = lazyWithRetry(() => import('./pages/fleet/FleetControlCentre.jsx'));
const Vehicles = lazyWithRetry(() => import('./pages/fleet/Vehicles.jsx'));
const Trailers = lazyWithRetry(() => import('./pages/fleet/Trailers.jsx'));
const Drivers = lazyWithRetry(() => import('./pages/fleet/Drivers.jsx'));
const FleetImport = lazyWithRetry(() => import('./pages/fleet/FleetImport.jsx'));
const Trips = lazyWithRetry(() => import('./pages/fleet/Trips.jsx'));
const CargoPage = lazyWithRetry(() => import('./pages/fleet/cargo/CargoPage.jsx'));
const TripSetup = lazyWithRetry(() => import('./pages/fleet/TripSetup.jsx'));
const FleetClients = lazyWithRetry(() => import('./pages/fleet/FleetClients.jsx'));
const TripOverstay = lazyWithRetry(() => import('./pages/fleet/TripOverstay.jsx'));
const TripTat = lazyWithRetry(() => import('./pages/fleet/TripTat.jsx'));
const TripControlCentre = lazyWithRetry(() => import('./pages/fleet/TripControlCentre.jsx'));
const TripUpdates = lazyWithRetry(() => import('./pages/fleet/TripUpdates.jsx'));
const TripDates = lazyWithRetry(() => import('./pages/fleet/TripDates.jsx'));
const DriverWorkspace = lazyWithRetry(() => import('./pages/fleet/DriverWorkspace.jsx'));
const DriverTripHistory = lazyWithRetry(() => import('./pages/fleet/DriverTripHistory.jsx'));
const MyFleet = lazyWithRetry(() => import('./pages/fleet/MyFleet.jsx'));
const MyFleetReports = lazyWithRetry(() => import('./pages/fleet/MyFleetReports.jsx'));
const TcHandovers = lazyWithRetry(() => import('./pages/fleet/TcHandovers.jsx'));
const TcOverstay = lazyWithRetry(() => import('./pages/fleet/TcOverstay.jsx'));
const FleetRoutes = lazyWithRetry(() => import('./pages/fleet/Routes.jsx'));
const ReportIssue = lazyWithRetry(() => import('./pages/issues/ReportIssue.jsx'));
const IssueManagement = lazyWithRetry(() => import('./pages/issues/IssueManagement.jsx'));
const RiskRegister = lazyWithRetry(() => import('./pages/sheq/RiskRegister.jsx'));
const SheqDashboard = lazyWithRetry(() => import('./pages/sheq/SheqDashboard.jsx'));
const SheqRegisters = lazyWithRetry(() => import('./pages/sheq/SheqRegisters.jsx'));
const SheqDesk = lazyWithRetry(() => import('./pages/sheq/SheqDesk.jsx'));
const SheqCaseDetail = lazyWithRetry(() => import('./pages/sheq/SheqCaseDetail.jsx'));
const IncidentReportView = lazyWithRetry(() => import('./pages/sheq/IncidentReportView.jsx'));
const SheqFleetSafety = lazyWithRetry(() => import('./pages/sheq/SheqFleetSafety.jsx'));
const ShipmentPreTripInspection = lazyWithRetry(() => import('./pages/sheq/ShipmentPreTripInspection.jsx'));
const SheqChecklists = lazyWithRetry(() => import('./pages/sheq/SheqChecklists.jsx'));
const SheqWorkshopReleases = lazyWithRetry(() => import('./pages/sheq/SheqWorkshopReleases.jsx'));
const SheqPostTripReviews = lazyWithRetry(() => import('./pages/sheq/SheqPostTripReviews.jsx'));
const SheqActions = lazyWithRetry(() => import('./pages/sheq/SheqActions.jsx'));
const SheqInspections = lazyWithRetry(() => import('./pages/sheq/SheqInspections.jsx'));
const ToolboxTalks = lazyWithRetry(() => import('./pages/sheq/ToolboxTalks.jsx'));
const SheqSettings = lazyWithRetry(() => import('./pages/sheq/SheqSettings.jsx'));
const SheqEnvironment = lazyWithRetry(() => import('./pages/sheq/SheqEnvironment.jsx'));
const SheqQuality = lazyWithRetry(() => import('./pages/sheq/SheqQuality.jsx'));
const SheqAssurance = lazyWithRetry(() => import('./pages/sheq/SheqAssurance.jsx'));
const SheqReports = lazyWithRetry(() => import('./pages/sheq/SheqReports.jsx'));
const SheqObservations = lazyWithRetry(() => import('./pages/sheq/SheqObservations.jsx'));
const SheqPermitToWork = lazyWithRetry(() => import('./pages/sheq/SheqPermitToWork.jsx'));
const SheqDriverCoaching = lazyWithRetry(() => import('./pages/sheq/SheqDriverCoaching.jsx'));
const SheqGovernance = lazyWithRetry(() => import('./pages/sheq/SheqGovernance.jsx'));
const WorkshopQueue = lazyWithRetry(() => import('./pages/workshop/WorkshopQueue.jsx'));
const MaintenancePlans = lazyWithRetry(() => import('./pages/workshop/MaintenancePlans.jsx'));
const WorkshopStores = lazyWithRetry(() => import('./pages/workshop/Stores.jsx'));
const MyPurchaseRequests = lazyWithRetry(() => import('./pages/procurement/MyPurchaseRequests.jsx'));
const WorkshopAnalytics = lazyWithRetry(() => import('./pages/workshop/WorkshopAnalytics.jsx'));
const WorkshopDashboard = lazyWithRetry(() => import('./pages/workshop/WorkshopDashboard.jsx'));
const WorkshopAssets = lazyWithRetry(() => import('./pages/workshop/WorkshopAssets.jsx'));
const WorkshopReports = lazyWithRetry(() => import('./pages/workshop/WorkshopReports.jsx'));
const RoadPatrol = lazyWithRetry(() => import('./pages/fleet/RoadPatrol.jsx'));
const Emergencies = lazyWithRetry(() => import('./pages/fleet/Emergencies.jsx'));
const FuelModule = lazyWithRetry(() => import('./pages/fuel/FuelModule.jsx'));
const HrDashboard = lazyWithRetry(() => import('./pages/hr/HrDashboard.jsx'));
const HrEmployees = lazyWithRetry(() => import('./pages/hr/Employees.jsx'));
const HrEmployeeDetail = lazyWithRetry(() => import('./pages/hr/EmployeeDetail.jsx'));
const HrOnboarding = lazyWithRetry(() => import('./pages/hr/Onboarding.jsx'));
const HrOffboarding = lazyWithRetry(() => import('./pages/hr/Offboarding.jsx'));
const HrOrganization = lazyWithRetry(() => import('./pages/hr/Organization.jsx'));
const MyLeave = lazyWithRetry(() => import('./pages/leave/MyLeave.jsx'));
const LeaveApprovals = lazyWithRetry(() => import('./pages/leave/LeaveApprovals.jsx'));
const TeamCalendar = lazyWithRetry(() => import('./pages/leave/TeamCalendar.jsx'));
const LeaveReports = lazyWithRetry(() => import('./pages/leave/LeaveReports.jsx'));
const LeaveConfig = lazyWithRetry(() => import('./pages/leave/LeaveConfig.jsx'));
const MyAttendance = lazyWithRetry(() => import('./pages/attendance/MyAttendance.jsx'));
// Dashboard, Team and Setup are tabs of one Attendance page.
const AttendanceHub = lazyWithRetry(() => import('./pages/attendance/AttendanceHub.jsx'));
const PayrollDashboard = lazyWithRetry(() => import('./pages/payroll/PayrollDashboard.jsx'));
const PayrollRuns = lazyWithRetry(() => import('./pages/payroll/PayrollRuns.jsx'));
const PayrollRunDetail = lazyWithRetry(() => import('./pages/payroll/PayrollRunDetail.jsx'));
const MyPayslips = lazyWithRetry(() => import('./pages/payroll/MyPayslips.jsx'));
const SalaryStructures = lazyWithRetry(() => import('./pages/payroll/SalaryStructures.jsx'));
const PayrollDeductions = lazyWithRetry(() => import('./pages/payroll/Deductions.jsx'));
const LoansAdvances = lazyWithRetry(() => import('./pages/payroll/LoansAdvances.jsx'));
const DriverTrips = lazyWithRetry(() => import('./pages/payroll/DriverTrips.jsx'));
const StatutoryBank = lazyWithRetry(() => import('./pages/payroll/StatutoryBank.jsx'));
const PayrollConfig = lazyWithRetry(() => import('./pages/payroll/PayrollConfig.jsx'));
const PayrollAccess = lazyWithRetry(() => import('./pages/payroll/PayrollAccess.jsx'));
const PayrollReports = lazyWithRetry(() => import('./pages/payroll/PayrollReports.jsx'));
const MyAdvances = lazyWithRetry(() => import('./pages/advance/MyAdvances.jsx'));
const AdvanceApprovals = lazyWithRetry(() => import('./pages/advance/AdvanceApprovals.jsx'));
const AdvancePolicy = lazyWithRetry(() => import('./pages/advance/AdvancePolicy.jsx'));
const MyLoans = lazyWithRetry(() => import('./pages/advance/MyLoans.jsx'));
const FleetFinance = lazyWithRetry(() => import('./pages/fleet/Finance.jsx'));
const Fines = lazyWithRetry(() => import('./pages/fleet/Fines.jsx'));
const Compliance = lazyWithRetry(() => import('./pages/fleet/Compliance.jsx'));
const ComplianceInsuranceReview = lazyWithRetry(() => import('./pages/fleet/ComplianceInsuranceReview.jsx'));
const InsurancePolicies = lazyWithRetry(() => import('./pages/compliance/Insurance.jsx'));
const ComplianceReports = lazyWithRetry(() => import('./pages/compliance/ComplianceReports.jsx'));
const CoordinatorTeams = lazyWithRetry(() => import('./pages/fleet/CoordinatorTeams.jsx'));
const FleetRegister = lazyWithRetry(() => import('./pages/fleet/FleetRegister.jsx'));
const DriverPool = lazyWithRetry(() => import('./pages/fleet/DriverPool.jsx'));
const DriverRequests = lazyWithRetry(() => import('./pages/fleet/DriverRequests.jsx'));
const Bookings = lazyWithRetry(() => import('./pages/fleet/Bookings.jsx'));
const DriverTests = lazyWithRetry(() => import('./pages/sheq/DriverTests.jsx'));
const Trailer360 = lazyWithRetry(() => import('./pages/fleet/Trailer360.jsx'));
const TripCloseout = lazyWithRetry(() => import('./pages/fleet/TripCloseout.jsx'));
const TripCloseoutDetail = lazyWithRetry(() => import('./pages/fleet/TripCloseoutDetail.jsx'));
const VehicleLogbook = lazyWithRetry(() => import('./pages/fleet/VehicleLogbook.jsx'));
const FleetSafetyRules = lazyWithRetry(() => import('./pages/fleet/FleetSafetyRules.jsx'));
const FleetAnalytics = lazyWithRetry(() => import('./pages/fleet/FleetAnalytics.jsx'));
const FleetMessages = lazyWithRetry(() => import('./pages/fleet/FleetMessages.jsx'));
const FleetQrPage = lazyWithRetry(() => import('./pages/public/FleetQrPage.jsx'));
const VerifyDocument = lazyWithRetry(() => import('./pages/public/VerifyDocument.jsx'));
const ExternalSign = lazyWithRetry(() => import('./pages/public/ExternalSign.jsx'));
const DocCentreHome = lazyWithRetry(() => import('./pages/docCentre/DocCentreHome.jsx'));
const DocumentPage = lazyWithRetry(() => import('./pages/docCentre/DocumentPage.jsx'));
const MySignature = lazyWithRetry(() => import('./pages/docCentre/MySignature.jsx'));
const CompanyStamps = lazyWithRetry(() => import('./pages/docCentre/CompanyStamps.jsx'));
const ComposeList = lazyWithRetry(() => import('./pages/docCentre/ComposeList.jsx'));
const ComposeDocument = lazyWithRetry(() => import('./pages/docCentre/ComposeDocument.jsx'));
const DocTemplates = lazyWithRetry(() => import('./pages/docCentre/Templates.jsx'));
const TemplateEditor = lazyWithRetry(() => import('./pages/docCentre/TemplateEditor.jsx'));
const Letterheads = lazyWithRetry(() => import('./pages/docCentre/Letterheads.jsx'));
const Correspondence = lazyWithRetry(() => import('./pages/docCentre/Correspondence.jsx'));
const CorrespondenceDetail = lazyWithRetry(() => import('./pages/docCentre/CorrespondenceDetail.jsx'));
const DocArchive = lazyWithRetry(() => import('./pages/docCentre/Archive.jsx'));
const MyTodo = lazyWithRetry(() => import('./pages/docCentre/MyTodo.jsx'));
const TeamTasks = lazyWithRetry(() => import('./pages/docCentre/TeamTasks.jsx'));
const Appointments = lazyWithRetry(() => import('./pages/docCentre/Appointments.jsx'));
const MyAvailability = lazyWithRetry(() => import('./pages/docCentre/MyAvailability.jsx'));
const MyCalendar = lazyWithRetry(() => import('./pages/docCentre/MyCalendar.jsx'));
const ActionCentre = lazyWithRetry(() => import('./pages/docCentre/ActionCentre.jsx'));
const OfficeNotices = lazyWithRetry(() => import('./pages/docCentre/Notices.jsx'));
const OfficeNoticesManage = lazyWithRetry(() => import('./pages/docCentre/NoticesManage.jsx'));
const OfficeMeetings = lazyWithRetry(() => import('./pages/docCentre/Meetings.jsx'));
const OfficeServiceRequests = lazyWithRetry(() => import('./pages/docCentre/ServiceRequests.jsx'));
const OfficeServiceDesk = lazyWithRetry(() => import('./pages/docCentre/ServiceDesk.jsx'));
const OfficeResources = lazyWithRetry(() => import('./pages/docCentre/Resources.jsx'));
const OfficeReservations = lazyWithRetry(() => import('./pages/docCentre/Reservations.jsx'));
const OfficeResourceSettings = lazyWithRetry(() => import('./pages/docCentre/ResourceSettings.jsx'));
const OfficeKnowledge = lazyWithRetry(() => import('./pages/docCentre/Knowledge.jsx'));
const OfficeKnowledgeManage = lazyWithRetry(() => import('./pages/docCentre/KnowledgeManage.jsx'));
const OfficeVisitors = lazyWithRetry(() => import('./pages/docCentre/Visitors.jsx'));
const OfficeOutOfOffice = lazyWithRetry(() => import('./pages/docCentre/OutOfOffice.jsx'));
const OfficeExecutive = lazyWithRetry(() => import('./pages/docCentre/ExecutiveDashboard.jsx'));
const OfficeSearch = lazyWithRetry(() => import('./pages/docCentre/Search.jsx'));
const OfficeSettingsPage = lazyWithRetry(() => import('./pages/docCentre/OfficeSettings.jsx'));
const OfficeAuditLog = lazyWithRetry(() => import('./pages/docCentre/AuditLog.jsx'));
const PublicBookAppointment = lazyWithRetry(() => import('./pages/public/BookAppointment.jsx'));
const PublicManageAppointment = lazyWithRetry(() => import('./pages/public/ManageAppointment.jsx'));
const TreasuryDashboard = lazyWithRetry(() => import('./pages/treasury/TreasuryDashboard.jsx'));
const TreasuryQueue = lazyWithRetry(() => import('./pages/treasury/TreasuryQueue.jsx'));
const TreasuryPayments = lazyWithRetry(() => import('./pages/treasury/TreasuryPayments.jsx'));
const TreasuryPayment = lazyWithRetry(() => import('./pages/treasury/TreasuryPayment.jsx'));
const TreasuryAccounts = lazyWithRetry(() => import('./pages/treasury/TreasuryAccounts.jsx'));
const TreasuryPettyCash = lazyWithRetry(() => import('./pages/treasury/TreasuryPettyCash.jsx'));
const TreasuryRecurring = lazyWithRetry(() => import('./pages/treasury/TreasuryRecurring.jsx'));
const TreasuryLiquidity = lazyWithRetry(() => import('./pages/treasury/TreasuryLiquidity.jsx'));
const TreasuryTransfers = lazyWithRetry(() => import('./pages/treasury/TreasuryTransfers.jsx'));
const TreasuryFinancing = lazyWithRetry(() => import('./pages/treasury/TreasuryFinancing.jsx'));
const TreasuryReports = lazyWithRetry(() => import('./pages/treasury/TreasuryReports.jsx'));
const FleetHandovers = lazyWithRetry(() => import('./pages/fleet/FleetHandovers.jsx'));
const VehicleDetail = lazyWithRetry(() => import('./pages/fleet/VehicleDetail.jsx'));
const FleetReports = lazyWithRetry(() => import('./pages/fleet/FleetReports.jsx'));
const OperationsControlTower = lazyWithRetry(() => import('./pages/fleet/OperationsControlTower.jsx'));
const DataQualityCentre = lazyWithRetry(() => import('./pages/fleet/DataQualityCentre.jsx'));
const Vehicle360 = lazyWithRetry(() => import('./pages/fleet/Vehicle360.jsx'));
const TruckHistory = lazyWithRetry(() => import('./pages/fleet/TruckHistory.jsx'));
const Financials = lazyWithRetry(() => import('./pages/Financials.jsx'));
const FinanceDashboard = lazyWithRetry(() => import('./pages/finance/FinanceDashboard.jsx'));
const ManualJournals = lazyWithRetry(() => import('./pages/finance/ManualJournals.jsx'));
const Approvals = lazyWithRetry(() => import('./pages/approvals/Approvals.jsx'));
const ApprovalChains = lazyWithRetry(() => import('./pages/approvals/ApprovalChains.jsx'));
const FinanceTrucks = lazyWithRetry(() => import('./pages/finance/TruckProfitability.jsx'));
const FinanceTrips = lazyWithRetry(() => import('./pages/finance/TripCosting.jsx'));
const FinanceReceivables = lazyWithRetry(() => import('./pages/finance/Receivables.jsx'));
const FinancePayables = lazyWithRetry(() => import('./pages/finance/Payables.jsx'));
const FinanceSupplierObligations = lazyWithRetry(() => import('./pages/finance/SupplierObligations.jsx'));
const FinanceExpenses = lazyWithRetry(() => import('./pages/finance/Expenses.jsx'));
const FinanceCash = lazyWithRetry(() => import('./pages/finance/CashBank.jsx'));
const FinanceTransactions = lazyWithRetry(() => import('./pages/finance/Transactions.jsx'));
const FinanceSettings = lazyWithRetry(() => import('./pages/finance/FinanceSettings.jsx'));
const FinanceRoutes = lazyWithRetry(() => import('./pages/finance/RouteProfitability.jsx'));
const FinanceReconciliation = lazyWithRetry(() => import('./pages/finance/Reconciliation.jsx'));
const FinanceRouteCosts = lazyWithRetry(() => import('./pages/finance/RouteCosts.jsx'));
const FinanceAccounting = lazyWithRetry(() => import('./pages/finance/AccountingExport.jsx'));
const ChartOfAccounts = lazyWithRetry(() => import('./pages/finance/ChartOfAccounts.jsx'));
const PostingSetup = lazyWithRetry(() => import('./pages/finance/PostingSetup.jsx'));
const GlEntries = lazyWithRetry(() => import('./pages/finance/GeneralLedger.jsx').then((module) => ({ default: module.GlEntries })));
const GlRegisters = lazyWithRetry(() => import('./pages/finance/GeneralLedger.jsx').then((module) => ({ default: module.GlRegisters })));
const JobLedger = lazyWithRetry(() => import('./pages/finance/JobLedger.jsx'));
const CustomerQuotations = lazyWithRetry(() => import('./pages/finance/CustomerQuotations.jsx'));
const FinanceOverview = lazyWithRetry(() => import('./pages/finance/BusinessOverview.jsx'));
const FinanceStatements = lazyWithRetry(() => import('./pages/finance/FinancialStatements.jsx'));
const FinanceCustomerLedger = lazyWithRetry(() => import('./pages/finance/Ledgers.jsx').then((m) => ({ default: m.CustomerLedger })));
const FinanceVendorLedger = lazyWithRetry(() => import('./pages/finance/Ledgers.jsx').then((m) => ({ default: m.VendorLedger })));
const FinanceBankRec = lazyWithRetry(() => import('./pages/finance/BankReconciliation.jsx'));
const FinancePaymentRequests = lazyWithRetry(() => import('./pages/finance/PaymentRequests.jsx'));
const PaymentRequestsHub = lazyWithRetry(() => import('./pages/payments/PaymentRequestsHub.jsx'));
const FinanceCashForecast = lazyWithRetry(() => import('./pages/finance/CashForecast.jsx'));
const FinanceBudgets = lazyWithRetry(() => import('./pages/finance/Budgets.jsx'));
const Driver360 = lazyWithRetry(() => import('./pages/fleet/Driver360.jsx'));
const DriverProfile = lazyWithRetry(() => import('./pages/fleet/DriverProfile.jsx'));
const FleetQrDetails = lazyWithRetry(() => import('./pages/fleet/FleetQrDetails.jsx'));

/*
 * Route code is split per page, which means the first click on a nav item pays
 * for that page's download. These are the pages people reach straight from a
 * dashboard, so their chunks are fetched during the browser's idle time after
 * first paint: by the time anything is clicked the code is already local and
 * the page opens without a download step.
 *
 * Deliberately a short list. Prefetching everything would just recreate the
 * single huge bundle that route splitting removed.
 */
const PREFETCH_PRIORITY = [
  () => import('./pages/Dashboard.jsx'),
  () => import('./pages/fleet/OperationsControlTower.jsx'),
  () => import('./pages/fleet/FleetDashboard.jsx'),
];

const PREFETCH_ON_IDLE = [
  () => import('./pages/ConnectedMyDesk.jsx'),
  () => import('./pages/Users.jsx'),
  () => import('./pages/fleet/Vehicles.jsx'),
  () => import('./pages/fleet/Drivers.jsx'),
  () => import('./pages/fleet/Trips.jsx'),
  () => import('./pages/fleet/Compliance.jsx'),
  () => import('./pages/workshop/WorkshopQueue.jsx'),
  () => import('./pages/sheq/SheqDesk.jsx'),
  () => import('./pages/IctIssueQueue.jsx'),
  () => import('./pages/issues/IssueManagement.jsx'),
  () => import('./pages/Notifications.jsx'),
  () => import('./pages/MyProfile.jsx'),
];

function usePrefetchRoutes() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    const run = async () => {
      // AuthContext warms role-appropriate APIs. Idle work only loads code;
      // it must not request management data for a driver or employee.
      await Promise.allSettled([
        ...PREFETCH_PRIORITY.map((load) => load()),
      ]);
      for (const load of PREFETCH_ON_IDLE) {
        if (cancelled) return;
        try { await load(); } catch { /* a prefetch failure must never surface */ }
      }
    };
    const schedule = window.requestIdleCallback || ((fn) => window.setTimeout(fn, 1200));
    const handle = schedule(run, { timeout: 4000 });
    return () => {
      cancelled = true;
      if (window.cancelIdleCallback && typeof handle === 'number') window.cancelIdleCallback(handle);
    };
  }, [user]);
}

const staff = 'ICT_TECHNICIAN';

// Routes powered by the generic ResourcePage (straightforward CRUD).
const RESOURCE_ROUTES = [
  { path: 'subscriptions', config: MODULE_CONFIGS.subscriptions, permission: 'ict.dashboard.view' },
  { path: 'vendors', config: MODULE_CONFIGS.vendors, permission: 'ict.dashboard.view' },
  { path: 'audits', config: MODULE_CONFIGS.audits, permission: 'system.audit.view' },
];

const guard = (minRole, el) => (minRole ? <ProtectedRoute minRole={minRole}>{el}</ProtectedRoute> : el);
const guardPermission = (permission, el) => <ProtectedRoute permission={permission}>{el}</ProtectedRoute>;
const guardAnyPermission = (permissions, el) => <ProtectedRoute anyPermission={permissions}>{el}</ProtectedRoute>;

const publicPage = (el) => <Suspense fallback={<RouteFallback fullPage />}>{el}</Suspense>;

/** Stores moved out of Workshop into its own module: old links (and notifications) keep working. */
function LegacyStoresRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/stores${search}`} replace />;
}

function LegacyIssueListRedirect() {
  const { hasRole } = useAuth();
  const { canAny } = usePermissions();
  const isIct = hasRole('ICT_TECHNICIAN') || canAny('ict.ticket.view', 'ict.ticket.manage');
  return <Navigate to={isIct ? '/ict/issues' : '/issues/my'} replace />;
}

function LegacyIssueDetailRedirect() {
  const { id } = useParams();
  const { hasRole } = useAuth();
  const { canAny } = usePermissions();
  const isIct = hasRole('ICT_TECHNICIAN') || canAny('ict.ticket.view', 'ict.ticket.manage');
  return <Navigate to={isIct ? `/ict/issues/${id}` : `/issues/legacy-ict/${id}`} replace />;
}

// A coordinator's Desk already shows everything the Operations Control Centre does.
function ControlCentreRoute() {
  const { user } = useAuth();
  if (user?.role === 'TRANSPORT_COORDINATOR') return <Navigate to="/fleet/my-fleet" replace />;
  return <FleetControlCentre />;
}

// Transport Coordinators work from My Transport Desk instead of My Work.
function MyDeskRoute() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  if (user?.role === 'TRANSPORT_COORDINATOR' && params.get('view') !== 'office') return <Navigate to="/fleet/my-fleet" replace />;
  return <MyWork />;
}

// V18 keeps module-specific dashboard pages for SUPER_ADMIN only. Everyone
// else uses `/`, where their accessible modules are summarized in one place.
function SuperAdminDashboardOnly({ children }) {
  const { user } = useAuth();
  return ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role) ? children : <Navigate to="/" replace />;
}

const adminDashboard = (el) => <SuperAdminDashboardOnly>{el}</SuperAdminDashboardOnly>;

// Payroll access is grant-based on the server; the gate only hides pages the
// user could not use anyway.
function PayrollPermissionGate({ any = [], children }) {
  const { perms, loading } = usePayrollPermissions();
  if (loading) return null;
  return any.some((p) => perms.includes(p)) ? children : <AccessDenied />;
}
const payrollGate = (permissions, el) => <PayrollPermissionGate any={permissions}>{el}</PayrollPermissionGate>;

// Financials is granted through the Role Permission Matrix
// (`fleet.financials.view`); the API enforces the same permission.
function FinancialsAccess({ children }) {
  const { can, loading, error, reload } = useFleetPermissions();
  if (loading) return <RouteFallback />;
  if (error) return <PageLoadError message="Permissions could not be loaded. Please try again." onRetry={reload} />;
  return can('fleet.financials.view') ? children : <Navigate to="/" replace />;
}

// Finance module pages. The API enforces the same roles (services/finance/constants.js).
const FINANCE_VIEW_ROLES = ['SUPER_ADMIN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const FINANCE_COSTING_ROLES = [...FINANCE_VIEW_ROLES, 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
function FinanceAccess({ roles = FINANCE_VIEW_ROLES, children }) {
  const { user } = useAuth();
  return roles.includes(user?.role) ? children : <Navigate to="/" replace />;
}

export default function App() {
  usePrefetchRoutes();
  return (
    <NavigationProvider>
    <BrandSync />
    <IdleSessionGuard />
    <PageErrorBoundary resetKey="app">
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/reset-password" element={publicPage(<ResetPassword />)} />
      {/* Public — QR-scannable asset details, viewable without login */}
      <Route path="/a/:code" element={publicPage(<PublicAsset />)} />
      {/* Public — Fleet vehicle/trailer QR page (opaque token, masked info) */}
      <Route path="/fleet/qr/:token" element={publicPage(<FleetQrPage />)} />
      {/* Public — check a signed E-Office document (QR on its certificate page) */}
      <Route path="/verify/:code" element={publicPage(<VerifyDocument />)} />
      {/* Public — someone outside the company signs from the link emailed to them */}
      <Route path="/sign/:token" element={publicPage(<ExternalSign />)} />
      {/* Public — an outside visitor books time with someone (their link / QR), then follows it by the emailed link */}
      <Route path="/book/:code" element={publicPage(<PublicBookAppointment />)} />
      <Route path="/appointment/:token" element={publicPage(<PublicManageAppointment />)} />

      <Route element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="executive" element={<Navigate to="/" replace />} />
        <Route path="financials" element={<FinancialsAccess><Financials /></FinancialsAccess>} />
        <Route path="finance" element={<FinanceAccess><FinanceDashboard /></FinanceAccess>} />
        <Route path="finance/journals" element={<FinanceAccess><ManualJournals /></FinanceAccess>} />
        <Route path="finance/trucks" element={<FinanceAccess roles={FINANCE_COSTING_ROLES}><FinanceTrucks /></FinanceAccess>} />
        <Route path="finance/trips" element={<FinanceAccess roles={FINANCE_COSTING_ROLES}><FinanceTrips /></FinanceAccess>} />
        <Route path="finance/routes" element={<FinanceAccess roles={FINANCE_COSTING_ROLES}><FinanceRoutes /></FinanceAccess>} />
        <Route path="finance/route-costs" element={<FinanceAccess roles={FINANCE_COSTING_ROLES}><FinanceRouteCosts /></FinanceAccess>} />
        <Route path="finance/fuel" element={<Navigate to="/fuel?tab=costs" replace />} />
        <Route path="finance/reconciliation" element={<FinanceAccess roles={FINANCE_COSTING_ROLES}><FinanceReconciliation /></FinanceAccess>} />
        <Route path="finance/receivables" element={<FinanceAccess><FinanceReceivables /></FinanceAccess>} />
        <Route path="finance/payables" element={<FinanceAccess><FinancePayables /></FinanceAccess>} />
        <Route path="finance/supplier-obligations" element={<FinanceAccess><FinanceSupplierObligations /></FinanceAccess>} />
        <Route path="finance/payment-requests" element={<FinanceAccess><FinancePaymentRequests /></FinanceAccess>} />
        {/* Every department: raise, follow and approve payment requests (who sees what is checked by the API). */}
        <Route path="payment-requests" element={<PaymentRequestsHub />} />
        <Route path="finance/cash-forecast" element={<FinanceAccess><FinanceCashForecast /></FinanceAccess>} />
        <Route path="finance/budgets" element={<FinanceAccess><FinanceBudgets /></FinanceAccess>} />
        <Route path="finance/expenses" element={<FinanceAccess><FinanceExpenses /></FinanceAccess>} />
        <Route path="finance/cash" element={<FinanceAccess><FinanceCash /></FinanceAccess>} />
        <Route path="finance/transactions" element={<FinanceAccess><FinanceTransactions /></FinanceAccess>} />
        <Route path="finance/settings" element={<FinanceAccess><FinanceSettings /></FinanceAccess>} />
        <Route path="finance/accounting" element={<FinanceAccess><FinanceAccounting /></FinanceAccess>} />
        <Route path="finance/chart-of-accounts" element={<FinanceAccess><ChartOfAccounts /></FinanceAccess>} />
        <Route path="finance/posting-setup" element={<FinanceAccess><PostingSetup /></FinanceAccess>} />
        <Route path="finance/gl-entries" element={<FinanceAccess><GlEntries /></FinanceAccess>} />
        <Route path="finance/gl-registers" element={<FinanceAccess><GlRegisters /></FinanceAccess>} />
        <Route path="finance/job-ledger" element={<FinanceAccess><JobLedger /></FinanceAccess>} />
        <Route path="finance/customer-quotes" element={<FinanceAccess><CustomerQuotations /></FinanceAccess>} />
        <Route path="finance/overview" element={<FinanceAccess><FinanceOverview /></FinanceAccess>} />
        <Route path="finance/statements" element={<FinanceAccess><FinanceStatements /></FinanceAccess>} />
        <Route path="finance/ledgers/customers" element={<FinanceAccess><FinanceCustomerLedger /></FinanceAccess>} />
        <Route path="finance/ledgers/vendors" element={<FinanceAccess><FinanceVendorLedger /></FinanceAccess>} />
        <Route path="finance/bank-reconciliation" element={<FinanceAccess><FinanceBankRec /></FinanceAccess>} />
        {/* Consolidated issue experience. Old bookmarked ICT URLs remain as safe redirects only. */}
        <Route path="tickets" element={<LegacyIssueListRedirect />} />
        <Route path="tickets/:id" element={<LegacyIssueDetailRedirect />} />
        <Route path="my-queue" element={<Navigate to="/ict/my-queue" replace />} />
        <Route path="issues/my" element={<IssueManagement />} />
        <Route path="issues/:id" element={<IssueManagement />} />
        <Route path="sheq/issues" element={<IssueManagement />} />
        <Route path="issues/legacy-ict/:id" element={<IctIssueDetail />} />
        <Route path="my-reports" element={<Navigate to="/issues/my" replace />} />
        <Route path="ict" element={guardPermission('ict.dashboard.view', <Dashboard forceIct />)} />
        <Route path="ict/issues" element={guardPermission('ict.ticket.view', <IctIssueQueue />)} />
        <Route path="ict/issues/:id" element={guardPermission('ict.ticket.view', <IctIssueDetail />)} />
        <Route path="ict/my-queue" element={guardPermission('ict.ticket.view', <MyIctQueue />)} />
        <Route path="ict/purchasing" element={guardPermission('ict.asset.view', <IctPurchasing />)} />
        <Route path="ict/renewals" element={guardPermission('ict.dashboard.view', <IctRenewals />)} />
        <Route path="ict/mobile-devices" element={guardAnyPermission(['ict.device.view', 'system.audit.view'], <IctMobileDevices />)} />
        <Route path="knowledge" element={<Knowledge />} />
        <Route path="assets" element={<Assets />} />
        <Route path="requests" element={<Requests />} />
        <Route path="procurement/requests" element={<MyPurchaseRequests />} />
        <Route path="notes" element={<MyNotes />} />
        <Route path="profile" element={<MyProfile />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="settings/approval-chains" element={<ApprovalChains />} />
        <Route path="chat" element={<Chats />} />
        <Route path="my-desk" element={<MyDeskRoute />} />

        {/* Staff only */}
        <Route path="assignments" element={guardPermission('ict.asset.manage', <Assignments />)} />
        <Route path="printers" element={guardAnyPermission(['ict.asset.manage', 'ict.inventory.manage'], <Printers />)} />
        <Route path="inventory" element={guardPermission('ict.inventory.manage', <Inventory />)} />
        <Route path="maintenance" element={guardAnyPermission(['ict.asset.manage', 'ict.dashboard.view'], <Maintenance />)} />
        <Route path="projects" element={guardPermission('ict.dashboard.view', <Projects />)} />
        <Route path="projects/:id" element={guardPermission('ict.dashboard.view', <ProjectDetail />)} />
        <Route path="reports" element={guardPermission('ict.dashboard.view', <Reports />)} />
        <Route path="portal" element={guardPermission('ict.dashboard.view', <Portal />)} />
        <Route path="users" element={guardAnyPermission(['access.user.view', 'access.user.manage'], <Users />)} />
        <Route path="settings" element={<Settings />} />
        <Route path="companies" element={guardPermission('access.company.manage', <Companies />)} />
        <Route path="asset-categories" element={guardPermission('ict.category.manage', <AssetCategories />)} />
        <Route path="activity" element={guardPermission('system.audit.view', <ActivityLog />)} />

        {/* Fleet & Transport — pages self-gate by fleet permission; API enforces */}
        <Route path="fleet" element={adminDashboard(<FleetDashboard />)} />
        <Route path="fleet/control-centre" element={<ControlCentreRoute />} />
        <Route path="fleet/coordinator-teams" element={<CoordinatorTeams />} />
        <Route path="fleet/register" element={<FleetRegister />} />
        <Route path="fleet/driver-pool" element={<DriverPool />} />
        <Route path="fleet/driver-requests" element={<DriverRequests />} />
        <Route path="fleet/bookings" element={<Bookings />} />
        <Route path="fleet/driver-tests" element={<DriverTests mode="fleet" />} />
        <Route path="sheq/driver-tests" element={<DriverTests mode="sheq" />} />
        <Route path="fleet/operations-control-tower" element={<OperationsControlTower />} />
        <Route path="fleet/operations-control-tower/:section" element={<OperationsControlTower />} />
        <Route path="fleet/data-quality" element={<DataQualityCentre />} />
        <Route path="fleet/my-fleet" element={<MyFleet />} />
        <Route path="fleet/my-fleet/reports" element={<MyFleetReports />} />
        {/* My Trucks became part of My Transport Desk. */}
        <Route path="fleet/my-trucks" element={<Navigate to="/fleet/my-fleet" replace />} />
        <Route path="fleet/truck-history" element={<TruckHistory />} />
        <Route path="fleet/my-handovers" element={<TcHandovers />} />
        <Route path="fleet/my-overstay" element={<TcOverstay />} />
        <Route path="fleet/vehicles" element={<Vehicles />} />
        <Route path="fleet/vehicles/:id" element={<VehicleDetail />} />
        <Route path="fleet/vehicles/:id/360" element={<Vehicle360 />} />
        <Route path="fleet/handovers" element={<FleetHandovers />} />
        <Route path="fleet/reports" element={<FleetReports />} />
        <Route path="fleet/settings" element={<Navigate to="/settings?tab=fleet-settings" replace />} />
        <Route path="fleet/qr-details/:token" element={<FleetQrDetails />} />
        <Route path="fleet/trailers" element={<Trailers />} />
        <Route path="fleet/trailers/:id" element={<Trailer360 />} />
        <Route path="fleet/drivers" element={<Drivers />} />
        <Route path="fleet/drivers/:id" element={<DriverProfile />} />
        <Route path="fleet/drivers/:id/360" element={<Driver360 />} />
        <Route path="fleet/import" element={<FleetImport />} />
        <Route path="fleet/driver" element={<DriverWorkspace />} />
        <Route path="fleet/driver/trip-history" element={<DriverTripHistory />} />
        <Route path="fleet/routes" element={<FleetRoutes />} />
        <Route path="fleet/trips" element={<Trips />} />
        <Route path="fleet/clients" element={<FleetClients />} />
        <Route path="fleet/setup" element={<Navigate to="/fleet/clients" replace />} />
        <Route path="fleet/setup/:tab" element={<TripSetup />} />
        <Route path="fleet/cargo" element={<CargoPage />} />
        <Route path="fleet/cargo/allocate" element={<CargoPage />} />
        <Route path="fleet/cargo/loading" element={<CargoPage />} />
        <Route path="fleet/cargo/offloading" element={<CargoPage />} />
        <Route path="fleet/cargo/shipments" element={<CargoPage />} />
        <Route path="fleet/cargo/reports" element={<CargoPage />} />
        <Route path="fleet/cargo/reports/loading" element={<CargoPage />} />
        <Route path="fleet/cargo/reports/offloading" element={<CargoPage />} />
        <Route path="fleet/cargo/reports/detention" element={<CargoPage />} />
        <Route path="fleet/cargo/reports/repeat-trucks" element={<CargoPage />} />
        <Route path="fleet/cargo/import" element={<CargoPage />} />
        <Route path="fleet/cargo/clients" element={<CargoPage />} />
        <Route path="fleet/cargo/cargo-types" element={<CargoPage />} />
        <Route path="fleet/cargo/locations" element={<CargoPage />} />
        <Route path="fleet/cargo/rates" element={<CargoPage />} />
        <Route path="fleet/cargo/settings" element={<CargoPage />} />
        <Route path="fleet/cargo/analytics" element={<CargoPage />} />
        <Route path="fleet/overstay" element={<TripOverstay />} />
        <Route path="fleet/turnaround" element={<TripTat />} />
        <Route path="fleet/trip-control" element={<TripControlCentre />} />
        <Route path="fleet/trips/:id/updates" element={<TripUpdates />} />
        <Route path="fleet/trips/:id/timeline" element={<TripDates />} />
        <Route path="report" element={<ReportIssue />} />
        <Route path="sheq" element={adminDashboard(<SheqDashboard />)} />
        <Route path="sheq/desk" element={<SheqDesk />} />
        <Route path="sheq/cases/:id" element={<SheqCaseDetail />} />
        {/* A shared incident report: outside /sheq so the people it was shared with can open it. */}
        <Route path="incident-reports/:id" element={<IncidentReportView />} />
        {/* E-Office: everyone signs, so it is open to every signed-in user. */}
        <Route path="doc-centre" element={<DocCentreHome />} />
        <Route path="doc-centre/documents/:id" element={<DocumentPage />} />
        <Route path="doc-centre/signature" element={<MySignature />} />
        <Route path="doc-centre/stamps" element={<CompanyStamps />} />
        <Route path="doc-centre/compose" element={<ComposeList />} />
        <Route path="doc-centre/compose/:id" element={<ComposeDocument />} />
        <Route path="doc-centre/templates" element={<DocTemplates />} />
        <Route path="doc-centre/templates/:id" element={<TemplateEditor />} />
        <Route path="doc-centre/letterheads" element={<Letterheads />} />
        <Route path="doc-centre/correspondence" element={<Correspondence />} />
        <Route path="doc-centre/correspondence/:id" element={<CorrespondenceDetail />} />
        <Route path="doc-centre/archive" element={<DocArchive />} />
        <Route path="doc-centre/tasks" element={<MyTodo />} />
        <Route path="doc-centre/team-tasks" element={<TeamTasks />} />
        <Route path="doc-centre/appointments" element={<Appointments />} />
        <Route path="doc-centre/availability" element={<MyAvailability />} />
        <Route path="doc-centre/calendar" element={<MyCalendar />} />
        <Route path="doc-centre/action-centre" element={<ActionCentre />} />
        <Route path="doc-centre/notices" element={<OfficeNotices />} />
        <Route path="doc-centre/notices/manage" element={<OfficeNoticesManage />} />
        <Route path="doc-centre/meetings" element={<OfficeMeetings />} />
        <Route path="doc-centre/service-requests" element={<OfficeServiceRequests />} />
        <Route path="doc-centre/service-desk" element={<OfficeServiceDesk />} />
        <Route path="doc-centre/resources" element={<OfficeResources />} />
        <Route path="doc-centre/reservations" element={<OfficeReservations />} />
        <Route path="doc-centre/resource-settings" element={<OfficeResourceSettings />} />
        <Route path="doc-centre/knowledge" element={<OfficeKnowledge />} />
        <Route path="doc-centre/knowledge/manage" element={<OfficeKnowledgeManage />} />
        <Route path="doc-centre/visitors" element={<OfficeVisitors />} />
        <Route path="doc-centre/out-of-office" element={<OfficeOutOfOffice />} />
        <Route path="doc-centre/workspace" element={<Navigate to="/my-desk?view=office" replace />} />
        <Route path="doc-centre/executive" element={<OfficeExecutive />} />
        <Route path="doc-centre/search" element={<OfficeSearch />} />
        <Route path="doc-centre/settings" element={<OfficeSettingsPage />} />
        <Route path="doc-centre/audit" element={<OfficeAuditLog />} />
        {/* Treasury module: the server checks roles; a payment is also open to whoever is named on its release chain. */}
        <Route path="treasury" element={<TreasuryDashboard />} />
        <Route path="treasury/queue" element={<TreasuryQueue />} />
        <Route path="treasury/payments" element={<TreasuryPayments />} />
        <Route path="treasury/payments/:id" element={<TreasuryPayment />} />
        <Route path="treasury/accounts" element={<TreasuryAccounts />} />
        <Route path="treasury/petty-cash" element={<TreasuryPettyCash />} />
        <Route path="treasury/recurring" element={<TreasuryRecurring />} />
        <Route path="treasury/liquidity" element={<TreasuryLiquidity />} />
        <Route path="treasury/transfers" element={<TreasuryTransfers />} />
        <Route path="treasury/financing" element={<TreasuryFinancing />} />
        <Route path="treasury/reports" element={<TreasuryReports />} />
        <Route path="sheq/fleet-safety" element={<SheqFleetSafety />} />
        <Route path="sheq/fleet-safety/shipments/:shipmentId" element={<ShipmentPreTripInspection />} />
        <Route path="sheq/checklists" element={<SheqChecklists />} />
        <Route path="sheq/workshop-releases" element={<SheqWorkshopReleases />} />
        <Route path="sheq/post-trip-reviews" element={<SheqPostTripReviews />} />
        <Route path="sheq/actions" element={<SheqActions />} />
        <Route path="sheq/inspections" element={<SheqInspections />} />
        <Route path="sheq/toolbox-talks" element={<ToolboxTalks />} />
        <Route path="sheq/settings" element={<SheqSettings />} />
        <Route path="sheq/environment" element={<SheqEnvironment />} />
        <Route path="sheq/quality" element={<SheqQuality />} />
        <Route path="sheq/assurance" element={<SheqAssurance />} />
        <Route path="sheq/reports" element={<SheqReports />} />
        <Route path="sheq/observations" element={<SheqObservations />} />
        <Route path="sheq/permits" element={<SheqPermitToWork />} />
        <Route path="sheq/driver-coaching" element={<SheqDriverCoaching />} />
        <Route path="sheq/governance" element={<SheqGovernance />} />
        <Route path="sheq/risk-register" element={<RiskRegister />} />
        <Route path="sheq/registers" element={<SheqRegisters />} />
        <Route path="risk-safety" element={<Navigate to="/sheq/risk-register" replace />} />
        <Route path="sheq-dashboard" element={<Navigate to="/sheq" replace />} />
        <Route path="sheq-registers" element={<Navigate to="/sheq/registers" replace />} />
        <Route path="workshop" element={<WorkshopDashboard />} />
        <Route path="workshop/issues" element={<WorkshopQueue />} />
        <Route path="workshop/maintenance-plans" element={<MaintenancePlans />} />
        <Route path="workshop/stores" element={<LegacyStoresRedirect />} />
        <Route path="stores" element={<WorkshopStores />} />
        <Route path="stores/:section" element={<WorkshopStores />} />
        <Route path="workshop/analytics" element={<WorkshopAnalytics />} />
        <Route path="workshop/assets" element={<WorkshopAssets />} />
        <Route path="workshop/reports" element={<WorkshopReports />} />
        <Route path="workshop-queue" element={<Navigate to="/workshop/issues" replace />} />
        <Route path="workshop-maintenance" element={<Navigate to="/workshop/maintenance-plans" replace />} />
        <Route path="workshop-analytics" element={<Navigate to="/workshop/analytics" replace />} />
        <Route path="workshop-assets" element={<Navigate to="/workshop/assets" replace />} />
        {/* One Fuel module; the old fleet and finance fuel pages are its tabs. */}
        <Route path="fuel" element={<FuelModule />} />
        {/* In-app HR (Phase 1: people and documents). Gated by the opt-in 'hr' module. */}
        <Route path="hr" element={<HrDashboard />} />
        <Route path="hr/employees" element={<HrEmployees />} />
        <Route path="hr/employees/:id" element={<HrEmployeeDetail />} />
        <Route path="hr/onboarding" element={<HrOnboarding />} />
        <Route path="hr/offboarding" element={<HrOffboarding />} />
        <Route path="hr/organization" element={<HrOrganization />} />
        {/* Leave and attendance (Phase 2). The nav items carry the permission checks. */}
        <Route path="leave" element={<Navigate to="/leave/my" replace />} />
        <Route path="leave/my" element={<MyLeave />} />
        {/* Leave notifications link to these older paths. */}
        <Route path="leave/my-requests" element={<Navigate to="/leave/my" replace />} />
        <Route path="leave/my-balances" element={<Navigate to="/leave/my" replace />} />
        <Route path="leave/approvals" element={<LeaveApprovals />} />
        <Route path="leave/calendar" element={<TeamCalendar />} />
        <Route path="leave/reports" element={<LeaveReports />} />
        <Route path="leave/config" element={<LeaveConfig />} />
        <Route path="attendance" element={<MyAttendance />} />
        <Route path="attendance/team" element={<AttendanceHub tab="team" />} />
        <Route path="attendance/dashboard" element={<AttendanceHub tab="dashboard" />} />
        <Route path="attendance/config" element={<AttendanceHub tab="setup" />} />
        {/* Payroll (Phase 3). Employees always see their own payslips. */}
        <Route path="payroll/payslips" element={<MyPayslips />} />
        <Route path="payroll" element={payrollGate(['payroll.run.review', 'payroll.run.create', 'payroll.salary.view', 'payroll.configure'], <PayrollDashboard />)} />
        <Route path="payroll/runs" element={payrollGate(['payroll.run.review', 'payroll.run.create'], <PayrollRuns />)} />
        <Route path="payroll/runs/:id" element={payrollGate(['payroll.run.review'], <PayrollRunDetail />)} />
        <Route path="payroll/salary" element={payrollGate(['payroll.salary.view', 'payroll.salary.manage'], <SalaryStructures />)} />
        <Route path="payroll/deductions" element={payrollGate(['payroll.salary.view', 'payroll.salary.manage'], <PayrollDeductions />)} />
        <Route path="payroll/loans" element={payrollGate(['payroll.salary.view'], <LoansAdvances />)} />
        <Route path="payroll/driver-trips" element={payrollGate(['payroll.driverinput.manage', 'payroll.tripinput.approve'], <DriverTrips />)} />
        <Route path="payroll/statutory" element={payrollGate(['payroll.statutorystatement.generate', 'payroll.bank.view', 'payroll.statutory.configure'], <StatutoryBank />)} />
        <Route path="payroll/reports" element={payrollGate(['payroll.report.view'], <PayrollReports />)} />
        <Route path="payroll/config" element={payrollGate(['payroll.configure', 'payroll.statutory.configure'], <PayrollConfig />)} />
        <Route path="payroll/access" element={guard('ICT_ADMIN', <PayrollAccess />)} />
        <Route path="advances" element={<MyAdvances />} />
        <Route path="advances/approvals" element={<AdvanceApprovals />} />
        <Route path="advances/policy" element={guard('DEPARTMENT_MANAGER', <AdvancePolicy />)} />
        <Route path="loans" element={<MyLoans />} />
        <Route path="fleet/fuel" element={<Navigate to="/fuel?tab=requests" replace />} />
        <Route path="fleet/finance" element={<FleetFinance />} />
        <Route path="fleet/fines" element={<Fines />} />
        <Route path="fleet/closeout" element={<TripCloseout />} />
        <Route path="fleet/closeout/:id" element={<TripCloseoutDetail />} />
        <Route path="fleet/logbook" element={<VehicleLogbook />} />
        <Route path="fleet/safety-rules" element={<FleetSafetyRules />} />
        <Route path="fleet/compliance" element={<Navigate to="/compliance" replace />} />
        <Route path="compliance" element={<Compliance view="dashboard" />} />
        <Route path="compliance/overview" element={<Compliance view="overview" />} />
        <Route path="compliance/actions" element={<Compliance view="actions" />} />
        <Route path="compliance/dispatch" element={<Compliance view="dispatch" />} />
        <Route path="compliance/insurance-review" element={<ComplianceInsuranceReview />} />
        <Route path="compliance/insurance" element={<InsurancePolicies />} />
        <Route path="compliance/reports" element={<ComplianceReports />} />
        <Route path="compliance/trucks" element={<Compliance view="trucks" />} />
        <Route path="compliance/trucks/:id" element={<Compliance view="truck" />} />
        <Route path="compliance/trailers" element={<Compliance view="trailers" />} />
        <Route path="compliance/trailers/:id" element={<Compliance view="trailer" />} />
        <Route path="compliance/drivers" element={<Compliance view="drivers" />} />
        <Route path="compliance/drivers/:id" element={<Compliance view="driver" />} />
        <Route path="compliance/documents" element={<Compliance view="documents" />} />
        <Route path="compliance/import" element={<Compliance view="import" />} />
        <Route path="compliance/types" element={<Compliance view="types" />} />
        <Route path="compliance/policy" element={<Compliance view="policy" />} />
        <Route path="fleet/workshop" element={<Navigate to="/workshop/issues" replace />} />
        <Route path="fleet/analytics" element={<FleetAnalytics />} />
        <Route path="fleet/messages" element={<FleetMessages />} />
        <Route path="fleet/roadpatrol" element={<RoadPatrol view="dashboard" />} />
        <Route path="fleet/roadpatrol/fleet" element={<RoadPatrol view="fleet" />} />
        <Route path="fleet/roadpatrol/emergencies" element={<RoadPatrol view="emergencies" />} />
        <Route path="fleet/roadpatrol/assistance" element={<RoadPatrol view="assistance" />} />
        <Route path="fleet/roadpatrol/inspections" element={<RoadPatrol view="inspections" />} />
        <Route path="fleet/roadpatrol/map" element={<RoadPatrol view="map" />} />
        <Route path="fleet/roadpatrol/reports" element={<RoadPatrol view="reports" />} />
        <Route path="fleet/roadpatrol/assignments" element={<RoadPatrol view="assignments" />} />
        <Route path="fleet/emergencies" element={<Emergencies />} />
        <Route path="fleet/access" element={<Navigate to="/settings?tab=fleet-access" replace />} />


        {RESOURCE_ROUTES.map((r) => (
          <Route key={r.path} path={r.path} element={r.permission ? guardPermission(r.permission, <ResourcePage config={r.config} />) : guard(r.minRole, <ResourcePage config={r.config} />)} />
        ))}
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </PageErrorBoundary>
    </NavigationProvider>
  );
}
