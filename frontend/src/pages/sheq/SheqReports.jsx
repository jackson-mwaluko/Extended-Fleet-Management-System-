import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Stack, TextField, Typography, alpha } from '@mui/material';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import GridOnIcon from '@mui/icons-material/GridOnOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import ReportRoundedIcon from '@mui/icons-material/ReportRounded';
import PersonOffRoundedIcon from '@mui/icons-material/PersonOffRounded';
import ParkRoundedIcon from '@mui/icons-material/ParkRounded';
import RuleRoundedIcon from '@mui/icons-material/RuleRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import AlarmRoundedIcon from '@mui/icons-material/AlarmRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import FireExtinguisherRoundedIcon from '@mui/icons-material/FireExtinguisherRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import EngineeringRoundedIcon from '@mui/icons-material/EngineeringRounded';
import SchoolRoundedIcon from '@mui/icons-material/SchoolRounded';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { DeckShimmer, Eyebrow, Glass, MixBar, Ring, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell, useSheqCharts } from './_ui.jsx';
import { AREA_COLORS, BarList, ChartTip, Kpi, Panel, SEV_COLOR, SectionLabel } from './sheqDeck.jsx';

const n = (v) => Number(v || 0);
const localDateInput = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const monthStart = () => { const now = new Date(); return localDateInput(new Date(now.getFullYear(), now.getMonth(), 1)); };
const today = () => localDateInput(new Date());

const saveBlob = (blob, name) => {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(u);
};

function ExportCard({ title, blurb, icon: Icon, kind, onExport, exporting, delay }) {
  const d = useDeck();
  const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 700, px: 1.6 };
  return (
    <Glass delay={delay} sx={{ p: 2.25, transition: 'transform .2s ease, box-shadow .2s ease', '&:hover': { transform: 'translateY(-3px)', boxShadow: d.t.fleetops?.shadow?.medium } }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ width: 46, height: 46, borderRadius: '15px', display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0,
          background: `linear-gradient(135deg, ${d.navy}, ${alpha(d.navy, 0.6)})`, boxShadow: `0 10px 22px -10px ${alpha(d.navy, 0.8)}` }}>
          <Icon />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: d.fs(14.5), fontWeight: 700 }}>{title}</Typography>
          <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{blurb}</Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={0.9} sx={{ mt: 2, flexWrap: 'wrap', rowGap: 0.9 }}>
        <Button size="small" variant="contained" disableElevation disabled={exporting === `${kind}-pdf`} startIcon={<PictureAsPdfIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'pdf')} sx={pill}>PDF</Button>
        <Button size="small" variant="outlined" disabled={exporting === `${kind}-docx`} startIcon={<DescriptionIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'docx')} sx={pill}>Word</Button>
        <Button size="small" variant="outlined" disabled={exporting === `${kind}-xlsx`} startIcon={<GridOnIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'xlsx')} sx={pill}>Excel</Button>
      </Stack>
    </Glass>
  );
}

export default function SheqReports() {
  const d = useDeck();
  const { toast } = useToast();
  const charts = useSheqCharts();
  const [data, setData] = useState({});
  const [controls, setControls] = useState({});
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState('');
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(today);

  const load = useCallback(() => Promise.all([
    api.get('/sheq/management-summary').then((r) => r.data.data || {}).catch(() => ({})),
    api.get('/sheq/control-summary').then((r) => r.data.data || {}).catch(() => ({})),
    api.get('/sheq/dashboard').then((r) => r.data.data || null).catch(() => null),
  ]).then(([mgmt, ctrl, dash]) => { setData(mgmt); setControls(ctrl); setDashboard(dash); }), []);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);
  const refresh = () => { setRefreshing(true); load().finally(() => setRefreshing(false)); };

  const download = async (kind, ext) => {
    if (dateFrom && dateTo && dateFrom > dateTo) {
      toast.error('The start date must be on or before the end date');
      return;
    }
    setExporting(`${kind}-${ext}`);
    try {
      const endpoint = kind === 'board' ? `/sheq/board-report.${ext}` : `/sheq/management-report.${ext}`;
      const params = new URLSearchParams();
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      const r = await api.get(`${endpoint}?${params.toString()}`, { responseType: 'blob', _silent: true });
      saveBlob(r.data, kind === 'board' ? `SHEQ_Board_BRM_Report.${ext}` : `SHEQ_Management_Report.${ext}`);
      toast.success(`Report exported (${ext.toUpperCase()})`);
    } catch {
      toast.error('Could not export report');
    } finally {
      setExporting('');
    }
  };

  const reminders = async () => {
    try {
      const r = await api.post('/sheq/reminders/run', {}, { _silent: true });
      toast.success(`${r.data.data?.remindersSent || 0} reminder notifications queued`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not run reminders'); }
  };

  const k = dashboard?.kpis || {};
  const tone = (v, bad = 'error') => (n(v) ? bad : 'success');

  const lagging = [
    { icon: ReportRoundedIcon, label: 'Cases this month', value: n(data.incidentsMonth), tone: 'info', hint: `${n(k.nearMiss)} near misses overall` },
    { icon: PersonOffRoundedIcon, label: 'Lost-time cases', value: n(data.lostTimeMonth), tone: tone(data.lostTimeMonth), hint: n(data.lostTimeMonth) ? 'Investigate and report' : 'None this month' },
    { icon: ParkRoundedIcon, label: 'Open environment', value: n(data.envOpen), tone: tone(data.envOpen, 'warning'), hint: 'Spills, waste, emissions' },
    { icon: RuleRoundedIcon, label: 'Open quality NCR', value: n(data.qualityOpen), tone: tone(data.qualityOpen, 'warning'), hint: 'Non-conformances' },
    { icon: TaskAltRoundedIcon, label: 'Open CAPA', value: n(data.capaOpen), tone: 'info', hint: 'Corrective actions in progress' },
    { icon: AlarmRoundedIcon, label: 'Overdue CAPA', value: n(data.capaOverdue), tone: tone(data.capaOverdue), hint: n(data.capaOverdue) ? 'Past their due date' : 'All on time' },
    { icon: Inventory2RoundedIcon, label: 'PPE low stock', value: n(data.ppeLow), tone: tone(data.ppeLow, 'warning'), hint: 'Items to reorder' },
    { icon: FireExtinguisherRoundedIcon, label: 'Emergency equipment due', value: n(data.emergencyDue), tone: tone(data.emergencyDue), hint: 'Inspections due' },
  ];
  const leading = [
    { icon: VisibilityRoundedIcon, label: 'Observations', value: n(controls.observations), tone: 'info', hint: 'Logged this period' },
    { icon: WarningAmberRoundedIcon, label: 'Unsafe still open', value: n(controls.unsafeObservationsOpen), tone: tone(controls.unsafeObservationsOpen, 'warning'), hint: 'Unsafe acts / conditions' },
    { icon: AssignmentTurnedInRoundedIcon, label: 'Active permits', value: n(controls.activePermits), tone: 'info', hint: 'Permit to work' },
    { icon: EngineeringRoundedIcon, label: 'High-risk JSA', value: n(controls.highRiskJsa), tone: tone(controls.highRiskJsa, 'warning'), hint: 'Job safety analyses' },
    { icon: SchoolRoundedIcon, label: 'Coaching overdue', value: n(controls.coachingOverdue), tone: tone(controls.coachingOverdue), hint: 'Driver coaching' },
    { icon: GavelRoundedIcon, label: 'Governance overdue', value: n(controls.meetingActionsOverdue), tone: tone(controls.meetingActionsOverdue), hint: 'Meeting actions' },
  ];

  const trend = dashboard?.trend || [];
  const severity = useMemo(() => (dashboard?.bySeverity || []).filter((x) => x.count > 0)
    .map((x) => ({ name: pretty(x.severity), value: x.count, fill: SEV_COLOR[x.severity] || '#94a3b8', key: x.severity })), [dashboard]);
  const sevTotal = severity.reduce((s, x) => s + x.value, 0);
  const areas = (dashboard?.byArea || []).map((x, i) => ({ name: pretty(x.area), value: x.count, color: AREA_COLORS[i % AREA_COLORS.length] }));
  const assurance = [
    { name: 'Training expired', value: n(data.trainingExpired), color: d.tone('error') },
    { name: 'Training expiring ≤ 45 days', value: n(data.trainingExpiring), color: d.tone('warning') },
    { name: 'PPE to reorder', value: n(data.ppeLow), color: d.tone('warning') },
    { name: 'Emergency equipment due', value: n(data.emergencyDue), color: d.tone('error') },
  ];

  const closureRate = k.closureRate;
  const redFlags = n(data.lostTimeMonth) + n(data.capaOverdue) + n(data.emergencyDue) + n(controls.coachingOverdue) + n(controls.meetingActionsOverdue);
  const generatedLabel = data.generatedAt ? new Date(data.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null;

  if (loading) return <SheqShell title="SHEQ Reports"><DeckShimmer /></SheqShell>;

  return (
    <SheqShell
      title="SHEQ Reports"
      subtitle={`Safety, health, environment and quality at a glance${generatedLabel ? ` · snapshot ${generatedLabel}` : ''}`}
      status={<StatusPill label={redFlags ? `${redFlags} need action` : 'All clear'} tone={redFlags ? 'warning' : 'success'} pulse={!!redFlags} />}
      refreshing={refreshing}
      onRefresh={refresh}
      refreshLabel="Refresh SHEQ reports"
      action={(
        <Button variant="outlined" size="small" startIcon={<NotificationsActiveIcon />} onClick={reminders} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>
          Run reminders
        </Button>
      )}
    >
      {/* Spotlight */}
      <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
          <Ring value={closureRate == null ? null : n(closureRate)} pending={closureRate == null} caption="no CAPA" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Eyebrow>Safety pulse · this month</Eyebrow>
            <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>
              {n(data.lostTimeMonth) ? `${data.lostTimeMonth} lost-time case${n(data.lostTimeMonth) === 1 ? '' : 's'} this month` : 'No lost-time cases this month'}
            </Typography>
            <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 600 }}>
              {n(data.incidentsMonth)} case{n(data.incidentsMonth) === 1 ? '' : 's'} reported · {closureRate == null ? 'no corrective actions raised yet' : `${closureRate}% of corrective actions closed`}{n(data.capaOverdue) ? ` · ${data.capaOverdue} overdue` : ''}.
            </Typography>
            <MixBar parts={severity.map((s) => ({ key: s.key, label: s.name, value: s.value, color: s.fill }))} empty="No cases recorded yet" />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 250 } }}>
            {[['Near misses', n(k.nearMiss)], ['Investigations', n(k.investigationsOpen)], ['Open CAPA', n(data.capaOpen)], ['Observations', n(controls.observations)]].map(([label, value]) => (
              <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{label}</Typography>
                <Typography sx={{ mt: 0.35, fontSize: d.fs(19), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      </Glass>

      <SectionLabel>Lagging indicators · what already happened</SectionLabel>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        {lagging.map((c, i) => <Kpi key={c.label} {...c} delay={i * 45} />)}
      </Box>

      <SectionLabel>Leading controls · what prevents the next one</SectionLabel>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(6, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        {leading.map((c, i) => <Kpi key={c.label} {...c} delay={200 + i * 45} />)}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 1.75, mb: 1.75 }}>
        <Panel title="Case trend" subtitle="Cases and near misses · last 6 months" delay={120}
          action={<StatusPill label={`${n(k.nearMiss)} near misses`} tone="warning" />}>
          <Box sx={{ height: 260 }}>
            {trend.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                  <defs>
                    <linearGradient id="sheqCases" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={charts.primary} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={charts.primary} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="sheqNear" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={charts.warning} stopOpacity={0.3} />
                      <stop offset="100%" stopColor={charts.warning} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 6" stroke={charts.gridStroke} vertical={false} />
                  <XAxis dataKey="month" tick={charts.tick} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                  <Tooltip content={<ChartTip />} cursor={{ stroke: alpha(charts.primary, 0.25), strokeWidth: 2 }} />
                  <Area type="monotone" dataKey="incidents" name="Cases" stroke={charts.primary} strokeWidth={2.75} fill="url(#sheqCases)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1100} />
                  <Area type="monotone" dataKey="nearMisses" name="Near misses" stroke={charts.warning} strokeWidth={2.75} fill="url(#sheqNear)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1300} />
                </AreaChart>
              </ResponsiveContainer>
            ) : <Typography sx={{ py: 10, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No cases in the last 6 months</Typography>}
          </Box>
        </Panel>

        <Panel title="Severity" subtitle="All recorded cases" delay={160}>
          <Box sx={{ position: 'relative', height: 190 }}>
            {sevTotal ? (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={severity} dataKey="value" nameKey="name" innerRadius={58} outerRadius={84} paddingAngle={3} cornerRadius={8} stroke="none" animationDuration={1000}>
                      {severity.map((s) => <Cell key={s.key} fill={s.fill} />)}
                    </Pie>
                    <Tooltip content={<ChartTip />} />
                  </PieChart>
                </ResponsiveContainer>
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                  <Box sx={{ textAlign: 'center' }}>
                    <Typography sx={{ fontSize: d.fs(26), fontWeight: 750, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{sevTotal}</Typography>
                    <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }}>cases</Typography>
                  </Box>
                </Box>
              </>
            ) : <Typography sx={{ py: 8, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No cases recorded</Typography>}
          </Box>
          <Stack spacing={0.6} sx={{ mt: 1 }}>
            {severity.map((s) => (
              <Stack key={s.key} direction="row" alignItems="center" spacing={1} sx={{ px: 1, py: 0.6, borderRadius: '10px', bgcolor: d.subtle }}>
                <Box sx={{ width: 9, height: 9, borderRadius: '3px', bgcolor: s.fill }} />
                <Typography sx={{ flex: 1, fontSize: d.fs(12.5) }}>{s.name}</Typography>
                <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700 }}>{s.value}</Typography>
                <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', width: 38, textAlign: 'right' }}>{Math.round((s.value / sevTotal) * 100)}%</Typography>
              </Stack>
            ))}
          </Stack>
        </Panel>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
        <Panel title="Cases by area" subtitle="Safety, health, environment, quality" delay={200}>
          <BarList rows={areas} emptyText="No cases by area yet" />
        </Panel>
        <Panel title="Assurance alerts" subtitle="Training, PPE and emergency readiness" delay={240}>
          <BarList rows={assurance} emptyText="Training, PPE and equipment are all in date" />
        </Panel>
        <Panel title="Corrective actions" subtitle="CAPA follow-through" delay={280}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1.75 }}>
            <Ring value={closureRate == null ? null : n(closureRate)} pending={closureRate == null} size={84} caption="no CAPA" />
            <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary' }}>
              {closureRate == null ? 'No corrective actions raised yet.' : `${closureRate}% of corrective actions are closed.`}
            </Typography>
          </Stack>
          <BarList rows={[
            { name: 'Open CAPA', value: n(data.capaOpen), color: d.navy },
            { name: 'Overdue CAPA', value: n(data.capaOverdue), color: d.tone('error') },
            { name: 'Open investigations', value: n(k.investigationsOpen), color: d.tone('warning') },
          ]} emptyText="Nothing open" />
        </Panel>
      </Box>

      <SectionLabel>Export branded reports</SectionLabel>
      <Glass delay={280} sx={{ p: 2, mb: 1.75 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Typography sx={{ flex: 1, fontSize: d.fs(13), fontWeight: 700 }}>Report period</Typography>
          <TextField size="small" type="date" label="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 180 }} />
          <TextField size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 180 }} />
          <Button size="small" onClick={() => { setDateFrom(''); setDateTo(''); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear dates</Button>
        </Stack>
        <Typography sx={{ mt: 1, fontSize: d.fs(11.5), color: 'text.secondary' }}>
          Event counts use this period. Open actions, training status, PPE and equipment show their current state at export time.
        </Typography>
      </Glass>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 1.75 }}>
        <ExportCard title="Management performance report" blurb="Monthly KPIs, cases, CAPA and controls" icon={SummarizeIcon} kind="management" onExport={download} exporting={exporting} delay={300} />
        <ExportCard title="Board / BRM monthly report" blurb="Board-level summary with trends" icon={AssessmentIcon} kind="board" onExport={download} exporting={exporting} delay={340} />
      </Box>
      <Typography sx={{ mt: 1.25, px: 0.5, fontSize: d.fs(11.5), color: 'text.secondary' }}>
        Exports use company branding (logo, colours, address). PDF for distribution, Word for editing, Excel for analysis.
      </Typography>
    </SheqShell>
  );
}
