import { Suspense } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { lazyWithRetry } from '../navigation/lazyWithRetry.js';
import RouteFallback from '../navigation/RouteFallback.jsx';

const EmployeeDashboard = lazyWithRetry(() => import('./EmployeeDashboard.jsx'));
const OpsManagerDashboard = lazyWithRetry(() => import('./OpsManagerDashboard.jsx'));
const ExecutiveOverview = lazyWithRetry(() => import('./ExecutiveDashboard.jsx'));
const CfoDashboard = lazyWithRetry(() => import('./CfoDashboard.jsx'));
const DriverWorkspace = lazyWithRetry(() => import('./fleet/DriverWorkspace.jsx'));
const MyFleet = lazyWithRetry(() => import('./fleet/MyFleet.jsx'));
const IctDashboard = lazyWithRetry(() => import('./ict/IctDashboard.jsx'));

export default function Dashboard({ forceIct = false }) {
  const { user, moduleVisibility } = useAuth();

  let Page = EmployeeDashboard;
  if (!forceIct && ['GCFO', 'FINANCE_MANAGER'].includes(user?.role)) Page = CfoDashboard;
  else if (!forceIct && ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER'].includes(user?.role)) Page = ExecutiveOverview;
  else if (!forceIct && user?.role === 'DRIVER') Page = DriverWorkspace;
  else if (!forceIct && user?.role === 'TRANSPORT_COORDINATOR') Page = MyFleet;
  else if (!forceIct && ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(user?.role)) Page = OpsManagerDashboard;
  if (forceIct) Page = IctDashboard;

  return (
    <Suspense fallback={<RouteFallback />}>
      <Page />
    </Suspense>
  );
}
