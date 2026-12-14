import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Box, ButtonBase, Grid, IconButton, Skeleton, Tooltip, Typography, Stack, TextField, MenuItem, Button, DialogContent, Alert,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import OpacityIcon from '@mui/icons-material/OpacityOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import TrendingDownIcon from '@mui/icons-material/TrendingDownOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import HandymanIcon from '@mui/icons-material/HandymanOutlined';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';

const TYPES = ['FUEL', 'OIL', 'REPAIR', 'SERVICE', 'DEFECT'];
/** The filter adds TRIP: a trip's distance, written by the post-trip checklist (never typed). */
const FILTER_TYPES = ['TRIP', ...TYPES];
/** Where an entry came from. Exported for the tests. */
export const SOURCE_LOOK = {
  POST_TRIP: ['Post-trip check', '#7c3aed'],
  FUEL_RECORD: ['Fuel record', '#0891b2'],
  WORKSHOP: ['Workshop job', '#f59e0b'],
  MANUAL: ['Typed in', '#64748b'],
};
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const num = (v, digits = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: digits }));
/** Each entry type's look: icon and colour. */
export const TYPE_LOOK = {
  FUEL: [LocalGasStationIcon, '#0891b2'], OIL: [OpacityIcon, '#db2777'], REPAIR: [BuildIcon, '#f59e0b'],
  SERVICE: [HandymanIcon, '#4f46e5'], DEFECT: [ReportProblemIcon, '#dc2626'], TRIP: [RouteIcon, '#4f46e5'],
};
const STATUS_COLOUR = { SUBMITTED: '#64748b', VERIFIED: '#0891b2', AUTHORIZED: '#16a34a', REJECTED: '#dc2626', RECORDED: '#0891b2', RELEASED: '#16a34a' };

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
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState('');

  const canVerify = can('fleet.logbook.verify');
  const canAuthorize = can('fleet.logbook.authorize');

  useEffect(() => { api.get('/fleet/vehicles', { _silent: true }).then((r) => setVehicles(r.data.data || [])).catch(() => {}); }, []);
  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await api.get('/fleet/logbook', { params: vehicleId ? { vehicleId } : {}, _silent: true }); setData(r.data.data || { rows: [], summary: {} }); }
    catch { setData({ rows: [], summary: {} }); }
    finally { setLoading(false); }
  }, [vehicleId]);
  useEffect(() => { load(); }, [load]);

  const s = data.summary || {};
  const rows = data.rows || [];
  const typeCounts = useMemo(() => Object.fromEntries(FILTER_TYPES.map((t) => [t, rows.filter((r) => r.type === t).length])), [rows]);
  const shown = useMemo(() => (type ? rows.filter((r) => r.type === type) : rows), [rows, type]);
  const openAdd = () => { setForm({ type: TYPES.includes(type) ? type : 'FUEL', vehicleId }); setDialog(true); };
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
      <Deck label="Vehicle Logbook">
      <PageTitle icon={MenuBookIcon} title={L('Vehicle Logbook')} lede={L('Filled from the post-trip checklist, fuel records and workshop jobs; distance, consumption and cost per km are worked out from them.')}>
        <SearchableTruckSelect vehicles={vehicles} value={vehicleId} onChange={setVehicleId} allowAll allLabel={L('All trucks')} label={L('Truck')} sx={{ width: { xs: '100%', sm: 280 } }} />
        <Tooltip title={L('Refresh')}><span><IconButton aria-label="Refresh logbook" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
        {can('fleet.logbook.submit') && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openAdd} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>{L('Add entry')}</Button>}
      </PageTitle>

      {/* ── Figures: distance and fuel, then oil, repairs and jobs ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' } }}>
        <FigureTile icon={RouteIcon} color="#4f46e5" value={loading ? null : num(s.totalKm)} label={L('Total km')} hint="Distance recorded in the logbook" />
        <FigureTile icon={LocalGasStationIcon} color="#0891b2" value={loading ? null : num(s.totalFuel)} label={L('Total fuel (L)')} />
        <FigureTile icon={SpeedIcon} color="#16a34a" value={loading ? null : num(s.avgKmPerLitre, 2)} label={L('Avg km / L')} hint={s.expectedFuel ? `${L('Expected')} ${num(s.expectedFuel)} L` : undefined} />
        <FigureTile icon={TrendingDownIcon} color={s.fuelVariance > 0 ? '#dc2626' : '#16a34a'} value={loading ? null : num(s.fuelVariance, 2)} label={L('Fuel variance (L)')} hint={L('Actual − expected')} />
        <FigureTile icon={OpacityIcon} color="#db2777" value={loading ? null : num(s.oilConsumed)} label={L('Oil consumed (L)')} />
        <FigureTile icon={BuildIcon} color="#f59e0b" value={loading ? null : (s.repairCost ? money(s.repairCost) : '—')} label={L('Repair cost')} />
        <FigureTile icon={PaymentsIcon} color="#7c3aed" value={loading ? null : (s.costPerKm ? money(s.costPerKm) : '—')} label={L('Cost / km')} />
        <FigureTile icon={HandymanIcon} color={s.openJobs ? '#dc2626' : '#16a34a'} value={loading ? null : num(s.openJobs)} label={L('Open jobs')} hint="Workshop jobs still open on these trucks" />
      </Box>

      <Glass sx={{ overflow: 'hidden' }}>
        {/* ── Toolbar: the kind of entry ── */}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ px: 1.75, pt: 1.75, pb: 1.25 }}>
          <Box>
            <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{L('Entries')}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{shown.length} of {rows.length} · newest first</Typography>
          </Box>
          <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto' }} role="group" aria-label="Entry type">
            {['', ...FILTER_TYPES].map((key) => {
              const active = type === key;
              const colour = key ? TYPE_LOOK[key][1] : '#4f46e5';
              return (
                <ButtonBase key={key || 'all'} onClick={() => setType(key)} aria-pressed={active}
                  sx={{ flexShrink: 0, gap: 0.6, px: 1.2, py: 0.7, borderRadius: '10px', fontSize: 12.5, fontWeight: 750, border: '1px solid', borderColor: active ? colour : 'divider', color: active ? '#fff' : 'text.primary', bgcolor: active ? colour : 'background.paper' }}>
                  {key ? C(key) : L('All')} <Box component="span" sx={{ opacity: 0.75 }}>{key ? typeCounts[key] : rows.length}</Box>
                </ButtonBase>
              );
            })}
          </Stack>
        </Stack>
        <Box sx={{ overflowX: 'auto' }}>
          <Box component="table" sx={{
            width: '100%', minWidth: 860, borderCollapse: 'collapse',
            '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1.25, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
            '& td': { px: 1.25, py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle', fontSize: 13.5 },
            '& td.num, & th.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
            '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          }}
          >
            <thead><tr><th>{L('Date')}</th><th>{L('Type')}</th><th>{L('Truck')}</th><th className="num">{L('Distance')}</th><th className="num">{L('Fuel/Oil')}</th><th className="num">{L('Odometer')}</th><th className="num">{L('Cost')}</th><th>{L('Status')}</th><th aria-label={L('Actions')} /></tr></thead>
            <tbody>
              {loading && !rows.length && [0, 1, 2].map((k) => <tr key={k}><td colSpan={9}><Skeleton height={34} /></td></tr>)}
              {shown.map((r) => {
                const [Icon, colour] = TYPE_LOOK[r.type] || [BuildIcon, '#64748b'];
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmt(r.entryDate)}</td>
                    <td>
                      <Stack direction="row" spacing={0.9} alignItems="center">
                        <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 17 }} /></Box>
                        <Box sx={{ minWidth: 0 }}>
                          <Stack direction="row" spacing={0.6} alignItems="center">
                            <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{r.type === 'TRIP' ? L('Trip') : C(r.type)}</Typography>
                            {SOURCE_LOOK[r.source] && r.source !== 'MANUAL' && (
                              <Box component="span" sx={{ px: 0.7, py: 0.1, borderRadius: '6px', fontSize: 10.5, fontWeight: 800, color: SOURCE_LOOK[r.source][1], bgcolor: alpha(SOURCE_LOOK[r.source][1], 0.1), whiteSpace: 'nowrap' }}>{L(SOURCE_LOOK[r.source][0])}</Box>
                            )}
                          </Stack>
                          {(r.fuelStation || r.repairDescription || r.oilType || r.notes) && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', maxWidth: 240 }} noWrap title={r.fuelStation || r.repairDescription || r.oilType || r.notes}>{r.fuelStation || r.repairDescription || r.oilType || r.notes}</Typography>}
                          {r.workshopJobNumber && r.type === 'DEFECT' && <Typography sx={{ fontSize: 11.5, color: '#f59e0b', fontWeight: 700 }}>{L('Workshop job')} {r.workshopJobNumber}</Typography>}
                          {r.countedElsewhere && <Typography sx={{ fontSize: 11, color: 'text.secondary', fontStyle: 'italic' }}>{L('Also in fuel/workshop records — counted once')}</Typography>}
                        </Box>
                      </Stack>
                    </td>
                    <td><Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{r.registrationNumber || r.vehicle?.registrationNumber || vehicles.find((v) => v.id === r.vehicleId)?.registrationNumber || '—'}</Typography></td>
                    <td className="num">{r.distanceKm ? `${num(r.distanceKm)} km` : '—'}</td>
                    <td className="num">{r.fuelLitres ? `${num(r.fuelLitres, 2)} L` : r.oilLitres ? `${num(r.oilLitres, 2)} L oil` : '—'}</td>
                    <td className="num">{r.type === 'TRIP' && r.startOdometer != null ? `${num(r.startOdometer)} → ${num(r.endOdometer)}` : num(r.fuelOdometer || r.endOdometer || r.oilOdometer || null)}</td>
                    <td className="num" style={{ fontWeight: 750 }}>{r.fuelCost ? money(r.fuelCost) : r.repairCost ? money(r.repairCost) : '—'}</td>
                    <td><SoftPill label={C(r.status)} color={STATUS_COLOUR[r.status] || '#64748b'} /></td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        {!r.readOnly && canVerify && r.status === 'SUBMITTED' && <Button size="small" variant="outlined" onClick={() => act(r, 'VERIFY')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>{L('Verify')}</Button>}
                        {!r.readOnly && canAuthorize && ['SUBMITTED', 'VERIFIED'].includes(r.status) && <Button size="small" variant="contained" color="success" disableElevation onClick={() => act(r, 'AUTHORIZE')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{L('Authorize')}</Button>}
                      </Stack>
                    </td>
                  </tr>
                );
              })}
              {!loading && !shown.length && (
                <tr><td colSpan={9}>
                  <Stack alignItems="center" spacing={0.75} sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>
                    <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#4f46e5', bgcolor: alpha('#4f46e5', 0.1) }}><MenuBookIcon sx={{ fontSize: 30 }} /></Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 14.5, color: 'text.primary' }}>{rows.length ? L('No entries of this type') : L('No logbook entries yet.')}</Typography>
                    <Typography sx={{ fontSize: 13, maxWidth: 420 }}>{rows.length ? L('Pick another type above.') : L('Entries appear here when drivers submit their post-trip checklist, when fuel is recorded and when a workshop job is opened. Anything else can be added by hand.')}</Typography>
                    {!rows.length && can('fleet.logbook.submit') && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openAdd} sx={{ mt: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>{L('Add entry')}</Button>}
                  </Stack>
                </td></tr>
              )}
            </tbody>
          </Box>
        </Box>
      </Glass>
      </Deck>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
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
          <Button variant="contained" disableElevation onClick={create} disabled={saving} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? L('Saving…') : L('Add entry')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
