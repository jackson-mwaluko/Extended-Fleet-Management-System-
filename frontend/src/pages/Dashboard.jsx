import { Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box } from '@mui/material';
import { PendingApprovalsCard } from '../components/approvals/ApprovalChain.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { lazyWithRetry } from '../navigation/lazyWithRetry.js';
import RouteFallback from '../navigation/RouteFallback.jsx';

const EmployeeDashboard = lazyWithRetry(() => import('./EmployeeDashboard.jsx'));
const ExecutiveOverview = lazyWithRetry(() => import('./ExecutiveDashboard.jsx'));
const SuperAdminDashboard = lazyWithRetry(() => import('./SuperAdminDashboard.jsx'));
const GceoDashboard = lazyWithRetry(() => import('./GceoDashboard.jsx'));
const GcfoDashboard = lazyWithRetry(() => import('./GcfoDashboard.jsx'));
const GmDashboard = lazyWithRetry(() => import('./GmDashboard.jsx'));
const CfoDashboard = lazyWithRetry(() => import('./CfoDashboard.jsx'));
const DriverWorkspace = lazyWithRetry(() => import('./fleet/DriverWorkspace.jsx'));
const IctDashboard = lazyWithRetry(() => import('./ict/IctDashboard.jsx'));
const SheqHomeDashboard = lazyWithRetry(() => import('./SheqHomeDashboard.jsx'));
const WorkshopHomeDashboard = lazyWithRetry(() => import('./WorkshopHomeDashboard.jsx'));
const FuelModule = lazyWithRetry(() => import('./fuel/FuelModule.jsx'));
const StoresHome = lazyWithRetry(() => import('./workshop/Stores.jsx'));
const TcHomeDashboard = lazyWithRetry(() => import('./TcHomeDashboard.jsx'));
const FleetDashboard = lazyWithRetry(() => import('./fleet/FleetDashboard.jsx'));
const Compliance = lazyWithRetry(() => import('./fleet/Compliance.jsx'));
const SheqDashboard = lazyWithRetry(() => import('./sheq/SheqDashboard.jsx'));
const OfficeWorkspace = lazyWithRetry(() => import('./docCentre/Workspace.jsx'));

function DashboardApprovals() {
  // A small card; the cases themselves are on the Approvals page.
  return <Box sx={{ mb: 2.5, maxWidth: 420 }}><PendingApprovalsCard hideWhenEmpty /></Box>;
}

export default function Dashboard({ forceIct = false }) {
  const { user, moduleVisibility } = useAuth();
  const [searchParams] = useSearchParams();

  let Page = EmployeeDashboard;
  const financeOn = moduleVisibility?.finance !== false;
  // The Group CFO's home: the money for a chosen period.
  // Its figures come from fleet records, so it does not need the Finance module.
  if (!forceIct && user?.role === 'GCFO' && searchParams.get('view') !== 'executive') Page = GcfoDashboard;
  else if (!forceIct && financeOn && user?.role === 'FINANCE_MANAGER') Page = CfoDashboard;
  // The Super Admin looks after the whole platform, so their home is the
  // platform overview; the group overview stays one click away (?view=executive).
  else if (!forceIct && user?.role === 'SUPER_ADMIN' && searchParams.get('view') !== 'executive') Page = SuperAdminDashboard;
  // The General Manager's home is the GM dashboard — operations and money on
  // one page; the group overview stays one click away (?view=executive).
  else if (!forceIct && user?.role === 'GENERAL_MANAGER' && searchParams.get('view') !== 'executive') Page = GmDashboard;
  // The Group CEO's home: the group's performance for a chosen period.
  else if (!forceIct && user?.role === 'GCEO' && searchParams.get('view') !== 'executive') Page = GceoDashboard;
  // The group overview, for the Super Admin and GM via ?view=executive (and the GCFO likewise).
  else if (!forceIct && ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'GCFO'].includes(user?.role)) Page = ExecutiveOverview;
  else if (!forceIct && user?.role === 'DRIVER') Page = DriverWorkspace;
  // Coordinators get an overview of their own trucks; the work itself is on My Transport Desk.
  else if (!forceIct && user?.role === 'TRANSPORT_COORDINATOR') Page = TcHomeDashboard;
  // A department manager's home IS their module's dashboard — one dashboard,
  // not a personal summary plus a second one under the module. The sidebar
  // drops the module's own entry for them (MANAGER_HOME_DASHBOARD).
  else if (!forceIct && ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(user?.role)) Page = FleetDashboard;
  else if (!forceIct && ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'].includes(user?.role)) Page = Compliance;
  else if (!forceIct && user?.role === 'SHEQ_MANAGER') Page = SheqDashboard;
  else if (!forceIct && user?.role === 'SHEQ_OFFICER') Page = SheqHomeDashboard;
  else if (!forceIct && user?.role === 'WORKSHOP_MANAGER') Page = WorkshopHomeDashboard;
  // The procurement team's home is the Stores & Procurement dashboard.
  else if (!forceIct && ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'].includes(user?.role)) Page = StoresHome;
  // The fuel team's home is the Fuel module.
  else if (!forceIct && ['FUEL_MANAGER', 'FUEL_OFFICER', 'FUEL_ASSISTANT'].includes(user?.role)) Page = FuelModule;
  if (forceIct) Page = IctDashboard;
  // E-Office without Fleet (spec §20): homes built on fleet records give way to
  // the person's E-Office workspace when the company has Fleet off.
  const fleetOn = moduleVisibility?.fleet !== false;
  const officeOn = moduleVisibility?.documents !== false;
  if (!fleetOn && officeOn && [EmployeeDashboard, DriverWorkspace, TcHomeDashboard, FleetDashboard, FuelModule].includes(Page)) Page = OfficeWorkspace;

  // Pending approvals (trip expenses): a small card that opens the Approvals page. Hidden when empty.
  // The Super Admin dashboard counts approvals under Task & Alerts → Pending Actions instead.
  const showApprovals = !forceIct && fleetOn && user && user.role !== 'DRIVER' && Page !== SuperAdminDashboard;
  return (
    <Suspense fallback={<RouteFallback />}>
      {showApprovals && <DashboardApprovals />}
      <Page />
    </Suspense>
  );
}
