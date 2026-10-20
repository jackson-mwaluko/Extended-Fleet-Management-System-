import { Box, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Deck, Glass, Hero, SignalButton, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';
import FleetStatusBoard, { useFleetStatus } from '../components/dashboard/FleetStatusBoard.jsx';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const n = (v) => Number(v || 0);

/** Transport Coordinator home: the state of my own (and handed-over) trucks, then my desk. */
export default function TcHomeDashboard() {
  const d = useDeck();
  const nav = useNavigate();
  const { user } = useAuth();
  const status = useFleetStatus();
  const desk = useApiData('/dashboard/my-desk');
  const t = status.data?.totals || {};
  const c = desk.data?.counts || {};
  const blocked = n(t.notReady);

  const links = [
    ['Transport desk', '/fleet/my-fleet'], ['Trips', '/fleet/trips'], ['Drivers', '/fleet/drivers'],
    ['Overstay', '/fleet/my-overstay'], ['Reports', '/fleet/my-fleet/reports'],
  ].map(([label, to]) => ({ label, onClick: () => nav(to) }));

  const today = [
    { key: 'trips', label: 'Active trips', value: n(c.activeTrips), severity: 'info', to: '/fleet/trips' },
    { key: 'holds', label: 'Holds on my trucks', value: n(c.holds), severity: 'critical', to: '/fleet/my-fleet' },
    { key: 'handover', label: 'Handover invitations', value: n(c.handoverInvites), severity: 'approval', to: '/fleet/my-handovers' },
    { key: 'fuel', label: 'Fuel requests waiting', value: n(c.fuelActions), severity: 'warning', to: '/fleet/fuel' },
  ];

  return (
    <Deck label="Transport desk">
      <Hero
        kicker="Transport Coordinator"
        title={user?.firstName ? `${greeting()}, ${user.firstName}` : 'My trucks'}
        lede={status.data ? `${n(t.onTrip)} of your ${n(t.fleet)} trucks are on a trip · ${n(t.ready)} ready for a new one · ${blocked} blocked.` : 'Reading your trucks…'}
        status={status.data && <StatusPill label={blocked ? 'Needs a look' : 'All clear'} tone={blocked ? 'warning' : 'success'} pulse={!!blocked} />}
        refreshing={status.refreshing || desk.refreshing}
        onRefresh={() => { status.refresh({ fresh: 1 }); desk.refresh({ fresh: 1 }); }}
        refreshLabel="Refresh my trucks"
        links={links}
      />
      <FleetStatusBoard status={status} scopeLabel="my trucks" showCompanies={false} />
      <Glass sx={{ mb: 2 }}>
        <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
          <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Today</Typography>
          <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>What is waiting on you</Typography>
        </Box>
        <Box sx={{ px: 1, pb: 1.25, display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
          {today.map((x) => <SignalButton key={x.key} label={x.label} value={x.value} severity={x.value ? x.severity : 'healthy'} onClick={() => nav(x.to)} />)}
        </Box>
      </Glass>
    </Deck>
  );
}
