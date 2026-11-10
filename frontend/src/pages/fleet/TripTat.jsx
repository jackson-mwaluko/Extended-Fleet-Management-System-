/*
 * Turnaround — where the fleet's days go.
 *
 * The question this answers is not "are we late" but "late WHERE, and with
 * whom". So the same trips are offered through four lenses — by leg, by route,
 * by driver, by coordinator — over one set of numbers computed on the server.
 * The leg view is first because it is the one that changes behaviour: if the
 * border is costing six days a trip, no amount of driver coaching fixes it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, InputAdornment, MenuItem, Stack, Tab, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import SearchIcon from '@mui/icons-material/Search';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { downloadBlob } from '../../utils/downloadBlob.js';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import TripTimeline from '../../components/fleet/TripTimeline.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, MiniStat, SlimHeader, StatusPill } from '../../components/dashboard/commandUi.jsx';

const days = (n) => (n == null ? '—' : `${n}d`);
const pct = (n) => (n == null ? '—' : `${n}%`);

/* Export is built in the browser from the rows already on screen: what you
 * send out is then exactly what you were looking at, with no second query that
 * could quietly disagree with it. */
function toCsv(rows, columns) {
  const escape = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    columns.map((c) => escape(c.header)).join(','),
    ...rows.map((row) => columns.map((c) => escape(c.value(row))).join(',')),
  ].join('\n');
}

export default function TripTat() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [tab, setTab] = useState(0);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openTrip, setOpenTrip] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (from) params.from = from;
      if (to) params.to = to;
      const res = await api.get('/fleet/reports/tat', { params });
      setData(res.data.data);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the turnaround report');
    } finally {
      setLoading(false);
    }
  }, [from, to, toast]);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const all = data?.rows || [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) => [r.number, r.route, r.truck, r.driver, r.coordinator]
      .filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }, [data, search]);

  const totals = data?.totals || {};
  const quiet = !loading && !(data?.rows || []).length;

  const exportCsv = () => {
    const sets = [
      { name: 'trips', rows, columns: [
        { header: 'Trip', value: (r) => r.number },
        { header: 'Status', value: (r) => r.status },
        { header: 'Route', value: (r) => r.route },
        { header: 'Truck', value: (r) => r.truck },
        { header: 'Driver', value: (r) => r.driver },
        { header: 'Coordinator', value: (r) => r.coordinator },
        { header: 'Started', value: (r) => r.startedAt },
        { header: 'Finished', value: (r) => r.finishedAt },
        { header: 'Planned days', value: (r) => r.plannedTatDays },
        { header: 'Actual days', value: (r) => r.actualTatDays },
        { header: 'Variance days', value: (r) => r.varianceDays },
        { header: 'Current leg', value: (r) => r.currentStage },
        { header: 'Legs over allowance', value: (r) => (r.breachedStages || []).join(' | ') },
        { header: 'Worst leg', value: (r) => r.worstStage },
        { header: 'Delay reason', value: (r) => r.overstayReason },
        { header: 'Driver explanation', value: (r) => r.overstayExplanation },
        { header: 'Refuels', value: (r) => r.refuelCount },
        { header: 'Litres', value: (r) => r.refuelLitres },
      ] },
      { name: 'by-leg', rows: data?.byStage || [], columns: [
        { header: 'Leg', value: (r) => r.label },
        { header: 'Trips measured', value: (r) => r.samples },
        { header: 'Average days', value: (r) => r.avgDays },
        { header: 'Average days over', value: (r) => r.avgOverDays },
        { header: 'Late count', value: (r) => r.lateCount },
        { header: 'Late rate %', value: (r) => r.lateRate },
        { header: 'Worst days over', value: (r) => r.worstDays },
        { header: 'Worst trip', value: (r) => r.worstTrip },
      ] },
    ];
    const stamp = new Date().toISOString().slice(0, 10);
    for (const set of sets) {
      downloadBlob(new Blob([toCsv(set.rows, set.columns)], { type: 'text/csv;charset=utf-8' }), `turnaround-${set.name}-${stamp}.csv`);
    }
    toast.success('Exported trips and the per-leg summary');
  };

  const tripColumns = [
    { field: 'number', headerName: 'Trip', width: 130, renderCell: (p) => (
      <Typography variant="body2" fontWeight={700} sx={{ cursor: 'pointer' }} onClick={() => setOpenTrip(p.row)}>{p.value}</Typography>
    ) },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 150, valueGetter: (v) => v || '—' },
    { field: 'truck', headerName: 'Truck', width: 110, valueGetter: (v) => v || '—' },
    { field: 'driver', headerName: 'Driver', width: 170, valueGetter: (v) => v || '—' },
    { field: 'plannedTatDays', headerName: 'Planned', width: 95, renderCell: (p) => days(p.value) },
    { field: 'actualTatDays', headerName: 'Actual', width: 95, renderCell: (p) => days(p.value) },
    { field: 'varianceDays', headerName: 'Variance', width: 110, renderCell: (p) => (
      p.value == null ? '—' : <Chip size="small" color={p.value > 0 ? 'error' : 'success'} variant={p.value > 0 ? 'filled' : 'outlined'} label={`${p.value > 0 ? '+' : ''}${p.value}d`} sx={{ fontWeight: 800 }} />
    ) },
    { field: 'worstStage', headerName: 'Lost where', width: 160, renderCell: (p) => (
      p.value ? <Chip size="small" color="warning" variant="outlined" label={p.value.replace(/_/g, ' ').toLowerCase()} sx={{ fontWeight: 700 }} /> : <Typography variant="caption" color="text.secondary">On plan</Typography>
    ) },
    { field: 'refuelLitres', headerName: 'Fuel', width: 100, renderCell: (p) => (p.value ? `${p.value} L` : '—') },
  ];

  const groupColumns = (label) => [
    { field: 'label', headerName: label, flex: 1, minWidth: 170 },
    { field: 'trips', headerName: 'Trips', width: 90, type: 'number' },
    { field: 'avgTatDays', headerName: 'Avg TAT', width: 110, renderCell: (p) => days(p.value) },
    { field: 'avgVarianceDays', headerName: 'Avg variance', width: 130, renderCell: (p) => (
      p.value == null ? '—' : <Chip size="small" color={p.value > 0 ? 'error' : 'success'} variant={p.value > 0 ? 'filled' : 'outlined'} label={`${p.value > 0 ? '+' : ''}${p.value}d`} sx={{ fontWeight: 800 }} />
    ) },
    { field: 'lateTrips', headerName: 'Late', width: 90, type: 'number' },
    { field: 'onTimeRate', headerName: 'On time', width: 110, renderCell: (p) => pct(p.value) },
  ];

  const stageColumns = [
    { field: 'label', headerName: 'Leg', flex: 1, minWidth: 170 },
    { field: 'samples', headerName: 'Measured', width: 110, type: 'number' },
    { field: 'avgDays', headerName: 'Avg days', width: 110, renderCell: (p) => days(p.value) },
    { field: 'avgOverDays', headerName: 'Avg over', width: 110, renderCell: (p) => days(p.value) },
    { field: 'lateRate', headerName: 'Late rate', width: 110, renderCell: (p) => (
      <Chip size="small" color={p.value > 40 ? 'error' : p.value > 15 ? 'warning' : 'success'} variant={p.value ? 'filled' : 'outlined'} label={pct(p.value)} sx={{ fontWeight: 800 }} />
    ) },
    { field: 'worstDays', headerName: 'Worst', width: 150, renderCell: (p) => (
      p.value ? <Tooltip title={`Trip ${p.row.worstTrip}`}><span>{days(p.value)} over</span></Tooltip> : '—'
    ) },
  ];

  const views = [
    { label: 'By leg', rows: data?.byStage || [], columns: stageColumns, id: (r) => r.stage },
    { label: 'Trips', rows, columns: tripColumns, id: (r) => r.tripId },
    { label: 'By route', rows: data?.byRoute || [], columns: groupColumns('Route'), id: (r) => r.key },
    { label: 'By driver', rows: data?.byDriver || [], columns: groupColumns('Driver'), id: (r) => r.key },
    { label: 'By coordinator', rows: data?.byCoordinator || [], columns: groupColumns('Coordinator'), id: (r) => r.key },
  ];
  const view = views[tab] || views[0];

  return (
    <Box sx={pageSx}>
      <Deck label="Turnaround">
        <SlimHeader
          icon={TimelineIcon}
          title="Turnaround & delay"
          lede={quiet ? 'No trips in this window yet.' : 'How long each leg of a journey takes, and where the days are lost.'}
          status={<StatusPill label={totals.lateTrips ? `${totals.lateTrips} late` : 'All on plan'} tone={totals.lateTrips ? 'warning' : 'success'} />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh turnaround"
          actions={(
            <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={quiet} onClick={exportCsv}
              sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>
              Export
            </Button>
          )}
        />

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mb: 1.25 }}>
          <MiniStat icon={TimelineIcon} label="Trips" hint="In this window" value={totals.trips ?? 0} />
          <MiniStat icon={SpeedIcon} label="Average TAT" hint="Start to delivered" value={days(totals.avgTatDays)} />
          <MiniStat icon={WarningIcon} tone={totals.avgVarianceDays > 0 ? 'warning' : 'success'} label="Avg variance" hint="Against the planned legs" value={totals.avgVarianceDays == null ? '—' : `${totals.avgVarianceDays > 0 ? '+' : ''}${totals.avgVarianceDays}d`} />
          <MiniStat icon={LocalGasStationIcon} label="Fuel" hint="Litres on these trips" value={totals.refuelLitres ? `${totals.refuelLitres} L` : '—'} />
        </Box>

        <Glass sx={{ overflow: 'hidden', borderRadius: '14px' }}>
          <Box sx={{ py: 1.5, px: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <TextField
                fullWidth size="small" placeholder="Search trip, route, truck, driver or TC…"
                value={search} onChange={(e) => setSearch(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
              />
              <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} sx={{ minWidth: 150 }} />
              <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} sx={{ minWidth: 150 }} />
            </Stack>
          </Box>

          <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto"
            sx={{ px: 1, borderTop: '1px solid', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), minHeight: 40 }}>
            {views.map((v) => <Tab key={v.label} label={v.label} sx={{ textTransform: 'none', fontWeight: 700, minHeight: 40 }} />)}
          </Tabs>

          {quiet ? (
            <Alert severity="info" sx={{ m: 2 }}>
              No trips have run in this window. Once trips start, this shows how long each leg took
              against the time frames set on the route.
            </Alert>
          ) : (
            <Box sx={{ height: 560 }}>
              <DataGrid
                rows={view.rows}
                columns={view.columns}
                getRowId={view.id}
                loading={loading}
                density="compact"
                disableRowSelectionOnClick
                initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
                pageSizeOptions={[25, 50, 100]}
                sx={{ border: 0, '& .MuiDataGrid-columnHeaders': { fontWeight: 800 } }}
              />
            </Box>
          )}
        </Glass>
      </Deck>

      {openTrip && (
        <ResponsiveDialog open onClose={() => setOpenTrip(null)} maxWidth="sm" fullWidth>
          <Box sx={{ p: 2.5 }}>
            <Typography variant="h6" fontWeight={800} gutterBottom>Trip {openTrip.number}</Typography>
            <TripTimeline tripId={openTrip.tripId} highlightStage={openTrip.worstStage} />
          </Box>
        </ResponsiveDialog>
      )}
    </Box>
  );
}
