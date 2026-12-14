import { useEffect, useMemo, useState } from 'react';
import {
  Box, Grid, Typography, Button, Stack, Skeleton, Chip,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import GridOnIcon from '@mui/icons-material/GridOnOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell,
} from 'recharts';
import { api, downloadFile } from '../api/client.js';
import {
  IctShell, IctStatStrip, IctChartPanel, useIctCharts, ictActionBtnSx, ictPanelSx,
} from './ict/_ui.jsx';

const pretty = (s) => String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '_');

const STATUS_COLOR = {
  OPEN: '#3b82f6',
  ASSIGNED: '#8b5cf6',
  IN_PROGRESS: '#f59e0b',
  PENDING: '#06b6d4',
  RESOLVED: '#22c55e',
  CLOSED: '#64748b',
  CANCELLED: '#ef4444',
};

const PRIORITY_COLOR = {
  CRITICAL: '#dc2626',
  HIGH: '#f97316',
  MEDIUM: '#3b82f6',
  LOW: '#94a3b8',
};

const CATEGORY_COLORS = ['#6366f1', '#0ea5e9', '#14b8a6', '#f59e0b', '#ec4899', '#84cc16', '#8b5cf6', '#64748b'];
const ASSET_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#64748b', '#ec4899', '#84cc16', '#0ea5e9', '#8b5cf6'];

const mapRows = (rows) => (rows || []).map((d, i) => ({
  ...d,
  raw: d.name,
  name: pretty(d.name),
  fill: d.fill,
  _i: i,
}));

function EmptyChart({ label }) {
  return <Typography variant="body2" color="text.secondary" sx={{ py: 5, textAlign: 'center' }}>{label}</Typography>;
}

function StatusChart({ data, charts }) {
  const rows = useMemo(() => mapRows(data).map((d) => ({ ...d, fill: STATUS_COLOR[norm(d.raw)] || CATEGORY_COLORS[d._i % CATEGORY_COLORS.length] })), [data]);
  if (!rows.length) return <EmptyChart label="No issue status data." />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
        <XAxis dataKey="name" tick={charts.tick} tickLine={false} axisLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={28} />
        <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha('#fff', 0.04) }} />
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={40}>
          {rows.map((d) => <Cell key={d.raw} fill={d.fill} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function CategoryChart({ data, charts }) {
  const rows = useMemo(() => mapRows(data).map((d, i) => ({ ...d, fill: CATEGORY_COLORS[i % CATEGORY_COLORS.length] })), [data]);
  if (!rows.length) return <EmptyChart label="No category data." />;
  return (
    <Grid container alignItems="center" sx={{ height: '100%' }}>
      <Grid item xs={7}>
        <Box sx={{ height: 180 }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={rows} dataKey="value" nameKey="name" innerRadius={42} outerRadius={68} paddingAngle={2} stroke="none">
                {rows.map((d) => <Cell key={d.raw} fill={d.fill} />)}
              </Pie>
              <Tooltip contentStyle={charts.tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
        </Box>
      </Grid>
      <Grid item xs={5}>
        <Stack spacing={0.4}>
          {rows.map((d) => (
            <Stack key={d.raw} direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 0.5, py: 0.35 }}>
              <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                <Box sx={{ width: 7, height: 7, borderRadius: '2px', bgcolor: d.fill, flexShrink: 0 }} />
                <Typography variant="caption" sx={{ fontSize: 10.5 }} noWrap>{d.name}</Typography>
              </Stack>
              <Typography variant="caption" fontWeight={800} sx={{ fontSize: 10.5, ml: 0.5 }}>{d.value}</Typography>
            </Stack>
          ))}
        </Stack>
      </Grid>
    </Grid>
  );
}

function PriorityChart({ data, charts }) {
  const rows = useMemo(() => mapRows(data).map((d) => ({ ...d, fill: PRIORITY_COLOR[norm(d.raw)] || '#64748b' })), [data]);
  if (!rows.length) return <EmptyChart label="No priority data." />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart layout="vertical" data={rows} margin={{ top: 4, right: 12, left: 4, bottom: 0 }}>
        <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} horizontal={false} />
        <XAxis type="number" allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} />
        <YAxis type="category" dataKey="name" width={72} tick={charts.tick} tickLine={false} axisLine={false} />
        <Tooltip contentStyle={charts.tooltipStyle} />
        <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={18}>
          {rows.map((d) => <Cell key={d.raw} fill={d.fill} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function AssetsChart({ data, charts }) {
  const rows = useMemo(() => mapRows(data).map((d, i) => ({ ...d, fill: ASSET_COLORS[i % ASSET_COLORS.length] })), [data]);
  if (!rows.length) return <EmptyChart label="No asset type data." />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
        <XAxis dataKey="name" tick={charts.tick} tickLine={false} axisLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={28} />
        <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha('#fff', 0.04) }} />
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={32}>
          {rows.map((d) => <Cell key={d.raw} fill={d.fill} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function Reports() {
  const charts = useIctCharts();
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    api.get('/reports/monthly').then(({ data }) => setReport(data.data));
  }, []);

  const exportFile = async (kind) => {
    setBusy(kind);
    try {
      await downloadFile(`/reports/export.${kind}`, `fleetops-report.${kind}`);
    } finally {
      setBusy('');
    }
  };

  const s = report?.summary || {};
  const b = report?.breakdowns || {};
  const actionNeeded = (s.expiringSubs ?? 0) + (s.overdueMaintenance ?? 0) + (s.lowStock ?? 0);

  const headerAction = (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      <Button size="small" variant="outlined" startIcon={<PrintIcon sx={{ fontSize: 16 }} />} onClick={() => window.print()} sx={ictActionBtnSx}>
        Print
      </Button>
      <Button size="small" variant="outlined" startIcon={<PictureAsPdfIcon sx={{ fontSize: 16 }} />} disabled={busy === 'pdf'} onClick={() => exportFile('pdf')} sx={ictActionBtnSx}>
        {busy === 'pdf' ? '…' : 'PDF'}
      </Button>
      <Button size="small" variant="outlined" startIcon={<DescriptionIcon sx={{ fontSize: 16 }} />} disabled={busy === 'docx'} onClick={() => exportFile('docx')} sx={ictActionBtnSx}>
        {busy === 'docx' ? '…' : 'Word'}
      </Button>
      <Button size="small" variant="outlined" startIcon={<GridOnIcon sx={{ fontSize: 16 }} />} disabled={busy === 'xlsx'} onClick={() => exportFile('xlsx')} sx={ictActionBtnSx}>
        {busy === 'xlsx' ? '…' : 'Excel'}
      </Button>
    </Stack>
  );

  if (!report) {
    return (
      <IctShell icon={AssessmentIcon} title="ICT Reports" subtitle="This month's ICT figures, ready to print or export" action={headerAction}>
        <Skeleton variant="rectangular" height={44} sx={{ borderRadius: '14px', mb: 1.25 }} />
        <Grid container spacing={1.25}>
          {Array.from({ length: 4 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rectangular" height={200} sx={{ borderRadius: '14px' }} /></Grid>)}
        </Grid>
      </IctShell>
    );
  }

  return (
    <IctShell icon={AssessmentIcon} title="ICT Reports" subtitle="This month's ICT figures, ready to print or export" action={headerAction}>
      <Box className="ict-report-print" sx={{ '@media print': { '& .no-print': { display: 'none !important' } } }}>
      {report.period && (
        <Chip size="small" label={report.period} sx={{ mb: 1.25, fontWeight: 700, borderRadius: '8px', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }} />
      )}

      <IctStatStrip items={[
        { label: 'New Issues', value: s.newTicketsThisMonth ?? 0 },
        { label: 'Resolved', value: s.resolvedThisMonth ?? 0 },
        { label: 'Assets Assigned', value: s.assignedAssets ?? 0, sub: `of ${s.totalAssets ?? 0}` },
        { label: 'Expiring Licenses', value: s.expiringSubs ?? 0, alert: !!s.expiringSubs },
        { label: 'Overdue Maint.', value: s.overdueMaintenance ?? 0, alert: !!s.overdueMaintenance },
        { label: 'Low Stock', value: s.lowStock ?? 0, alert: !!s.lowStock },
        { label: 'Action Needed', value: actionNeeded, alert: !!actionNeeded },
      ]} />

      <Grid container spacing={1.25}>
        <Grid item xs={12} sm={6}>
          <IctChartPanel title="Issues by Status" height={200}>
            <StatusChart data={b.ticketsByStatus} charts={charts} />
          </IctChartPanel>
        </Grid>
        <Grid item xs={12} sm={6}>
          <IctChartPanel title="Issues by Category" height={200}>
            <CategoryChart data={b.ticketsByCategory} charts={charts} />
          </IctChartPanel>
        </Grid>
        <Grid item xs={12} sm={6}>
          <IctChartPanel title="Issues by Priority" height={200}>
            <PriorityChart data={b.ticketsByPriority} charts={charts} />
          </IctChartPanel>
        </Grid>
        <Grid item xs={12} sm={6}>
          <IctChartPanel title="Assets by Type" height={200}>
            <AssetsChart data={b.assetsByType} charts={charts} />
          </IctChartPanel>
        </Grid>
      </Grid>

      <Box sx={{ ...ictPanelSx, mt: 1.25, p: 1.25 }}>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          {[
            { label: 'Issues opened', value: s.newTicketsThisMonth, icon: ConfirmationNumberIcon },
            { label: 'Issues closed', value: s.resolvedThisMonth, icon: TaskAltIcon },
            { label: 'Asset utilisation', value: s.totalAssets ? `${Math.round(((s.assignedAssets ?? 0) / s.totalAssets) * 100)}%` : '—', icon: DevicesIcon },
            { label: 'Follow-ups', value: actionNeeded, icon: WarningAmberIcon, alert: !!actionNeeded },
          ].map(({ label, value, icon: Icon, alert }) => (
            <Stack key={label} direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 140 }}>
              <Box sx={{ width: 24, height: 24, borderRadius: '10px', display: 'grid', placeItems: 'center', color: alert ? 'error.main' : 'primary.main', bgcolor: (t) => alpha(alert ? t.palette.error.main : t.palette.primary.main, 0.1) }}>
                <Icon sx={{ fontSize: 14 }} />
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10, display: 'block', lineHeight: 1.2 }}>{label}</Typography>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, color: alert ? 'error.main' : 'text.primary' }}>{value ?? '—'}</Typography>
              </Box>
            </Stack>
          ))}
        </Stack>
      </Box>
      </Box>
    </IctShell>
  );
}
