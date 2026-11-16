/*
 * The cargo pages of Trips & Cargo: Dashboard (operations or performance) and
 * Reports. Shipments are on the Trips board with every other trip, and New trip
 * opens there. Cargo settings live in Trip Setup.
 *
 * The old addresses (allocate, loading, offloading, the four reports, import,
 * analytics, settings) still work: each is sent to the page that replaced it.
 */
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Button, Stack, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import { pageSx } from '../_ui.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import AccessDenied from '../../../navigation/AccessDenied.jsx';
import CargoDashboard from './CargoDashboard.jsx';
import { STAGE_STATUS } from '../../../components/fleet/tripSteps.js';
import CargoReportsHub from './CargoReportsHub.jsx';
import CargoAnalytics from './CargoAnalytics.jsx';

/** Where each retired cargo address now lives. */
export const MOVED = {
  '/fleet/cargo/allocate': '/fleet/trips?new=cargo',
  '/fleet/cargo/loading': '/fleet/trips?type=cargo&status=ALLOCATED',
  '/fleet/cargo/offloading': '/fleet/trips?type=cargo&status=ARRIVED',
  '/fleet/cargo/reports/loading': '/fleet/cargo/reports?report=loading',
  '/fleet/cargo/reports/offloading': '/fleet/cargo/reports?report=offloading',
  '/fleet/cargo/reports/detention': '/fleet/cargo/reports?report=detention',
  '/fleet/cargo/reports/repeat-trucks': '/fleet/cargo/reports?report=repeat-trucks',
  '/fleet/cargo/import': '/fleet/setup/import',
  '/fleet/cargo/analytics': '/fleet/cargo?view=performance',
  '/fleet/cargo/clients': '/fleet/clients',
  '/fleet/cargo/cargo-types': '/fleet/setup/cargo-types',
  '/fleet/cargo/locations': '/fleet/routes',
  '/fleet/cargo/rates': '/fleet/setup/rates',
};
/** The old Cargo Settings tabs, now pages of Trip Setup. */
export const SETTINGS_MOVED = {
  clients: '/fleet/clients', 'cargo-types': '/fleet/setup/cargo-types', locations: '/fleet/routes', rates: '/fleet/setup/rates',
  thresholds: '/fleet/setup/rules', aliases: '/fleet/setup/import', import: '/fleet/setup/import',
};

/** The old Shipments board is now the Trips board, filtered to cargo (and to the stage asked for). */
export function shipmentsMoved(params) {
  const next = new URLSearchParams({ type: 'cargo' });
  const status = STAGE_STATUS[params.get('stage')];
  if (status) next.set('status', status);
  if (params.get('new')) next.set('new', 'cargo');
  return `/fleet/trips?${next}`;
}

const PAGES = {
  reports: { title: 'Cargo Reports', subtitle: 'Loading, offloading, detention and repeat trucks: filter, review, export.', icon: AssessmentIcon, allowed: (can) => can('fleet.cargo.report') },
  performance: { title: 'Cargo Performance', subtitle: 'Revenue against target, loading against offloading, and tonnage variance.', icon: InsightsIcon, allowed: (can) => can('fleet.cargo.report') },
  dashboard: { allowed: (can) => can('fleet.cargo.view') },
};

function pageOf(pathname, view) {
  if (pathname === '/fleet/cargo/reports') return 'reports';
  return view === 'performance' ? 'performance' : 'dashboard';
}

/** The page's name, plain: the same title row as the Cargo Dashboard. */
function CargoTitle({ page, actions }) {
  const Icon = page.icon;
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{page.title}</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{page.subtitle}</Typography>
        </Box>
      </Stack>
      {actions && <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>{actions}</Stack>}
    </Stack>
  );
}

/** Dashboard ⇄ Performance, the two halves of the cargo overview. */
function OverviewSwitch({ value, onChange }) {
  return (
    <ToggleButtonGroup
      size="small" exclusive value={value} onChange={(_e, v) => v && onChange(v)} aria-label="Overview"
      sx={{ height: 38, bgcolor: 'background.paper', '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 750, px: 1.5, borderRadius: '12px' } }}
    >
      <ToggleButton value="operations">Operations</ToggleButton>
      <ToggleButton value="performance">Performance</ToggleButton>
    </ToggleButtonGroup>
  );
}

export default function CargoPage() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { can, loading } = useFleetPermissions();

  if (pathname === '/fleet/cargo/settings') {
    return <Navigate to={SETTINGS_MOVED[params.get('tab')] || '/fleet/clients'} replace />;
  }
  if (pathname === '/fleet/cargo/shipments') return <Navigate to={shipmentsMoved(params)} replace />;
  if (MOVED[pathname]) {
    const [to, query] = MOVED[pathname].split('?');
    const merged = new URLSearchParams(search);
    new URLSearchParams(query).forEach((v, k) => merged.set(k, v));
    const qs = merged.toString();
    return <Navigate to={qs ? `${to}?${qs}` : to} replace />;
  }

  const key = pageOf(pathname, params.get('view'));
  const page = PAGES[key];
  // One New trip for everything: it opens on the Trips board, where the new trip then appears.
  const canCreate = can('fleet.cargo.allocate') || can('fleet.trip.create');
  const openNew = () => navigate('/fleet/trips?new=trip');
  if (params.get('new')) return <Navigate to="/fleet/trips?new=cargo" replace />;
  const switchOverview = (v) => setParams(v === 'performance' ? { view: 'performance' } : {}, { replace: true });
  const switcher = can('fleet.cargo.report') ? <OverviewSwitch value={key === 'performance' ? 'performance' : 'operations'} onChange={switchOverview} /> : null;
  const newButton = canCreate
    ? <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openNew} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>New trip</Button>
    : null;

  // Trips & Cargo opens here; someone who runs trips but not cargo starts on Trips.
  if (!loading && key === 'dashboard' && !can('fleet.cargo.view') && can('fleet.trip.view')) {
    return <Navigate to="/fleet/trips" replace />;
  }
  if (!loading && !page.allowed(can)) {
    return (
      <Box sx={pageSx}>
        <AccessDenied title="You do not have permission to view this cargo screen." />
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      {key === 'dashboard' && <CargoDashboard switcher={switcher} onNewShipment={canCreate ? openNew : undefined} />}
      {key === 'performance' && <><CargoTitle page={page} actions={<>{switcher}{newButton}</>} /><CargoAnalytics /></>}
      {key === 'reports' && <><CargoTitle page={page} actions={newButton} /><CargoReportsHub /></>}

    </Box>
  );
}
