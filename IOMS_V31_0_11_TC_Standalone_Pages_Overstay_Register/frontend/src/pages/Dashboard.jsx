import { useAuth } from '../context/AuthContext.jsx';
import EmployeeDashboard from './EmployeeDashboard.jsx';
import ExecutiveOverview from './ExecutiveDashboard.jsx';
import DriverWorkspace from './fleet/DriverWorkspace.jsx';
import MyFleet from './fleet/MyFleet.jsx';
import FinanceDashboard from './FinanceDashboard.jsx';
import IctDashboard from './ict/IctDashboard.jsx';

export default function Dashboard({ forceIct = false }) {
  const { user, moduleVisibility } = useAuth();

  if (!forceIct && ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role)) return <ExecutiveOverview />;
  if (!forceIct && user?.role === 'DRIVER') return <DriverWorkspace />;
  if (!forceIct && user?.role === 'TRANSPORT_COORDINATOR') return <MyFleet />;
  if (!forceIct && ['FINANCE_MANAGER', 'FINANCE_ASSISTANT'].includes(user?.role) && (moduleVisibility?.treasury !== false || moduleVisibility?.peoplePayroll !== false)) return <FinanceDashboard />;
  if (!forceIct) return <EmployeeDashboard />;

  return <IctDashboard />;
}
