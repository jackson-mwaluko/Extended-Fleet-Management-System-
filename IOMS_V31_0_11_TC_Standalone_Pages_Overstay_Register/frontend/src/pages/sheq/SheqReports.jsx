import { useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Grid, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import GridOnIcon from '@mui/icons-material/GridOnOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { HealthGauge } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import {
  SheqShell, SheqMiniCard, SheqSectionLabel, SheqChartPanel, useSheqCharts, sheqActionBtnSx,
} from './_ui.jsx';

const SEV_COLOR = { MINOR: '#94a3b8', MODERATE: '#38bdf8', SERIOUS: '#f59e0b', CRITICAL: '#dc2626' };
const ALERT_COLOR = { ok: '#22c55e', warn: '#f59e0b', bad: '#dc2626' };

const saveBlob = (blob, name) => {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(u);
};

function ExportPanel({ title, icon: Icon, kind, onExport, exporting }) {
  return (
    <Box sx={{ p: 1.75, height: '100%', display: 'flex', flexDirection: 'column', border: '1px solid', borderColor: 'divider', borderRadius: 1.5, bgcolor: (t) => alpha(t.palette.text.primary, 0.015) }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
        {Icon && (
          <Box sx={{ width: 32, height: 32, borderRadius: 1, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}>
            <Icon sx={{ fontSize: 18 }} />
          </Box>
        )}
        <Typography variant="subtitle2" fontWeight={850} lineHeight={1.25}>{title}</Typography>
      </Stack>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 'auto' }}>
        <Button size="small" variant="contained" disableElevation disabled={exporting === `${kind}-pdf`} startIcon={<PictureAsPdfIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'pdf')} sx={sheqActionBtnSx}>PDF</Button>
        <Button size="small" variant="outlined" disabled={exporting === `${kind}-docx`} startIcon={<DescriptionIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'docx')} sx={sheqActionBtnSx}>Word</Button>
        <Button size="small" variant="outlined" disabled={exporting === `${kind}-xlsx`} startIcon={<GridOnIcon sx={{ fontSize: 16 }} />} onClick={() => onExport(kind, 'xlsx')} sx={sheqActionBtnSx}>Excel</Button>
      </Stack>
    </Box>
  );
}

export default function SheqReports() {
  const { toast } = useToast();
  const charts = useSheqCharts();
  const [data, setData] = useState({});
  const [controls, setControls] = useState({});
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');

  useEffect(() => {
    Promise.all([
      api.get('/sheq/management-summary').then((r) => r.data.data || {}).catch(() => ({})),
      api.get('/sheq/control-summary').then((r) => r.data.data || {}).catch(() => ({})),
      api.get('/sheq/dashboard').then((r) => r.data.data || null).catch(() => null),
    ]).then(([mgmt, ctrl, dash]) => {
      setData(mgmt);
      setControls(ctrl);
      setDashboard(dash);
    }).finally(() => setLoading(false));
  }, []);

  const download = async (kind, ext) => {
    const key = `${kind}-${ext}`;
    setExporting(key);
    try {
      const endpoint = kind === 'board' ? `/sheq/board-report.${ext}` : `/sheq/management-report.${ext}`;
      const r = await api.get(endpoint, { responseType: 'blob', _silent: true });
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

  const laggingCards = useMemo(() => [
    { label: 'Cases This Month', value: data.incidentsMonth || 0, color: 'primary' },
    { label: 'Lost-time Cases', value: data.lostTimeMonth || 0, color: data.lostTimeMonth ? 'error' : 'success', alert: !!data.lostTimeMonth },
    { label: 'Open Environment', value: data.envOpen || 0, color: data.envOpen ? 'warning' : 'success' },
    { label: 'Open Quality NCR', value: data.qualityOpen || 0, color: data.qualityOpen ? 'warning' : 'secondary' },
    { label: 'Open CAPA', value: data.capaOpen || 0, color: 'secondary' },
    { label: 'Overdue CAPA', value: data.capaOverdue || 0, color: data.capaOverdue ? 'error' : 'success', alert: !!data.capaOverdue },
    { label: 'PPE Low Stock', value: data.ppeLow || 0, color: data.ppeLow ? 'warning' : 'success' },
    { label: 'Emergency Equipment', value: data.emergencyDue || 0, color: data.emergencyDue ? 'error' : 'success', alert: !!data.emergencyDue },
  ], [data]);

  const leadingCards = useMemo(() => [
    { label: 'Observations', value: controls.observations || 0, color: 'info' },
    { label: 'Unsafe Open', value: controls.unsafeObservationsOpen || 0, color: controls.unsafeObservationsOpen ? 'warning' : 'success', alert: !!controls.unsafeObservationsOpen },
    { label: 'Active PTW', value: controls.activePermits || 0, color: 'success' },
    { label: 'High-risk JSA', value: controls.highRiskJsa || 0, color: controls.highRiskJsa ? 'warning' : 'success' },
    { label: 'Coaching Overdue', value: controls.coachingOverdue || 0, color: controls.coachingOverdue ? 'error' : 'primary', alert: !!controls.coachingOverdue },
    { label: 'Gov. Actions Overdue', value: controls.meetingActionsOverdue || 0, color: controls.meetingActionsOverdue ? 'error' : 'primary', alert: !!controls.meetingActionsOverdue },
  ], [controls]);

  const laggingChart = useMemo(() => [
    { name: 'Cases', value: data.incidentsMonth || 0 },
    { name: 'Lost-time', value: data.lostTimeMonth || 0 },
    { name: 'Environment', value: data.envOpen || 0 },
    { name: 'Quality NCR', value: data.qualityOpen || 0 },
    { name: 'CAPA open', value: data.capaOpen || 0 },
    { name: 'CAPA overdue', value: data.capaOverdue || 0 },
  ], [data]);

  const leadingChart = useMemo(() => [
    { name: 'Observations', value: controls.observations || 0 },
    { name: 'Unsafe open', value: controls.unsafeObservationsOpen || 0 },
    { name: 'Active PTW', value: controls.activePermits || 0 },
    { name: 'High-risk JSA', value: controls.highRiskJsa || 0 },
    { name: 'Coaching overdue', value: controls.coachingOverdue || 0 },
    { name: 'Gov. overdue', value: controls.meetingActionsOverdue || 0 },
  ], [controls]);

  const assuranceChart = useMemo(() => [
    { name: 'Training expired', value: data.trainingExpired || 0, tone: (data.trainingExpired || 0) > 0 ? 'bad' : 'ok' },
    { name: 'Training ≤45d', value: data.trainingExpiring || 0, tone: (data.trainingExpiring || 0) > 0 ? 'warn' : 'ok' },
    { name: 'PPE reorder', value: data.ppeLow || 0, tone: (data.ppeLow || 0) > 0 ? 'warn' : 'ok' },
    { name: 'Emergency equip.', value: data.emergencyDue || 0, tone: (data.emergencyDue || 0) > 0 ? 'bad' : 'ok' },
  ], [data]);

  const closureRate = dashboard?.kpis?.closureRate;
  const generatedLabel = data.generatedAt
    ? new Date(data.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : null;

  if (loading) {
    return (
      <SheqShell icon={SummarizeIcon} title="SHEQ Reports">
        <Grid container spacing={1.25}>{Array.from({ length: 8 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={72} sx={{ borderRadius: 2 }} /></Grid>)}</Grid>
        <Skeleton variant="rounded" height={280} sx={{ mt: 2, borderRadius: 2 }} />
      </SheqShell>
    );
  }

  return (
    <SheqShell
      icon={SummarizeIcon}
      title="SHEQ Reports"
      action={(
        <Button variant="outlined" size="small" startIcon={<NotificationsActiveIcon />} onClick={reminders} sx={sheqActionBtnSx}>
          Run Reminders
        </Button>
      )}
    >
      {generatedLabel && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
          <Chip size="small" label={`Snapshot · ${generatedLabel}`} sx={{ fontWeight: 700, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }} />
          {data.lostTimeMonth > 0 && <Chip size="small" color="error" label="Lost-time cases this month" sx={{ fontWeight: 700, borderRadius: '4px' }} />}
        </Stack>
      )}

      <SheqSectionLabel>Lagging indicators · this month</SheqSectionLabel>
      <Grid container spacing={1.25} sx={{ mb: 0.5 }}>
        {laggingCards.map((c) => (
          <Grid item xs={6} sm={4} md={3} key={c.label}>
            <SheqMiniCard label={c.label} value={c.value} color={c.color} alert={c.alert} />
          </Grid>
        ))}
      </Grid>

      <SheqSectionLabel>Leading controls</SheqSectionLabel>
      <Grid container spacing={1.25} sx={{ mb: 0.5 }}>
        {leadingCards.map((c) => (
          <Grid item xs={6} sm={4} md={2} key={c.label}>
            <SheqMiniCard label={c.label} value={c.value} color={c.color} alert={c.alert} />
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={1.5} sx={{ mt: 0.5 }}>
        <Grid item xs={12} lg={8}>
          <SheqChartPanel
            title="Case trend · 6 months"
            action={<Chip size="small" label={`${dashboard?.kpis?.nearMiss || 0} near misses total`} sx={{ fontWeight: 700, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.warning.main, 0.12), color: 'warning.main' }} />}
            height={260}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dashboard?.trend || []} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="month" tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                <Line type="monotone" dataKey="incidents" stroke={charts.primary} strokeWidth={2.5} name="Cases" dot={{ r: 2.5, strokeWidth: 0, fill: charts.primary }} activeDot={{ r: 5 }} />
                <Line type="monotone" dataKey="nearMisses" stroke={charts.warning} strokeWidth={2.5} name="Near misses" dot={{ r: 2.5, strokeWidth: 0, fill: charts.warning }} activeDot={{ r: 5 }} />
              </LineChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} lg={4}>
          <SheqChartPanel title="CAPA closure rate" height={260}>
            <Stack alignItems="center" sx={{ py: 0.5 }}>
              {closureRate == null
                ? <Typography color="text.secondary" sx={{ py: 5 }}>No CAPA actions yet</Typography>
                : <HealthGauge value={closureRate} label={`${closureRate}% closed`} size={100} />}
            </Stack>
            <Stack spacing={0.65} sx={{ mt: 0.25 }}>
              {[
                ['Open CAPA', data.capaOpen || 0],
                ['Overdue CAPA', data.capaOverdue || 0],
                ['Open investigations', dashboard?.kpis?.investigationsOpen || 0],
              ].map(([label, val]) => (
                <Stack key={label} direction="row" justifyContent="space-between" sx={{ px: 1, py: 0.65, borderRadius: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography variant="caption" fontWeight={800}>{val}</Typography>
                </Stack>
              ))}
            </Stack>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={6}>
          <SheqChartPanel title="Lagging snapshot" height={240}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={laggingChart} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="name" tick={charts.tick} interval={0} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha(charts.barFill, 0.08) }} />
                <Bar dataKey="value" fill={charts.primary} radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={6}>
          <SheqChartPanel title="Leading controls snapshot" height={240}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={leadingChart} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="name" tick={charts.tick} interval={0} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha(charts.warning, 0.08) }} />
                <Bar dataKey="value" fill={charts.warning} radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={6}>
          <SheqChartPanel title="Cases by area" height={240}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(dashboard?.byArea || []).map((x) => ({ area: pretty(x.area), count: x.count }))} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="area" tick={charts.tick} interval={0} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha(charts.barFill, 0.08) }} />
                <Bar dataKey="count" fill={charts.barFill} radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={6}>
          <SheqChartPanel title="Severity distribution" height={240}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(dashboard?.bySeverity || []).map((x) => ({ severity: x.severity, count: x.count }))} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="severity" tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={44}>
                  {(dashboard?.bySeverity || []).map((x) => <Cell key={x.severity} fill={SEV_COLOR[x.severity] || charts.gridStroke} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12}>
          <SheqChartPanel title="Assurance alerts" height={220}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart layout="vertical" data={assuranceChart} margin={{ top: 4, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" tick={charts.tick} width={108} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22}>
                  {assuranceChart.map((entry) => <Cell key={entry.name} fill={ALERT_COLOR[entry.tone]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>
      </Grid>

      <SheqSectionLabel>Export branded reports</SheqSectionLabel>
      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Grid container spacing={1.25}>
            <Grid item xs={12} md={6}>
              <ExportPanel
                title="Management Performance Report"
                icon={SummarizeIcon}
                kind="management"
                onExport={download}
                exporting={exporting}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <ExportPanel
                title="Board / BRM Monthly Report"
                icon={AssessmentIcon}
                kind="board"
                onExport={download}
                exporting={exporting}
              />
            </Grid>
          </Grid>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.25, px: 0.25 }}>
            Exports use company branding (logo, colours, address). PDF for distribution, Word for editing, Excel for analysis.
          </Typography>
        </CardContent>
      </Card>
    </SheqShell>
  );
}
