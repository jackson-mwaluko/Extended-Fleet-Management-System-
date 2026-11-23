/*
 * Compliance → Action Desk: the renewals and verifications that need someone,
 * most urgent first.
 *
 * Top: five figures — open tasks, critical, overdue, due within a week, under
 * way. Then the tasks grouped by when they bite (overdue, this week, later),
 * each naming the truck, trailer or driver and the document, with what can be
 * done: acknowledge, start, complete, renew the document, open the record.
 * Beside them, the workload by priority, by document and by kind of asset.
 *
 * Reads GET /fleet/compliance/renewal-desk (each task with its asset and
 * document). The page owns the transitions and the document dialog.
 */
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import { useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, IconButton, InputAdornment, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssignmentIcon from '@mui/icons-material/AssignmentLateOutlined';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import SearchIcon from '@mui/icons-material/SearchRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import AutorenewIcon from '@mui/icons-material/AutorenewRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { Glass, StatusPill, useDeck } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from './TruckComplianceBoard.jsx';

const DAY = 864e5;
export const PRIORITY = {
  CRITICAL: { label: 'Critical', color: '#dc2626' },
  HIGH: { label: 'High', color: '#ea580c' },
  MEDIUM: { label: 'Medium', color: '#ca8a04' },
  LOW: { label: 'Low', color: '#64748b' },
};
const STATUS = {
  OPEN: { label: 'Open', color: '#64748b' },
  ACKNOWLEDGED: { label: 'Acknowledged', color: '#4f46e5' },
  IN_PROGRESS: { label: 'In progress', color: '#2563eb' },
  WAITING_SOURCE: { label: 'Waiting on source', color: '#ca8a04' },
  RETURNED: { label: 'Returned', color: '#dc2626' },
  COMPLETED: { label: 'Completed', color: '#16a34a' },
};
const ASSET = {
  VEHICLE: { label: 'Truck', picture: TRACTOR_PICTURE },
  TRAILER: { label: 'Trailer', picture: TRAILER_PICTURE },
  DRIVER: { label: 'Driver', picture: DRIVER_AVATAR, round: true },
};

/** Whole days until a task is due (negative once it is overdue). */
export const daysUntil = (dueAt, now = Date.now()) => (dueAt ? Math.ceil((new Date(dueAt).getTime() - now) / DAY) : null);

/** When a task is due, in words. */
export function dueText(task, now = Date.now()) {
  const days = daysUntil(task.dueAt, now);
  if (days == null) return 'No due date';
  const expiry = !!task.document;
  if (days < 0) return `${expiry ? 'Expired' : 'Overdue by'} ${-days} day${days === -1 ? '' : 's'}${expiry ? ' ago' : ''}`;
  if (days === 0) return expiry ? 'Expires today' : 'Due today';
  return `${expiry ? 'Expires' : 'Due'} in ${days} day${days === 1 ? '' : 's'}`;
}

/** The task's group: overdue, due within seven days, or later. */
export const urgencyOf = (task, now = Date.now()) => {
  const days = daysUntil(task.dueAt, now);
  if (days == null) return 'LATER';
  return days < 0 ? 'OVERDUE' : days <= 7 ? 'WEEK' : 'LATER';
};

/** The desk's headline figures. */
export function deskFigures(tasks = [], now = Date.now()) {
  return {
    open: tasks.length,
    critical: tasks.filter((t) => t.priority === 'CRITICAL').length,
    overdue: tasks.filter((t) => urgencyOf(t, now) === 'OVERDUE').length,
    week: tasks.filter((t) => urgencyOf(t, now) === 'WEEK').length,
    underWay: tasks.filter((t) => ['ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE'].includes(t.status)).length,
  };
}

/** Count a list by a key, biggest first. */
const tally = (list, keyOf) => [...list.reduce((m, x) => { const k = keyOf(x); if (k) m.set(k, (m.get(k) || 0) + 1); return m; }, new Map()).entries()].sort((a, b) => b[1] - a[1]);

function Kpi({ icon: Icon, color, value, label, active, onClick }) {
  const d = useDeck();
  return (
    <ButtonBase
      onClick={onClick} aria-pressed={!!active}
      sx={{
        display: 'block', width: '100%', textAlign: 'left', px: 1.6, py: 1.35, borderRadius: '16px', bgcolor: alpha(color, d.dark ? 0.16 : 0.07),
        border: '1.5px solid', borderColor: active ? alpha(color, 0.65) : alpha(color, 0.16), transition: 'border-color .15s ease, transform .15s ease',
        '&:hover': { transform: 'translateY(-1px)' },
      }}
    >
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.26 : 0.15) }}><Icon sx={{ fontSize: 23 }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 25, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em', color: value && ['#dc2626', '#ea580c'].includes(color) ? color : 'text.primary' }}>{value}</Typography>
          <Typography sx={{ fontSize: 13, fontWeight: 650, color: 'text.secondary' }} noWrap>{label}</Typography>
        </Box>
      </Stack>
    </ButtonBase>
  );
}

function Pill({ look, solid }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.9, py: 0.25, borderRadius: '8px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: solid ? '#fff' : look.color, bgcolor: solid ? look.color : alpha(look.color, 0.11) }}>
      {!solid && <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: look.color }} />}{look.label}
    </Box>
  );
}

/** "Booked for TEST (BKG-0002) · loads 26 Nov 2026" — the load this document must be ready for. Exported for the tests. */
export function bookingLine(b) {
  if (!b) return '';
  const day = b.eta ? new Date(b.eta).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null;
  const left = b.eta ? Math.ceil((new Date(b.eta) - Date.now()) / 86400000) : null;
  return `Booked for ${b.clientName || 'a client'} (${b.number})${b.truck ? ` · ${b.truck}` : ''}${b.tripNumber ? ` · ${b.tripNumber}` : ''}${day ? ` · loads ${day}${left != null && left >= 0 ? ` (in ${left} day${left === 1 ? '' : 's'})` : ''}` : ''}`;
}

function TaskRow({ task, onTransition, onRenew, onOpenAsset, busy }) {
  const p = PRIORITY[task.priority] || PRIORITY.MEDIUM;
  const s = STATUS[task.status] || STATUS.OPEN;
  const a = task.asset ? ASSET[task.asset.ownerType] : null;
  const days = daysUntil(task.dueAt);
  const late = days != null && days < 0;
  const can = (...states) => states.includes(task.status);
  // "Renew Latra · expired" → the document's own name, with the asset beside it.
  const headline = task.document?.label || task.title.split(' · ')[0];
  return (
    <Box sx={{
      position: 'relative', display: 'grid', gap: 1.5, alignItems: 'center', p: 1.5, pl: 2, borderRadius: '14px', bgcolor: 'background.paper',
      border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), overflow: 'hidden',
      gridTemplateColumns: 'auto minmax(0, 1fr)', '@container (min-width: 760px)': { gridTemplateColumns: 'auto minmax(0, 1fr) auto' },
      transition: 'box-shadow .15s ease', '&:hover': { boxShadow: (t) => `0 10px 24px -18px ${alpha(t.palette.common.black, 0.5)}` },
      '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: p.color },
    }}
    >
      {/* the asset */}
      <Box sx={{ width: 56, height: 46, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.06), flexShrink: 0 }}>
        {a ? <Box component="img" src={a.picture} alt="" aria-hidden sx={a.round ? { width: 36, height: 36, borderRadius: '50%' } : { width: 48, height: 30, objectFit: 'contain' }} /> : <AssignmentIcon sx={{ color: p.color }} />}
      </Box>
      {/* what, for whom, when */}
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: 15, fontWeight: 850 }}>Renew {headline}</Typography>
          {task.asset && (
            <ButtonBase onClick={() => onOpenAsset?.(task.asset)} sx={{ px: 0.9, py: 0.15, borderRadius: '8px', fontSize: 13, fontWeight: 900, letterSpacing: '0.02em', border: '1.5px solid', borderColor: 'text.primary' }}>
              {task.asset.label}
            </ButtonBase>
          )}
          <Pill look={p} solid={task.priority === 'CRITICAL'} />
          <Pill look={s} />
        </Stack>
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
          {a && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{a.label}</Typography>}
          <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: late ? '#dc2626' : days != null && days <= 7 ? '#ea580c' : 'text.secondary' }}>
            <ScheduleIcon sx={{ fontSize: 15 }} />
            <Typography sx={{ fontSize: 12.5, fontWeight: late ? 800 : 650, color: 'inherit' }}>{dueText(task)}</Typography>
          </Stack>
          {task.dueAt && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>· {new Date(task.dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</Typography>}
          {task.reference && <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>{task.reference}</Typography>}
        </Stack>
        {task.booking && (
          <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mt: 0.6, px: 0.9, py: 0.35, borderRadius: '9px', display: 'inline-flex', maxWidth: '100%', color: '#be185d', bgcolor: alpha('#db2777', 0.09) }}>
            <EventAvailableIcon sx={{ fontSize: 15 }} />
            <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'inherit' }} noWrap>
              {bookingLine(task.booking)}
            </Typography>
          </Stack>
        )}
      </Box>
      {/* what to do */}
      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ gridColumn: '1 / -1', justifyContent: 'flex-end', '@container (min-width: 760px)': { gridColumn: 'auto' } }}>
        {can('OPEN', 'RETURNED') && <Button size="small" disabled={busy} onClick={() => onTransition(task.id, 'ACKNOWLEDGE')} sx={{ textTransform: 'none', fontWeight: 750 }}>Acknowledge</Button>}
        {can('OPEN', 'ACKNOWLEDGED', 'RETURNED') && <Button size="small" variant="outlined" disabled={busy} startIcon={<PlayArrowIcon />} onClick={() => onTransition(task.id, 'START')} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px' }}>Start</Button>}
        {can('ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED') && <Button size="small" variant="contained" color="success" disableElevation disabled={busy} startIcon={<CheckIcon />} onClick={() => onTransition(task.id, 'COMPLETE')} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px' }}>Complete</Button>}
        {onRenew && task.asset && task.document && <Button size="small" startIcon={<AutorenewIcon />} onClick={() => onRenew(task)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px', px: 1.25, bgcolor: (t) => alpha(t.palette.primary.main, 0.1), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.18) } }}>Renew</Button>}
        {onOpenAsset && task.asset && <Tooltip title={`Open ${task.asset.label}'s compliance`}><IconButton size="small" aria-label={`Open ${task.asset.label}`} onClick={() => onOpenAsset(task.asset)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
      </Stack>
    </Box>
  );
}

const GROUPS = [
  { key: 'OVERDUE', label: 'Overdue', hint: 'Already expired or past due', color: '#dc2626' },
  { key: 'WEEK', label: 'Due this week', hint: 'Within the next 7 days', color: '#ea580c' },
  { key: 'LATER', label: 'Later', hint: 'More than a week away', color: '#64748b' },
];

/**
 * @param tasks         GET /fleet/compliance/renewal-desk rows
 * @param onTransition  (id, 'ACKNOWLEDGE' | 'START' | 'COMPLETE')
 * @param onRenew       (task) → the document dialog for its asset and document (missing when not allowed)
 * @param onOpenAsset   (asset) → that truck's, trailer's or driver's compliance page
 */
export default function ComplianceActionDesk({ tasks = [], loading, onRefresh, onTransition, onRenew, onOpenAsset, busy }) {
  const [priority, setPriority] = useState('');
  const [assetType, setAssetType] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState('');
  const now = Date.now();
  const figures = useMemo(() => deskFigures(tasks), [tasks]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => (!priority || t.priority === priority)
      && (!assetType || t.asset?.ownerType === assetType)
      && (!status || t.status === status)
      && (!focus || (focus === 'BOOKED' ? Boolean(t.booking) : focus === 'CRITICAL' ? t.priority === 'CRITICAL' : focus === 'UNDERWAY' ? ['ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE'].includes(t.status) : urgencyOf(t, now) === focus))
      && (!q || [t.title, t.asset?.label, t.document?.label, t.reference, t.booking?.clientName, t.booking?.number].some((v) => String(v || '').toLowerCase().includes(q))));
  }, [tasks, priority, assetType, status, search, focus, now]);
  const filtered = priority || assetType || status || search || focus;
  const byPriority = Object.keys(PRIORITY).map((k) => [k, tasks.filter((t) => t.priority === k).length]);
  const byDocument = tally(tasks, (t) => t.document?.label || t.title.split(' · ')[0].replace(/^Renew\s+/i, '')).slice(0, 6);
  const byAsset = Object.keys(ASSET).map((k) => [k, tasks.filter((t) => t.asset?.ownerType === k).length]);
  const total = tasks.length || 1;
  let at = 0;
  const ring = tasks.length ? `conic-gradient(${byPriority.map(([k, n]) => { const from = at; at += (n / total) * 360; return `${PRIORITY[k].color} ${from}deg ${at}deg`; }).join(', ')})` : '#e5e7eb';
  const toggle = (key) => setFocus((f) => (f === key ? '' : key));
  const selectSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

  return (
    <Box>
      {/* ── Title ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 48, height: 48, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><AssignmentIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Compliance Action Desk</Typography>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Renewals and verifications that need someone, most urgent first.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          {!loading && <StatusPill label={tasks.length ? `${figures.critical + figures.overdue ? 'Needs a look' : 'In hand'}` : 'All clear'} tone={!tasks.length ? 'success' : figures.critical + figures.overdue ? 'warning' : 'info'} pulse={figures.critical > 0} />}
          {onRefresh && <Tooltip title="Refresh the desk"><span><IconButton aria-label="Refresh the desk" onClick={onRefresh} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>}
        </Stack>
      </Stack>

      <Box sx={{ containerType: 'inline-size' }}>
        <Box sx={{ display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)', '@container (min-width: 1100px)': { gridTemplateColumns: 'minmax(0, 1fr) 320px' } }}>
          <Stack spacing={1.75} sx={{ minWidth: 0, containerType: 'inline-size' }}>
            {/* ── Six figures ── */}
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '@container (min-width: 560px)': { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }, '@container (min-width: 760px)': { gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' } }}>
              <Kpi icon={AssignmentIcon} color="#4f46e5" value={figures.open} label="Open Tasks" active={!focus} onClick={() => setFocus('')} />
              <Kpi icon={ErrorIcon} color="#dc2626" value={figures.critical} label="Critical" active={focus === 'CRITICAL'} onClick={() => toggle('CRITICAL')} />
              <Kpi icon={EventBusyIcon} color="#ea580c" value={figures.overdue} label="Overdue" active={focus === 'OVERDUE'} onClick={() => toggle('OVERDUE')} />
              <Kpi icon={ScheduleIcon} color="#ca8a04" value={figures.week} label="Due in 7 Days" active={focus === 'WEEK'} onClick={() => toggle('WEEK')} />
              <Kpi icon={PlayCircleIcon} color="#2563eb" value={figures.underWay} label="Under Way" active={focus === 'UNDERWAY'} onClick={() => toggle('UNDERWAY')} />
              <Kpi icon={EventAvailableIcon} color="#db2777" value={tasks.filter((t) => t.booking).length} label="Booked Trucks" active={focus === 'BOOKED'} onClick={() => toggle('BOOKED')} />
            </Box>

            {/* ── Filters ── */}
            <Glass sx={{ p: 1.5 }}>
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)', '@container (min-width: 640px)': { gridTemplateColumns: 'minmax(0, 1.6fr) repeat(3, minmax(0, 1fr))' } }}>
                <TextField size="small" placeholder="Search truck, trailer, driver, document or reference…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
                <TextField select size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} sx={selectSx}><MenuItem value="">All priorities</MenuItem>{Object.entries(PRIORITY).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}</TextField>
                <TextField select size="small" label="Asset" value={assetType} onChange={(e) => setAssetType(e.target.value)} sx={selectSx}><MenuItem value="">Trucks, trailers & drivers</MenuItem>{Object.entries(ASSET).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}s</MenuItem>)}</TextField>
                <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={selectSx}><MenuItem value="">Any status</MenuItem>{Object.entries(STATUS).filter(([k]) => k !== 'COMPLETED').map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}</TextField>
              </Box>
            </Glass>

            {/* ── The tasks, by when they bite ── */}
            {!tasks.length && !loading ? (
              <Glass sx={{ p: 4 }}>
                <Stack alignItems="center" spacing={1} sx={{ textAlign: 'center' }}>
                  <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.12) }}><TaskAltIcon sx={{ fontSize: 34 }} /></Box>
                  <Typography sx={{ fontSize: 17, fontWeight: 850 }}>Nothing needs doing</Typography>
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 440 }}>Every document is in date and verified. A task appears here as soon as one is about to run out or needs checking.</Typography>
                </Stack>
              </Glass>
            ) : (
              GROUPS.map((g) => {
                const list = visible.filter((t) => urgencyOf(t, now) === g.key);
                if (!list.length) return null;
                return (
                  <Box key={g.key}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: g.color }} />
                      <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{g.label}</Typography>
                      <Box sx={{ px: 0.8, borderRadius: 99, fontSize: 12, fontWeight: 800, color: g.color, bgcolor: alpha(g.color, 0.12) }}>{list.length}</Box>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{g.hint}</Typography>
                    </Stack>
                    <Stack spacing={1}>{list.map((t) => <TaskRow key={t.id} task={t} onTransition={onTransition} onRenew={onRenew} onOpenAsset={onOpenAsset} busy={busy} />)}</Stack>
                  </Box>
                );
              })
            )}
            {tasks.length > 0 && !visible.length && (
              <Glass sx={{ p: 3, textAlign: 'center' }}>
                <Typography sx={{ fontWeight: 700, color: 'text.secondary' }}>No tasks match these filters.</Typography>
                <Button size="small" onClick={() => { setPriority(''); setAssetType(''); setStatus(''); setSearch(''); setFocus(''); }} sx={{ textTransform: 'none', fontWeight: 750, mt: 0.5 }}>Show every task</Button>
              </Glass>
            )}
            {filtered && visible.length > 0 && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Showing {visible.length} of {tasks.length} tasks.</Typography>}
          </Stack>

          {/* ── The workload ── */}
          <Stack spacing={1.75} sx={{ minWidth: 0, '@container (min-width: 1100px)': { position: 'sticky', top: 16 } }}>
            <Glass sx={{ p: 2 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 1.25 }}>By Priority</Typography>
              <Stack direction="row" spacing={2} alignItems="center">
                <Box sx={{ position: 'relative', width: 104, height: 104, flexShrink: 0, borderRadius: '50%', background: ring }}>
                  <Box sx={{ position: 'absolute', inset: 13, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                    <Box><Typography sx={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{tasks.length}</Typography><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>open</Typography></Box>
                  </Box>
                </Box>
                <Stack spacing={0.6} sx={{ flex: 1, minWidth: 0 }}>
                  {byPriority.map(([k, n]) => (
                    <ButtonBase key={k} onClick={() => setPriority((p) => (p === k ? '' : k))} sx={{ justifyContent: 'space-between', borderRadius: '6px', px: 0.5, bgcolor: priority === k ? alpha(PRIORITY[k].color, 0.08) : 'transparent' }}>
                      <Stack direction="row" spacing={0.9} alignItems="center"><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: PRIORITY[k].color }} /><Typography sx={{ fontSize: 13 }}>{PRIORITY[k].label}</Typography></Stack>
                      <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{n}</Typography>
                    </ButtonBase>
                  ))}
                </Stack>
              </Stack>
            </Glass>
            <Glass sx={{ p: 2 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 1.25 }}>By Document</Typography>
              {!byDocument.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nothing open.</Typography> : (
                <Stack spacing={1.1}>
                  {byDocument.map(([label, n]) => (
                    <Box key={label}>
                      <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13 }} noWrap>{label}</Typography><Typography sx={{ fontSize: 13, fontWeight: 850 }}>{n}</Typography></Stack>
                      <Box sx={{ mt: 0.4, height: 7, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.1), overflow: 'hidden' }}><Box sx={{ height: '100%', width: `${(n / total) * 100}%`, borderRadius: 99, bgcolor: 'primary.main' }} /></Box>
                    </Box>
                  ))}
                </Stack>
              )}
            </Glass>
            <Glass sx={{ p: 2 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 1 }}>By Asset</Typography>
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {byAsset.map(([k, n]) => (
                  <ButtonBase key={k} onClick={() => setAssetType((a) => (a === k ? '' : k))} sx={{ flexDirection: 'column', gap: 0.5, py: 1.1, borderRadius: '12px', border: '1.5px solid', borderColor: assetType === k ? 'primary.main' : 'divider' }}>
                    <Box component="img" src={ASSET[k].picture} alt="" aria-hidden sx={ASSET[k].round ? { width: 30, height: 30, borderRadius: '50%' } : { width: 44, height: 26, objectFit: 'contain' }} />
                    <Typography sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1 }}>{n}</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{ASSET[k].label}s</Typography>
                  </ButtonBase>
                ))}
              </Box>
            </Glass>
            <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ px: 1.5, py: 1.25, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), color: 'text.secondary' }}>
              <InfoIcon sx={{ fontSize: 18, color: 'primary.main', mt: 0.1 }} />
              <Typography sx={{ fontSize: 12.5 }}>Only renewals and verifications that need someone appear here. Tasks close on their own once the document is renewed or verified.</Typography>
            </Stack>
          </Stack>
        </Box>
      </Box>
    </Box>
  );
}
