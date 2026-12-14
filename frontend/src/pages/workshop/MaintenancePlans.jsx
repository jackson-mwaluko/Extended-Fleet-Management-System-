/*
 * Workshop → Maintenance Plans: preventive service by distance and time.
 *
 * Tiles count the plans by how urgent they are and filter the list. Each plan
 * is a row with its truck, the task, its interval and a bar showing how much of
 * that interval is used up, so the next service is visible before it is due.
 */
import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Button, ButtonBase, Typography, Stack, Skeleton, TextField, InputAdornment, Tooltip, IconButton, DialogContent, CircularProgress,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import ListAltIcon from '@mui/icons-material/ListAltOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import OilIcon from '@mui/icons-material/OilBarrelOutlined';
import BrakesIcon from '@mui/icons-material/DiscFullOutlined';
import TyreIcon from '@mui/icons-material/TireRepairOutlined';
import FilterIcon from '@mui/icons-material/FilterAltOutlined';
import InspectionIcon from '@mui/icons-material/FactCheckOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useBrand } from '../../theme/brand.js';

export const DUE_LOOK = {
  OVERDUE: { label: 'Overdue', color: '#dc2626' },
  DUE: { label: 'Due now', color: '#d97706' },
  DUE_SOON: { label: 'Due soon', color: '#7c3aed' },
  OK: { label: 'On track', color: '#16a34a' },
};
const ORDER = { OVERDUE: 0, DUE: 1, DUE_SOON: 2, OK: 3 };

export const TASK_TYPES = [
  { key: 'OIL', label: 'Oil', icon: OilIcon },
  { key: 'BRAKES', label: 'Brakes', icon: BrakesIcon },
  { key: 'TYRES', label: 'Tyres', icon: TyreIcon },
  { key: 'FILTER', label: 'Filters', icon: FilterIcon },
  { key: 'INSPECTION', label: 'Inspection', icon: InspectionIcon },
  { key: 'OTHER', label: 'Other', icon: BuildIcon },
];
const TASK_BY_KEY = Object.fromEntries(TASK_TYPES.map((t) => [t.key, t]));

/** Common plans, one click to fill the form. */
const PRESETS = [
  { taskName: 'Engine oil & filter', taskType: 'OIL', intervalKm: 10000, intervalDays: 90 },
  { taskName: 'Brake inspection', taskType: 'BRAKES', intervalKm: 20000, intervalDays: 60 },
  { taskName: 'Tyre rotation & check', taskType: 'TYRES', intervalKm: 15000 },
  { taskName: 'Air & fuel filters', taskType: 'FILTER', intervalKm: 30000, intervalDays: 180 },
  { taskName: 'Periodic inspection', taskType: 'INSPECTION', intervalDays: 30 },
  { taskName: 'Major service', taskType: 'OTHER', intervalKm: 60000, intervalDays: 365 },
];

/**
 * How much of the interval is used up, 0–100+, taking the more urgent of
 * distance and time. Null when the plan has no service on record yet. Exported for the tests.
 */
export function intervalUsed(plan) {
  const due = plan.due || {};
  const parts = [];
  if (plan.intervalKm && due.dueInKm != null) parts.push(((plan.intervalKm - due.dueInKm) / plan.intervalKm) * 100);
  if (plan.intervalHours && due.dueInHours != null) parts.push(((plan.intervalHours - due.dueInHours) / plan.intervalHours) * 100);
  if (plan.intervalDays && due.dueInDays != null) parts.push(((plan.intervalDays - due.dueInDays) / plan.intervalDays) * 100);
  if (!parts.length) return null;
  return Math.max(0, Math.round(Math.max(...parts)));
}

/** "Next: 18 Nov 2026 · in 1,200 km" */
export function nextDueText(plan) {
  const due = plan.due || {};
  const bits = [];
  if (due.nextDueDate) bits.push(new Date(due.nextDueDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));
  if (due.dueInKm != null) bits.push(due.dueInKm >= 0 ? `in ${due.dueInKm.toLocaleString()} km` : `${Math.abs(due.dueInKm).toLocaleString()} km over`);
  if (due.dueInHours != null) bits.push(due.dueInHours >= 0 ? `in ${due.dueInHours.toLocaleString()} engine h` : `${Math.abs(due.dueInHours).toLocaleString()} engine h over`);
  if (due.dueInKm == null && due.dueInDays != null) bits.push(due.dueInDays >= 0 ? `in ${due.dueInDays} day${due.dueInDays === 1 ? '' : 's'}` : `${Math.abs(due.dueInDays)} days over`);
  return bits.length ? bits.join(' · ') : 'No service on record yet';
}

const interval = (p) => [p.intervalKm ? `${Number(p.intervalKm).toLocaleString()} km` : null, p.intervalHours ? `${Number(p.intervalHours).toLocaleString()} engine h` : null, p.intervalDays ? `${p.intervalDays} days` : null].filter(Boolean).join(' or ');

function StatusPill({ status }) {
  const look = DUE_LOOK[status] || DUE_LOOK.OK;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: look.color, bgcolor: alpha(look.color, 0.12) }}>
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: look.color }} />{look.label}
    </Box>
  );
}

function PlanRow({ plan, canManage, busy, onServiced }) {
  const status = plan.due?.status || 'OK';
  const look = DUE_LOOK[status] || DUE_LOOK.OK;
  const task = TASK_BY_KEY[plan.taskType] || TASK_BY_KEY.OTHER;
  const used = intervalUsed(plan);
  return (
    <Box sx={{
      display: 'grid', alignItems: 'center', gap: { xs: 1, md: 2 }, p: 1.5, borderRadius: '16px', border: '1px solid', bgcolor: 'background.paper',
      borderColor: status === 'OK' ? 'divider' : alpha(look.color, 0.35),
      gridTemplateColumns: { xs: 'auto 1fr', md: 'auto minmax(0,1.4fr) minmax(0,1fr) minmax(0,1.3fr) auto' },
    }}>
      <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: look.color, bgcolor: alpha(look.color, 0.1) }}><task.icon /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 14.5, fontWeight: 850 }} noWrap>{plan.taskName}</Typography>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
          <Box component="span" sx={{ px: 0.9, py: 0.15, borderRadius: '8px', fontSize: 12, fontWeight: 850, border: '1.5px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.3) }}>{plan.vehicle?.registrationNumber || 'Truck'}</Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{task.label}</Typography>
        </Stack>
      </Box>
      <Box sx={{ gridColumn: { xs: '2', md: 'auto' }, minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>Every</Typography>
        <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{interval(plan) || '—'}</Typography>
      </Box>
      <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' }, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
          <StatusPill status={status} />
          <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 650 }} noWrap title={(plan.due?.reasons || []).join('; ')}>{nextDueText(plan)}</Typography>
        </Stack>
        <Tooltip title={used == null ? 'Record a service to start the clock' : `${used}% of the interval used`}>
          <Box role="progressbar" aria-label={`${plan.taskName} interval used`} aria-valuenow={used ?? 0} aria-valuemin={0} aria-valuemax={100} sx={{ mt: 0.75, height: 8, borderRadius: 99, bgcolor: alpha(look.color, 0.12), overflow: 'hidden' }}>
            <Box sx={{ width: `${Math.min(100, used ?? 0)}%`, height: '100%', borderRadius: 99, bgcolor: look.color }} />
          </Box>
        </Tooltip>
      </Box>
      {canManage && (
        <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' }, justifySelf: { md: 'end' } }}>
          <Button size="small" variant={status === 'OK' ? 'outlined' : 'contained'} disableElevation disabled={busy} onClick={() => onServiced(plan)}
            startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <DoneIcon />} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
            Mark serviced
          </Button>
        </Box>
      )}
    </Box>
  );
}

export default function MaintenancePlans() {
  const B = useBrand();
  const { toast } = useToast();
  const { user } = useAuth();
  const canManage = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER'].includes(user?.role);
  const [rows, setRows] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [filter, setFilter] = useState(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ taskType: 'OIL' });
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [serviced, setServiced] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [plansRes, vehiclesRes] = await Promise.all([
        api.get('/workshop/maintenance/plans', { _silent: true }),
        api.get('/fleet/vehicles', { _silent: true }).catch(() => ({ data: { data: [] } })),
      ]);
      setRows(plansRes.data.data || []);
      setVehicles(vehiclesRes.data.data || []);
    } catch { setRows((r) => r || []); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const all = rows || [];
  const counts = useMemo(() => all.reduce((m, p) => { const s = p.due?.status || 'OK'; m[s] = (m[s] || 0) + 1; return m; }, {}), [all]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((p) => !filter || (p.due?.status || 'OK') === filter)
      .filter((p) => !q || `${p.vehicle?.registrationNumber || ''} ${p.taskName} ${p.taskType}`.toLowerCase().includes(q))
      .sort((a, b) => (ORDER[a.due?.status || 'OK'] - ORDER[b.due?.status || 'OK']) || (intervalUsed(b) ?? -1) - (intervalUsed(a) ?? -1));
  }, [all, filter, query]);

  const save = async () => {
    if (!form.vehicleId || !form.taskName?.trim()) { toast.error('Pick a truck and name the task'); return; }
    if (!form.intervalKm && !form.intervalDays && !form.intervalHours) { toast.error('Set an interval in km, engine hours or days'); return; }
    setSaving(true);
    const vehicle = vehicles.find((v) => v.id === form.vehicleId);
    try {
      await api.post('/workshop/maintenance/plans', { ...form, companyId: form.companyId || vehicle?.companyId }, { _silent: true });
      toast.success('Plan added');
      setOpen(false);
      setForm({ taskType: 'OIL' });
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add the plan'); } finally { setSaving(false); }
  };
  const runScan = async () => {
    setScanning(true);
    try {
      const { data } = await api.post('/workshop/maintenance/run', {}, { _silent: true });
      toast.success(data.data.raised ? `${data.data.due} due · ${data.data.raised} job card${data.data.raised === 1 ? '' : 's'} raised` : `${data.data.due} due · every one already has a job card`);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not run the scan'); } finally { setScanning(false); }
  };
  const complete = async (plan) => {
    setBusyId(plan.id);
    try {
      await api.post(`/workshop/maintenance/plans/${plan.id}/complete`, servicedHours !== '' ? { engineHours: Number(servicedHours) } : {}, { _silent: true });
      toast.success(`${plan.taskName} recorded for ${plan.vehicle?.registrationNumber || 'the truck'}`);
      setServiced(null);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the service'); } finally { setBusyId(null); }
  };
  const pick = (status) => setFilter((f) => (f === status ? null : status));
  const [servicedHours, setServicedHours] = useState('');
  const set = (patch) => setForm((s) => ({ ...s, ...patch }));
  const needsAttention = (counts.OVERDUE || 0) + (counts.DUE || 0);

  return (
    <Deck label="Maintenance plans">
      <PageTitle icon={CalendarMonthIcon} title="Maintenance Plans" lede={rows === null ? 'Loading…' : all.length ? `${all.length} plan${all.length === 1 ? '' : 's'} · ${needsAttention ? `${needsAttention} need${needsAttention === 1 ? 's' : ''} a service now` : 'nothing due right now'}` : 'Preventive service by distance and time.'}>
        <Tooltip title="Refresh"><IconButton aria-label="Refresh plans" onClick={load} sx={{ borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
        {canManage && (
          <>
            <Tooltip title="Raise a job card for every plan that is due and has none yet">
              <span><Button variant="outlined" startIcon={scanning ? <CircularProgress size={14} /> : <PlayArrowIcon />} disabled={scanning || !all.length} onClick={runScan} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 40, bgcolor: 'background.paper' }}>Run due scan</Button></span>
            </Tooltip>
            <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => { setForm({ taskType: 'OIL' }); setOpen(true); }} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>Add plan</Button>
          </>
        )}
      </PageTitle>

      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' }, mb: 1.75 }}>
        <FigureTile icon={ListAltIcon} color={B.main} value={rows === null ? null : all.length} label="All plans" active={!filter} onClick={() => setFilter(null)} />
        <FigureTile icon={WarningIcon} color={DUE_LOOK.OVERDUE.color} value={rows === null ? null : counts.OVERDUE || 0} label="Overdue" hint="Past the interval" active={filter === 'OVERDUE'} onClick={() => pick('OVERDUE')} />
        <FigureTile icon={EventIcon} color={DUE_LOOK.DUE.color} value={rows === null ? null : counts.DUE || 0} label="Due now" hint="Due, or never serviced on record" active={filter === 'DUE'} onClick={() => pick('DUE')} />
        <FigureTile icon={ScheduleIcon} color={DUE_LOOK.DUE_SOON.color} value={rows === null ? null : counts.DUE_SOON || 0} label="Due soon" hint="Inside the warning window" active={filter === 'DUE_SOON'} onClick={() => pick('DUE_SOON')} />
        <FigureTile icon={CheckCircleIcon} color={DUE_LOOK.OK.color} value={rows === null ? null : counts.OK || 0} label="On track" active={filter === 'OK'} onClick={() => pick('OK')} />
      </Box>

      {rows === null ? (
        <Stack spacing={1}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={76} animation="wave" sx={{ borderRadius: '16px' }} />)}</Stack>
      ) : !all.length ? (
        <Box sx={{ p: { xs: 2.5, md: 4 }, borderRadius: '22px', border: '1px dashed', borderColor: 'divider', bgcolor: 'background.paper', textAlign: 'center' }}>
          <Box sx={{ width: 60, height: 60, mx: 'auto', borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><CalendarMonthIcon sx={{ fontSize: 30 }} /></Box>
          <Typography sx={{ fontWeight: 900, fontSize: 18, mt: 1.5 }}>No maintenance plans yet</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.5, maxWidth: 460, mx: 'auto' }}>
            A plan says how often a truck needs a service, by kilometres, days or both. The workshop then sees it coming before it is due.
          </Typography>
          {canManage && (
            <>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mt: 2.5, mb: 1, textTransform: 'uppercase', letterSpacing: '.06em' }}>Start from a common plan</Typography>
              <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap>
                {PRESETS.map((p) => {
                  const T = TASK_BY_KEY[p.taskType];
                  return (
                    <ButtonBase key={p.taskName} onClick={() => { setForm({ ...p }); setOpen(true); }} sx={{ gap: 0.75, px: 1.5, py: 0.9, borderRadius: '12px', border: '1px solid', borderColor: 'divider', fontSize: 13, fontWeight: 750, '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}>
                      <T.icon sx={{ fontSize: 18 }} />{p.taskName}
                    </ButtonBase>
                  );
                })}
              </Stack>
            </>
          )}
        </Box>
      ) : (
        <>
          <TextField size="small" fullWidth placeholder="Search a truck or task…" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ mb: 1.25 }}
            inputProps={{ 'aria-label': 'Search plans' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', bgcolor: 'background.paper', height: 42 } }} />
          <Stack spacing={1}>
            {shown.map((p) => <PlanRow key={p.id} plan={p} canManage={canManage} busy={busyId === p.id} onServiced={(pl) => { setServicedHours(''); setServiced(pl); }} />)}
            {!shown.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No plan matches.</Typography>}
          </Stack>
        </>
      )}

      {/* Add a plan */}
      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Add maintenance plan</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>Quick start</Typography>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                {PRESETS.map((p) => (
                  <ButtonBase key={p.taskName} onClick={() => set({ taskName: p.taskName, taskType: p.taskType, intervalKm: p.intervalKm || '', intervalDays: p.intervalDays || '' })}
                    sx={{ px: 1.1, py: 0.5, borderRadius: '9px', fontSize: 12, fontWeight: 750, border: '1px solid', borderColor: form.taskName === p.taskName ? 'primary.main' : 'divider', color: form.taskName === p.taskName ? 'primary.main' : 'text.primary' }}>
                    {p.taskName}
                  </ButtonBase>
                ))}
              </Stack>
            </Box>
            <SearchableTruckSelect vehicles={vehicles} value={form.vehicleId || ''} onChange={(id) => set({ vehicleId: id })} label="Truck" />
            <TextField label="Task" placeholder="Engine oil & filter" value={form.taskName || ''} onChange={(e) => set({ taskName: e.target.value })} InputProps={{ sx: { borderRadius: '12px' } }} />
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>Type</Typography>
              <Box sx={{ display: 'grid', gap: 0.75, gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }} role="radiogroup" aria-label="Task type">
                {TASK_TYPES.map((t) => {
                  const on = form.taskType === t.key;
                  return (
                    <ButtonBase key={t.key} role="radio" aria-checked={on} onClick={() => set({ taskType: t.key })}
                      sx={{ gap: 0.75, py: 1, borderRadius: '12px', fontSize: 13, fontWeight: 750, border: '1.5px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? 'primary.main' : 'text.primary', bgcolor: (th) => (on ? alpha(th.palette.primary.main, 0.06) : 'transparent') }}>
                      <t.icon sx={{ fontSize: 18 }} />{t.label}
                    </ButtonBase>
                  );
                })}
              </Box>
            </Box>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>Service every… (whichever comes first)</Typography>
              <Stack direction="row" spacing={1.5}>
                <TextField fullWidth type="number" label="Kilometres" value={form.intervalKm || ''} onChange={(e) => set({ intervalKm: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">km</InputAdornment>, sx: { borderRadius: '12px' } }} />
                <TextField fullWidth type="number" label="Engine hours" value={form.intervalHours || ''} onChange={(e) => set({ intervalHours: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">h</InputAdornment>, sx: { borderRadius: '12px' } }} />
                <TextField fullWidth type="number" label="Days" value={form.intervalDays || ''} onChange={(e) => set({ intervalDays: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">days</InputAdornment>, sx: { borderRadius: '12px' } }} />
              </Stack>
            </Box>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>Last done (starts the clock; leave blank if unknown)</Typography>
              <Stack direction="row" spacing={1.5}>
                <TextField fullWidth type="number" label="At odometer" value={form.lastServiceKm || ''} onChange={(e) => set({ lastServiceKm: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">km</InputAdornment>, sx: { borderRadius: '12px' } }} />
                {form.intervalHours ? <TextField fullWidth type="number" label="At engine hours" value={form.lastServiceHours || ''} onChange={(e) => set({ lastServiceHours: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">h</InputAdornment>, sx: { borderRadius: '12px' } }} /> : null}
                <TextField fullWidth type="date" label="On" InputLabelProps={{ shrink: true }} value={form.lastServiceDate || ''} onChange={(e) => set({ lastServiceDate: e.target.value })} InputProps={{ sx: { borderRadius: '12px' } }} />
              </Stack>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} disabled={saving} startIcon={saving ? <CircularProgress size={14} color="inherit" /> : null} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Add plan</Button>
        </DialogActions>
      </Dialog>

      {/* Confirm a service */}
      <Dialog open={Boolean(serviced)} onClose={() => setServiced(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Mark as serviced?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
            Records <b>{serviced?.taskName}</b> on <b>{serviced?.vehicle?.registrationNumber || 'this truck'}</b> as done today, at its current odometer. The next service is counted from now.
          </Typography>
          {serviced?.intervalHours ? (
            <TextField fullWidth size="small" type="number" label="Engine hours now (optional)" value={servicedHours} onChange={(e) => setServicedHours(e.target.value)} sx={{ mt: 2 }}
              helperText={serviced?.vehicle?.engineHours != null ? `Last reading ${Number(serviced.vehicle.engineHours).toLocaleString()} h` : 'Leave blank to use the last reading'}
              InputProps={{ endAdornment: <InputAdornment position="end">h</InputAdornment>, sx: { borderRadius: '12px' } }} />
          ) : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setServiced(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={busyId === serviced?.id} onClick={() => complete(serviced)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Mark serviced</Button>
        </DialogActions>
      </Dialog>
    </Deck>
  );
}
