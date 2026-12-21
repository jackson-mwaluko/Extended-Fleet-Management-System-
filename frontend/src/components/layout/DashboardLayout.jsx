import AiAssistant from '../ai/AiAssistant.jsx';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Box, Toolbar, useTheme } from '@mui/material';
import Sidebar, { DRAWER_WIDTH, COLLAPSED_WIDTH } from './Sidebar.jsx';
import Topbar from './Topbar.jsx';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { moduleForPath, pathBlockedByModulePolicy } from '../../utils/moduleAccess.js';
import ModuleMaintenance from '../system/ModuleMaintenance.jsx';
import PageErrorBoundary from '../../navigation/PageErrorBoundary.jsx';
import RouteFallback from '../../navigation/RouteFallback.jsx';
import LocationNotice from './LocationNotice.jsx';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import RelatedPages from './RelatedPages.jsx';
import { moduleMaintenanceFor, useMaintenance } from '../../context/MaintenanceContext.jsx';
import MaintenanceScreen from '../system/MaintenanceScreen.jsx';
import MaintenanceBanner from '../system/MaintenanceBanner.jsx';

export default function DashboardLayout() {
  const theme = useTheme();
  const location = useLocation();
  const { user, moduleVisibility, modulesReady } = useAuth();
  const { moduleCount } = useNavigationExperience();
  const signingDashboard = /^\/doc-centre\/?$/.test(location.pathname);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('fleetops.sidebarCollapsed') === '1'; } catch { return false; }
  });

  const toggleCollapse = () => {
    setCollapsed((c) => {
      const next = !c;
      try { localStorage.setItem('fleetops.sidebarCollapsed', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  // A Transport Coordinator's sidebar groups are always open, so their pages
  // are one click away. They can still squeeze the sidebar to icons.
  const groupsAlwaysOpen = user?.role === 'TRANSPORT_COORDINATOR';
  const isCollapsed = collapsed;
  const drawerWidth = isCollapsed ? COLLAPSED_WIDTH : DRAWER_WIDTH;

  const blockedByModules = pathBlockedByModulePolicy({ path: location.pathname, user, moduleVisibility });
  // Until the company's module switches arrive, a blocked page waits instead of
  // showing "switched off" for a moment and then opening.
  const waitingForModules = blockedByModules && !modulesReady;
  const hiddenByModuleVisibility = blockedByModules && modulesReady;

  // Maintenance: everyone but Super Admin gets the maintenance screen. When it
  // ends, reload so every page refetches the data it was refused meanwhile.
  const { status: maintenance, refresh: refreshMaintenance } = useMaintenance();
  const blockedByMaintenance = !!maintenance?.active && !!user && user.role !== 'SUPER_ADMIN';
  // Signed in: re-check, so module / company maintenance for this person is known.
  useEffect(() => { if (user?.id) refreshMaintenance(); }, [user?.id, refreshMaintenance]);
  // One module under maintenance: its pages show a notice; every other module works.
  const moduleDown = user && user.role !== 'SUPER_ADMIN' ? moduleMaintenanceFor(maintenance, moduleForPath(location.pathname)) : null;
  const wasBlocked = useRef(false);
  useEffect(() => {
    if (wasBlocked.current && !blockedByMaintenance) window.location.reload();
    wasBlocked.current = blockedByMaintenance;
  }, [blockedByMaintenance]);
  if (blockedByMaintenance) return <MaintenanceScreen />;

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default', ...(signingDashboard && { backgroundImage: 'linear-gradient(140deg, transparent 20%, rgba(112, 79, 255, 0.055))' }) }}>
      <Sidebar
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onExpand={toggleCollapse}
        collapsed={isCollapsed}
        collapsible={!groupsAlwaysOpen}
      />
      <Topbar
        onMenuClick={() => setMobileOpen((o) => !o)}
        onToggleCollapse={toggleCollapse}
        collapsed={isCollapsed}
        drawerWidth={drawerWidth}
        allowSidebarCollapse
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
        <Box sx={{ p: { xs: 2, md: 3 }, pb: { xs: 'calc(16px + var(--ai-fab-space, 0px))', md: 'calc(24px + var(--ai-fab-space, 0px))' }, width: '100%', maxWidth: (t) => t.fleetops?.layout?.contentMaxWidth || 1760, mx: 'auto' }}>
          <MaintenanceBanner />
          {!blockedByModules && !signingDashboard && <RelatedPages />}
          {waitingForModules ? (
            <RouteFallback />
          ) : hiddenByModuleVisibility ? (
            <AccessDenied title="This module is switched off for your company." />
          ) : moduleDown ? (
            <ModuleMaintenance entry={moduleDown} />
          ) : (
            <PageErrorBoundary resetKey={location.key}>
              <LocationNotice />
              <Suspense fallback={<RouteFallback />}>
                <Outlet />
              </Suspense>
            </PageErrorBoundary>
          )}
        </Box>
      </Box>
      {/* FleetOps AI: floating, scoped to the module of the page (hidden where it has no reports). */}
      {!blockedByModules && !moduleDown && <AiAssistant />}
    </Box>
  );
}
