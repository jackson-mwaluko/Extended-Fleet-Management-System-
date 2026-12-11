import { Navigate, useLocation } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from '../utils/permissions.js';
import AccessDenied from '../navigation/AccessDenied.jsx';
import PageLoadError from '../navigation/PageLoadError.jsx';
import { NAV } from '../components/layout/navConfig.js';
import { flattenNavItems } from '../components/layout/navItems.js';
import { canOpenNavItem } from '../utils/navAccess.js';
import { useFleetPermissions } from '../utils/fleetPermissions.js';

const NAV_ITEMS = flattenNavItems(NAV.flatMap((entry) => entry.group ? entry.children.flatMap((section) => section.items) : entry.items));

export default function ProtectedRoute({ children, minRole, permission, anyPermission }) {
  const { user, loading, hasRole, profileReady = true } = useAuth();
  const location = useLocation();
  const { can, canAny } = usePermissions();
  const { can: canFleet, loading: fleetLoading, error: fleetError, reload: reloadFleet } = useFleetPermissions(user);
  const items = NAV_ITEMS.filter((item) => item.path.split('?')[0] === location.pathname);

  if (loading) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.mustChangePassword && location.pathname !== '/profile') return <Navigate to="/profile?changePassword=1" state={{ passwordReturnTo: `${location.pathname}${location.search}${location.hash}` }} replace />;
  const waitForProfile = <Box sx={{ minHeight: '60vh', display: 'grid', placeItems: 'center' }}><CircularProgress size={28} /></Box>;
  // Just after sign-in the permission lists are still on their way: wait, don't deny.
  const deny = () => (profileReady ? <AccessDenied /> : waitForProfile);
  if (minRole && !hasRole(minRole)) return deny();
  if (permission && !can(permission)) return deny();
  if (anyPermission?.length && !canAny(...anyPermission)) return deny();
  if (fleetLoading && items.some((item) => item.fleetPerm || item.fleetAnyPerm)) return <Box sx={{ p: 4 }}><CircularProgress size={24} /></Box>;
  if (fleetError && items.some((item) => item.fleetPerm || item.fleetAnyPerm)) {
    return <PageLoadError message="Permissions could not be loaded. Please try again." onRetry={reloadFleet} />;
  }
  if (items.length && !items.some((item) => canOpenNavItem(item, { user, can, canAny, canFleet }))) return deny();
  return children;
}
