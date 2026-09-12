import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import PublicAsset from './pages/PublicAsset.jsx';
import Dashboard from './pages/Dashboard.jsx';
import IctIssueQueue from './pages/IctIssueQueue.jsx';
import IctIssueDetail from './pages/IctIssueDetail.jsx';
import MyIctQueue from './pages/MyIctQueue.jsx';
import Settings from './pages/Settings.jsx';
import Companies from './pages/Companies.jsx';
import AssetCategories from './pages/AssetCategories.jsx';
import ActivityLog from './pages/ActivityLog.jsx';
import BrandSync from './components/layout/BrandSync.jsx';
import Assets from './pages/Assets.jsx';
import Requests from './pages/Requests.jsx';
import Assignments from './pages/Assignments.jsx';
import Printers from './pages/Printers.jsx';
import Inventory from './pages/Inventory.jsx';
import Maintenance from './pages/Maintenance.jsx';
import Knowledge from './pages/Knowledge.jsx';
import Projects from './pages/Projects.jsx';
import ProjectDetail from './pages/ProjectDetail.jsx';
import Reports from './pages/Reports.jsx';
import Portal from './pages/Portal.jsx';
import MyNotes from './pages/MyNotes.jsx';
import MyProfile from './pages/MyProfile.jsx';
import Notifications from './pages/Notifications.jsx';
import ConnectedMyDesk from './pages/ConnectedMyDesk.jsx';
import Users from './pages/Users.jsx';
import ResourcePage from './pages/ResourcePage.jsx';
import Employees from './pages/hr/Employees.jsx';
import EmployeeDetail from './pages/hr/EmployeeDetail.jsx';
import HrDashboard from './pages/hr/HrDashboard.jsx';
import Onboarding from './pages/hr/Onboarding.jsx';
import Offboarding from './pages/hr/Offboarding.jsx';
import Organization from './pages/hr/Organization.jsx';
import MyLeave from './pages/leave/MyLeave.jsx';
import LeaveApprovals from './pages/leave/LeaveApprovals.jsx';
import TeamCalendar from './pages/leave/TeamCalendar.jsx';
import LeaveReports from './pages/leave/LeaveReports.jsx';
import LeaveConfig from './pages/leave/LeaveConfig.jsx';
import PayrollDashboard from './pages/payroll/PayrollDashboard.jsx';
import PayrollRuns from './pages/payroll/PayrollRuns.jsx';
import PayrollRunDetail from './pages/payroll/PayrollRunDetail.jsx';
import MyPayslips from './pages/payroll/MyPayslips.jsx';
import SalaryStructures from './pages/payroll/SalaryStructures.jsx';
import LoansAdvances from './pages/payroll/LoansAdvances.jsx';
import DriverTrips from './pages/payroll/DriverTrips.jsx';
import StatutoryBank from './pages/payroll/StatutoryBank.jsx';
import PayrollConfig from './pages/payroll/PayrollConfig.jsx';
import PayrollAccess from './pages/payroll/PayrollAccess.jsx';
import TreasuryDashboard from './pages/treasury/TreasuryDashboard.jsx';
import PaymentQueue from './pages/treasury/PaymentQueue.jsx';
import PaymentRequests from './pages/treasury/PaymentRequests.jsx';
import PaymentDetail from './pages/treasury/PaymentDetail.jsx';
import PayrollQueue from './pages/treasury/PayrollQueue.jsx';
import Beneficiaries from './pages/treasury/Beneficiaries.jsx';
import BankAccounts from './pages/treasury/BankAccounts.jsx';
import TreasuryAccess from './pages/treasury/TreasuryAccess.jsx';
import PaymentBatches from './pages/treasury/PaymentBatches.jsx';
import CashFlow from './pages/treasury/CashFlow.jsx';
import Reconciliation from './pages/treasury/Reconciliation.jsx';
import PettyCash from './pages/treasury/PettyCash.jsx';
import MyAdvances from './pages/advance/MyAdvances.jsx';
import AdvanceApprovals from './pages/advance/AdvanceApprovals.jsx';
import AdvancePolicy from './pages/advance/AdvancePolicy.jsx';
import MyLoans from './pages/advance/MyLoans.jsx';
import ExecutiveDashboard from './pages/dashboards/ExecutiveDashboard.jsx';
import MyAttendance from './pages/attendance/MyAttendance.jsx';
import TeamAttendance from './pages/attendance/TeamAttendance.jsx';
import AttendanceDashboard from './pages/attendance/AttendanceDashboard.jsx';
import ShiftConfig from './pages/attendance/ShiftConfig.jsx';
import { MODULE_CONFIGS } from './pages/moduleConfigs.jsx';
import FleetDashboard from './pages/fleet/FleetDashboard.jsx';
import FleetControlCentre from './pages/fleet/FleetControlCentre.jsx';
import Vehicles from './pages/fleet/Vehicles.jsx';
import Trailers from './pages/fleet/Trailers.jsx';
import Drivers from './pages/fleet/Drivers.jsx';
import FleetImport from './pages/fleet/FleetImport.jsx';
import Trips from './pages/fleet/Trips.jsx';
import TripOverstay from './pages/fleet/TripOverstay.jsx';
import TripUpdates from './pages/fleet/TripUpdates.jsx';
import DriverWorkspace from './pages/fleet/DriverWorkspace.jsx';
import DriverTripHistory from './pages/fleet/DriverTripHistory.jsx';
import MyFleet from './pages/fleet/MyFleet.jsx';
import MyFleetReports from './pages/fleet/MyFleetReports.jsx';
import TcMyTrucks from './pages/fleet/TcMyTrucks.jsx';
import TcOverstay from './pages/fleet/TcOverstay.jsx';
import FleetRoutes from './pages/fleet/Routes.jsx';
import ReportIssue from './pages/issues/ReportIssue.jsx';
import IssueManagement from './pages/issues/IssueManagement.jsx';
import RiskRegister from './pages/sheq/RiskRegister.jsx';
import SheqDashboard from './pages/sheq/SheqDashboard.jsx';
import SheqRegisters from './pages/sheq/SheqRegisters.jsx';
import SheqDesk from './pages/sheq/SheqDesk.jsx';
import SheqCaseDetail from './pages/sheq/SheqCaseDetail.jsx';
import SheqFleetSafety from './pages/sheq/SheqFleetSafety.jsx';
import SheqActions from './pages/sheq/SheqActions.jsx';
import SheqInspections from './pages/sheq/SheqInspections.jsx';
import ToolboxTalks from './pages/sheq/ToolboxTalks.jsx';
import SheqSettings from './pages/sheq/SheqSettings.jsx';
import SheqEnvironment from './pages/sheq/SheqEnvironment.jsx';
import SheqQuality from './pages/sheq/SheqQuality.jsx';
import SheqAssurance from './pages/sheq/SheqAssurance.jsx';
import SheqReports from './pages/sheq/SheqReports.jsx';
import SheqQuickObservation from './pages/sheq/SheqQuickObservation.jsx';
import SheqObservations from './pages/sheq/SheqObservations.jsx';
import SheqPermitToWork from './pages/sheq/SheqPermitToWork.jsx';
import SheqDriverCoaching from './pages/sheq/SheqDriverCoaching.jsx';
import SheqGovernance from './pages/sheq/SheqGovernance.jsx';
import WorkshopQueue from './pages/workshop/WorkshopQueue.jsx';
import MaintenancePlans from './pages/workshop/MaintenancePlans.jsx';
import WorkshopAnalytics from './pages/workshop/WorkshopAnalytics.jsx';
import WorkshopDashboard from './pages/workshop/WorkshopDashboard.jsx';
import WorkshopAssets from './pages/workshop/WorkshopAssets.jsx';
import RoadPatrol from './pages/fleet/RoadPatrol.jsx';
import Emergencies from './pages/fleet/Emergencies.jsx';
import Fuel from './pages/fleet/Fuel.jsx';
import FleetFinance from './pages/fleet/Finance.jsx';
import Fines from './pages/fleet/Fines.jsx';
import Compliance from './pages/fleet/Compliance.jsx';
import TripCloseout from './pages/fleet/TripCloseout.jsx';
import TripCloseoutDetail from './pages/fleet/TripCloseoutDetail.jsx';
import VehicleLogbook from './pages/fleet/VehicleLogbook.jsx';
import FleetSafetyRules from './pages/fleet/FleetSafetyRules.jsx';
import FleetAnalytics from './pages/fleet/FleetAnalytics.jsx';
import FleetMessages from './pages/fleet/FleetMessages.jsx';
import FleetQrPage from './pages/public/FleetQrPage.jsx';
import FleetQrScanner from './pages/fleet/FleetQrScanner.jsx';
import FleetHandovers from './pages/fleet/FleetHandovers.jsx';
import VehicleDetail from './pages/fleet/VehicleDetail.jsx';
import FleetReports from './pages/fleet/FleetReports.jsx';
import OperationsControlTower from './pages/fleet/OperationsControlTower.jsx';
import DataQualityCentre from './pages/fleet/DataQualityCentre.jsx';
import Vehicle360 from './pages/fleet/Vehicle360.jsx';
import Driver360 from './pages/fleet/Driver360.jsx';
import DriverProfile from './pages/fleet/DriverProfile.jsx';
import FleetQrDetails from './pages/fleet/FleetQrDetails.jsx';
import { useAuth } from './context/AuthContext.jsx';
import { usePermissions } from './utils/permissions.js';
import { usePayrollPermissions } from './utils/payrollPermissions.js';
import IdleSessionGuard from './components/auth/IdleSessionGuard.jsx';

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
  return (
    <>
    <BrandSync />
    <IdleSessionGuard />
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
    </>
  );
}
