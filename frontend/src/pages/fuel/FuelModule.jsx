/*
 * Fuel Management: one module for the Fuel Manager, Fuel Officers, finance
 * and HR. Each tab shows only for users whose access includes it; the tab is
 * kept in the address (?tab=) so links and notifications open the right one.
 */
import { Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, LinearProgress, Stack, Tab, Tabs, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationRounded';
import OverviewIcon from '@mui/icons-material/GridViewRounded';
import OpsIcon from '@mui/icons-material/LocalShippingOutlined';
import StationIcon from '@mui/icons-material/StorefrontOutlined';
import CostIcon from '@mui/icons-material/PaymentsOutlined';
import EfficiencyIcon from '@mui/icons-material/InsightsOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { FxNotice, SegmentTabs } from '../finance/modernUi.jsx';
import { useFuelAccess } from './_fuelUi.jsx';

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
const FINANCE_MANAGE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const FINANCE_VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'TREASURY', 'GCFO'];

/*
 * Six top tabs, each holding related pages as sub-tabs. The address keeps the
 * page's own key (?tab=prep, ?tab=vouchers…), so sidebar links still land on
 * the exact page and the top tab follows from it.
 */
export const FUEL_GROUPS = [
  ['overview', 'Overview', OverviewIcon, ['overview']],
  ['operations', 'Operations', OpsIcon, ['prep', 'loaded', 'onroute', 'requests']],
  ['network', 'Stations & routes', StationIcon, ['stations', 'prices', 'routes']],
  ['costs', 'Costs & payments', CostIcon, ['costs', 'cards', 'vouchers', 'statements', 'depots']],
  ['control', 'Efficiency & loss', EfficiencyIcon, ['efficiency', 'loss']],
  ['settings', 'Settings', SettingsIcon, ['settings']],
];

/** The page title on a soft banner with the truck, and the exchange-rate note. */
function FuelHero() {
  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '18px', px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 }, minHeight: { md: 150 },
      border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.1),
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.07)} 0%, ${alpha('#c7d2fe', 0.35)} 45%, ${alpha('#93c5fd', 0.45)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.16)} 0%, ${alpha('#1e3a8a', 0.35)} 100%)`),
    }}
    >
      <Box aria-hidden sx={{
        position: 'absolute', right: 0, top: 0, bottom: 0, width: { md: '42%', lg: '38%' }, display: { xs: 'none', md: 'block' }, pointerEvents: 'none',
        background: (t) => `linear-gradient(180deg, transparent 55%, ${alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.2)} 56%, transparent 100%), radial-gradient(ellipse at 70% 35%, ${alpha('#ffffff', t.palette.mode === 'light' ? 0.7 : 0.08)}, transparent 65%)`,
      }}
      >
        <Box component="img" src={HOWO_PICTURE} alt="" sx={{ position: 'absolute', right: { md: 24, lg: 48 }, bottom: 6, height: { md: 132, lg: 146 }, filter: 'drop-shadow(0 10px 14px rgba(15,23,42,.25))' }} />
      </Box>
      <Stack spacing={1.5} sx={{ position: 'relative', maxWidth: { md: '62%', lg: '66%' } }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 56, height: 56, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.8), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
            <LocalGasStationIcon sx={{ fontSize: 30 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 22, md: 28 }, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Fuel Management</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>Prepare fuel for booked trucks, follow trucks on route, manage stations and prices, track costs, and recover fuel losses.</Typography>
          </Box>
        </Stack>
        <Box><FxNotice pill /></Box>
      </Stack>
    </Box>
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
    ['prep', 'Fuel prep', ops],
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
  const groups = FUEL_GROUPS
    .map(([key, title, Icon, keys]) => [key, title, Icon, keys.filter((k) => label[k])])
    .filter(([, , , keys]) => keys.length);
  const group = groups.find(([, , , keys]) => keys.includes(tab));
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
      <FuelHero />
      {access.loading && <LinearProgress sx={{ borderRadius: 1 }} />}
      {access.error && <Alert severity="error">{access.error}</Alert>}
      {!access.loading && !access.error && !tabs.length && <Alert severity="info">Your access does not include any part of fuel management.</Alert>}
      {tab && group && (
        <>
          <Tabs
            value={group[0]}
            onChange={(_, key) => go(groups.find(([k]) => k === key)[3][0])}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, minHeight: 48, gap: 0.75 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}
          >
            {groups.map(([key, title, Icon]) => <Tab key={key} value={key} icon={<Icon fontSize="small" />} iconPosition="start" label={title} />)}
          </Tabs>
          {group[3].length > 1 && <SegmentTabs tabs={group[3].map((k) => [k, label[k]])} value={tab} onChange={go} />}
          <Suspense fallback={<LinearProgress sx={{ borderRadius: 1 }} />}>{body}</Suspense>
        </>
      )}
    </Deck>
  );
}
