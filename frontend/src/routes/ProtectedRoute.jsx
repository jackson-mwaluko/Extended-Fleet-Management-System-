import { Navigate, useLocation } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from '../utils/permissions.js';
import AccessDenied from '../navigation/AccessDenied.jsx';

export default function ProtectedRoute({ children, minRole, permission, anyPermission }) {
  const { user, loading, hasRole } = useAuth();
  const location = useLocation();
  const { can, canAny } = usePermissions();

  if (loading) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.mustChangePassword && location.pathname !== '/profile') return <Navigate to="/profile?changePassword=1" state={{ passwordReturnTo: `${location.pathname}${location.search}${location.hash}` }} replace />;
  if (minRole && !hasRole(minRole)) return <AccessDenied />;
  if (permission && !can(permission)) return <AccessDenied />;
  if (anyPermission?.length && !canAny(...anyPermission)) return <AccessDenied />;
  return children;
}
