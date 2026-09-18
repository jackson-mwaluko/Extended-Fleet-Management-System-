import { lazy, Suspense } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const EmployeeDashboard = lazy(() => import('./EmployeeDashboard.jsx'));
const ExecutiveOverview = lazy(() => import('./ExecutiveDashboard.jsx'));
const DriverWorkspace = lazy(() => import('./fleet/DriverWorkspace.jsx'));
const MyFleet = lazy(() => import('./fleet/MyFleet.jsx'));
const FinanceDashboard = lazy(() => import('./FinanceDashboard.jsx'));
const IctDashboard = lazy(() => import('./ict/IctDashboard.jsx'));

function DashFallback() {
  return (
    <div style={{ minHeight: 280 }} aria-busy="true" aria-label="Opening dashboard" />
  );
}

export default function Dashboard({ forceIct = false }) {
  const { user, moduleVisibility } = useAuth();

  let Page = EmployeeDashboard;
  if (!forceIct && ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role)) Page = ExecutiveOverview;
  else if (!forceIct && user?.role === 'DRIVER') Page = DriverWorkspace;
  else if (!forceIct && user?.role === 'TRANSPORT_COORDINATOR') Page = MyFleet;
  else if (!forceIct && ['FINANCE_MANAGER', 'FINANCE_ASSISTANT'].includes(user?.role) && (moduleVisibility?.treasury !== false || moduleVisibility?.peoplePayroll !== false)) Page = FinanceDashboard;
  if (forceIct) Page = IctDashboard;

  return (
    <Suspense fallback={<DashFallback />}>
      <Page />
    </Suspense>
  );
}
