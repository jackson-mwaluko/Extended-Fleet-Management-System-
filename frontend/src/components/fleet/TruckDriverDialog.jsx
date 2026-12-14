/*
 * A truck's driver, from the truck's row: change them, take them off, or
 * record leave, suspension, medical restriction or termination with from / to
 * dates. Every step keeps its reason, and shows in the driver exchange history.
 *
 *   mode 'change'   1. what happens to the driver coming off
 *                   2. who drives the truck now (reserve pool first) — or nobody
 *                   3. why
 *   mode 'remove'   take the driver off: what happens to them, and why
 *   mode 'status'   change the driver's status without moving trucks
 *
 * The server checks everything again (a TC: only their own drivers and trucks).
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, IconButton, InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import BlockIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { AssetPicture, DriverAvatar } from './AssetVisuals.jsx';
import DriverPeriod from './DriverPeriod.jsx';

const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const today = () => iso(new Date());
const shortDate = (v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

/** What can happen to the driver who comes off, or whose status changes. */
export const OUTCOMES = [
  ['NONE', 'No truck for now', 'Stays your driver, without a truck', '#64748b', false],
  ['POOL', 'Reserve pool', 'Any TC can pick them for a truck', '#0d9488', false],
  ['ON_LEAVE', 'On leave', 'Away for a time; back on the end date', '#2563eb', true],
  ['SUSPENDED', 'Suspended', 'Not allowed to drive for a time', '#dc2626', true],
  ['MEDICAL_RESTRICTION', 'Medical restriction', 'Unfit to drive for a time', '#d97706', true],
  ['TERMINATED', 'Terminated', 'Leaves permanently; kept in history', '#475569', false],
];
const STATUS_ONLY = ['ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION', 'TERMINATED', 'AVAILABLE'];
const RESTRICTED = ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED', 'ON_LEAVE'];
const nameOf = (d) => d.displayName || d.operationalName || d.externalName || 'Driver';
const rankOf = (d) => (d.inReservePool ? 0 : !d.assignedVehicleId ? 1 : 2);

/**
 * Drivers who can go on this truck now — never terminated, suspended, on leave,
 * on medical restriction or on a trip — in this order: the reserve pool first,
 * then drivers without a truck, then drivers on another truck (a move).
 * Exported for the tests.
 */
export function pickableDrivers(drivers, currentId) {
  return drivers
    .filter((d) => d.id !== currentId && !d.former && !RESTRICTED.includes(d.opStatus) && !d.activeRestriction && d.opStatus !== 'ON_TRIP')
    .sort((a, b) => rankOf(a) - rankOf(b) || nameOf(a).localeCompare(nameOf(b)));
}
const TABS = [['ALL', 'All'], [0, 'Reserve pool'], [1, 'Without a truck'], [2, 'On another truck']];

function StepTitle({ n, title, sub }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
      <Box sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 13, fontWeight: 900, color: '#fff', bgcolor: 'primary.main' }}>{n}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 900, lineHeight: 1.2 }}>{title}</Typography>
        {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
      </Box>
    </Stack>
  );
}

/**
 * @param truck  the truck row ({ id, registrationNumber, primaryPhotoUrl, assignedDriver: { id, name, photoUrl, period } })
 * @param mode   'change' | 'remove' | 'status'
 * @param canPool  may put drivers in the reserve pool
 * @param onDone   called after a change, to reload
 */
export default function TruckDriverDialog({ truck, mode, onClose, onDone, canPool = false }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const current = truck?.assignedDriver || null;
  const [drivers, setDrivers] = useState([]);
  const [loadingDrivers, setLoadingDrivers] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('ALL');
  const [pick, setPick] = useState(null);
  const [outcome, setOutcome] = useState(mode === 'status' ? 'ON_LEAVE' : 'NONE');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!truck) return;
    setPick(null); setSearch(''); setTab('ALL'); setReason(''); setFrom(today()); setTo(''); setOutcome(mode === 'status' ? 'ON_LEAVE' : 'NONE');
    if (mode === 'change') {
      setLoadingDrivers(true);
      api.get('/fleet/drivers', { _silent: true }).then((r) => setDrivers(r.data?.data || [])).catch(() => setDrivers([])).finally(() => setLoadingDrivers(false));
    }
  }, [truck, mode]);

  const pickable = useMemo(() => pickableDrivers(drivers, current?.id), [drivers, current?.id]);
  const counts = useMemo(() => [0, 1, 2].map((g) => pickable.filter((d) => rankOf(d) === g).length), [pickable]);
  const choices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pickable
      .filter((d) => tab === 'ALL' || rankOf(d) === tab)
      .filter((d) => !q || [nameOf(d), d.assignedVehicle?.registrationNumber, d.displayPhone].filter(Boolean).join(' ').toLowerCase().includes(q))
      .slice(0, 120);
  }, [pickable, search, tab]);

  const outcomes = OUTCOMES.filter(([k]) => (mode === 'status' ? STATUS_ONLY.includes(k) : k !== 'POOL' || canPool));
  const statusList = mode === 'status' ? [...outcomes, ['AVAILABLE', 'Back to work', 'Ends the leave or restriction now', '#16a34a', false]] : outcomes;
  const temporary = OUTCOMES.find(([k]) => k === outcome)?.[4];
  const needsReason = mode !== 'status' || outcome !== 'AVAILABLE';
  // Change without picking anyone = take the driver off with no replacement.
  const offOnly = mode === 'change' && !pick;
  const missing = (offOnly && !current) ? 'Pick the new driver'
    : needsReason && reason.trim().length < 5 ? (offOnly ? 'Pick a new driver, or say why to take the driver off without one' : 'Say why (at least 5 characters)')
      : temporary && to && to < from ? 'The end date must be after the start date' : '';

  // A driver on another truck is a move: ask first, then the reason says so.
  const choose = async (d) => {
    if (pick?.id === d.id) { setPick(null); return; }
    const fromTruck = d.assignedVehicle?.registrationNumber;
    if (fromTruck && !(await confirm({
      title: `Move ${nameOf(d)} from ${fromTruck} to ${truck.registrationNumber}?`,
      message: `${fromTruck} will be left without a driver.${current ? ` ${current.name} comes off ${truck.registrationNumber}.` : ''}`,
      confirmLabel: 'Yes, move them',
    }))) return;
    setPick(d);
  };
  const moving = mode === 'change' && pick?.assignedVehicle?.registrationNumber;

  const save = async () => {
    setSaving(true);
    try {
      const why = reason.trim();
      if (mode === 'change') await api.post(`/fleet/vehicles/${truck.id}/assign-driver`, { driverId: pick ? pick.id : null, reason: why }, { _silent: true });
      if (mode === 'remove') await api.post(`/fleet/vehicles/${truck.id}/assign-driver`, { driverId: null, reason: why }, { _silent: true });
      // What happens to the driver who came off (or whose status changes).
      if (current) {
        if (outcome === 'POOL') await api.post(`/fleet/drivers/${current.id}/reserve`, { reserve: true, reason: why }, { _silent: true });
        else if (outcome !== 'NONE') {
          await api.post(`/fleet/drivers/${current.id}/status`, {
            status: outcome, reason: why || 'Back to work',
            ...(outcome !== 'AVAILABLE' ? { effectiveFrom: from } : {}),
            ...(temporary && to ? { effectiveTo: to } : {}),
          }, { _silent: true });
        }
      }
      toast.success(mode === 'change' && pick ? `${nameOf(pick)} is now on ${truck.registrationNumber}` : mode === 'change' || mode === 'remove' ? `${current.name} taken off ${truck.registrationNumber}` : 'Driver status updated');
      onDone?.(); onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the change'); }
    finally { setSaving(false); }
  };

  // The plain-words summary in the footer.
  const outcomeWords = (() => {
    const [, label] = statusList.find(([k]) => k === outcome) || [];
    if (!label) return '';
    if (temporary) return `${label}${from ? ` from ${shortDate(from)}` : ''}${to ? ` until ${shortDate(to)}` : ''}`;
    if (outcome === 'TERMINATED') return `Terminated${from ? ` from ${shortDate(from)}` : ''}`;
    return label;
  })();

  const title = mode === 'change' ? 'Change driver' : mode === 'remove' ? 'Take driver off' : 'Driver status';
  const primary = saving ? 'Saving…' : offOnly && current ? 'Take off without a new driver' : mode === 'change' ? 'Change driver' : mode === 'remove' ? 'Take off' : 'Save status';
  const step = (n) => (mode === 'change' ? n : n - (current ? 0 : 1));

  return (
    <Dialog open={!!truck} onClose={() => !saving && onClose()} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '24px', height: { md: 'min(92vh, 900px)' }, display: 'flex', flexDirection: 'column' } }}>
      {/* ── Header: the truck and who is on it ── */}
      <Box sx={{ px: { xs: 2, md: 3 }, pt: 2.5, pb: 2, borderBottom: '1px solid', borderColor: 'divider', background: (t) => `linear-gradient(180deg, ${alpha(t.palette.primary.main, 0.06)}, transparent)` }}>
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Typography component="h2" sx={{ fontSize: { xs: 20, md: 24 }, fontWeight: 900, letterSpacing: '-0.02em' }}>{title} · {truck?.registrationNumber}</Typography>
          <IconButton aria-label="Close" onClick={onClose} disabled={saving}><CloseIcon /></IconButton>
        </Stack>
        <Stack direction="row" spacing={2} alignItems="center">
          <AssetPicture kind="TRUCK" photoUrl={truck?.primaryPhotoUrl} height={70} sx={{ width: 120 }} />
          <ArrowForwardIcon sx={{ color: 'text.disabled', display: { xs: 'none', sm: 'block' } }} />
          {current ? (
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
              <DriverAvatar photoUrl={current.photoUrl} size={52} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 700 }}>{mode === 'status' ? 'Driver' : 'On the truck now'}</Typography>
                <Typography sx={{ fontSize: 17, fontWeight: 900 }} noWrap>{current.name}</Typography>
                <DriverPeriod period={current.period} />
              </Box>
            </Stack>
          ) : <Typography sx={{ fontSize: 14, fontWeight: 800, color: 'warning.dark' }}>No driver on this truck now</Typography>}
          {mode === 'change' && pick && (
            <>
              <ArrowForwardIcon sx={{ color: 'primary.main', display: { xs: 'none', sm: 'block' } }} />
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
                <DriverAvatar photoUrl={pick.profilePhotoUrl} size={52} ring="#16a34a" />
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 12, color: '#16a34a', fontWeight: 800 }}>New driver</Typography>
                  <Typography sx={{ fontSize: 17, fontWeight: 900 }} noWrap>{nameOf(pick)}</Typography>
                  {pick.assignedVehicle?.registrationNumber && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>from {pick.assignedVehicle.registrationNumber}</Typography>}
                </Box>
              </Stack>
            </>
          )}
        </Stack>
      </Box>

      <DialogContent sx={{ px: { xs: 2, md: 3 }, py: 2.5, flex: 1 }}>
        <Stack spacing={3}>
          {/* ── 1. What happens to the current driver ── */}
          {current && (
            <Box>
              <StepTitle n={1} title={mode === 'status' ? 'New status' : `What happens to ${current.name}?`} sub={mode === 'change' ? 'They come off this truck. Pick where they go.' : undefined} />
              <Box role="radiogroup" sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0,1fr))' } }}>
                {statusList.map(([k, label, hint, colour]) => {
                  const on = outcome === k;
                  return (
                    <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => setOutcome(k)}
                      sx={{ position: 'relative', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', p: 1.5, minHeight: 82, borderRadius: '16px', border: '2px solid', borderColor: on ? colour : 'divider', bgcolor: on ? alpha(colour, 0.08) : 'background.paper', transition: 'border-color .15s, background-color .15s', '&:hover': { borderColor: alpha(colour, 0.6) } }}>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: colour }} />
                        <Typography sx={{ fontSize: 14.5, fontWeight: 900, color: on ? colour : 'text.primary' }}>{label}</Typography>
                      </Stack>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>{hint}</Typography>
                      {on && <CheckCircleIcon sx={{ position: 'absolute', top: 10, right: 10, fontSize: 20, color: colour }} />}
                    </ButtonBase>
                  );
                })}
              </Box>
              {['ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION', 'TERMINATED'].includes(outcome) && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mt: 1.5 }}>
                  <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
                  {temporary && <TextField size="small" type="date" label="Until (back on)" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: from }} helperText={to ? 'They become Available again on this date' : 'Leave empty if not known'} sx={{ flex: 1 }} />}
                </Stack>
              )}
              {outcome === 'TERMINATED' && <Alert severity="warning" sx={{ mt: 1.25, borderRadius: '12px' }}>Permanent. They come off any truck, leave the driver lists, and stay in the history.</Alert>}
            </Box>
          )}

          {/* ── 2. Who drives the truck now ── */}
          {mode === 'change' && (
            <Box>
              <StepTitle n={step(2)} title={`Who drives ${truck?.registrationNumber} now?`} sub="Reserve pool first. Or leave the truck without a driver (e.g. after an accident)." />
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ mb: 1.25 }}>
                <TextField size="small" placeholder="Search name, truck or phone…" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ 'aria-label': 'Search drivers' }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} sx={{ flex: 1 }} />
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {TABS.map(([k, label]) => {
                    const on = tab === k;
                    const n = k === 'ALL' ? pickable.length : counts[k];
                    return (
                      <ButtonBase key={String(k)} onClick={() => setTab(k)} aria-pressed={on}
                        sx={{ px: 1.25, height: 38, borderRadius: '12px', fontSize: 13, fontWeight: 800, border: '1.5px solid', borderColor: on ? (k === 0 ? '#0d9488' : 'primary.main') : 'divider', color: on ? (k === 0 ? '#0d9488' : 'primary.main') : 'text.secondary', bgcolor: on ? (t) => alpha(k === 0 ? '#0d9488' : t.palette.primary.main, 0.07) : 'transparent' }}>
                        {label} {n}
                      </ButtonBase>
                    );
                  })}
                </Stack>
              </Stack>

              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, minmax(0,1fr))' }, maxHeight: 340, overflow: 'auto', p: 0.25 }}>
                {/* No replacement */}
                {current && tab === 'ALL' && !search && (
                  <ButtonBase onClick={() => setPick(null)} aria-pressed={!pick}
                    sx={{ justifyContent: 'flex-start', gap: 1.25, p: 1.25, borderRadius: '16px', textAlign: 'left', border: '2px dashed', borderColor: !pick ? 'warning.main' : 'divider', bgcolor: !pick ? (t) => alpha(t.palette.warning.main, 0.06) : 'transparent' }}>
                    <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.12), flexShrink: 0 }}><BlockIcon /></Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 900 }}>No new driver</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Leave {truck?.registrationNumber} without a driver</Typography>
                    </Box>
                  </ButtonBase>
                )}
                {choices.map((d) => {
                  const on = pick?.id === d.id;
                  const g = rankOf(d);
                  const ring = g === 0 ? '#0d9488' : undefined;
                  return (
                    <ButtonBase key={d.id} onClick={() => choose(d)} aria-pressed={on}
                      sx={{ position: 'relative', justifyContent: 'flex-start', gap: 1.25, p: 1.25, borderRadius: '16px', textAlign: 'left', border: '2px solid', borderColor: on ? '#16a34a' : 'divider', bgcolor: on ? alpha('#16a34a', 0.06) : 'background.paper', '&:hover': { borderColor: on ? '#16a34a' : (t) => alpha(t.palette.primary.main, 0.45) } }}>
                      <DriverAvatar photoUrl={d.profilePhotoUrl} size={44} ring={ring} />
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 900 }} noWrap title={nameOf(d)}>{nameOf(d)}</Typography>
                        <Typography sx={{ fontSize: 12, color: g === 0 ? '#0d9488' : 'text.secondary', fontWeight: g === 0 ? 800 : 500 }} noWrap>
                          {g === 0 ? 'Reserve pool' : g === 1 ? (d.lastTruck?.registrationNumber ? `No truck · last ${d.lastTruck.registrationNumber}` : 'No truck') : `Now on ${d.assignedVehicle?.registrationNumber} (moves here)`}
                        </Typography>
                      </Box>
                      {on && <CheckCircleIcon sx={{ position: 'absolute', top: 8, right: 8, fontSize: 18, color: '#16a34a' }} />}
                    </ButtonBase>
                  );
                })}
              </Box>
              {loadingDrivers && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1 }}>Loading drivers…</Typography>}
              {!loadingDrivers && !choices.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1 }}>No available driver matches. Drivers on leave, suspended, on a trip or terminated cannot be picked.</Typography>}
              {!loadingDrivers && !search && pickable.length > 0 && !counts[0] && !counts[1] && (
                <Alert severity="info" sx={{ mt: 1.25, borderRadius: '12px' }}>
                  No reserve-pool or free drivers right now. Ask your Driver Pool Officer to add one to the pool, move a driver from another truck, or take {current ? current.name : 'the driver'} off without a replacement.
                </Alert>
              )}
            </Box>
          )}

          {/* ── 3. Why ── */}
          {needsReason && (
            <Box>
              <StepTitle n={mode === 'change' ? step(3) : current ? 2 : 1} title="Why?" sub="Kept in the driver exchange history." />
              <TextField fullWidth multiline minRows={2}
                label={moving ? `Why are you moving ${nameOf(pick)} from ${pick.assignedVehicle.registrationNumber} to ${truck.registrationNumber}? *` : mode === 'change' ? 'Why are you changing this driver? *' : 'Reason *'}
                value={reason} onChange={(e) => setReason(e.target.value)} InputProps={{ sx: { borderRadius: '14px' } }} />
            </Box>
          )}
        </Stack>
      </DialogContent>

      {/* ── Footer: what will happen, in plain words ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ px: { xs: 2, md: 3 }, py: 1.75, borderTop: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {missing
            ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{missing}</Typography>
            : (
              <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>
                {mode !== 'status' && <>{truck?.registrationNumber}: <b>{pick ? nameOf(pick) : 'no driver'}</b>{current ? ' · ' : ''}</>}
                {current && <>{current.name}: <b>{outcomeWords}</b></>}
              </Typography>
            )}
        </Box>
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '12px', px: 2 }}>Cancel</Button>
          <Button variant="contained" disableElevation size="large" onClick={save} disabled={saving || !!missing || (mode !== 'change' && !current)}
            sx={{ textTransform: 'none', fontWeight: 850, borderRadius: '12px', px: 3 }}>
            {primary}
          </Button>
        </Stack>
      </Stack>
    </Dialog>
  );
}
