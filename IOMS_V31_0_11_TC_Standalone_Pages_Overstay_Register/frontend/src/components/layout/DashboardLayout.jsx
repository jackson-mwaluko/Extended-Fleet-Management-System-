import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Box, Toolbar, useTheme } from '@mui/material';
import Sidebar, { DRAWER_WIDTH, COLLAPSED_WIDTH } from './Sidebar.jsx';
import Topbar from './Topbar.jsx';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { pathBlockedByModulePolicy } from '../../utils/moduleAccess.js';

export default function DashboardLayout() {
  const theme = useTheme();
  const location = useLocation();
  const { user, moduleVisibility } = useAuth();
  const { complexNavigation, moduleCount } = useNavigationExperience();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('ioms.sidebarCollapsed') === '1'; } catch { return false; }
  });

  // A focused user (<=3 operational modules) gets a fixed, readable sidebar.
  // If permissions/company scope change and the user drops below the threshold,
  // never leave them stuck in a rail they can no longer expand.
  useEffect(() => {
    if (!complexNavigation && collapsed) setCollapsed(false);
  }, [complexNavigation, collapsed]);

  const toggleCollapse = () => {
    if (!complexNavigation) return;
    setCollapsed((c) => {
      const next = !c;
      try { localStorage.setItem('ioms.sidebarCollapsed', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  const effectiveCollapsed = complexNavigation ? collapsed : false;
  const drawerWidth = effectiveCollapsed ? COLLAPSED_WIDTH : DRAWER_WIDTH;

  const hiddenByModuleVisibility = pathBlockedByModulePolicy({ path: location.pathname, user, moduleVisibility });

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Sidebar
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onExpand={toggleCollapse}
        collapsed={effectiveCollapsed}
        collapsible={complexNavigation}
      />
      <Topbar
        onMenuClick={() => setMobileOpen((o) => !o)}
        onToggleCollapse={toggleCollapse}
        collapsed={effectiveCollapsed}
        drawerWidth={drawerWidth}
        allowSidebarCollapse={complexNavigation}
        moduleCount={moduleCount}
      />
      <Box
        component="main"
        sx={{
          flexGrow: 1, minWidth: 0,
          width: { md: `calc(100% - ${drawerWidth}px)` },
          transition: theme.transitions.create('width'),
        }}
      >
        <Toolbar />
        <Box sx={{ p: { xs: 2, md: 3 }, width: '100%', maxWidth: (t) => t.ioms?.layout?.contentMaxWidth || 1760, mx: 'auto' }}>
          {hiddenByModuleVisibility ? <Navigate to="/" replace /> : <Outlet />}
        </Box>
      </Box>
    </Box>
  );
}
