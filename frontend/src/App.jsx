import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import BrandSync from './components/layout/BrandSync.jsx';
import { MODULE_CONFIGS } from './pages/moduleConfigs.jsx';
import { useAuth } from './context/AuthContext.jsx';
import { usePermissions } from './utils/permissions.js';
import { usePayrollPermissions } from './utils/payrollPermissions.js';
import IdleSessionGuard from './components/auth/IdleSessionGuard.jsx';

// Every page below is fetched on demand instead of bundled into the app's
// first download. Login is the only screen most visits ever need, so it stays
// a static import — everything else (roughly 130 routes covering HR, Payroll,
// Treasury, Fleet, SHEQ, Workshop, ICT…) used to ship in that same bundle
// whether or not the signed-in user could even reach it. Vite turns each of
// these dynamic imports into its own chunk, so a route's code only downloads
// the first time someone actually navigates to it.
const ResetPassword = lazy(() => import('./pages/ResetPassword.jsx'));
const PublicAsset = lazy(() => import('./pages/PublicAsset.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const IctIssueQueue = lazy(() => import('./pages/IctIssueQueue.jsx'));
const IctIssueDetail = lazy(() => import('./pages/IctIssueDetail.jsx'));
const MyIctQueue = lazy(() => import('./pages/MyIctQueue.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Companies = lazy(() => import('./pages/Companies.jsx'));
const AssetCategories = lazy(() => import('./pages/AssetCategories.jsx'));
const ActivityLog = lazy(() => import('./pages/ActivityLog.jsx'));
const Assets = lazy(() => import('./pages/Assets.jsx'));
const Requests = lazy(() => import('./pages/Requests.jsx'));
const Assignments = lazy(() => import('./pages/Assignments.jsx'));
const Printers = lazy(() => import('./pages/Printers.jsx'));
const Inventory = lazy(() => import('./pages/Inventory.jsx'));
const Maintenance = lazy(() => import('./pages/Maintenance.jsx'));
const Knowledge = lazy(() => import('./pages/Knowledge.jsx'));
const Projects = lazy(() => import('./pages/Projects.jsx'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Portal = lazy(() => import('./pages/Portal.jsx'));
const MyNotes = lazy(() => import('./pages/MyNotes.jsx'));
const MyProfile = lazy(() => import('./pages/MyProfile.jsx'));
const Notifications = lazy(() => import('./pages/Notifications.jsx'));
const ConnectedMyDesk = lazy(() => import('./pages/ConnectedMyDesk.jsx'));
const Users = lazy(() => import('./pages/Users.jsx'));
const ResourcePage = lazy(() => import('./pages/ResourcePage.jsx'));
const Employees = lazy(() => import('./pages/hr/Employees.jsx'));
const EmployeeDetail = lazy(() => import('./pages/hr/EmployeeDetail.jsx'));
const HrDashboard = lazy(() => import('./pages/hr/HrDashboard.jsx'));
const Onboarding = lazy(() => import('./pages/hr/Onboarding.jsx'));
const Offboarding = lazy(() => import('./pages/hr/Offboarding.jsx'));
const Organization = lazy(() => import('./pages/hr/Organization.jsx'));
const MyLeave = lazy(() => import('./pages/leave/MyLeave.jsx'));
const LeaveApprovals = lazy(() => import('./pages/leave/LeaveApprovals.jsx'));
const TeamCalendar = lazy(() => import('./pages/leave/TeamCalendar.jsx'));
const LeaveReports = lazy(() => import('./pages/leave/LeaveReports.jsx'));
const LeaveConfig = lazy(() => import('./pages/leave/LeaveConfig.jsx'));
const PayrollDashboard = lazy(() => import('./pages/payroll/PayrollDashboard.jsx'));
const PayrollRuns = lazy(() => import('./pages/payroll/PayrollRuns.jsx'));
const PayrollRunDetail = lazy(() => import('./pages/payroll/PayrollRunDetail.jsx'));
const MyPayslips = lazy(() => import('./pages/payroll/MyPayslips.jsx'));
const SalaryStructures = lazy(() => import('./pages/payroll/SalaryStructures.jsx'));
const LoansAdvances = lazy(() => import('./pages/payroll/LoansAdvances.jsx'));
const DriverTrips = lazy(() => import('./pages/payroll/DriverTrips.jsx'));
const StatutoryBank = lazy(() => import('./pages/payroll/StatutoryBank.jsx'));
const PayrollConfig = lazy(() => import('./pages/payroll/PayrollConfig.jsx'));
const PayrollAccess = lazy(() => import('./pages/payroll/PayrollAccess.jsx'));
const TreasuryDashboard = lazy(() => import('./pages/treasury/TreasuryDashboard.jsx'));
const PaymentQueue = lazy(() => import('./pages/treasury/PaymentQueue.jsx'));
const PaymentRequests = lazy(() => import('./pages/treasury/PaymentRequests.jsx'));
const PaymentDetail = lazy(() => import('./pages/treasury/PaymentDetail.jsx'));
const PayrollQueue = lazy(() => import('./pages/treasury/PayrollQueue.jsx'));
const Beneficiaries = lazy(() => import('./pages/treasury/Beneficiaries.jsx'));
const BankAccounts = lazy(() => import('./pages/treasury/BankAccounts.jsx'));
const TreasuryAccess = lazy(() => import('./pages/treasury/TreasuryAccess.jsx'));
const PaymentBatches = lazy(() => import('./pages/treasury/PaymentBatches.jsx'));
const CashFlow = lazy(() => import('./pages/treasury/CashFlow.jsx'));
const Reconciliation = lazy(() => import('./pages/treasury/Reconciliation.jsx'));
const PettyCash = lazy(() => import('./pages/treasury/PettyCash.jsx'));
const MyAdvances = lazy(() => import('./pages/advance/MyAdvances.jsx'));
const AdvanceApprovals = lazy(() => import('./pages/advance/AdvanceApprovals.jsx'));
const AdvancePolicy = lazy(() => import('./pages/advance/AdvancePolicy.jsx'));
const MyLoans = lazy(() => import('./pages/advance/MyLoans.jsx'));
const ExecutiveDashboard = lazy(() => import('./pages/dashboards/ExecutiveDashboard.jsx'));
const MyAttendance = lazy(() => import('./pages/attendance/MyAttendance.jsx'));
const TeamAttendance = lazy(() => import('./pages/attendance/TeamAttendance.jsx'));
const AttendanceDashboard = lazy(() => import('./pages/attendance/AttendanceDashboard.jsx'));
const ShiftConfig = lazy(() => import('./pages/attendance/ShiftConfig.jsx'));
const FleetDashboard = lazy(() => import('./pages/fleet/FleetDashboard.jsx'));
const FleetControlCentre = lazy(() => import('./pages/fleet/FleetControlCentre.jsx'));
const Vehicles = lazy(() => import('./pages/fleet/Vehicles.jsx'));
const Trailers = lazy(() => import('./pages/fleet/Trailers.jsx'));
const Drivers = lazy(() => import('./pages/fleet/Drivers.jsx'));
const FleetImport = lazy(() => import('./pages/fleet/FleetImport.jsx'));
const Trips = lazy(() => import('./pages/fleet/Trips.jsx'));
const TripOverstay = lazy(() => import('./pages/fleet/TripOverstay.jsx'));
const TripUpdates = lazy(() => import('./pages/fleet/TripUpdates.jsx'));
const DriverWorkspace = lazy(() => import('./pages/fleet/DriverWorkspace.jsx'));
const DriverTripHistory = lazy(() => import('./pages/fleet/DriverTripHistory.jsx'));
const MyFleet = lazy(() => import('./pages/fleet/MyFleet.jsx'));
const MyFleetReports = lazy(() => import('./pages/fleet/MyFleetReports.jsx'));
const TcMyTrucks = lazy(() => import('./pages/fleet/TcMyTrucks.jsx'));
const TcOverstay = lazy(() => import('./pages/fleet/TcOverstay.jsx'));
const FleetRoutes = lazy(() => import('./pages/fleet/Routes.jsx'));
const ReportIssue = lazy(() => import('./pages/issues/ReportIssue.jsx'));
const IssueManagement = lazy(() => import('./pages/issues/IssueManagement.jsx'));
const RiskRegister = lazy(() => import('./pages/sheq/RiskRegister.jsx'));
const SheqDashboard = lazy(() => import('./pages/sheq/SheqDashboard.jsx'));
const SheqRegisters = lazy(() => import('./pages/sheq/SheqRegisters.jsx'));
const SheqDesk = lazy(() => import('./pages/sheq/SheqDesk.jsx'));
const SheqCaseDetail = lazy(() => import('./pages/sheq/SheqCaseDetail.jsx'));
const SheqFleetSafety = lazy(() => import('./pages/sheq/SheqFleetSafety.jsx'));
const SheqActions = lazy(() => import('./pages/sheq/SheqActions.jsx'));
const SheqInspections = lazy(() => import('./pages/sheq/SheqInspections.jsx'));
const ToolboxTalks = lazy(() => import('./pages/sheq/ToolboxTalks.jsx'));
const SheqSettings = lazy(() => import('./pages/sheq/SheqSettings.jsx'));
const SheqEnvironment = lazy(() => import('./pages/sheq/SheqEnvironment.jsx'));
const SheqQuality = lazy(() => import('./pages/sheq/SheqQuality.jsx'));
const SheqAssurance = lazy(() => import('./pages/sheq/SheqAssurance.jsx'));
const SheqReports = lazy(() => import('./pages/sheq/SheqReports.jsx'));
const SheqQuickObservation = lazy(() => import('./pages/sheq/SheqQuickObservation.jsx'));
const SheqObservations = lazy(() => import('./pages/sheq/SheqObservations.jsx'));
const SheqPermitToWork = lazy(() => import('./pages/sheq/SheqPermitToWork.jsx'));
const SheqDriverCoaching = lazy(() => import('./pages/sheq/SheqDriverCoaching.jsx'));
const SheqGovernance = lazy(() => import('./pages/sheq/SheqGovernance.jsx'));
const WorkshopQueue = lazy(() => import('./pages/workshop/WorkshopQueue.jsx'));
const MaintenancePlans = lazy(() => import('./pages/workshop/MaintenancePlans.jsx'));
const WorkshopAnalytics = lazy(() => import('./pages/workshop/WorkshopAnalytics.jsx'));
const WorkshopDashboard = lazy(() => import('./pages/workshop/WorkshopDashboard.jsx'));
const WorkshopAssets = lazy(() => import('./pages/workshop/WorkshopAssets.jsx'));
const RoadPatrol = lazy(() => import('./pages/fleet/RoadPatrol.jsx'));
const Emergencies = lazy(() => import('./pages/fleet/Emergencies.jsx'));
const Fuel = lazy(() => import('./pages/fleet/Fuel.jsx'));
const FleetFinance = lazy(() => import('./pages/fleet/Finance.jsx'));
const Fines = lazy(() => import('./pages/fleet/Fines.jsx'));
const Compliance = lazy(() => import('./pages/fleet/Compliance.jsx'));
const TripCloseout = lazy(() => import('./pages/fleet/TripCloseout.jsx'));
const TripCloseoutDetail = lazy(() => import('./pages/fleet/TripCloseoutDetail.jsx'));
const VehicleLogbook = lazy(() => import('./pages/fleet/VehicleLogbook.jsx'));
const FleetSafetyRules = lazy(() => import('./pages/fleet/FleetSafetyRules.jsx'));
const FleetAnalytics = lazy(() => import('./pages/fleet/FleetAnalytics.jsx'));
const FleetMessages = lazy(() => import('./pages/fleet/FleetMessages.jsx'));
const FleetQrPage = lazy(() => import('./pages/public/FleetQrPage.jsx'));
const FleetQrScanner = lazy(() => import('./pages/fleet/FleetQrScanner.jsx'));
const FleetHandovers = lazy(() => import('./pages/fleet/FleetHandovers.jsx'));
const VehicleDetail = lazy(() => import('./pages/fleet/VehicleDetail.jsx'));
const FleetReports = lazy(() => import('./pages/fleet/FleetReports.jsx'));
const OperationsControlTower = lazy(() => import('./pages/fleet/OperationsControlTower.jsx'));
const DataQualityCentre = lazy(() => import('./pages/fleet/DataQualityCentre.jsx'));
const Vehicle360 = lazy(() => import('./pages/fleet/Vehicle360.jsx'));
const Driver360 = lazy(() => import('./pages/fleet/Driver360.jsx'));
const DriverProfile = lazy(() => import('./pages/fleet/DriverProfile.jsx'));
const FleetQrDetails = lazy(() => import('./pages/fleet/FleetQrDetails.jsx'));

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
const PREFETCH_ON_IDLE = [
  () => import('./pages/Dashboard.jsx'),
  () => import('./pages/ExecutiveDashboard.jsx'),
  () => import('./pages/ConnectedMyDesk.jsx'),
  () => import('./pages/fleet/OperationsControlTower.jsx'),
  () => import('./pages/fleet/Compliance.jsx'),
  () => import('./pages/workshop/WorkshopQueue.jsx'),
  () => import('./pages/sheq/SheqDesk.jsx'),
  () => import('./pages/IctIssueQueue.jsx'),
  () => import('./pages/issues/IssueManagement.jsx'),
  () => import('./pages/Notifications.jsx'),
  () => import('./pages/MyProfile.jsx'),
];

function usePrefetchRoutes() {
  useEffect(() => {
    let cancelled = false;
    // One chunk at a time, so prefetching never competes with a page the user
    // is actually waiting for.
    const run = async () => {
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
  }, []);
}

const staff = 'ICT_TECHNICIAN';

// Routes powered by the generic ResourcePage (straightforward CRUD).
const RESOURCE_ROUTES = [
  { path: 'subscriptions', config: MODULE_CONFIGS.subscriptions, permission: 'ict.dashboard.view' },
  { path: 'vendors', config: MODULE_CONFIGS.vendors, permission: 'ict.dashboard.view' },
  { path: 'audits', config: MODULE_CONFIGS.audits, minRole: 'DEPARTMENT_MANAGER' },
];

const guard = (minRole, el) => (minRole ? <ProtectedRoute minRole={minRole}>{el}</ProtectedRoute> : el);
const guardPermission = (permission, el) => <ProtectedRoute permission={permission}>{el}</ProtectedRoute>;
const guardAnyPermission = (permissions, el) => <ProtectedRoute anyPermission={permissions}>{el}</ProtectedRoute>;

// Kept intentionally tiny and dependency-free — it renders while a route
// chunk is still downloading, so it must not wait on anything else itself.
function RouteFallback() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
      <div style={{
        width: 34, height: 34, borderRadius: '50%',
        border: '3px solid rgba(0,0,0,0.08)', borderTopColor: 'rgba(0,0,0,0.35)',
        animation: 'app-route-spin .7s linear infinite',
      }} />
      <style>{'@keyframes app-route-spin { to { transform: rotate(360deg); } }'}</style>
    </div>
  );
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

// V18 keeps module-specific dashboard pages for SUPER_ADMIN only. Everyone
// else uses `/`, where their accessible modules are summarized in one place.
function SuperAdminDashboardOnly({ children }) {
  const { user } = useAuth();
  return user?.role === 'SUPER_ADMIN' ? children : <Navigate to="/" replace />;
}

const adminDashboard = (el) => <SuperAdminDashboardOnly>{el}</SuperAdminDashboardOnly>;

function PayrollPermissionGate({ any = [], children }) {
  const { perms, loading } = usePayrollPermissions();
  if (loading) return null;
  return any.some((p) => perms.includes(p)) ? children : <Navigate to="/" replace />;
}
const payrollGate = (permissions, el) => <PayrollPermissionGate any={permissions}>{el}</PayrollPermissionGate>;




export default function App() {
  usePrefetchRoutes();
  return (
    <>
    <BrandSync />
    <IdleSessionGuard />
    <Suspense fallback={<RouteFallback />}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      {/* Public — QR-scannable asset details, viewable without login */}
      <Route path="/a/:code" element={<PublicAsset />} />
      {/* Public — Fleet vehicle/trailer QR page (opaque token, masked info) */}
      <Route path="/fleet/qr/:token" element={<FleetQrPage />} />

      <Route element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="executive" element={<Navigate to="/" replace />} />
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
        <Route path="knowledge" element={<Knowledge />} />
        <Route path="assets" element={<Assets />} />
        <Route path="requests" element={<Requests />} />
        <Route path="notes" element={<MyNotes />} />
        <Route path="profile" element={<MyProfile />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="my-desk" element={<ConnectedMyDesk />} />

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
        <Route path="asset-categories" element={guardPermission('ict.asset.manage', <AssetCategories />)} />
        <Route path="activity" element={guardPermission('system.audit.view', <ActivityLog />)} />

        {/* Human Resources (Module 15) */}
        <Route path="hr/employees" element={<Employees />} />
        <Route path="hr/employees/:id" element={<EmployeeDetail />} />
        <Route path="hr/dashboard" element={guard('DEPARTMENT_MANAGER', <HrDashboard />)} />
        <Route path="hr/onboarding" element={guard('ICT_TECHNICIAN', <Onboarding />)} />
        <Route path="hr/offboarding" element={guard('ICT_TECHNICIAN', <Offboarding />)} />
        <Route path="hr/organization" element={guard('ICT_ADMIN', <Organization />)} />

        {/* Leave (Module 16) */}
        <Route path="leave/my" element={<MyLeave />} />
        <Route path="leave/approvals" element={guard('DEPARTMENT_MANAGER', <LeaveApprovals />)} />
        <Route path="leave/calendar" element={<TeamCalendar />} />
        <Route path="leave/reports" element={guard('DEPARTMENT_MANAGER', <LeaveReports />)} />
        <Route path="leave/config" element={guard('ICT_ADMIN', <LeaveConfig />)} />

        {/* Payroll (Module 17). Real access is enforced server-side via grants;
            the role guard here is only a visibility proxy for the sidebar. */}
        <Route path="payroll/payslips" element={<MyPayslips />} />
        <Route path="payroll" element={adminDashboard(guard('DEPARTMENT_MANAGER', <PayrollDashboard />))} />
        <Route path="payroll/runs" element={payrollGate(['payroll.run.review','payroll.run.create'], <PayrollRuns />)} />
        <Route path="payroll/runs/:id" element={payrollGate(['payroll.run.review'], <PayrollRunDetail />)} />
        <Route path="payroll/salary" element={payrollGate(['payroll.salary.view','payroll.salary.manage'], <SalaryStructures />)} />
        <Route path="payroll/loans" element={payrollGate(['payroll.salary.view','payroll.salary.manage'], <LoansAdvances />)} />
        <Route path="payroll/driver-trips" element={payrollGate(['payroll.driverinput.manage','payroll.tripinput.approve'], <DriverTrips />)} />
        <Route path="payroll/statutory" element={payrollGate(['payroll.statutorystatement.generate','payroll.bank.view','payroll.statutory.configure'], <StatutoryBank />)} />
        {/* Salary Advance & Employee Loan (Module 18). Self-service is open to all
            staff; approval/config/management screens are gated server-side by permission. */}
        <Route path="advances" element={<MyAdvances />} />
        <Route path="advances/approvals" element={<AdvanceApprovals />} />
        <Route path="advances/policy" element={guard('DEPARTMENT_MANAGER', <AdvancePolicy />)} />
        <Route path="loans" element={<MyLoans />} />
        <Route path="management/dashboard" element={adminDashboard(guard('DEPARTMENT_MANAGER', <ExecutiveDashboard />))} />
        {/* Attendance, Shift, Timesheet & Overtime (Module 19). Self-service open to
            all staff; team/HR/config screens gated server-side by permission. */}
        <Route path="attendance" element={<MyAttendance />} />
        <Route path="attendance/team" element={guard('DEPARTMENT_MANAGER', <TeamAttendance />)} />
        <Route path="attendance/dashboard" element={adminDashboard(guard('DEPARTMENT_MANAGER', <AttendanceDashboard />))} />
        <Route path="attendance/config" element={guard('ICT_ADMIN', <ShiftConfig />)} />
        <Route path="payroll/config" element={payrollGate(['payroll.configure'], <PayrollConfig />)} />
        <Route path="payroll/access" element={guard('ICT_ADMIN', <PayrollAccess />)} />

        {/* Treasury — grant-based; pages + server enforce real permissions. */}
        <Route path="treasury" element={adminDashboard(<TreasuryDashboard />)} />
        <Route path="treasury/queue" element={<PaymentQueue />} />
        <Route path="treasury/payments" element={<PaymentRequests />} />
        <Route path="treasury/payments/:id" element={<PaymentDetail />} />
        <Route path="treasury/payroll-queue" element={<PayrollQueue />} />
        <Route path="treasury/batches" element={<PaymentBatches />} />
        <Route path="treasury/cash-flow" element={<CashFlow />} />
        <Route path="treasury/reconciliation" element={<Reconciliation />} />
        <Route path="treasury/petty-cash" element={<PettyCash />} />
        <Route path="treasury/beneficiaries" element={<Beneficiaries />} />
        <Route path="treasury/bank-accounts" element={<BankAccounts />} />
        <Route path="treasury/access" element={<TreasuryAccess />} />

        {/* Fleet & Transport — pages self-gate by fleet permission; API enforces */}
        <Route path="fleet" element={adminDashboard(<FleetDashboard />)} />
        <Route path="fleet/control-centre" element={<FleetControlCentre />} />
        <Route path="fleet/operations-control-tower" element={<OperationsControlTower />} />
        <Route path="fleet/operations-control-tower/:section" element={<OperationsControlTower />} />
        <Route path="fleet/data-quality" element={<DataQualityCentre />} />
        <Route path="fleet/my-fleet" element={<MyFleet />} />
        <Route path="fleet/my-fleet/reports" element={<MyFleetReports />} />
        <Route path="fleet/my-trucks" element={<TcMyTrucks />} />
        <Route path="fleet/my-overstay" element={<TcOverstay />} />
        <Route path="fleet/vehicles" element={<Vehicles />} />
        <Route path="fleet/vehicles/:id" element={<VehicleDetail />} />
        <Route path="fleet/vehicles/:id/360" element={<Vehicle360 />} />
        <Route path="fleet/handovers" element={<FleetHandovers />} />
        <Route path="fleet/reports" element={<FleetReports />} />
        <Route path="fleet/settings" element={<Navigate to="/settings?tab=fleet-settings" replace />} />
        <Route path="fleet/qr-scanner" element={<FleetQrScanner />} />
        <Route path="fleet/qr-details/:token" element={<FleetQrDetails />} />
        <Route path="fleet/trailers" element={<Trailers />} />
        <Route path="fleet/drivers" element={<Drivers />} />
        <Route path="fleet/drivers/:id" element={<DriverProfile />} />
        <Route path="fleet/drivers/:id/360" element={<Driver360 />} />
        <Route path="fleet/import" element={<FleetImport />} />
        <Route path="fleet/driver" element={<DriverWorkspace />} />
        <Route path="fleet/driver/trip-history" element={<DriverTripHistory />} />
        <Route path="fleet/routes" element={<FleetRoutes />} />
        <Route path="fleet/trips" element={<Trips />} />
        <Route path="fleet/overstay" element={<TripOverstay />} />
        <Route path="fleet/trips/:id/updates" element={<TripUpdates />} />
        <Route path="report" element={<ReportIssue />} />
        <Route path="sheq" element={adminDashboard(<SheqDashboard />)} />
        <Route path="sheq/desk" element={<SheqDesk />} />
        <Route path="sheq/cases/:id" element={<SheqCaseDetail />} />
        <Route path="sheq/fleet-safety" element={<SheqFleetSafety />} />
        <Route path="sheq/actions" element={<SheqActions />} />
        <Route path="sheq/inspections" element={<SheqInspections />} />
        <Route path="sheq/toolbox-talks" element={<ToolboxTalks />} />
        <Route path="sheq/settings" element={<SheqSettings />} />
        <Route path="sheq/environment" element={<SheqEnvironment />} />
        <Route path="sheq/quality" element={<SheqQuality />} />
        <Route path="sheq/assurance" element={<SheqAssurance />} />
        <Route path="sheq/reports" element={<SheqReports />} />
        <Route path="sheq/observe" element={<SheqQuickObservation />} />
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
        <Route path="workshop/analytics" element={<WorkshopAnalytics />} />
        <Route path="workshop/assets" element={<WorkshopAssets />} />
        <Route path="workshop-queue" element={<Navigate to="/workshop/issues" replace />} />
        <Route path="workshop-maintenance" element={<Navigate to="/workshop/maintenance-plans" replace />} />
        <Route path="workshop-analytics" element={<Navigate to="/workshop/analytics" replace />} />
        <Route path="workshop-assets" element={<Navigate to="/workshop/assets" replace />} />
        <Route path="fleet/fuel" element={<Fuel />} />
        <Route path="fleet/finance" element={<FleetFinance />} />
        <Route path="fleet/fines" element={<Fines />} />
        <Route path="fleet/closeout" element={<TripCloseout />} />
        <Route path="fleet/closeout/:id" element={<TripCloseoutDetail />} />
        <Route path="fleet/logbook" element={<VehicleLogbook />} />
        <Route path="fleet/safety-rules" element={<FleetSafetyRules />} />
        <Route path="fleet/compliance" element={<Navigate to="/compliance" replace />} />
        <Route path="compliance" element={<Compliance view="dashboard" />} />
        <Route path="compliance/actions" element={<Compliance view="actions" />} />
        <Route path="compliance/dispatch" element={<Compliance view="dispatch" />} />
        <Route path="compliance/trucks" element={<Compliance view="trucks" />} />
        <Route path="compliance/trailers" element={<Compliance view="trailers" />} />
        <Route path="compliance/drivers" element={<Compliance view="drivers" />} />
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
    </Suspense>
    </>
  );
}
