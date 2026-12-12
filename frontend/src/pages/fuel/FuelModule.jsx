/*
 * Fuel Management: one module for the Fuel Manager, Fuel Officers, finance
 * and HR. Each page shows only for users whose access includes it; the page is
 * kept in the address (?tab=) so sidebar links and notifications open it.
 */
import { Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationRounded';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FxNotice } from '../finance/modernUi.jsx';
import { useFuelAccess } from './_fuelUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PageShimmer } from '../../components/common/Shimmer.jsx';
import SparkleIcon from '@mui/icons-material/AutoAwesomeRounded';
import FuelScene from './FuelScene.jsx';

const OverviewTab = lazy(() => import('./OverviewTab.jsx'));
const PrepTab = lazy(() => import('./PrepTab.jsx'));
const LoadedNoFuelTab = lazy(() => import('./LoadedNoFuelTab.jsx'));
const OnRouteTab = lazy(() => import('./OnRouteTab.jsx'));
const StationsTab = lazy(() => import('./StationsTab.jsx'));
const PricesTab = lazy(() => import('./PricesTab.jsx'));
const RoutesTab = lazy(() => import('./RoutesTab.jsx'));
const EfficiencyTab = lazy(() => import('./EfficiencyTab.jsx'));
const LossTab = lazy(() => import('./LossTab.jsx'));
const SettingsTab = lazy(() => import('./SettingsTab.jsx'));
const Requests = lazy(() => import('../fleet/Fuel.jsx'));
const Costs = lazy(() => import('../finance/FuelManagement.jsx'));
const Integrations = {
  cards: lazy(() => import('../finance/FuelIntegrations.jsx').then((m) => ({ default: m.CardsTab }))),
  vouchers: lazy(() => import('../finance/FuelIntegrations.jsx').then((m) => ({ default: m.VouchersTab }))),
  statements: lazy(() => import('../finance/FuelIntegrations.jsx').then((m) => ({ default: m.StatementsTab }))),
  depots: lazy(() => import('../finance/FuelIntegrations.jsx').then((m) => ({ default: m.DepotsTab }))),
};

// Mirrors backend/src/routes/finance.js (FUEL_MANAGE_ROLES, FINANCE_VERIFY_ROLES).
const FINANCE_MANAGE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const FINANCE_VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];

/*
 * Every page is listed in the sidebar (navConfig.js, Fuel group), so the page
 * shows no tab bars of its own: just a heading for the page that is open.
 */
const PAGE_BLURB = {
  overview: 'Prepare fuel for booked trucks, follow trucks on route, manage stations and prices, track costs, and recover fuel losses.',
  prep: 'Fuel to issue for trucks booked on trips.',
  loaded: 'Trucks loaded with cargo that have not been fuelled yet.',
  onroute: 'Trucks on the road and their fuel along the route.',
  requests: 'Fuel requests waiting for approval or issue.',
  costs: 'Fuel transactions, spend and reconciliation.',
  stations: 'Petrol stations, contracts, credit and agreed prices.',
  prices: 'Fuel prices per station and region.',
  routes: 'Refuelling points and fuel cost for each route.',
  cards: 'Fuel cards and their limits.',
  vouchers: 'Fuel vouchers issued and redeemed.',
  statements: 'Station and card statements to reconcile.',
  depots: 'Company fuel depots and stock.',
  efficiency: 'Fuel use per truck, driver and route.',
  loss: 'Fuel loss cases and recovery from pay.',
  settings: 'Fuel rules, limits and alerts.',
};

/*
 * Pages with the illustrated heading. They show the exchange-rate note in
 * their own toolbar, so the heading leaves it out.
 */
const SCENE_PAGES = new Set(['prep']);

/** A larger heading with the station and truck scene on the right. */
function SceneHeading({ title, blurb }) {
  return (
    <Stack direction="row" alignItems="center" spacing={2.5} sx={{ mb: 2.5, minHeight: { md: 132 } }}>
      <Box sx={{
        width: 76, height: 76, flexShrink: 0, borderRadius: '20px', display: 'grid', placeItems: 'center', color: 'primary.main',
        background: (t) => `linear-gradient(145deg, ${alpha(t.palette.primary.main, 0.08)}, ${alpha(t.palette.primary.main, 0.18)})`,
        boxShadow: (t) => `0 8px 22px ${alpha(t.palette.primary.main, 0.14)}`,
      }}
      >
        <LocalGasStationIcon sx={{ fontSize: 38 }} />
      </Box>
      <Box sx={{ minWidth: 0, flex: { xs: 1, md: '0 1 auto' } }}>
        <Typography sx={{ fontSize: TYPE.section, fontWeight: 700 }}>Fuel Management</Typography>
        <Stack direction="row" spacing={0.75} alignItems="flex-start">
          <Typography component="h1" sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15 }}>{title}</Typography>
          <SparkleIcon aria-hidden sx={{ fontSize: 26, color: '#f5b544', mt: -0.5 }} />
        </Stack>
        {blurb && <Typography color="text.secondary" sx={{ fontSize: TYPE.body, mt: 0.5 }}>{blurb}</Typography>}
      </Box>
      <Box sx={{ flex: 1, display: { xs: 'none', md: 'block' }, height: 132, minWidth: 0, ml: 'auto !important', maxWidth: 560 }}>
        <FuelScene />
      </Box>
    </Stack>
  );
}

/** Any other page: a slim heading with the page name. */
function PageHeading({ title, blurb }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
      <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
        <LocalGasStationIcon fontSize="small" />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>Fuel Management</Typography>
        <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
        {blurb && <Typography variant="body2" color="text.secondary">{blurb}</Typography>}
      </Box>
      <Box sx={{ display: { xs: 'none', sm: 'block' } }}><FxNotice pill /></Box>
    </Stack>
  );
}

/** Finance fuel setup tabs need the trucks and trips lists. */
function IntegrationTab({ kind, canManage, canVerify }) {
  const filters = useApiData('/finance/filters');
  const lookups = useApiData('/finance/lookups');
  const Comp = Integrations[kind];
  const vehicles = filters.data?.vehicles || [];
  const trips = lookups.data?.trips || [];
  if (filters.error) return <Alert severity="error">{filters.error}</Alert>;
  return <Comp vehicles={vehicles} trips={trips} canManage={canManage} canVerify={canVerify} />;
}

export default function FuelModule() {
  const { user } = useAuth();
  const access = useFuelAccess();
  const [params, setParams] = useSearchParams();
  const role = user?.role;
  const { has, finance, ops } = access;
  const canManageFinance = FINANCE_MANAGE.includes(role) || has('fleet.fuel.station.manage', 'fleet.fuel.prep');
  const canSetup = FINANCE_MANAGE.includes(role) || has('fleet.fuel.station.manage', 'fleet.fuel.settings');
  const canVerify = FINANCE_VERIFY.includes(role) || has('fleet.fuel.reconcile');
  const financeRead = finance || has('fleet.fuel.view', 'fleet.fuel.prep', 'fleet.fuel.reconcile', 'fleet.fuel.station.manage', 'fleet.fuel.loss.decide');

  const tabs = [
    ['overview', 'Overview', ops || finance],
    ['prep', 'Fuel Prep', ops],
    ['loaded', 'Loaded, no fuel', ops],
    ['onroute', 'On route', ops],
    ['requests', 'Requests & issues', has('fleet.fuel.view', 'fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile')],
    ['costs', 'Costs', financeRead],
    ['stations', 'Stations', ops || finance],
    ['prices', 'Prices', ops || finance],
    ['routes', 'Route fuel', ops || finance || has('fleet.fuel.route.manage')],
    ['cards', 'Cards', financeRead],
    ['vouchers', 'Vouchers', financeRead],
    ['statements', 'Statements', financeRead],
    ['depots', 'Depots', financeRead],
    ['efficiency', 'Efficiency', ops || finance],
    ['loss', 'Loss & recovery', has('fleet.fuel.view', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.loss.approve', 'fleet.fuel.recovery.manage', 'fleet.fuel.loss.explain')],
    ['settings', 'Settings', ops || has('fleet.fuel.recovery.manage')],
  ].filter(([, , show]) => show);

  const wanted = params.get('tab');
  const tab = tabs.find(([k]) => k === wanted)?.[0] || tabs[0]?.[0];
  const go = (key) => { const next = new URLSearchParams(); next.set('tab', key); setParams(next); };
  const label = Object.fromEntries(tabs.map(([k, l]) => [k, l]));
  const can = (key) => Boolean(label[key]);

  let body = null;
  if (tab === 'overview') body = <OverviewTab go={go} can={can} />;
  else if (tab === 'prep') body = <PrepTab access={access} />;
  else if (tab === 'loaded') body = <LoadedNoFuelTab />;
  else if (tab === 'onroute') body = <OnRouteTab />;
  else if (tab === 'requests') body = <Requests embedded />;
  else if (tab === 'costs') body = <Costs embedded canManageOverride={canManageFinance} canVerifyOverride={canVerify} />;
  else if (tab === 'stations') body = <StationsTab access={access} />;
  else if (tab === 'prices') body = <PricesTab access={access} />;
  else if (tab === 'routes') body = <RoutesTab access={access} />;
  else if (Integrations[tab]) body = <IntegrationTab kind={tab} canManage={tab === 'cards' ? canSetup : canManageFinance} canVerify={canVerify} />;
  else if (tab === 'efficiency') body = <EfficiencyTab />;
  else if (tab === 'loss') body = <LossTab access={access} />;
  else if (tab === 'settings') body = <SettingsTab access={access} />;

  return (
    <Deck label="Fuel management">
      {tab && tab !== 'overview' && (SCENE_PAGES.has(tab) ? <SceneHeading title={label[tab]} blurb={PAGE_BLURB[tab]} /> : <PageHeading title={label[tab]} blurb={PAGE_BLURB[tab]} />)}
      {access.loading && <PageShimmer page={params.get('tab') || 'overview'} />}
      {access.error && <Alert severity="error">{access.error}</Alert>}
      {!access.loading && !access.error && !tabs.length && <Alert severity="info">Your access does not include any part of fuel management.</Alert>}
      {tab && <Suspense fallback={<PageShimmer page={tab} />}>{body}</Suspense>}
    </Deck>
  );
}
