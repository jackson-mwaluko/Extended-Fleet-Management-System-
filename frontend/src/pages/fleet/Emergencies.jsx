import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Button, Card, CardContent, Chip, Skeleton, TextField, Stack, Typography, DialogContent, Divider, Grid, Alert, InputAdornment,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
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
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell } from '../sheq/_ui.jsx';
import { EmptyQueue, Kpi, LeadIcon, Pill, PillTabs, RecordCard, ago, pillBtnSx } from '../sheq/sheqDeck.jsx';
import { pretty } from './_shared.js';

const STATUSES = ['NEW', 'ACKNOWLEDGED', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'];
const OPEN = ['NEW', 'ACKNOWLEDGED', 'IN_REVIEW'];
const color = (s) => ({ NEW: 'error', ACKNOWLEDGED: 'warning', IN_REVIEW: 'info', RESOLVED: 'success', DISMISSED: 'default' }[s] || 'default');
const NEXT_STEP = { NEW: ['ACKNOWLEDGED', 'Acknowledge'], ACKNOWLEDGED: ['IN_REVIEW', 'Start review'], IN_REVIEW: ['RESOLVED', 'Resolve'] };

function reportedParts(value) {
  if (!value) return null;
  const d = new Date(value);
  return {
    date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
  };
}

export default function Emergencies() {
  const d = useDeck();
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

  const calm = !failed && stats.neu === 0 && stats.open === 0;
  const tone = (s) => (color(s) === 'default' ? d.t.palette.text.secondary : d.tone(color(s)));

  return (
    <SheqShell
        icon={ReportProblemIcon}
        title="Emergency Reports"
        subtitle={failed ? 'Roadside and driver emergency reports.' : (calm
          ? 'No new or open emergency reports.'
          : `${stats.neu} new · ${stats.open} still open · ${stats.resolved} resolved. Reports come from drivers and the public via the truck QR code.`)}
        status={!loading && !failed && <StatusPill label={calm ? 'All clear' : stats.neu ? `${stats.neu} new` : `${stats.open} open`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh emergency reports"
    >

      {failed && !rows.length ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load emergency reports.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={pillBtnSx}>Try again</Button>
        </Glass>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            {loading && !rows.length ? [0, 1, 2, 3].map((key) => <Skeleton key={key} variant="rounded" height={118} sx={{ borderRadius: '22px' }} />) : (
              <>
                <Kpi delay={0} icon={NewReleasesIcon} tone={stats.neu ? 'error' : 'success'} label="New" value={stats.neu} hint="Just reported · respond first" selected={status === 'NEW'} onClick={() => { setFocus(''); setStatus((x) => (x === 'NEW' ? '' : 'NEW')); }} />
                <Kpi delay={45} icon={HourglassTopIcon} tone={stats.open ? 'warning' : 'success'} label="Still open" value={stats.open} hint="New, acknowledged or in review" selected={focus === 'open'} onClick={() => { setStatus(''); setFocus((f) => (f === 'open' ? '' : 'open')); }} />
                <Kpi delay={90} icon={CheckCircleIcon} tone="success" label="Resolved" value={stats.resolved} hint="Closed reports" selected={status === 'RESOLVED'} onClick={() => { setFocus(''); setStatus((x) => (x === 'RESOLVED' ? '' : 'RESOLVED')); }} />
                <Kpi delay={135} icon={ReportProblemIcon} tone="info" label="All reports" value={stats.total} hint="Every report" selected={!status && !focus} onClick={() => { setStatus(''); setFocus(''); }} />
              </>
            )}
          </Box>

          <Glass>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
              <PillTabs value={status} onChange={(v) => { setFocus(''); setStatus(v); }}
                tabs={[{ key: '', label: 'All', count: rows.length }, ...STATUSES.map((x) => ({ key: x, label: pretty(x), count: rows.filter((r) => r.status === x).length, hot: x === 'NEW' }))]} />
              <TextField size="small" placeholder="Search reference, truck, driver…" value={search} onChange={(e) => setSearch(e.target.value)}
                inputProps={{ 'aria-label': 'Search emergency reports' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
                sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: '12px' } }} />
            </Stack>
            <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
              {loading && !rows.length ? [0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={92} sx={{ borderRadius: '18px' }} />)
                : visible.length ? visible.map((r, i) => {
                  const step = NEXT_STEP[r.status];
                  const p = reportedParts(r.createdAt);
                  return (
                    <RecordCard
                      key={r.id}
                      index={i}
                      accent={tone(r.status)}
                      dim={!OPEN.includes(r.status)}
                      onClick={() => openDetails(r.id)}
                      lead={<LeadIcon icon={r.status === 'RESOLVED' ? CheckCircleIcon : r.status === 'NEW' ? NewReleasesIcon : ReportProblemIcon} color={tone(r.status)} />}
                      meta={(
                        <>
                          <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{r.reference}</Typography>
                          <Pill color={tone(r.status)}>{pretty(r.status)}</Pill>
                          <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {ago(r.createdAt)}{p ? ` · ${p.time}` : ''}</Typography>
                        </>
                      )}
                      title={pretty(r.category) || 'Emergency'}
                      body={r.description}
                      pills={(
                        <>
                          {r.vehicle?.registrationNumber && <Pill color={d.navy} icon={LocalShippingIcon}>{r.vehicle.registrationNumber}</Pill>}
                          {r.driver?.displayName && <Pill color={d.tone('secondary')} icon={PersonIcon}>{r.driver.displayName}</Pill>}
                          {r.driver?.phone && <Pill color={d.t.palette.text.secondary} icon={PhoneIcon}>{r.driver.phone}</Pill>}
                        </>
                      )}
                      actions={(
                        <>
                          {step && <Button size="small" variant="contained" disableElevation color={step[0] === 'RESOLVED' ? 'success' : 'primary'} onClick={() => setStatusOf(r.id, step[0])} sx={pillBtnSx}>{step[1]}</Button>}
                          <Button size="small" variant="outlined" startIcon={<VisibilityIcon />} onClick={() => openDetails(r.id)} sx={pillBtnSx}>View</Button>
                        </>
                      )}
                    />
                  );
                }) : (
                  <EmptyQueue icon={search.trim() || status || focus ? SearchIcon : CheckCircleIcon}
                    title={search.trim() || status || focus ? 'No reports match' : 'No emergency reports'}
                    text={search.trim() || status || focus ? 'Try another filter or search.' : 'Reports from drivers and the truck QR code appear here.'} />
                )}
            </Stack>
          </Glass>
        </>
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
                  <Card variant="outlined" sx={{ borderRadius: '14px' }}><CardContent>
                    <Typography variant="subtitle2" fontWeight={850} gutterBottom>Reporter</Typography>
                    <DetailRow label="Name" value={detail.reporterName || '—'} />
                    <DetailRow label="Phone" value={detail.reporterPhone || '—'} />
                    <DetailRow label="Reported" value={new Date(detail.createdAt).toLocaleString()} />
                    <DetailRow label="QR token" value={detail.qrToken || '—'} mono />
                  </CardContent></Card>
                </Grid>
                <Grid item xs={12} md={6}>
                  <Card variant="outlined" sx={{ borderRadius: '14px' }}><CardContent>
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
                <Box sx={{ borderRadius: '14px', overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ px: 1.5, py: 0.75, bgcolor: 'action.hover' }}>
                    <Typography variant="subtitle2" fontWeight={850}>Reporter location (satellite)</Typography>
                    <Typography variant="caption" color="text.secondary">{detail.gpsLat}, {detail.gpsLng}</Typography>
                  </Box>
                  <Box component="iframe" title="Reporter satellite map" src={`https://maps.google.com/maps?q=${detail.gpsLat},${detail.gpsLng}&t=k&z=18&output=embed`} sx={{ display: 'block', width: '100%', height: 220, border: 0 }} loading="lazy" />
                </Box>
              )}

              {Array.isArray(detail.photoKeys) && detail.photoKeys.length > 0 && (
                <Box><Typography variant="subtitle2" fontWeight={850} gutterBottom>Evidence</Typography><Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{detail.photoKeys.map((photo, index) => String(photo).startsWith('http') ? <Box key={photo} component="img" src={photo} alt={`Evidence ${index + 1}`} sx={{ width: 150, height: 110, objectFit: 'cover', borderRadius: '10px', border: '1px solid', borderColor: 'divider' }} /> : <Chip key={`${photo}-${index}`} label={`Photo ${index + 1}`} />)}</Stack></Box>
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
    </SheqShell>
  );
}

function InfoCard({ icon: Icon, label, value, hint }) {
  return (
    <Card variant="outlined" sx={{ height: '100%', borderRadius: '14px' }}>
      <CardContent sx={{ p: 1.4, '&:last-child': { pb: 1.4 } }}>
        <Stack direction="row" spacing={1.1} alignItems="flex-start">
          <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><Icon fontSize="small" /></Box>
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
