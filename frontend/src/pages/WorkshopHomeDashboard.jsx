import { useEffect, useState } from 'react';
import { Box, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import HandymanRoundedIcon from '@mui/icons-material/HandymanRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Deck, DeckShimmer, Eyebrow, Glass, Hero, MixBar, Ring, SignalButton, Stat, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const money = (v) => `TZS ${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const STAGES = [
  { key: 'NEW', label: 'Reported', statuses: ['REPORTED', 'REVIEWED', 'ASSIGNED'], tone: 'info' },
  { key: 'DIAG', label: 'Diagnosis', statuses: ['DIAGNOSIS', 'AWAITING_APPROVAL'], tone: 'primary' },
  { key: 'PARTS', label: 'Waiting for parts', statuses: ['WAITING_FOR_PARTS'], tone: 'warning' },
  { key: 'REPAIR', label: 'Under repair', statuses: ['UNDER_REPAIR'], tone: 'secondary' },
  { key: 'SHEQ', label: 'Waiting for SHEQ test', statuses: ['COMPLETED', 'TESTING'], tone: 'success' },
];
const stageOf = (status) => STAGES.find((s) => s.statuses.includes(status)) || STAGES[0];

function Caption({ children }) {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }} noWrap>{children}</Typography>;
}

/** Home for Workshop Managers, in the executive deck style. */
export default function WorkshopHomeDashboard() {
  const d = useDeck();
  const nav = useNavigate();
  const { user } = useAuth();
  const [analytics, setAnalytics] = useState(null);
  const [queue, setQueue] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = async () => {
    setRefreshing(true);
    const [a, q] = await Promise.all([
      api.get('/workshop/analytics', { _silent: true }).then((r) => r.data.data).catch(() => ({})),
      api.get('/workshop/queue', { _silent: true }).then((r) => r.data.data).catch(() => ({ pending: [], jobs: [] })),
    ]);
    setAnalytics(a || {}); setQueue(q || { pending: [], jobs: [] }); setRefreshing(false);
  };
  useEffect(() => { load(); }, []);

  if (!analytics || !queue) return <Deck label="Workshop"><DeckShimmer /></Deck>;
  const k = analytics.kpis || {};
  const al = analytics.alerts || {};
  const mt = analytics.maintenance || {};
  const jobs = (queue.jobs || []).filter((j) => j.status !== 'RELEASED');
  const pending = queue.pending || [];
  const count = (key) => jobs.filter((j) => stageOf(j.status).key === key).length;
  const reworks = jobs.filter((j) => j.sheqReturnReason && !['COMPLETED', 'TESTING'].includes(j.status)).length;
  const onTime = mt.totalPlans ? Math.round(((mt.totalPlans - (mt.overdue || 0) - (mt.due || 0)) / mt.totalPlans) * 100) : null;

  const attention = [
    { key: 'grounded', label: 'Trucks grounded', value: al.grounded || 0, severity: 'critical', to: '/workshop/issues' },
    { key: 'rework', label: 'Sent back by SHEQ', value: reworks, severity: 'critical', to: '/workshop/issues' },
    { key: 'safety', label: 'Safety-critical jobs open', value: al.safetyCriticalOpen || 0, severity: 'warning', to: '/workshop/issues' },
    { key: 'referrals', label: 'Reports waiting for a job card', value: pending.length, severity: 'warning', to: '/workshop/issues' },
    { key: 'parts', label: 'Waiting for parts', value: al.waitingParts || 0, severity: 'info', to: '/workshop/issues' },
    { key: 'overdue', label: 'Service plans overdue', value: mt.overdue || 0, severity: 'warning', to: '/workshop/maintenance-plans' },
    { key: 'due', label: 'Service plans due', value: (mt.due || 0) + (mt.dueSoon || 0), severity: 'info', to: '/workshop/maintenance-plans' },
  ].sort((a, b) => (b.value > 0) - (a.value > 0));
  const open = attention.filter((a) => a.value > 0).length;
  const calm = !open && !jobs.length;
  const mix = STAGES.map((s) => ({ key: s.key, label: s.label, value: count(s.key), color: d.tone(s.tone) }));
  const trend = analytics.monthTrend || [];
  const maxTrend = Math.max(1, ...trend.map((m) => m.jobs || 0));
  const links = [['Issue queue', '/workshop/issues'], ['Maintenance plans', '/workshop/maintenance-plans'], ['Workshop assets', '/workshop/assets'], ['Analytics', '/workshop/analytics']]
    .map(([label, to]) => ({ label, onClick: () => nav(to) }));

  return (
    <Deck label="Workshop">
      <Hero
        kicker="Workshop"
        title={user?.firstName ? `${greeting()}, ${user.firstName}` : 'Workshop command'}
        lede={calm ? 'No trucks in the workshop right now.' : `${jobs.length} open job cards · ${count('SHEQ')} waiting for SHEQ test · ${pending.length} new reports.`}
        status={<StatusPill label={open ? 'Needs a look' : 'All clear'} tone={open ? 'warning' : 'success'} pulse={!!open} />}
        refreshing={refreshing}
        onRefresh={load}
        refreshLabel="Refresh workshop dashboard"
        links={links}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Stat delay={0} icon={BuildRoundedIcon} tone="info" label="Open job cards" value={jobs.length} onClick={() => nav('/workshop/issues')} detail={<Caption>{pending.length} new reports to open</Caption>} />
        <Stat delay={40} icon={HandymanRoundedIcon} tone="info" label="Under repair" value={count('REPAIR') + count('DIAG')} onClick={() => nav('/workshop/issues')} detail={<Caption>{count('DIAG')} in diagnosis</Caption>} />
        <Stat delay={80} icon={Inventory2RoundedIcon} tone={count('PARTS') ? 'warning' : 'success'} label="Waiting for parts" value={count('PARTS')} onClick={() => nav('/workshop/issues')} detail={<Caption>Repairs paused for parts</Caption>} />
        <Stat delay={120} icon={HealthAndSafetyRoundedIcon} tone={reworks ? 'error' : 'success'} label="Waiting for SHEQ" value={count('SHEQ')} onClick={() => nav('/workshop/issues')} detail={<Caption>{reworks ? `${reworks} sent back to fix` : 'None sent back'}</Caption>} />
      </Box>

      <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
          <Ring value={onTime} pending={onTime == null} caption="service on time" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Eyebrow>Workshop flow</Eyebrow>
            <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>{jobs.length ? `${jobs.length} trucks in the workshop` : 'Workshop is clear'}</Typography>
            <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 560 }}>
              {al.grounded ? `${al.grounded} grounded and off the road.` : 'No truck is grounded.'} Average repair time {k.mttrHours != null ? `${Number(k.mttrHours).toFixed(1)} h` : '—'}.
            </Typography>
            <MixBar parts={mix} empty="No open job cards" />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 240 } }}>
            {[['Cost this month', money(k.costThisMonth)], ['Released', k.releasedJobs || 0], ['Grounded', al.grounded || 0], ['Service plans', mt.totalPlans || 0]].map(([label, value]) => (
              <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
                <Typography sx={{ mt: 0.35, fontSize: d.fs(17), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      </Glass>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' }, gap: 1.75, alignItems: 'start' }}>
        <Stack spacing={1.75}>
          <Glass>
            <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Job cards in progress</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Oldest first</Typography>
            </Box>
            <Box sx={{ px: 1, pb: 1.25 }}>
              {[...jobs].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).slice(0, 10).map((j) => {
                const stage = stageOf(j.status);
                const tone = d.tone(stage.tone);
                const days = Math.max(0, Math.round((Date.now() - new Date(j.createdAt)) / 86400000));
                return (
                  <ButtonBase key={j.id} onClick={() => nav(`/workshop/issues?job=${j.id}`)} sx={{ ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.15, py: 1, borderRadius: '14px', textAlign: 'left', '&:hover': { bgcolor: d.subtle } }}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }} noWrap>{j.vehicle?.registrationNumber || 'Truck'} · {j.jobNumber}</Typography>
                      <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }} noWrap>{j.defect || j.description || 'No defect recorded'} · {days}d in workshop{j.reworkCount ? ` · rework ${j.reworkCount}` : ''}</Typography>
                    </Box>
                    <Box sx={{ px: 1, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: d.fs(11.5), fontWeight: 700, color: tone, bgcolor: alpha(tone, 0.1), whiteSpace: 'nowrap' }}>{stage.label}</Box>
                  </ButtonBase>
                );
              })}
              {!jobs.length && <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No open job cards</Typography>}
            </Box>
          </Glass>

          {!!trend.length && (
            <Glass sx={{ p: 2.25 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Jobs per month</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.5 }}>With the repair cost of each month</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${trend.length}, minmax(0, 1fr))`, gap: 1, alignItems: 'end', height: 150 }}>
                {trend.map((m) => (
                  <Stack key={m.month} alignItems="center" justifyContent="flex-end" sx={{ height: '100%' }}>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, mb: 0.5 }}>{m.jobs || 0}</Typography>
                    <Box sx={{ width: '60%', height: `${Math.max(4, ((m.jobs || 0) / maxTrend) * 90)}px`, borderRadius: '8px 8px 4px 4px', bgcolor: alpha(d.navy, 0.6) }} />
                    <Typography sx={{ mt: 0.6, fontSize: d.fs(11), color: 'text.secondary' }}>{m.month}</Typography>
                  </Stack>
                ))}
              </Box>
            </Glass>
          )}
        </Stack>

        <Stack spacing={1.75}>
          <Glass>
            <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Needs attention</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{open ? `${open} queues with work` : 'All queues are clear'}</Typography>
            </Box>
            <Box sx={{ px: 1, pb: 1.25 }}>
              {attention.map((a) => <SignalButton key={a.key} label={a.label} value={a.value} severity={a.value ? a.severity : 'healthy'} onClick={() => nav(a.to)} />)}
            </Box>
          </Glass>
          {!!(analytics.topVehiclesByCost || []).length && (
            <Glass>
              <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
                <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Costliest trucks</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>All-time workshop cost</Typography>
              </Box>
              <Box sx={{ px: 1, pb: 1.25 }}>
                {analytics.topVehiclesByCost.slice(0, 6).map((v) => (
                  <ButtonBase key={v.vehicleId} onClick={() => nav(`/fleet/vehicles/${v.vehicleId}`)} sx={{ ...d.focus, width: '100%', justifyContent: 'space-between', px: 1.15, py: 0.9, borderRadius: '14px', '&:hover': { bgcolor: d.subtle } }}>
                    <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 600 }}>{v.registrationNumber}</Typography>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{money(v.totalCost ?? v.cost)}</Typography>
                  </ButtonBase>
                ))}
              </Box>
            </Glass>
          )}
          <ButtonBase onClick={() => nav('/workshop/issues')} sx={{ ...d.focus, ...d.card, p: 2, textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>Workshop issue queue</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Open job cards and new reports</Typography>
            </Box>
            <ArrowOutwardRoundedIcon sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        </Stack>
      </Box>
    </Deck>
  );
}
