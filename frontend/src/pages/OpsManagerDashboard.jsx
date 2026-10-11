import { useNavigate } from 'react-router-dom';
import { Box, Button, Skeleton, Typography } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Deck, Glass, Hero, SignalButton, Stat, StatusPill } from '../components/dashboard/commandUi.jsx';
import RolePanels from '../components/dashboard/RolePanels.jsx';
import { MORNING_BRIEF_PARAMS, prefetchRoute } from '../utils/prefetchRoute.js';

const PULSE = [
  ['Deliveries today', 'deliveriesToday', 'deliveries-today'],
  ['Border delays', 'borderDelays', 'border-delays'],
  ['Critical exceptions', 'criticalExceptions', 'critical-exceptions'],
  ['Fuel exceptions', 'fuelExceptions', 'fuel-exceptions'],
  ['Workshop releases', 'workshopReleases', 'workshop-releases'],
  ['Documents ≤30d', 'documents30', 'documents'],
  ['Changed 24h', 'changed24h', 'changes'],
];

const n = (value) => Number(value || 0);
const attentionTone = (value) => (n(value) > 0 ? 'warning' : 'info');

export default function OpsManagerDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const brief = useApiData('/operations/morning-brief', { params: MORNING_BRIEF_PARAMS });
  const desk = useApiData('/operations/desk');
  const operations = user?.role === 'OPERATIONS_MANAGER';
  const h = brief.data?.headline || {};
  const p = brief.data?.pulse || {};
  const s = desk.data?.summary || {};
  const holds = n(h.workshopHold) + n(h.complianceHold) + n(h.sheqHold) + n(h.driverHold);
  const pressure = holds + n(p.criticalExceptions) + n(p.borderDelays) + n(s.needsAction);
  const ready = Boolean(brief.data) && Boolean(desk.data);
  const quiet = ready && pressure === 0;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = user?.firstName ? `, ${user.firstName}` : '';

  const go = (path) => () => navigate(path);
  const warm = (path) => () => prefetchRoute(path);

  return (
    <Deck label={operations ? 'Operations' : 'Transport'}>
      <Hero
        kicker={operations ? 'Operations' : 'Transport'}
        title={operations ? 'Operations' : 'Transport'}
        lede={quiet
          ? `${greeting}${name}. Holds and your desk are quiet.`
          : `${greeting}${name}. Holds, trips, and what needs you today.`}
        status={ready && <StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        refreshing={brief.refreshing || desk.refreshing}
        onRefresh={() => { brief.refresh(); desk.refresh(); }}
        refreshLabel="Refresh operations"
        actions={(
          <Button
            size="small"
            variant="contained"
            disableElevation
            startIcon={<AddCircleOutlineIcon sx={{ fontSize: 16 }} />}
            onClick={go('/report')}
            sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}
          >
            Report an issue
          </Button>
        )}
        links={[
          { label: 'Control tower', onClick: go('/fleet/operations-control-tower'), onPointerEnter: warm('/fleet/operations-control-tower') },
          { label: 'Fleet', onClick: go('/fleet'), onPointerEnter: warm('/fleet') },
          { label: 'My desk', onClick: go('/my-desk'), onPointerEnter: warm('/my-desk') },
          { label: 'Trips', onClick: go('/fleet/trips'), onPointerEnter: warm('/fleet/trips') },
        ]}
      />

      {!ready && (brief.loading || desk.loading) ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={108} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
            <Stat icon={LocalShippingIcon} tone="info" label="Fleet" value={n(h.fleet)} onClick={go('/fleet/operations-control-tower')} />
            <Stat icon={AltRouteIcon} tone="info" label="On trip" value={n(h.onTrip)} onClick={go('/fleet/trips')} />
            <Stat icon={CheckCircleOutlineIcon} tone="info" label="Ready" value={n(h.ready)} onClick={go('/fleet/operations-control-tower')} />
            <Stat icon={InboxIcon} tone={attentionTone(s.needsAction)} label="Needs you" value={n(s.needsAction)} onClick={go('/my-desk')} />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
            <Stat icon={BuildIcon} tone={attentionTone(h.workshopHold)} label="Workshop hold" value={n(h.workshopHold)} onClick={go('/workshop/issues')} />
            <Stat icon={FactCheckIcon} tone={attentionTone(h.complianceHold)} label="Compliance hold" value={n(h.complianceHold)} onClick={go('/compliance')} />
            <Stat icon={HealthAndSafetyIcon} tone={attentionTone(h.sheqHold)} label="SHEQ hold" value={n(h.sheqHold)} onClick={go('/sheq')} />
            <Stat icon={PersonOffIcon} tone={attentionTone(h.driverHold)} label="Driver hold" value={n(h.driverHold)} onClick={go('/fleet/drivers')} />
          </Box>
        </>
      )}

      <Glass sx={{ p: { xs: 1.6, md: 2 }, mb: 1.5 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 14, mb: 0.5 }}>Today</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 0.25 }}>
          <SignalButton label="Department blockers" value={n(s.blockedByMyDepartment)} severity={n(s.blockedByMyDepartment) ? 'critical' : 'healthy'} onClick={go('/my-desk')} />
          <SignalButton label="Coming next" value={n(s.comingNext)} severity="healthy" onClick={go('/my-desk')} />
          <SignalButton label="Changed since yesterday" value={n(s.changedSinceYesterday)} severity="healthy" onClick={go('/my-desk')} />
          {PULSE.map(([label, key, slug]) => {
            const count = n(p[key]);
            const urgent = key === 'criticalExceptions' || key === 'borderDelays';
            return (
              <SignalButton
                key={key}
                label={label}
                value={count}
                severity={count ? (urgent ? 'critical' : 'warning') : 'healthy'}
                onClick={go(`/fleet/operations-control-tower/${slug}`)}
              />
            );
          })}
        </Box>
      </Glass>

      <RolePanels />
    </Deck>
  );
}
