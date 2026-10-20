import { useEffect, useState } from 'react';
import { Box, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import CrisisAlertRoundedIcon from '@mui/icons-material/CrisisAlertRounded';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Deck, DeckShimmer, Eyebrow, Glass, Hero, MixBar, Ring, SignalButton, Stat, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const AREA_TONE = { SAFETY: 'error', HEALTH: 'warning', ENVIRONMENT: 'success', QUALITY: 'info', SECURITY: 'secondary', FLEET: 'primary' };
const SEV_TONE = { CRITICAL: 'error', SERIOUS: 'warning', MODERATE: 'info', MINOR: 'success' };

function Caption({ children }) {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }} noWrap>{children}</Typography>;
}

/** Home for SHEQ Managers and Officers, in the executive deck style. */
export default function SheqHomeDashboard() {
  const d = useDeck();
  const nav = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = async (fresh = false) => {
    setRefreshing(true);
    try { const r = await api.get('/sheq/dashboard', { params: fresh ? { fresh: 1 } : undefined, _silent: true }); setData(r.data.data || {}); }
    catch { setData((x) => x || {}); }
    finally { setRefreshing(false); }
  };
  useEffect(() => { load(); }, []);

  if (!data) return <Deck label="SHEQ"><DeckShimmer /></Deck>;
  const k = data.kpis || {};
  const attention = [
    { key: 'unassigned', label: 'Cases without an owner', value: k.unassigned || 0, severity: 'warning', to: '/sheq/desk' },
    { key: 'sla', label: 'Past the resolve time', value: k.slaOverdue || 0, severity: 'critical', to: '/sheq/desk' },
    { key: 'critical', label: 'Critical cases open', value: k.critical || 0, severity: 'critical', to: '/sheq/desk' },
    { key: 'workshop', label: 'Repaired trucks to test', value: k.workshopAwaitingSheq || 0, severity: 'approval', to: '/sheq/workshop-releases' },
    { key: 'holds', label: 'Trucks on SHEQ hold', value: k.trucksOnHold || 0, severity: 'warning', to: '/sheq/desk' },
    { key: 'capa', label: 'Overdue corrective actions', value: k.correctiveOverdue || 0, severity: 'warning', to: '/sheq/actions' },
    { key: 'trips', label: 'High-risk trips', value: k.highRiskTrips || 0, severity: 'warning', to: '/sheq/fleet-safety' },
    { key: 'patrol', label: 'Road patrol alerts', value: k.criticalRoadPatrol || 0, severity: 'warning', to: '/sheq/fleet-safety' },
    { key: 'inspections', label: 'Inspections due', value: k.inspectionsDue || 0, severity: 'info', to: '/sheq/inspections' },
    { key: 'ppe', label: 'PPE low on stock', value: k.ppeLowStock || 0, severity: 'info', to: '/sheq/assurance' },
    { key: 'training', label: 'Expired training', value: k.trainingExpired || 0, severity: 'info', to: '/sheq/assurance' },
    { key: 'equipment', label: 'Emergency equipment to check', value: k.emergencyEquipmentAttention || 0, severity: 'info', to: '/sheq/assurance' },
  ].sort((a, b) => (b.value > 0) - (a.value > 0));
  const open = attention.filter((a) => a.value > 0).length;
  const calm = !open;
  const areas = (data.byArea || []).filter((a) => a.count > 0).map((a) => ({ key: a.area, label: pretty(a.area), value: a.count, color: d.tone(AREA_TONE[a.area] || 'info') }));
  const months = data.trend || [];
  const maxMonth = Math.max(1, ...months.map((m) => m.incidents || 0));
  const closure = k.closureRate == null ? null : Math.round(Number(k.closureRate));

  const links = [['My desk', '/sheq/desk'], ['Cases', '/sheq/issues?scope=team&areas=SAFETY,HEALTH,ENVIRONMENT,QUALITY,SECURITY'], ['Workshop releases', '/sheq/workshop-releases'], ['Inspections', '/sheq/inspections'], ['CAPA', '/sheq/actions'], ['Reports', '/sheq/reports']]
    .map(([label, to]) => ({ label, onClick: () => nav(to) }));

  return (
    <Deck label="SHEQ">
      <Hero
        kicker="SHEQ"
        title={user?.firstName ? `${greeting()}, ${user.firstName}` : 'SHEQ command'}
        lede={calm ? 'No open SHEQ work is waiting on you.' : `${k.open || 0} open cases · ${k.critical || 0} critical · ${k.trucksOnHold || 0} trucks on SHEQ hold.`}
        status={<StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={refreshing}
        onRefresh={() => load(true)}
        refreshLabel="Refresh SHEQ dashboard"
        links={links}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Stat delay={0} icon={ReportProblemRoundedIcon} tone="info" label="Open cases" value={k.open || 0} onClick={() => nav('/sheq/desk')} detail={<Caption>{k.unassigned || 0} waiting for an owner</Caption>} />
        <Stat delay={40} icon={CrisisAlertRoundedIcon} tone={k.critical ? 'error' : 'success'} label="Critical open" value={k.critical || 0} onClick={() => nav('/sheq/desk')} detail={<Caption>{k.injuries || 0} injuries reported in total</Caption>} />
        <Stat delay={80} icon={AccessTimeRoundedIcon} tone={k.slaOverdue ? 'warning' : 'success'} label="SLA overdue" value={k.slaOverdue || 0} onClick={() => nav('/sheq/desk')} detail={<Caption>Past the resolve time</Caption>} />
        <Stat delay={120} icon={PanToolRoundedIcon} tone={k.trucksOnHold ? 'warning' : 'success'} label="Trucks on hold" value={k.trucksOnHold || 0} onClick={() => nav('/sheq/workshop-releases')} detail={<Caption>{k.workshopAwaitingSheq || 0} repaired, waiting for your test</Caption>} />
      </Box>

      <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
          <Ring value={closure} pending={closure == null} caption="CAPA closed" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Eyebrow>Safety picture</Eyebrow>
            <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>{calm ? 'Under control' : `${open} areas need you`}</Typography>
            <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 560 }}>
              {k.correctiveOpen || 0} corrective actions open, {k.investigationsOpen || 0} investigations running.
            </Typography>
            <MixBar parts={areas} empty="No cases recorded yet" />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 240 } }}>
            {[['Near misses', k.nearMiss || 0], ['Injuries', k.injuries || 0], ['Environment', k.environmentalOpen || 0], ['Quality NCR', k.qualityNcrOpen || 0]].map(([label, value]) => (
              <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
                <Typography sx={{ mt: 0.35, fontSize: d.fs(20), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      </Glass>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' }, gap: 1.75, alignItems: 'start' }}>
        <Stack spacing={1.75}>
          {!!months.length && (
            <Glass sx={{ p: 2.25 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Incidents by month</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.5 }}>Last 6 months · near misses in amber</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))`, gap: 1, alignItems: 'end', height: 140 }}>
                {months.map((m) => (
                  <Stack key={m.month} alignItems="center" justifyContent="flex-end" sx={{ height: '100%' }}>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, mb: 0.5 }}>{m.incidents || 0}</Typography>
                    <Box sx={{ width: '60%', height: `${Math.max(4, ((m.incidents || 0) / maxMonth) * 90)}px`, borderRadius: '8px 8px 4px 4px', overflow: 'hidden', display: 'flex', flexDirection: 'column-reverse', bgcolor: alpha(d.navy, 0.55) }}>
                      <Box sx={{ height: `${m.incidents ? ((m.nearMisses || 0) / m.incidents) * 100 : 0}%`, bgcolor: d.tone('warning') }} />
                    </Box>
                    <Typography sx={{ mt: 0.6, fontSize: d.fs(11), color: 'text.secondary' }}>{m.month}</Typography>
                  </Stack>
                ))}
              </Box>
            </Glass>
          )}

          <Glass>
            <Box sx={{ px: 2.25, pt: 2, pb: 1 }}>
              <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Latest cases</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Newest first</Typography>
            </Box>
            <Box sx={{ px: 1, pb: 1.25 }}>
              {(data.recent || []).map((r) => {
                const tone = d.tone(SEV_TONE[r.severity] || 'info');
                return (
                  <ButtonBase key={r.id} onClick={() => nav(`/sheq/cases/${r.id}`)} sx={{ ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.15, py: 1, borderRadius: '14px', textAlign: 'left', '&:hover': { bgcolor: d.subtle } }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: tone, flexShrink: 0 }} />
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography sx={{ fontSize: d.fs(13.5), fontWeight: 700 }} noWrap>{r.reportNumber} · {r.categoryLabel || pretty(r.serviceArea)}</Typography>
                      <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{pretty(r.status)} · {new Date(r.createdAt).toLocaleDateString('en-GB')}</Typography>
                    </Box>
                    <Box sx={{ px: 1, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: d.fs(11.5), fontWeight: 700, color: tone, bgcolor: alpha(tone, 0.1) }}>{pretty(r.severity)}</Box>
                  </ButtonBase>
                );
              })}
              {!(data.recent || []).length && <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No cases yet</Typography>}
            </Box>
          </Glass>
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
          <ButtonBase onClick={() => nav('/sheq/workshop-releases')} sx={{ ...d.focus, ...d.card, p: 2, textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>Workshop releases</Typography>
              <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{k.workshopAwaitingSheq ? `${k.workshopAwaitingSheq} repaired trucks to test` : 'Test repaired trucks and release them'}</Typography>
            </Box>
            <ArrowOutwardRoundedIcon sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        </Stack>
      </Box>
    </Deck>
  );
}
