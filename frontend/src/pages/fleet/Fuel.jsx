import { useEffect, useState, useCallback } from 'react';
import IssueFuelDialog from '../../components/fleet/IssueFuelDialog.jsx';
import { Box, Card, CardContent, Button, Stack, TextField, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions, Grid, Chip, Typography, Table, TableHead, TableRow, TableCell, TableBody } from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';

const statusColor = (s) => ({ REQUESTED: 'info', APPROVED: 'primary', ISSUED: 'warning', REJECTED: 'error', RECONCILED: 'success' }[s] || 'default');

// Local until these move into _ui.jsx alongside PageHero/pageSx.
const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
function chipSx(color) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };
const headSx = { '& th': { fontWeight: 800, color: 'text.secondary', borderColor: (t) => alpha(t.palette.divider, 0.6) } };
const rowSx = { '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5) } };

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

  return (
    <Box sx={embedded ? undefined : pageSx}>
      {embedded ? (
        can('fleet.fuel.request') && <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}><Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none' }}>{L('Fuel request')}</Button></Stack>
      ) : (
        <PageHero title={L('Fuel')} subtitle={L('Fuel requests, allocation, and expected-vs-actual variance.')}
          action={can('fleet.fuel.request') && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none' }}>{L('Fuel request')}</Button>} />
      )}

      <Card sx={{ ...softCard, mb: 2 }}><CardContent>
        <Typography variant="subtitle2" fontWeight={900} gutterBottom>{L('Fuel variance check')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
          <SearchableTruckSelect vehicles={vehicles} value={vf.vehicleId} onChange={(id) => setVf((f) => ({ ...f, vehicleId: id }))} label={L('Vehicle')} sx={{ minWidth: 240, maxWidth: 360, '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }} />
          <TextField size="small" type="number" label={L('Distance (km)')} value={vf.distanceKm} onChange={(e) => setVf((f) => ({ ...f, distanceKm: e.target.value }))} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }} />
          <Button variant="outlined" onClick={runVariance} sx={btnSx}>{L('Compute')}</Button>
          {variance && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip label={`${L('Expected')} ${variance.expectedLitres}L`} size="small" sx={chipSx('default')} />
            <Chip label={`${L('Actual')} ${variance.actualLitres}L`} size="small" sx={chipSx('default')} />
            <Chip label={`${variance.varianceLitres}L (${variance.variancePercent}%)`} size="small" sx={chipSx(variance.overConsumed ? 'error' : 'success')} />
            <Chip label={`${variance.actualKmPerLitre} km/L`} size="small" sx={chipSx('info')} />
          </Stack>}
        </Stack>
      </CardContent></Card>

      <Card sx={{ ...softCard, overflow: 'hidden' }}>
        <Box sx={{ overflowX: 'auto' }}><Table size="small">
          <TableHead><TableRow sx={headSx}><TableCell>{L('Vehicle')}</TableCell><TableCell>{L('Requested')}</TableCell><TableCell>{L('Expected')}</TableCell><TableCell>{L('Station')}</TableCell><TableCell>{L('Status')}</TableCell><TableCell align="right">{L('Actions')}</TableCell></TableRow></TableHead>
          <TableBody>
            {rows.map((r) => {
              const veh = vehicles.find((v) => v.id === r.vehicleId);
              return (
                <TableRow key={r.id} hover sx={rowSx}>
                  <TableCell>{veh?.registrationNumber || '—'}{r.isEmergency && <Chip size="small" label={L('EMG')} sx={{ ...chipSx('error'), ml: 1 }} />}</TableCell>
                  <TableCell>{r.requestedLitres ?? '—'} L</TableCell>
                  <TableCell>{r.expectedLitres ?? '—'} L</TableCell>
                  <TableCell>{r.stationName || '—'}<Typography variant="caption" color="text.secondary" display="block">{r.loadState && r.loadState !== 'UNKNOWN' ? C(r.loadState) : ''}</Typography></TableCell>
                  <TableCell><Chip size="small" label={r.status === 'RECONCILED' ? L('Fuelled') : r.status === 'ISSUED' ? L('Issued, fill not recorded') : C(r.status)} sx={chipSx(statusColor(r.status))} /></TableCell>
                  <TableCell align="right"><Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    {r.status === 'REQUESTED' && can('fleet.fuel.allocate') && <><Button size="small" onClick={() => decide(r.id, 'APPROVE')} sx={btnSx}>{L('Approve')}</Button><Button size="small" color="error" onClick={() => decide(r.id, 'REJECT')} sx={btnSx}>{L('Reject')}</Button></>}
                    {['APPROVED', 'ISSUED'].includes(r.status) && can('fleet.fuel.issue') && <Button size="small" variant="contained" color="warning" disableElevation onClick={() => setIssuing(r)} sx={btnSx}>{r.status === 'ISSUED' ? L('Record fill') : L('Issue')}</Button>}
                  </Stack></TableCell>
                </TableRow>
              );
            })}
            {!loading && !rows.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>{L('No fuel requests yet.')}</Typography></TableCell></TableRow>}
          </TableBody>
        </Table></Box>
      </Card>

      <IssueFuelDialog
        open={!!issuing}
        request={issuing}
        truckLabel={vehicles.find((v) => v.id === issuing?.vehicleId)?.registrationNumber || ''}
        onClose={() => setIssuing(null)}
        onSaved={load}
      />
      <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{L('Fuel request')}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={6}><SearchableTruckSelect vehicles={vehicles} value={form.vehicleId} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id }))} label={L('Vehicle')} disabled={!!myTruck?.vehicle} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Requested litres')} value={form.requestedLitres} onChange={(e) => setForm((f) => ({ ...f, requestedLitres: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Distance (km)')} value={form.distanceKm} onChange={(e) => setForm((f) => ({ ...f, distanceKm: e.target.value }))} helperText={L('Used to compute expected litres')} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" label={L('Station')} value={form.stationName} onChange={(e) => setForm((f) => ({ ...f, stationName: e.target.value }))} /></Grid>
            {!!myTruck?.activeTrip?.fuelPoints?.length && <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label={L('Planned refuelling point')} value={form.fuelPointId} onChange={(e) => { const id = e.target.value; const p = myTruck.activeTrip.fuelPoints.find((x) => x.id === id); setForm((f) => ({ ...f, fuelPointId: id, stationName: p?.stationName || p?.locationName || f.stationName })); }}><MenuItem value="">{L('Other / unplanned')}</MenuItem>{myTruck.activeTrip.fuelPoints.map((p) => <MenuItem key={p.id} value={p.id}>{p.sequence}. {p.locationName}{p.expectedLitres ? ` · ${Number(p.expectedLitres)} L` : ''}</MenuItem>)}</TextField></Grid>}
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label={L('Truck load state')} value={form.loadState} onChange={(e) => setForm((f) => ({ ...f, loadState: e.target.value }))}><MenuItem value="UNKNOWN">{L('Not specified')}</MenuItem><MenuItem value="EMPTY">{L('Empty')}</MenuItem><MenuItem value="LOADED">{L('Loaded')}</MenuItem></TextField></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label={L('Reason')} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField select fullWidth size="small" label={L('Emergency?')} value={String(form.isEmergency)} onChange={(e) => setForm((f) => ({ ...f, isEmergency: e.target.value === 'true' }))}><MenuItem value="false">{L('No')}</MenuItem><MenuItem value="true">{L('Yes')}</MenuItem></TextField></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setDialog(false)} sx={btnSx}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={!form.vehicleId} onClick={create} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Create')}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}