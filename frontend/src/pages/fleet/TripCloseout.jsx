import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Card, CardContent, Grid, Chip, Typography, Stack, TextField, MenuItem,
  LinearProgress, InputAdornment, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Cell, CartesianGrid } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { pretty } from './_shared.js';
import { pageSx, tooltipStyle } from './_ui.jsx';
import { SlimHeader } from '../../components/dashboard/commandUi.jsx';

export const scoreColor = (score) => (score == null ? 'default' : score >= 80 ? 'success' : score >= 60 ? 'warning' : 'error');
export const statusColor = (s) => ({
  AWAITING_DRIVER: 'default', AWAITING_TRACKING: 'info', AWAITING_TC: 'info', AWAITING_SHEQ: 'warning',
  AWAITING_MANAGEMENT: 'warning', RETURNED_FOR_CORRECTION: 'error', CLOSED: 'success',
}[s] || 'default');
const TYPE_COLORS = ['#0A3AA9', '#CC9006', '#0e9488', '#dc2626', '#7c3aed', '#0891b2', '#ea580c', '#16a34a', '#64748b'];
const STATUSES = ['AWAITING_DRIVER', 'AWAITING_TRACKING', 'AWAITING_TC', 'AWAITING_SHEQ', 'AWAITING_MANAGEMENT', 'RETURNED_FOR_CORRECTION', 'CLOSED'];
const VIOLATION_TYPES = ['OVERSPEEDING', 'HARSH_BRAKING', 'NIGHT_DRIVING', 'EXCESSIVE_IDLING', 'CONTINUOUS_DRIVING_24H', 'CONTINUOUS_DRIVING_10H', 'NO_GO_ZONE', 'UNAUTHORIZED_PARKING'];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const gridSx = {
  border: 0,
  '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
  '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800 },
  '& .MuiDataGrid-row': { cursor: 'pointer' },
  '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
  '& .MuiDataGrid-cell': {
    display: 'flex', alignItems: 'center', lineHeight: 'normal !important', py: 1.15,
    whiteSpace: 'normal', overflow: 'visible',
    borderColor: (t) => alpha(t.palette.divider, 0.5),
  },
};

function StatTile({ label, value, icon: Icon, color = 'primary', onClick }) {
  return (
    <Card onClick={onClick} sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'fleetopsFadeUp .5s ease both', transition: '.22s ease',
      ...(onClick && { '&:hover': { transform: 'translateY(-4px)', boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette[color].main, 0.6)}`, borderColor: (t) => alpha(t.palette[color].main, 0.4) } }),
    }}>
      <Box sx={{ position: 'absolute', top: -28, right: -28, width: 80, height: 80, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
      <CardContent sx={{ position: 'relative', p: 2.25 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
            <Typography variant="h4" fontWeight={950} letterSpacing="-0.03em" sx={{ mt: 0.5, lineHeight: 1 }}>{value ?? 0}</Typography>
          </Box>
          <Box sx={{ width: 44, height: 44, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}><Icon fontSize="small" /></Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

export default function TripCloseout() {
  const nav = useNavigate();
  const [rows, setRows] = useState([]);
  const [dash, setDash] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState('');
  const [filters, setFilters] = useState({ status: '', reviewStatus: '', violationType: '', from: '', to: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
      const [list, d] = await Promise.all([
        api.get('/fleet/closeout', { params, _silent: true }),
        api.get('/fleet/closeout/dashboard', { _silent: true }).catch(() => ({ data: { data: null } })),
      ]);
      setRows(list.data.data || []);
      setDash(d.data.data || null);
    } catch { setRows([]); } finally { setLoading(false); }
  }, [filters]);
  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (focus === 'highRisk' && !(r.safetyScore != null && r.safetyScore < 60)) return false;
      if (focus === 'open' && r.status === 'CLOSED') return false;
      if (!q) return true;
      const hay = [
        r.trip?.number, r.vehicleReg, r.trailerReg, r.driverName, r.coordinatorName,
        r.trip?.origin, r.trip?.destination, r.status, r.reviewStatus,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, focus]);

  const columns = useMemo(() => [
    { field: 'number', headerName: 'Trip #', minWidth: 150, flex: 0.9, renderCell: ({ row }) => <Typography fontWeight={800}>{row.trip?.number || '—'}</Typography> },
    { field: 'vehicleReg', headerName: 'Truck', width: 120, valueGetter: (v) => v || '—' },
    { field: 'trailerReg', headerName: 'Trailer', width: 110, valueGetter: (v) => v || '—' },
    { field: 'driverName', headerName: 'Driver', minWidth: 140, flex: 0.8, valueGetter: (v) => v || '—' },
    { field: 'coordinatorName', headerName: 'TC', minWidth: 130, flex: 0.7, valueGetter: (v) => v || '—' },
    { field: 'route', headerName: 'Route', minWidth: 200, flex: 1, valueGetter: (_v, r) => [r.trip?.origin, r.trip?.destination].filter(Boolean).join(' → ') || '—' },
    { field: 'maxSpeedKph', headerName: 'Max km/h', width: 100, valueGetter: (v) => (v ? Math.round(Number(v)) : '—') },
    { field: 'totalViolations', headerName: 'Violations', width: 110 },
    { field: 'safetyScore', headerName: 'Safety', width: 110, renderCell: (p) => (p.value == null ? '—' : <Chip size="small" color={scoreColor(p.value)} label={`${p.value}/100`} sx={{ fontWeight: 700 }} />) },
    { field: 'reviewStatus', headerName: 'Review', width: 120, renderCell: (p) => pretty(p.value) },
    { field: 'status', headerName: 'Sign-off', minWidth: 180, flex: 0.8, renderCell: (p) => <Chip size="small" color={statusColor(p.value)} label={pretty(p.value)} sx={{ fontWeight: 700 }} /> },
  ], []);

  return (
    <Box sx={pageSx}>
      <SlimHeader
        icon={FactCheckIcon}
        title="Trip closeout"
        lede="Finished trips waiting for review: violations, tracking gaps and sign-off."
        onRefresh={load}
        refreshLabel="Refresh closeout"
      />

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><StatTile label="Awaiting review" value={dash?.kpis?.awaitingReview ?? 0} icon={FactCheckIcon} color="info" onClick={() => { setFilters((f) => ({ ...f, status: '' })); setFocus((x) => (x === 'open' ? '' : 'open')); }} /></Grid>
        <Grid item xs={6} md={3}><StatTile label="High-risk" value={dash?.kpis?.highRisk ?? 0} icon={WarningAmberIcon} color="error" onClick={() => setFocus((x) => (x === 'highRisk' ? '' : 'highRisk'))} /></Grid>
        <Grid item xs={6} md={3}><StatTile label="Violations" value={dash?.kpis?.totalViolations ?? 0} icon={ReportProblemIcon} color="warning" /></Grid>
        <Grid item xs={6} md={3}><StatTile label="Closed" value={dash?.kpis?.closed ?? 0} icon={CheckCircleIcon} color="success" onClick={() => { setFocus(''); setFilters((f) => ({ ...f, status: f.status === 'CLOSED' ? '' : 'CLOSED' })); }} /></Grid>
      </Grid>

      {dash && (
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          <Grid item xs={12} md={7}>
            <Card sx={{ ...softCard, height: '100%' }}><CardContent sx={{ p: 2.25 }}>
              <Typography fontWeight={850} sx={{ mb: 1 }}>Violations by type</Typography>
              <Box sx={{ height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dash.violationsByType || []} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,.25)" />
                    <XAxis dataKey="type" tick={{ fontSize: 10 }} tickFormatter={(t) => pretty(t).split(' ')[0]} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={30} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v) => [v, 'events']} labelFormatter={pretty} contentStyle={tooltipStyle} />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={54}>
                      {(dash.violationsByType || []).map((d, i) => <Cell key={d.type} fill={TYPE_COLORS[i % TYPE_COLORS.length]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            </CardContent></Card>
          </Grid>
          <Grid item xs={12} md={5}>
            <Card sx={{ ...softCard, height: '100%' }}><CardContent sx={{ p: 2.25 }}>
              <Typography fontWeight={850} sx={{ mb: 1.5 }}>Top drivers by violations</Typography>
              <Stack spacing={1}>
                {(dash.violationsByDriver || []).slice(0, 6).map((d, i) => (
                  <Box key={d.name + i}>
                    <Stack direction="row" justifyContent="space-between"><Typography variant="body2">{d.name}</Typography><Typography variant="body2" fontWeight={800}>{d.count}</Typography></Stack>
                    <LinearProgress variant="determinate" value={Math.min(100, (d.count / (dash.violationsByDriver[0]?.count || 1)) * 100)} sx={{ height: 7, borderRadius: 4, mt: 0.5 }} />
                  </Box>
                ))}
                {!dash.violationsByDriver?.length && <Typography variant="body2" color="text.secondary">No violations recorded.</Typography>}
              </Stack>
            </CardContent></Card>
          </Grid>
        </Grid>
      )}

      <Card sx={softCard}>
        <CardContent sx={{ py: 1.75 }}>
          <Stack spacing={1.5}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <TextField
                fullWidth size="small"
                placeholder="Search trip, truck, driver, TC or route…"
                value={search} onChange={(e) => setSearch(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
              />
              <Chip size="small" label={`${visible.length} visible`} sx={{ fontWeight: 700, borderRadius: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.15), color: 'primary.main' }} />
              {focus && <Chip size="small" color={focus === 'highRisk' ? 'error' : 'info'} label={focus === 'highRisk' ? 'High-risk' : 'Open'} onDelete={() => setFocus('')} />}
            </Stack>
            <Grid container spacing={1.25}>
              <Grid item xs={6} md={2.4}><TextField select fullWidth size="small" label="Sign-off" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}><MenuItem value="">All</MenuItem>{STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={6} md={2.4}><TextField select fullWidth size="small" label="Review" value={filters.reviewStatus} onChange={(e) => setFilters((f) => ({ ...f, reviewStatus: e.target.value }))}><MenuItem value="">All</MenuItem>{['PENDING', 'IN_REVIEW', 'CLEARED', 'FLAGGED'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={6} md={2.4}><TextField select fullWidth size="small" label="Violation" value={filters.violationType} onChange={(e) => setFilters((f) => ({ ...f, violationType: e.target.value }))}><MenuItem value="">Any</MenuItem>{VIOLATION_TYPES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={6} md={2.4}><TextField fullWidth size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} /></Grid>
              <Grid item xs={6} md={2.4}><TextField fullWidth size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} /></Grid>
            </Grid>
          </Stack>
        </CardContent>
        <Divider />
        <DataGrid
          autoHeight
          rows={visible}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          disableRowSelectionOnClick
          getRowHeight={() => 'auto'}
          getEstimatedRowHeight={() => 56}
          columnHeaderHeight={50}
          hideFooter={visible.length <= 25}
          pageSizeOptions={[25, 50, 100]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          onRowClick={(p) => nav(`/fleet/closeout/${p.row.id}`)}
          sx={{ ...gridSx, px: 0.5, pb: 0.5 }}
        />
      </Card>
    </Box>
  );
}
