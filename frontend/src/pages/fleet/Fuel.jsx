import { useEffect, useMemo, useState, useCallback } from 'react';
import IssueFuelDialog from '../../components/fleet/IssueFuelDialog.jsx';
import { Box, Card, Button, Stack, TextField, MenuItem, DialogContent, Grid, Typography, Skeleton } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import PendingIcon from '@mui/icons-material/HourglassTopRounded';
import IssueIcon from '@mui/icons-material/LocalGasStationOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import EmergencyIcon from '@mui/icons-material/WarningAmberRounded';
import VarianceIcon from '@mui/icons-material/SpeedRounded';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import StationPicker from '../../components/fleet/StationPicker.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';
import { CountPills, KpiCard, ModernTable, Panel, cardSx } from '../finance/modernUi.jsx';
import { Tag, btnSx } from '../fuel/_fuelUi.jsx';
import { TYPE } from '../../theme/typeScale.js';

const STATUS_TONE = { REQUESTED: 'info', APPROVED: 'primary', ISSUED: 'warning', REJECTED: 'error', RECONCILED: 'success' };
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '10px' } };
const num = (v) => (v == null || v === '' ? null : Number(v));
const litresText = (v) => (num(v) == null ? '—' : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} L`);
const dayText = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** Placeholder rows while the requests load. */
function RowsShimmer({ label }) {
  return (
    <Stack spacing={1.25} aria-label={label} role="status" sx={{ p: 1 }}>
      <Skeleton variant="rounded" height={36} sx={{ borderRadius: '8px' }} />
      {[0, 1, 2, 3].map((i) => (
        <Stack key={i} direction="row" spacing={2} alignItems="center">
          <Skeleton variant="rounded" width={120} height={20} />
          <Skeleton variant="rounded" width={70} height={20} />
          <Skeleton variant="rounded" width={70} height={20} />
          <Skeleton variant="rounded" sx={{ flex: 1 }} height={20} />
          <Skeleton variant="rounded" width={80} height={24} />
        </Stack>
      ))}
    </Stack>
  );
}

/** `embedded`: shown as the Requests tab of the Fuel module, which has its own header. */
export default function Fuel({ embedded = false }) {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState({ vehicleId: '', tripId: '', fuelPointId: '', loadState: 'UNKNOWN', requestedLitres: '', distanceKm: '', stationName: '', reason: '', isEmergency: false });
  const [variance, setVariance] = useState(null);
  const [issuing, setIssuing] = useState(null); // the approved request being filled
  const [myTruck, setMyTruck] = useState(null);
  const [vf, setVf] = useState({ vehicleId: '', distanceKm: '' });
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/fuel/requests'); setRows(data.data || []); } catch { setRows([]); } finally { setLoading(false); }
  }, []);
  const { user } = useAuth();
  const isDriver = user?.role === 'DRIVER';
  useEffect(() => {
    load();
    Promise.all([
      api.get('/fleet/vehicles').catch(() => ({ data: { data: [] } })),
      // Only a driver has a truck of their own to pre-fill the request with.
      isDriver ? api.get('/fleet/me/my-truck', { _silent: true }).catch(() => ({ data: { data: null } })) : Promise.resolve({ data: { data: null } }),
    ]).then(([vr, mr]) => {
      const own = mr.data?.data || null; setMyTruck(own);
      const list = vr.data?.data || [];
      if (own?.vehicle && !list.some((v) => v.id === own.vehicle.id)) list.push(own.vehicle);
      setVehicles(list);
      if (own?.vehicle) setForm((f) => ({ ...f, vehicleId: f.vehicleId || own.vehicle.id, tripId: f.tripId || own.activeTrip?.id || '', distanceKm: f.distanceKm || own.activeTrip?.standardDistanceKm || own.activeTrip?.route?.distanceKm || '' }));
    });
  }, [load, isDriver]);

  const create = async () => {
    try { await api.post('/fleet/fuel/requests', { ...form, requestedLitres: form.requestedLitres ? Number(form.requestedLitres) : undefined, distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined }, { _silent: true }); toast.success(L('Fuel request created')); setDialog(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not create request')); }
  };
  const decide = async (id, action) => { try { await api.post(`/fleet/fuel/requests/${id}/decide`, { action }); toast.success(C(action)); load(); } catch (e) { toast.error(e.response?.data?.message || L('Failed')); } };
  const runVariance = async () => {
    if (!vf.vehicleId || !vf.distanceKm) return;
    try { const { data } = await api.get('/fleet/fuel/variance', { params: vf }); setVariance(data.data); } catch (e) { toast.error(e.response?.data?.message || L('Failed')); }
  };

  const regOf = (id) => vehicles.find((v) => v.id === id)?.registrationNumber || '—';
  const statusLabel = (s) => (s === 'RECONCILED' ? L('Fuelled') : s === 'ISSUED' ? L('Issued, fill not recorded') : s === 'REQUESTED' ? L('Waiting approval') : C(s));

  const counts = useMemo(() => {
    const by = (list) => rows.filter((r) => list.includes(r.status));
    const fuelled = by(['RECONCILED']);
    return {
      all: rows.length,
      waiting: by(['REQUESTED']).length,
      toIssue: by(['APPROVED', 'ISSUED']).length,
      fuelled: fuelled.length,
      fuelledLitres: fuelled.reduce((s, r) => s + (num(r.approvedLitres ?? r.requestedLitres) || 0), 0),
      rejected: by(['REJECTED']).length,
      emergency: rows.filter((r) => r.isEmergency && !['RECONCILED', 'REJECTED'].includes(r.status)).length,
    };
  }, [rows]);

  const FILTERS = {
    all: () => true,
    waiting: (r) => r.status === 'REQUESTED',
    toIssue: (r) => ['APPROVED', 'ISSUED'].includes(r.status),
    fuelled: (r) => r.status === 'RECONCILED',
    rejected: (r) => r.status === 'REJECTED',
  };
  const shown = rows.filter(FILTERS[filter] || FILTERS.all);

  const newButton = can('fleet.fuel.request') && (
    <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={btnSx}>{L('Fuel request')}</Button>
  );

  const columns = [
    {
      key: 'vehicle', label: L('Vehicle'), render: (r) => (
        <Stack spacing={0.25}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography fontWeight={800} sx={{ fontSize: TYPE.body }}>{regOf(r.vehicleId)}</Typography>
            {r.isEmergency && <Tag tone="error">{L('EMG')}</Tag>}
          </Stack>
          {r.createdAt && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{dayText(r.createdAt)}</Typography>}
        </Stack>
      ),
    },
    { key: 'requestedLitres', label: L('Requested'), align: 'right', render: (r) => <Typography fontWeight={700} sx={{ fontSize: TYPE.body }}>{litresText(r.requestedLitres)}</Typography> },
    { key: 'expectedLitres', label: L('Expected'), align: 'right', render: (r) => litresText(r.expectedLitres) },
    {
      key: 'station', label: L('Station'), render: (r) => (
        <Stack spacing={0.25}>
          <Typography sx={{ fontSize: TYPE.body }}>{r.stationName || '—'}</Typography>
          {r.loadState && r.loadState !== 'UNKNOWN' && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{C(r.loadState)}</Typography>}
        </Stack>
      ),
    },
    { key: 'status', label: L('Status'), render: (r) => <Tag tone={STATUS_TONE[r.status] || 'primary'}>{statusLabel(r.status)}</Tag> },
    {
      key: 'actions', label: L('Actions'), align: 'right', render: (r) => (
        <Stack direction="row" spacing={0.75} justifyContent="flex-end">
          {r.status === 'REQUESTED' && can('fleet.fuel.allocate') && (
            <>
              <Button size="small" variant="contained" color="success" disableElevation onClick={() => decide(r.id, 'APPROVE')} sx={btnSx}>{L('Approve')}</Button>
              <Button size="small" variant="outlined" color="error" onClick={() => decide(r.id, 'REJECT')} sx={btnSx}>{L('Reject')}</Button>
            </>
          )}
          {['APPROVED', 'ISSUED'].includes(r.status) && can('fleet.fuel.issue') && <Button size="small" variant="contained" color="warning" disableElevation onClick={() => setIssuing(r)} sx={btnSx}>{r.status === 'ISSUED' ? L('Record fill') : L('Issue')}</Button>}
          {!['REQUESTED', 'APPROVED', 'ISSUED'].includes(r.status) && <Typography color="text.disabled" sx={{ fontSize: TYPE.small }}>—</Typography>}
        </Stack>
      ),
    },
  ];

  return (
    <Box sx={embedded ? undefined : pageSx}>
      {!embedded && <PageHero title={L('Fuel')} subtitle={L('Fuel requests, allocation, and expected-vs-actual variance.')} action={newButton} />}

      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <KpiCard icon={PendingIcon} color="#3b82f6" label={L('Waiting approval')} value={counts.waiting} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{L('Requests to decide')}</Typography>} />
          <KpiCard icon={IssueIcon} color="#f59e0b" label={L('To issue')} value={counts.toIssue} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{L('Approved, fill not recorded')}</Typography>} />
          <KpiCard icon={DoneIcon} color="#10b981" label={L('Fuelled')} value={counts.fuelled} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`${litresText(counts.fuelledLitres)} ${L('approved')}`}</Typography>} />
          <KpiCard icon={EmergencyIcon} color="#ef4444" label={L('Open emergencies')} value={counts.emergency} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{L('Not yet fuelled')}</Typography>} />
        </Box>

        <Panel
          icon={VarianceIcon}
          title={L('Fuel variance check')}
          hint={L('Expected litres for a distance against what the truck actually used')}
          sx={{ height: 'auto' }}
        >
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap">
            <SearchableTruckSelect vehicles={vehicles} value={vf.vehicleId} onChange={(id) => setVf((f) => ({ ...f, vehicleId: id }))} label={L('Vehicle')} sx={{ minWidth: 240, flex: { md: '0 1 320px' }, ...fieldSx }} />
            <TextField size="small" type="number" label={L('Distance (km)')} value={vf.distanceKm} onChange={(e) => setVf((f) => ({ ...f, distanceKm: e.target.value }))} sx={{ width: { md: 170 }, ...fieldSx }} />
            <Button variant="outlined" onClick={runVariance} disabled={!vf.vehicleId || !vf.distanceKm} sx={btnSx}>{L('Compute')}</Button>
            {variance && (
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ ml: { md: 1 } }}>
                <Tag tone="info">{`${L('Expected')} ${variance.expectedLitres} L`}</Tag>
                <Tag tone="secondary">{`${L('Actual')} ${variance.actualLitres} L`}</Tag>
                <Tag tone={variance.overConsumed ? 'error' : 'success'}>{`${variance.varianceLitres} L (${variance.variancePercent}%)`}</Tag>
                <Tag tone="primary">{`${variance.actualKmPerLitre} km/L`}</Tag>
              </Stack>
            )}
          </Stack>
        </Panel>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <Box sx={{ flex: 1 }}>
            <CountPills
              value={filter}
              onChange={setFilter}
              items={[
                ['all', L('All'), 'primary', counts.all],
                ['waiting', L('Waiting approval'), 'info', counts.waiting],
                ['toIssue', L('To issue'), 'warning', counts.toIssue],
                ['fuelled', L('Fuelled'), 'success', counts.fuelled],
                ['rejected', L('Rejected'), 'error', counts.rejected],
              ]}
            />
          </Box>
          {embedded && newButton}
        </Stack>

        <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
          {loading && !rows.length ? <RowsShimmer label={L('Loading fuel requests')} /> : (
            <ModernTable
              rows={shown}
              noun={L('requests')}
              empty={filter === 'all' ? L('No fuel requests yet.') : L('No requests in this view.')}
              columns={columns}
            />
          )}
        </Card>
      </Stack>

      <IssueFuelDialog
        open={!!issuing}
        request={issuing}
        truckLabel={vehicles.find((v) => v.id === issuing?.vehicleId)?.registrationNumber || ''}
        onClose={() => setIssuing(null)}
        onSaved={load}
      />
      <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px', backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 850, fontSize: TYPE.section }}>{L('Fuel request')}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={6}><SearchableTruckSelect vehicles={vehicles} value={form.vehicleId} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id }))} label={L('Vehicle')} disabled={!!myTruck?.vehicle} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Requested litres')} value={form.requestedLitres} onChange={(e) => setForm((f) => ({ ...f, requestedLitres: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Distance (km)')} value={form.distanceKm} onChange={(e) => setForm((f) => ({ ...f, distanceKm: e.target.value }))} helperText={L('Used to compute expected litres')} /></Grid>
            <Grid item xs={6}><StationPicker label={L('Station')} value={form.stationName} onChange={(st, name) => setForm((f) => ({ ...f, stationName: st ? st.name : name }))} /></Grid>
            {!!myTruck?.activeTrip?.fuelPoints?.length && <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label={L('Planned refuelling point')} value={form.fuelPointId} onChange={(e) => { const id = e.target.value; const p = myTruck.activeTrip.fuelPoints.find((x) => x.id === id); setForm((f) => ({ ...f, fuelPointId: id, stationName: p?.stationName || p?.locationName || f.stationName })); }}><MenuItem value="">{L('Other / unplanned')}</MenuItem>{myTruck.activeTrip.fuelPoints.map((p) => <MenuItem key={p.id} value={p.id}>{p.sequence}. {p.locationName}{p.expectedLitres ? ` · ${Number(p.expectedLitres)} L` : ''}</MenuItem>)}</TextField></Grid>}
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label={L('Truck load state')} value={form.loadState} onChange={(e) => setForm((f) => ({ ...f, loadState: e.target.value }))}><MenuItem value="UNKNOWN">{L('Not specified')}</MenuItem><MenuItem value="EMPTY">{L('Empty')}</MenuItem><MenuItem value="LOADED">{L('Loaded')}</MenuItem></TextField></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label={L('Reason')} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField select fullWidth size="small" label={L('Emergency?')} value={String(form.isEmergency)} onChange={(e) => setForm((f) => ({ ...f, isEmergency: e.target.value === 'true' }))}><MenuItem value="false">{L('No')}</MenuItem><MenuItem value="true">{L('Yes')}</MenuItem></TextField></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setDialog(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={!form.vehicleId} onClick={create} sx={btnSx}>{L('Create')}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
