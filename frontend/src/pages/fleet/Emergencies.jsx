import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Button, Card, CardContent, Chip, MenuItem, Skeleton, TextField, Stack, Typography,
  Dialog, DialogTitle, DialogContent, DialogActions, Divider, Grid, Alert, InputAdornment,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { pretty } from './_shared.js';

const STATUSES = ['NEW', 'ACKNOWLEDGED', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'];
const OPEN = ['NEW', 'ACKNOWLEDGED', 'IN_REVIEW'];
const color = (s) => ({ NEW: 'error', ACKNOWLEDGED: 'warning', IN_REVIEW: 'info', RESOLVED: 'success', DISMISSED: 'default' }[s] || 'default');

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

function reportedParts(value) {
  if (!value) return null;
  const d = new Date(value);
  return {
    date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
  };
}

export default function Emergencies() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('');
  const [focus, setFocus] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/emergencies', { _silent: true }); setRows(data.data || []); setFailed(false); }
    catch { setRows([]); setFailed(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const openDetails = async (id) => {
    setDetailLoading(true);
    setDetail({ id });
    try { const { data } = await api.get(`/fleet/emergencies/${id}`); setDetail(data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load emergency report'); setDetail(null); }
    finally { setDetailLoading(false); }
  };

  const setStatusOf = async (id, nextStatus) => {
    try {
      await api.patch(`/fleet/emergencies/${id}`, { status: nextStatus });
      toast.success('Emergency report updated');
      if (detail?.id === id) setDetail((current) => ({ ...current, status: nextStatus }));
      load();
    } catch { toast.error('Could not update'); }
  };
  const escalateToSheq = async (id) => {
    try { const { data } = await api.post(`/sheq/from-fleet/emergency/${id}`, {}, { _silent: true }); toast.success(data.created ? 'Escalated to SHEQ as a safety report' : 'Already linked to a SHEQ report'); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not escalate'); }
  };

  const stats = useMemo(() => ({
    total: rows.length,
    neu: rows.filter((r) => r.status === 'NEW').length,
    open: rows.filter((r) => OPEN.includes(r.status)).length,
    resolved: rows.filter((r) => r.status === 'RESOLVED').length,
  }), [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (focus === 'open' && !OPEN.includes(r.status)) return false;
      if (status && r.status !== status) return false;
      if (!q) return true;
      const hay = [
        r.reference, r.category, r.description, r.status,
        r.vehicle?.registrationNumber, r.vehicle?.status,
        r.driver?.displayName, r.driver?.phone,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, status, focus, search]);

  const columns = useMemo(() => [
    { field: 'reference', headerName: 'Reference', minWidth: 168, flex: 0.7, renderCell: ({ value }) => <Typography variant="body2" fontWeight={850} sx={{ whiteSpace: 'nowrap' }}>{value}</Typography> },
    {
      field: 'vehicle', headerName: 'Truck', minWidth: 150, flex: 0.7,
      renderCell: ({ row }) => (
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" fontWeight={850}>{row.vehicle?.registrationNumber || '—'}</Typography>
          <Typography variant="caption" color="text.secondary">{pretty(row.vehicle?.status || '') || '—'}</Typography>
        </Box>
      ),
    },
    {
      field: 'driver', headerName: 'Driver', minWidth: 160, flex: 0.85,
      renderCell: ({ row }) => (
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700}>{row.driver?.displayName || '—'}</Typography>
          <Typography variant="caption" color="text.secondary">{row.driver?.phone || '—'}</Typography>
        </Box>
      ),
    },
    { field: 'category', headerName: 'Category', minWidth: 150, flex: 0.7, renderCell: ({ value }) => pretty(value) },
    { field: 'status', headerName: 'Status', minWidth: 152, flex: 0.6, renderCell: ({ value }) => <Chip size="small" color={color(value)} label={pretty(value)} sx={{ fontWeight: 700, maxWidth: '100%' }} /> },
    { field: 'description', headerName: 'Summary', minWidth: 220, flex: 1.2, renderCell: ({ value }) => <Typography variant="body2" sx={{ whiteSpace: 'normal', lineHeight: 1.35 }}>{value}</Typography> },
    {
      field: 'createdAt', headerName: 'Reported', minWidth: 148, flex: 0.65,
      renderCell: ({ value }) => {
        const p = reportedParts(value);
        if (!p) return '—';
        return (
          <Box>
            <Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{p.date}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{p.time}</Typography>
          </Box>
        );
      },
    },
    {
      field: 'actions', headerName: '', width: 88, sortable: false, filterable: false,
      renderCell: ({ row }) => <Button size="small" startIcon={<VisibilityIcon />} onClick={(e) => { e.stopPropagation(); openDetails(row.id); }}>View</Button>,
    },
  ], []);

  const calm = !failed && stats.neu === 0 && stats.open === 0;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');

  return (
    <Deck label="Emergency reports">
      <Hero
        compact
        kicker="Fleet"
        title="Emergencies"
        lede={failed ? 'Roadside and driver emergency reports.' : (calm ? 'No new or open emergency reports.' : 'New and open reports that still need a response.')}
        status={!loading && !failed && <StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh emergency reports"
      />

      {loading && !rows.length ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : failed && !rows.length ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load emergency reports.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : (
        <Stack spacing={1.75}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={NewReleasesIcon} tone={live(stats.neu, 'error')} selected={status === 'NEW'} label="New" value={stats.neu} onClick={() => { setFocus(''); setStatus((s) => (s === 'NEW' ? '' : 'NEW')); }} detail={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Just reported</Typography>} />
            <Stat icon={HourglassTopIcon} tone={live(stats.open, 'warning')} selected={focus === 'open'} label="Open" value={stats.open} onClick={() => { setStatus(''); setFocus((f) => (f === 'open' ? '' : 'open')); }} detail={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Still in progress</Typography>} />
            <Stat icon={CheckCircleIcon} tone="info" selected={status === 'RESOLVED'} label="Resolved" value={stats.resolved} onClick={() => { setFocus(''); setStatus((s) => (s === 'RESOLVED' ? '' : 'RESOLVED')); }} detail={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Closed reports</Typography>} />
            <Stat icon={ReportProblemIcon} tone="info" selected={!status && !focus} label="All" value={stats.total} onClick={() => { setStatus(''); setFocus(''); }} detail={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Every report</Typography>} />
          </Box>

          <Glass sx={{ overflow: 'hidden' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ px: { xs: 1.5, sm: 2 }, py: 1.75 }}>
              <TextField
                fullWidth size="small"
                placeholder="Search reference, truck, driver, category…"
                value={search} onChange={(e) => setSearch(e.target.value)}
                inputProps={{ 'aria-label': 'Search emergency reports' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }}
              />
              <TextField select size="small" label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setFocus(''); }} sx={{ minWidth: { sm: 180 }, '& .MuiOutlinedInput-root': { borderRadius: 999 } }}>
                <MenuItem value="">All</MenuItem>
                {STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </TextField>
              <Chip size="small" label={`${visible.length} visible`} sx={{ fontWeight: 700, borderRadius: 999, bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }} />
              {focus === 'open' && <Chip size="small" color="warning" label="Open" onDelete={() => setFocus('')} sx={{ borderRadius: 999 }} />}
            </Stack>
            {!visible.length ? (
              <Typography sx={{ px: 3, py: 6, textAlign: 'center', fontWeight: 600, color: 'text.secondary' }}>No emergency reports.</Typography>
            ) : (
              <DataGrid
                autoHeight
                rows={visible}
                columns={columns}
                loading={loading}
                getRowId={(r) => r.id}
                disableRowSelectionOnClick
                getRowHeight={() => 'auto'}
                getEstimatedRowHeight={() => 64}
                columnHeaderHeight={46}
                hideFooter={visible.length <= 25}
                pageSizeOptions={[25, 50, 100]}
                initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
                onRowClick={(p) => openDetails(p.row.id)}
                sx={{
                  ...gridSx,
                  '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary' },
                }}
              />
            )}
          </Glass>
        </Stack>
      )}

      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>
          {detail?.reference || 'Emergency report'}
          {detail?.status && <Chip size="small" color={color(detail.status)} label={pretty(detail.status)} sx={{ ml: 1 }} />}
        </DialogTitle>
        <DialogContent dividers>
          {detailLoading ? <Typography color="text.secondary">Loading…</Typography> : detail && (
            <Stack spacing={2.2}>
              <Alert severity={detail.status === 'RESOLVED' ? 'success' : 'warning'}>
                <b>{pretty(detail.category)}</b> — {detail.description}
              </Alert>

              <Grid container spacing={1.5}>
                <Grid item xs={12} sm={6} md={3}><InfoCard icon={LocalShippingIcon} label="Truck" value={detail.vehicle?.registrationNumber || '—'} hint={pretty(detail.vehicle?.status)} /></Grid>
                <Grid item xs={12} sm={6} md={3}><InfoCard icon={PersonIcon} label="Driver" value={detail.driver?.displayName || '—'} hint={[detail.driver?.phone, detail.driver?.licenceNumber].filter(Boolean).join(' · ') || null} /></Grid>
                <Grid item xs={12} sm={6} md={3}><InfoCard icon={RvHookupIcon} label="Trailer" value={detail.trailer?.registrationNumber || '—'} hint={pretty(detail.trailer?.trailerType)} /></Grid>
                <Grid item xs={12} sm={6} md={3}><InfoCard icon={RouteIcon} label="Active trip" value={detail.activeTrip?.number || '—'} hint={detail.activeTrip ? `${detail.activeTrip.origin || '—'} → ${detail.activeTrip.destination || '—'}` : null} /></Grid>
              </Grid>

              <Divider />
              <Grid container spacing={2}>
                <Grid item xs={12} md={6}>
                  <Card variant="outlined"><CardContent>
                    <Typography variant="subtitle2" fontWeight={850} gutterBottom>Reporter</Typography>
                    <DetailRow label="Name" value={detail.reporterName || '—'} />
                    <DetailRow label="Phone" value={detail.reporterPhone || '—'} />
                    <DetailRow label="Reported" value={new Date(detail.createdAt).toLocaleString()} />
                    <DetailRow label="QR token" value={detail.qrToken || '—'} mono />
                  </CardContent></Card>
                </Grid>
                <Grid item xs={12} md={6}>
                  <Card variant="outlined"><CardContent>
                    <Typography variant="subtitle2" fontWeight={850} gutterBottom>Assigned driver credentials</Typography>
                    <DetailRow label="Driver" value={detail.driver?.displayName || '—'} />
                    <DetailRow label="Employee no" value={detail.driver?.employee?.employeeNo || '—'} />
                    <DetailRow label="Phone" value={detail.driver?.phone || '—'} />
                    <DetailRow label="Licence" value={detail.driver?.licenceNumber ? `${detail.driver.licenceNumber}${detail.driver.licenceClass ? ` (${detail.driver.licenceClass})` : ''}` : '—'} />
                    <DetailRow label="Email" value={detail.driver?.employee?.companyEmail || '—'} />
                    <DetailRow label="TC" value={detail.coordinator ? `${detail.coordinator.firstName} ${detail.coordinator.lastName}` : '—'} />
                    <DetailRow label="TC phone" value={detail.coordinator?.personalPhone || '—'} />
                  </CardContent></Card>
                </Grid>
              </Grid>

              {detail.gpsLat != null && detail.gpsLng != null && (
                <Box sx={{ borderRadius: 2.5, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ px: 1.5, py: 0.75, bgcolor: 'action.hover' }}>
                    <Typography variant="subtitle2" fontWeight={850}>Reporter location (satellite)</Typography>
                    <Typography variant="caption" color="text.secondary">{detail.gpsLat}, {detail.gpsLng}</Typography>
                  </Box>
                  <Box component="iframe" title="Reporter satellite map" src={`https://maps.google.com/maps?q=${detail.gpsLat},${detail.gpsLng}&t=k&z=18&output=embed`} sx={{ display: 'block', width: '100%', height: 220, border: 0 }} loading="lazy" />
                </Box>
              )}

              {Array.isArray(detail.photoKeys) && detail.photoKeys.length > 0 && (
                <Box><Typography variant="subtitle2" fontWeight={850} gutterBottom>Evidence</Typography><Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{detail.photoKeys.map((photo, index) => String(photo).startsWith('http') ? <Box key={photo} component="img" src={photo} alt={`Evidence ${index + 1}`} sx={{ width: 150, height: 110, objectFit: 'cover', borderRadius: 2, border: '1px solid', borderColor: 'divider' }} /> : <Chip key={`${photo}-${index}`} label={`Photo ${index + 1}`} />)}</Stack></Box>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          {detail?.reporterPhone && <Button startIcon={<PhoneIcon />} href={`tel:${detail.reporterPhone}`}>Call reporter</Button>}
          {detail?.gpsLat != null && <Button startIcon={<LocationOnIcon />} href={`https://www.google.com/maps?q=${detail.gpsLat},${detail.gpsLng}`} target="_blank">Open map</Button>}
          {detail?.id && <Button color="warning" onClick={() => escalateToSheq(detail.id)}>Escalate to SHEQ</Button>}
          {detail?.id && detail.status !== 'RESOLVED' && <Button color="success" variant="contained" onClick={() => setStatusOf(detail.id, 'RESOLVED')}>Resolve</Button>}
          <Button onClick={() => setDetail(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Deck>
  );
}

function InfoCard({ icon: Icon, label, value, hint }) {
  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
        <Stack direction="row" spacing={1.1} alignItems="flex-start">
          <Box sx={{ width: 36, height: 36, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: '#fff', flexShrink: 0 }}><Icon fontSize="small" /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary">{label}</Typography>
            <Typography variant="body2" fontWeight={850} sx={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{value}</Typography>
            {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', whiteSpace: 'normal' }}>{hint}</Typography>}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

function DetailRow({ label, value, mono }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.55 }}>
      <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ textAlign: 'right', fontFamily: mono ? 'monospace' : undefined, wordBreak: 'break-word' }}>{value}</Typography>
    </Stack>
  );
}
