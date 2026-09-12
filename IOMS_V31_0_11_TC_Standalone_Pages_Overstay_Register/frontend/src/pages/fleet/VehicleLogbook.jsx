import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Chip, Typography, Stack, TextField, MenuItem, Button, Table, TableHead, TableRow, TableCell, TableBody,
  Dialog, DialogTitle, DialogContent, DialogActions, Alert,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import OpacityIcon from '@mui/icons-material/OpacityOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import TrendingDownIcon from '@mui/icons-material/TrendingDownOutlined';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, PageHero } from './_ui.jsx';

const TYPES = ['FUEL', 'OIL', 'REPAIR', 'SERVICE', 'DEFECT'];
const fmt = (d) => (d ? new Date(d).toLocaleDateString() : '—');

export default function VehicleLogbook() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const { can } = useFleetPermissions();
  const [vehicles, setVehicles] = useState([]);
  const [vehicleId, setVehicleId] = useState('');
  const [data, setData] = useState({ rows: [], summary: {}, vehicle: null });
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState({ type: 'FUEL' });
  const [saving, setSaving] = useState(false);

  const canVerify = can('fleet.logbook.verify');
  const canAuthorize = can('fleet.logbook.authorize');

  useEffect(() => { api.get('/fleet/vehicles', { _silent: true }).then((r) => setVehicles(r.data.data || [])).catch(() => {}); }, []);
  const load = useCallback(async () => {
    try { const r = await api.get('/fleet/logbook', { params: vehicleId ? { vehicleId } : {}, _silent: true }); setData(r.data.data || { rows: [], summary: {} }); }
    catch { setData({ rows: [], summary: {} }); }
  }, [vehicleId]);
  useEffect(() => { load(); }, [load]);

  const s = data.summary || {};
  const create = async () => {
    if (!form.vehicleId && !vehicleId) return toast.error(L('Choose a vehicle'));
    setSaving(true);
    try {
      const payload = { ...form, vehicleId: form.vehicleId || vehicleId };
      ['startOdometer', 'endOdometer', 'fuelLitres', 'fuelOdometer', 'fuelCost', 'oilLitres', 'oilOdometer', 'repairCost'].forEach((k) => { if (payload[k] !== undefined && payload[k] !== '') payload[k] = Number(payload[k]); });
      await api.post('/fleet/logbook', payload, { _silent: true });
      toast.success(L('Logbook entry added')); setDialog(false); setForm({ type: 'FUEL' }); load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not add entry')); }
    finally { setSaving(false); }
  };
  const act = async (row, action) => {
    try { await api.patch(`/fleet/logbook/${row.id}`, { action }, { _silent: true }); toast.success(C(action)); load(); }
    catch (e) { toast.error(e.response?.data?.message || L('Failed')); }
  };

  return (
    <Box sx={pageSx}>
      <PageHero
        title={L('Vehicle Logbook')}
        subtitle={L('Fuel, oil and repair history per truck — with automatic distance, consumption and cost-per-km calculations tied to trips.')}
        action={can('fleet.logbook.submit') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({ type: 'FUEL', vehicleId }); setDialog(true); }}>{L('Add entry')}</Button>}
      />

      <Card sx={{ p: 2, mb: 2 }}>
        <SearchableTruckSelect
          vehicles={vehicles}
          value={vehicleId}
          onChange={setVehicleId}
          allowAll
          allLabel={L('All trucks')}
          label={L('Truck')}
          sx={{ minWidth: 280, maxWidth: 420 }}
        />
      </Card>

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Total km')} value={s.totalKm != null ? Number(s.totalKm).toLocaleString() : '—'} icon={RouteIcon} color="primary" /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Total fuel (L)')} value={s.totalFuel != null ? Number(s.totalFuel).toLocaleString() : '—'} icon={LocalGasStationIcon} color="info" /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Avg km / L')} value={s.avgKmPerLitre != null ? Number(s.avgKmPerLitre).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'} icon={SpeedIcon} color="success" hint={s.expectedFuel ? `${L('Expected')} ${Number(s.expectedFuel).toLocaleString()} L` : undefined} /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Fuel variance (L)')} value={s.fuelVariance != null ? Number(s.fuelVariance).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'} icon={TrendingDownIcon} color={s.fuelVariance > 0 ? 'warning' : 'success'} hint={L('Actual − expected')} /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Oil consumed (L)')} value={s.oilConsumed != null ? Number(s.oilConsumed).toLocaleString() : '—'} icon={OpacityIcon} color="secondary" /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Repair cost')} value={s.repairCost ? money(s.repairCost) : '—'} icon={BuildIcon} color="warning" /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Cost / km')} value={s.costPerKm ? money(s.costPerKm) : '—'} icon={SpeedIcon} color="primary" /></Grid>
        <Grid item xs={6} sm={6} md={3}><StatCard label={L('Open jobs')} value={s.openJobs != null ? Number(s.openJobs).toLocaleString() : '—'} icon={BuildIcon} color={s.openJobs ? 'error' : 'success'} /></Grid>
      </Grid>

      <Card>
        <CardContent>
          <Table size="small">
            <TableHead><TableRow><TableCell>{L('Date')}</TableCell><TableCell>{L('Type')}</TableCell><TableCell>{L('Distance')}</TableCell><TableCell>{L('Fuel/Oil')}</TableCell><TableCell>{L('Odometer')}</TableCell><TableCell>{L('Cost')}</TableCell><TableCell>{L('Status')}</TableCell><TableCell align="right">{L('Actions')}</TableCell></TableRow></TableHead>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{fmt(r.entryDate, lang)}</TableCell>
                  <TableCell><Chip size="small" label={C(r.type)} /></TableCell>
                  <TableCell>{r.distanceKm ? `${r.distanceKm} km` : '—'}</TableCell>
                  <TableCell>{r.fuelLitres ? `${r.fuelLitres} L` : r.oilLitres ? `${r.oilLitres} L oil` : '—'}</TableCell>
                  <TableCell>{r.fuelOdometer || r.endOdometer || r.oilOdometer || '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.fuelCost ? money(r.fuelCost) : r.repairCost ? money(r.repairCost) : '—'}</TableCell>
                  <TableCell><Chip size="small" color={r.status === 'AUTHORIZED' ? 'success' : r.status === 'REJECTED' ? 'error' : 'default'} label={C(r.status)} /></TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      {canVerify && r.status === 'SUBMITTED' && <Button size="small" onClick={() => act(r, 'VERIFY')}>{L('Verify')}</Button>}
                      {canAuthorize && ['SUBMITTED', 'VERIFIED'].includes(r.status) && <Button size="small" color="success" onClick={() => act(r, 'AUTHORIZE')}>{L('Authorize')}</Button>}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
              {!data.rows.length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 2 }}>{L('No logbook entries yet.')}</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 850 }}>{L('Add logbook entry')}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}><SearchableTruckSelect vehicles={vehicles} value={form.vehicleId || vehicleId} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id }))} label={L('Truck')} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label={L('Type')} value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>{TYPES.map((t) => <MenuItem key={t} value={t}>{C(t)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Start odometer')} value={form.startOdometer || ''} onChange={(e) => setForm((f) => ({ ...f, startOdometer: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('End odometer')} value={form.endOdometer || ''} onChange={(e) => setForm((f) => ({ ...f, endOdometer: e.target.value }))} /></Grid>
            {form.type === 'FUEL' && <>
              <Grid item xs={4}><TextField fullWidth size="small" type="number" label={L('Fuel litres')} value={form.fuelLitres || ''} onChange={(e) => setForm((f) => ({ ...f, fuelLitres: e.target.value }))} /></Grid>
              <Grid item xs={4}><TextField fullWidth size="small" type="number" label={L('Fuel odometer')} value={form.fuelOdometer || ''} onChange={(e) => setForm((f) => ({ ...f, fuelOdometer: e.target.value }))} /></Grid>
              <Grid item xs={4}><TextField fullWidth size="small" type="number" label={L('Fuel cost')} value={form.fuelCost || ''} onChange={(e) => setForm((f) => ({ ...f, fuelCost: e.target.value }))} /></Grid>
              <Grid item xs={12}><TextField fullWidth size="small" label={L('Fuel station')} value={form.fuelStation || ''} onChange={(e) => setForm((f) => ({ ...f, fuelStation: e.target.value }))} /></Grid>
            </>}
            {form.type === 'OIL' && <>
              <Grid item xs={6}><TextField fullWidth size="small" type="number" label={L('Oil litres')} value={form.oilLitres || ''} onChange={(e) => setForm((f) => ({ ...f, oilLitres: e.target.value }))} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" label={L('Oil type')} value={form.oilType || ''} onChange={(e) => setForm((f) => ({ ...f, oilType: e.target.value }))} /></Grid>
            </>}
            {['REPAIR', 'SERVICE', 'DEFECT'].includes(form.type) && <>
              <Grid item xs={12}><TextField fullWidth size="small" label={L('Description')} value={form.repairDescription || ''} onChange={(e) => setForm((f) => ({ ...f, repairDescription: e.target.value }))} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" label={L('Parts used')} value={form.partsUsed || ''} onChange={(e) => setForm((f) => ({ ...f, partsUsed: e.target.value }))} /></Grid>
              <Grid item xs={3}><TextField fullWidth size="small" type="number" label={L('Repair cost')} value={form.repairCost || ''} onChange={(e) => setForm((f) => ({ ...f, repairCost: e.target.value }))} /></Grid>
              <Grid item xs={3}><TextField fullWidth size="small" label={L('WS job #')} value={form.workshopJobNumber || ''} onChange={(e) => setForm((f) => ({ ...f, workshopJobNumber: e.target.value }))} /></Grid>
            </>}
          </Grid>
          <Alert severity="info" sx={{ mt: 2 }}>{L("The odometer can't be recorded below the last reading, and duplicate fuel transactions are blocked.")}</Alert>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setDialog(false)} disabled={saving}>{L('Cancel')}</Button>
          <Button variant="contained" onClick={create} disabled={saving}>{saving ? L('Saving…') : L('Add entry')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
