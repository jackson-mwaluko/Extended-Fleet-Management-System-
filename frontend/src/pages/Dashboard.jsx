import { Suspense } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { lazyWithRetry } from '../navigation/lazyWithRetry.js';
import RouteFallback from '../navigation/RouteFallback.jsx';

const EmployeeDashboard = lazyWithRetry(() => import('./EmployeeDashboard.jsx'));
const OpsManagerDashboard = lazyWithRetry(() => import('./OpsManagerDashboard.jsx'));
const ExecutiveOverview = lazyWithRetry(() => import('./ExecutiveDashboard.jsx'));
const CfoDashboard = lazyWithRetry(() => import('./CfoDashboard.jsx'));
const DriverWorkspace = lazyWithRetry(() => import('./fleet/DriverWorkspace.jsx'));
const IctDashboard = lazyWithRetry(() => import('./ict/IctDashboard.jsx'));
const ComplianceDashboard = lazyWithRetry(() => import('./ComplianceDashboard.jsx'));
const SheqHomeDashboard = lazyWithRetry(() => import('./SheqHomeDashboard.jsx'));
const WorkshopHomeDashboard = lazyWithRetry(() => import('./WorkshopHomeDashboard.jsx'));
const TcHomeDashboard = lazyWithRetry(() => import('./TcHomeDashboard.jsx'));

export default function Dashboard({ forceIct = false }) {
  const { user, moduleVisibility } = useAuth();

  let Page = EmployeeDashboard;
  const financeOn = moduleVisibility?.finance !== false;
  if (!forceIct && financeOn && ['GCFO', 'FINANCE_MANAGER'].includes(user?.role)) Page = CfoDashboard;
  // With Finance switched off the GCFO falls back to the group overview.
  else if (!forceIct && ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'GCFO'].includes(user?.role)) Page = ExecutiveOverview;
  else if (!forceIct && user?.role === 'DRIVER') Page = DriverWorkspace;
  // Coordinators get an overview of their own trucks; the work itself is on My Transport Desk.
  else if (!forceIct && user?.role === 'TRANSPORT_COORDINATOR') Page = TcHomeDashboard;
  else if (!forceIct && ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(user?.role)) Page = OpsManagerDashboard;
  // Compliance gets a compliance-focused home in the same style as the executive deck.
  else if (!forceIct && user?.role === 'COMPLIANCE_MANAGER') Page = ComplianceDashboard;
  else if (!forceIct && ['SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(user?.role)) Page = SheqHomeDashboard;
  else if (!forceIct && user?.role === 'WORKSHOP_MANAGER') Page = WorkshopHomeDashboard;
  if (forceIct) Page = IctDashboard;

  return (
    <Suspense fallback={<RouteFallback />}>
      <Page />
    </Suspense>
  );
}
