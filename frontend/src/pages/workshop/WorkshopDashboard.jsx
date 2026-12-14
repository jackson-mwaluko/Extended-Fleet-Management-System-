/*
 * Workshop dashboard.
 *
 * Six figures across the top; the truck being worked on (it turns through
 * every open job) beside the workshop queue; then the workshop's own KPIs,
 * the fleet by service state and the maintenance schedule; then how full the
 * bays are, eight weeks of work orders, and the spare parts on the shelf.
 * Every number comes from the workshop's own records; there is no job ETA in
 * the data, so the queue says how long each truck has been in instead.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, DialogContent, IconButton, Popover, Skeleton, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMoreRounded';
import EditCalendarIcon from '@mui/icons-material/EditCalendarOutlined';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import HandymanIcon from '@mui/icons-material/HandymanOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import BuildCircleIcon from '@mui/icons-material/BuildCircleOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import TrendingUpIcon from '@mui/icons-material/ArrowUpwardRounded';
import TrendingDownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useElementWidth } from '../../utils/useElementWidth.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useBrand } from '../../theme/brand.js';

const DAY = 864e5;

/** How far through the workshop a job is, by its status. */
export const STATUS_PROGRESS = {
  REPORTED: 5, REVIEWED: 10, ASSIGNED: 15, DIAGNOSIS: 30, AWAITING_APPROVAL: 40,
  WAITING_FOR_PARTS: 50, UNDER_REPAIR: 65, TESTING: 85, COMPLETED: 95, RELEASED: 100,
};
/** The status a person reads, and its colour. */
export const STATUS_LOOK = {
  REPORTED: ['Reported', '#7c3aed'], REVIEWED: ['Reviewed', '#7c3aed'], ASSIGNED: ['Assigned', '#7c3aed'],
  DIAGNOSIS: ['Diagnosis', '#0284c7'], AWAITING_APPROVAL: ['Awaiting approval', '#d97706'],
  WAITING_FOR_PARTS: ['Awaiting parts', '#ea580c'], UNDER_REPAIR: ['In service', '#16a34a'],
  TESTING: ['Inspection', '#2563eb'], COMPLETED: ['Ready to release', '#0d9488'], RELEASED: ['Released', '#64748b'],
};
const IN_SERVICE = ['DIAGNOSIS', 'UNDER_REPAIR', 'TESTING'];
const MAINT_TONE = { OVERDUE: '#dc2626', DUE: '#d97706', DUE_SOON: '#7c3aed' };

/** Change between the last four weeks and the four before, in percent. Exported for the tests. */
export function fourWeekChange(weeks = [], key) {
  if (weeks.length < 8) return null;
  const sum = (arr) => arr.reduce((s, w) => s + (w[key] || 0), 0);
  const before = sum(weeks.slice(-8, -4));
  const now = sum(weeks.slice(-4));
  if (!before) return now ? 100 : null;
  return Math.round(((now - before) / before) * 100);
}

/** Percent change from one period to the next; null when there is nothing to compare. Exported for the tests. */
export function pctChange(now, before) {
  if (now == null || before == null) return null;
  if (!before) return now ? 100 : null;
  return Math.round(((now - before) / before) * 100);
}

const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const longDate = (v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
/** The ranges offered in the date picker. Exported for the tests. */
export function rangePresets(now = new Date()) {
  const day = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const q = Math.floor(now.getMonth() / 3) * 3;
  return [
    { key: 'month', label: 'This month', from: new Date(now.getFullYear(), now.getMonth(), 1), to: now },
    { key: '7', label: 'Last 7 days', from: day(6), to: now },
    { key: '30', label: 'Last 30 days', from: day(29), to: now },
    { key: 'lastMonth', label: 'Last month', from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 0) },
    { key: 'quarter', label: 'This quarter', from: new Date(now.getFullYear(), q, 1), to: now },
    { key: 'year', label: 'This year', from: new Date(now.getFullYear(), 0, 1), to: now },
  ].map((r) => ({ ...r, from: iso(r.from), to: iso(r.to) }));
}

export function DateRange({ value, onChange }) {
  const B = useBrand();
  const [anchor, setAnchor] = useState(null);
  const [draft, setDraft] = useState(value);
  const presets = rangePresets();
  const pick = (r) => { onChange({ from: r.from, to: r.to }); setAnchor(null); };
  return (
    <>
      <ButtonBase aria-label="Date range" onClick={(e) => { setDraft(value); setAnchor(e.currentTarget); }}
        sx={{ gap: 1.25, px: 1.75, height: 46, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', boxShadow: '0 8px 20px -16px rgba(49,46,129,.45)', fontSize: 15, fontWeight: 750, '&:hover': { borderColor: alpha(B.main, 0.5) } }}>
        <CalendarIcon sx={{ fontSize: 22, color: B.main }} />
        {longDate(value.from)} – {longDate(value.to)}
        <ExpandMoreIcon sx={{ color: 'text.secondary' }} />
      </ButtonBase>
      <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }} PaperProps={{ sx: { mt: 1, borderRadius: '18px', p: 1.5, width: 320 } }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.75 }}>
          {presets.map((r) => {
            const on = r.from === value.from && r.to === value.to;
            return (
              <ButtonBase key={r.key} onClick={() => pick(r)} sx={{ justifyContent: 'flex-start', px: 1.25, py: 0.9, borderRadius: '10px', fontSize: 13, fontWeight: on ? 800 : 650, color: on ? '#fff' : 'text.primary', bgcolor: on ? B.main : alpha(B.main, 0.05), '&:hover': { bgcolor: on ? B.main : alpha(B.main, 0.1) } }}>{r.label}</ButtonBase>
            );
          })}
        </Box>
        <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mt: 1.5, mb: 0.75 }}>Custom range</Typography>
        <Stack direction="row" spacing={1}>
          <TextField size="small" type="date" label="From" value={draft.from} onChange={(e) => setDraft((x) => ({ ...x, from: e.target.value }))} InputLabelProps={{ shrink: true }} inputProps={{ max: draft.to }} InputProps={{ sx: { borderRadius: '10px' } }} />
          <TextField size="small" type="date" label="To" value={draft.to} onChange={(e) => setDraft((x) => ({ ...x, to: e.target.value }))} InputLabelProps={{ shrink: true }} inputProps={{ min: draft.from, max: iso(new Date()) }} InputProps={{ sx: { borderRadius: '10px' } }} />
        </Stack>
        <Button fullWidth variant="contained" disableElevation disabled={!draft.from || !draft.to || draft.from > draft.to} onClick={() => pick(draft)} sx={{ mt: 1.25, borderRadius: '10px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Apply</Button>
      </Popover>
    </>
  );
}

/** How long a truck has been in, in words. Exported for the tests. */
export function daysIn(from, now = new Date()) {
  const d = Math.floor((now - new Date(from)) / DAY);
  return d <= 0 ? 'Today' : d === 1 ? '1 day' : `${d} days`;
}

/** "14 Nov 2026 (2 days)": the ETA and how long the job runs to it. */
export function etaText(eta, opened) {
  if (!eta) return 'Not set';
  const days = Math.max(0, Math.round((new Date(eta) - new Date(opened || eta)) / DAY));
  return `${new Date(eta).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} (${days} day${days === 1 ? '' : 's'})`;
}
const isLate = (j) => Boolean(j.expectedReadyAt) && new Date(j.expectedReadyAt) < new Date() && j.status !== 'RELEASED';
const shortDate = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—');
const reg = (j) => j.vehicle?.registrationNumber || 'No truck';
const card = { p: 2, height: '100%', boxSizing: 'border-box' };

function Pill({ status }) {
  const [label, c] = STATUS_LOOK[status] || [pretty(status), '#64748b'];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 750, whiteSpace: 'nowrap', color: c, bgcolor: alpha(c, 0.12) }}>
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', border: `2px solid ${c}`, boxSizing: 'border-box' }} />{label}
    </Box>
  );
}

export function Change({ value, goodWhenUp = true, unit = '%' }) {
  if (value == null || value === 0) return null;
  const up = value >= 0;
  const good = up === goodWhenUp;
  const c = value === 0 ? '#64748b' : good ? '#16a34a' : '#dc2626';
  const Icon = up ? TrendingUpIcon : TrendingDownIcon;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.8, py: 0.2, borderRadius: '8px', fontSize: 12, fontWeight: 800, color: c, bgcolor: alpha(c, 0.1) }}>
      <Icon sx={{ fontSize: 14 }} />{up ? '+' : ''}{value}{unit === 'pp' ? ' pp' : unit}
    </Box>
  );
}

function Title({ children, count, action }) {
  const B = useBrand();
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
      <Typography sx={{ fontWeight: 850, fontSize: 16, letterSpacing: '-0.01em' }}>
        {children}{count != null && <Box component="span" sx={{ color: B.main, fontWeight: 800 }}> ({count})</Box>}
      </Typography>
      {action}
    </Stack>
  );
}

function ViewAll({ label = 'View all', onClick }) {
  const B = useBrand();
  return <Button size="small" endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />} onClick={onClick} sx={{ textTransform: 'none', fontWeight: 800, color: B.main, borderRadius: '10px' }}>{label}</Button>;
}

/** A figure: a large outline icon in its colour, then the label and the number. */
function Figure({ icon: Icon, color, label, value, extra, hint, onClick }) {
  return (
    <Tooltip title={hint || ''} describeChild>
      <ButtonBase onClick={onClick} sx={{ width: '100%', justifyContent: 'flex-start', gap: { xs: 1, xl: 1.5 }, px: { xs: 1.25, xl: 1.75 }, py: 1.5, minWidth: 0, borderRadius: '18px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', textAlign: 'left', boxShadow: '0 10px 26px -22px rgba(49,46,129,.5)', transition: 'transform .15s, box-shadow .15s, border-color .15s', '&:hover': { transform: 'translateY(-1px)', borderColor: alpha(color, 0.45), boxShadow: `0 14px 28px -20px ${color}` } }}>
        <Icon sx={{ fontSize: { xs: 34, xl: 44 }, color, flexShrink: 0 }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }} noWrap>{label}</Typography>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: { xs: 24, xl: 28 }, fontWeight: 900, lineHeight: 1.1, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
            {extra}
          </Stack>
        </Box>
      </ButtonBase>
    </Tooltip>
  );
}

/** The truck being worked on, turning through every open job. */
function VehicleInService({ jobs, onOpen, canSetEta, onSetEta }) {
  const B = useBrand();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = jobs.length;
  useEffect(() => { if (i >= n) setI(0); }, [n, i]);
  useEffect(() => {
    if (n < 2 || paused) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % n), 7000);
    return () => clearInterval(t);
  }, [n, paused]);
  const j = jobs[Math.min(i, n - 1)];
  const go = (step) => setI((x) => (x + step + n) % n);
  const progress = j ? STATUS_PROGRESS[j.status] ?? 0 : 0;
  const odo = j?.vehicle?.currentOdometer;
  const facts = j ? [
    [LocalShippingIcon, 'Model', [j.vehicle?.make, j.vehicle?.model].filter(Boolean).join(' ') || '—'],
    [SpeedIcon, 'Odometer', odo != null ? `${Math.round(Number(odo)).toLocaleString()} km` : '—'],
    [BuildIcon, 'Job', j.description || j.defect || j.category || j.jobNumber],
    [EventIcon, 'Started', j.createdAt ? longDate(j.createdAt) : '—'],
    [EventIcon, 'ETA', etaText(j.expectedReadyAt, j.createdAt)],
  ] : [];
  return (
    <Glass sx={card}>
      <Box onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
        <Title action={n > 1 && (
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Typography sx={{ fontSize: 12, fontWeight: 750, color: 'text.secondary', mr: 0.5 }}>{i + 1} of {n}</Typography>
            <IconButton size="small" aria-label="Previous truck" onClick={() => go(-1)} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><ChevronLeftIcon fontSize="small" /></IconButton>
            <IconButton size="small" aria-label="Next truck" onClick={() => go(1)} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><ChevronRightIcon fontSize="small" /></IconButton>
          </Stack>
        )}>Vehicle in Service</Title>
        {!j ? (
          <Stack alignItems="center" spacing={1} sx={{ py: 5 }}>
            <Box component="img" src={HOWO_PICTURE} alt="" sx={{ width: 220, opacity: 0.5 }} />
            <Typography sx={{ fontWeight: 800 }}>No truck in the workshop</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Every truck is out on the road.</Typography>
          </Stack>
        ) : (
          <Box key={j.id} sx={{ display: 'grid', gap: 2, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.1fr) minmax(0, 1fr)' }, animation: 'deckFade .35s ease both' }}>
            <Box sx={{ position: 'relative', minHeight: 190, display: 'grid', placeItems: 'center', borderRadius: '18px', background: (t) => `radial-gradient(70% 60% at 50% 70%, ${alpha(t.palette.primary.main, 0.1)}, transparent 70%)` }}>
              <Box component="img" src={HOWO_PICTURE} alt={`Truck ${reg(j)}`} sx={{ width: '100%', maxWidth: 420, maxHeight: 230, objectFit: 'contain', filter: 'drop-shadow(0 16px 16px rgba(15,23,42,.18))' }} />
              {j.safetyCritical && (
                <Box component="span" sx={{ position: 'absolute', top: 8, left: 8, display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: '#dc2626', bgcolor: alpha('#dc2626', 0.1) }}>
                  <WarningIcon sx={{ fontSize: 15 }} />Safety critical
                </Box>
              )}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
                <ButtonBase onClick={() => onOpen(j)} sx={{ px: 1.5, py: 0.5, borderRadius: '12px', border: '2px solid', borderColor: alpha(B.main, 0.35), fontSize: 19, fontWeight: 900, letterSpacing: '-0.01em' }}>{reg(j)}</ButtonBase>
                <Pill status={j.status} />
              </Stack>
              <Stack spacing={0.7}>
                {facts.map(([Icon, label, value]) => (
                  <Stack key={label} direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                    <Icon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
                    <Typography sx={{ fontSize: 13, color: 'text.secondary', width: 92, flexShrink: 0 }}>{label}:</Typography>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 700, minWidth: 0, color: label === 'ETA' && isLate(j) ? 'error.main' : 'text.primary' }} noWrap title={String(value)}>{value}</Typography>
                    {label === 'ETA' && canSetEta && (
                      <Tooltip title={j.expectedReadyAt ? 'Change the ETA' : 'Set the ETA'}>
                        <IconButton size="small" aria-label={`Set ETA for ${reg(j)}`} onClick={() => onSetEta(j)} sx={{ ml: 'auto', p: 0.4 }}><EditCalendarIcon sx={{ fontSize: 17, color: B.main }} /></IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                ))}
              </Stack>
              <Stack direction="row" justifyContent="space-between" sx={{ mt: 1.5, mb: 0.5 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 700 }}>Progress</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 900 }}>{progress}%</Typography>
              </Stack>
              <Box role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${reg(j)} repair progress`} sx={{ height: 10, borderRadius: 99, bgcolor: alpha(B.main, 0.1), overflow: 'hidden' }}>
                <Box sx={{ width: `${progress}%`, height: '100%', borderRadius: 99, background: `linear-gradient(90deg, ${B.mid}, ${B.main})`, transition: 'width .4s ease' }} />
              </Box>
            </Box>
          </Box>
        )}
      </Box>
    </Glass>
  );
}

function Queue({ jobs, onOpen, onAll }) {
  const B = useBrand();
  return (
    <Glass sx={card}>
      <Title count={jobs.length} action={<ViewAll onClick={onAll} />}>Workshop Queue</Title>
      <Box sx={{ overflowX: 'auto' }}>
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1, py: 0.9, bgcolor: (t) => alpha(t.palette.text.primary, 0.035), whiteSpace: 'nowrap' }, '& th:first-of-type': { borderRadius: '10px 0 0 10px' }, '& th:last-of-type': { borderRadius: '0 10px 10px 0', textAlign: 'right' }, '& td': { px: 1, py: 0.85, fontSize: 13, borderBottom: '1px solid', borderColor: 'divider' }, '& td:last-of-type': { textAlign: 'right' }, '& tbody tr': { cursor: 'pointer' }, '& tbody tr:hover td': { bgcolor: alpha(B.main, 0.035) } }}>
          <thead><tr><th>Truck</th><th>Job / Service</th><th>Status</th><th>ETA</th></tr></thead>
          <tbody>
            {jobs.slice(0, 5).map((j) => (
              <tr key={j.id} onClick={() => onOpen(j)}>
                <td><Stack direction="row" spacing={1} alignItems="center"><LocalShippingIcon sx={{ fontSize: 20, color: B.main }} /><Typography sx={{ fontSize: 13.5, fontWeight: 850, whiteSpace: 'nowrap' }}>{reg(j)}</Typography></Stack></td>
                <td><Typography sx={{ fontSize: 13, maxWidth: 220 }} noWrap title={j.description || ''}>{j.description || j.defect || j.jobNumber}</Typography></td>
                <td><Pill status={j.status} /></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {j.expectedReadyAt
                    ? <Tooltip title={isLate(j) ? 'Past its ETA' : `In for ${daysIn(j.createdAt)}`}><Box component="span" sx={{ fontWeight: 650, color: isLate(j) ? 'error.main' : 'text.primary' }}>{shortDate(j.expectedReadyAt)}</Box></Tooltip>
                    : <Tooltip title={`No ETA yet · in for ${daysIn(j.createdAt)}`}><Box component="span" sx={{ color: 'text.disabled' }}>—</Box></Tooltip>}
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
        {!jobs.length && <Typography sx={{ py: 4, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>The queue is empty.</Typography>}
      </Box>
    </Glass>
  );
}

function MiniKpi({ icon: Icon, label, value, change, goodWhenUp, unit }) {
  const B = useBrand();
  return (
    <Box sx={{ p: 1.25, borderRadius: '16px', border: '1px solid', borderColor: 'divider', textAlign: 'center', bgcolor: 'background.paper' }}>
      <Icon sx={{ fontSize: 30, color: B.main }} />
      <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 700, mt: 0.25 }} noWrap>{label}</Typography>
      <Typography sx={{ fontSize: 22, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{value}</Typography>
      <Box sx={{ minHeight: 22, mt: 0.25 }}><Change value={change} goodWhenUp={goodWhenUp} unit={unit} /></Box>
    </Box>
  );
}

function ServiceStatus({ s }) {
  const parts = [['Operational', s.operational, '#16a34a'], ['In Workshop', s.inWorkshop, '#0ea5e9'], ['Out of Service', s.outOfService, '#dc2626']];
  const total = s.total || 0;
  let at = 0;
  const ring = total ? `conic-gradient(${parts.map(([, v, c]) => { const from = at; at += ((v || 0) / total) * 360; return `${c} ${from}deg ${at}deg`; }).join(', ')})` : '#e5e7eb';
  return (
    <Glass sx={card}>
      <Title>Service Status <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary' }}>(Fleet)</Box></Title>
      <Stack direction="row" spacing={2.5} alignItems="center">
        <Box sx={{ position: 'relative', width: 140, height: 140, flexShrink: 0, borderRadius: '50%', background: ring }} role="img" aria-label={`${s.operational || 0} of ${total} trucks operational`}>
          <Box sx={{ position: 'absolute', inset: 17, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box><Typography sx={{ fontSize: 28, fontWeight: 900, lineHeight: 1 }}>{total}</Typography><Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 650 }}>Total fleet</Typography></Box>
          </Box>
        </Box>
        <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
          {parts.map(([label, v, c]) => (
            <Stack key={label} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}><Box sx={{ width: 12, height: 12, borderRadius: '3px', bgcolor: c, flexShrink: 0 }} /><Typography sx={{ fontSize: 13.5 }} noWrap>{label}</Typography></Stack>
              <Typography sx={{ fontSize: 13.5, fontWeight: 800, whiteSpace: 'nowrap' }}>{v || 0} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({total ? Math.round(((v || 0) / total) * 100) : 0}%)</Box></Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Glass>
  );
}

function Schedule({ due, onAll }) {
  const B = useBrand();
  const rows = [...due].sort((a, b) => new Date(a.due?.nextDueDate || 0) - new Date(b.due?.nextDueDate || 0));
  return (
    <Glass sx={card}>
      <Title action={<ViewAll label="View plan" onClick={onAll} />}>Maintenance Schedule</Title>
      <Stack sx={{ maxHeight: 240, overflowY: 'auto', '& > *': { flexShrink: 0 } }}>
        {rows.slice(0, 8).map((p) => {
          const c = MAINT_TONE[p.due?.status] || B.main;
          return (
            <Stack key={p.id} direction="row" spacing={1.25} alignItems="center" sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <CalendarIcon sx={{ fontSize: 19, color: c, flexShrink: 0 }} />
              <Typography sx={{ fontSize: 13.5, flex: 1, minWidth: 0 }} noWrap title={p.due?.reasons?.join('; ')}>
                <b>{p.vehicle?.registrationNumber || 'Truck'}</b> – {p.taskName}
              </Typography>
              <Box component="span" sx={{ px: 1, py: 0.3, borderRadius: '8px', fontSize: 12, fontWeight: 800, color: c, bgcolor: alpha(c, 0.1), whiteSpace: 'nowrap' }}>
                {p.due?.status === 'OVERDUE' ? 'Overdue' : p.due?.nextDueDate ? shortDate(p.due.nextDueDate) : pretty(p.due?.status || 'DUE')}
              </Box>
            </Stack>
          );
        })}
        {!rows.length && <Typography sx={{ py: 4, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>Nothing is due. Every plan is on track.</Typography>}
      </Stack>
    </Glass>
  );
}

/** A half-circle gauge: how full the workshop bays are. */
function Gauge({ percent }) {
  const B = useBrand();
  const r = 80; const cx = 100; const cy = 96;
  const len = Math.PI * r;
  const p = Math.max(0, Math.min(100, percent || 0));
  return (
    <Box component="svg" viewBox="0 0 200 110" sx={{ width: '100%', maxWidth: 220, display: 'block' }} aria-hidden>
      <defs><linearGradient id="wsGauge" x1="0" x2="1"><stop offset="0%" stopColor={B.mid} /><stop offset="100%" stopColor={B.main} /></linearGradient></defs>
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke={B.wash} strokeWidth="18" strokeLinecap="round" />
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="url(#wsGauge)" strokeWidth="18" strokeLinecap="round" strokeDasharray={`${(p / 100) * len} ${len}`} />
    </Box>
  );
}

function Utilization({ bays, canSet, onSet }) {
  const B = useBrand();
  const set = bays.capacity != null;
  const rows = [[WarehouseIcon, 'Bay capacity', set ? bays.capacity : '—'], [LocalShippingIcon, 'Bays in use', bays.inUse ?? 0], [BuildCircleIcon, 'Bays available', set ? bays.available : '—']];
  return (
    <Glass sx={card}>
      <Title action={canSet && <Tooltip title="Set bay capacity"><IconButton size="small" aria-label="Set bay capacity" onClick={onSet}><SettingsIcon fontSize="small" /></IconButton></Tooltip>}>Workshop Utilization</Title>
      <Stack direction="row" spacing={2} alignItems="center">
        <Box sx={{ position: 'relative', flex: '0 0 48%', minWidth: 150 }}>
          <Gauge percent={bays.utilization} />
          <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 2, textAlign: 'center' }}>
            <Typography sx={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>{set ? `${bays.utilization}%` : '—'}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 650 }}>Capacity used</Typography>
          </Box>
        </Box>
        <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
          {rows.map(([Icon, label, v]) => (
            <Stack key={label} direction="row" alignItems="center" spacing={1}>
              <Icon sx={{ fontSize: 18, color: B.main }} />
              <Typography sx={{ fontSize: 13, flex: 1 }} noWrap>{label}</Typography>
              <Typography sx={{ fontSize: 15, fontWeight: 900 }}>{v}</Typography>
            </Stack>
          ))}
          {!set && (canSet
            ? <Button size="small" onClick={onSet} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 800, color: B.main, px: 0 }}>Set bay capacity</Button>
            : <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Bay capacity not set yet.</Typography>)}
        </Stack>
      </Stack>
    </Glass>
  );
}

/** Eight weeks of work orders opened and completed, as two lines. */
function ServiceTrend({ weeks }) {
  const B = useBrand();
  const theme = useTheme();
  const [box, W] = useElementWidth(420);
  const H = 190; const L = 30; const R = 12; const T = 10; const PB = 24;
  const max = Math.max(5, ...weeks.flatMap((w) => [w.created, w.completed]));
  const top = Math.ceil(max / 5) * 5;
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, weeks.length - 1);
  const y = (v) => T + (1 - v / top) * (H - T - PB);
  const path = (key) => weeks.map((w, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(w[key]).toFixed(1)}`).join(' ');
  const area = weeks.length ? `${path('created')} L${x(weeks.length - 1)},${H - PB} L${x(0)},${H - PB} Z` : '';
  const ticks = [0, 1, 2, 3, 4, 5].map((k) => (top / 5) * k);
  const lines = [['created', 'Work orders', B.mid], ['completed', 'Completed', '#16a34a']];
  return (
    <Glass sx={card}>
      <Title action={(
        <Stack direction="row" spacing={1.5}>
          {lines.map(([, label, c]) => <Stack key={label} direction="row" spacing={0.6} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c }} /><Typography sx={{ fontSize: 12, fontWeight: 650 }}>{label}</Typography></Stack>)}
        </Stack>
      )}>Service Trend <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary' }}>(Last 8 Weeks)</Box></Title>
      <Box ref={box} sx={{ width: '100%' }}>
      <svg width={W} height={H} style={{ display: 'block' }} role="img" aria-label={`Work orders over the last ${weeks.length} weeks`}>
        <defs><linearGradient id="wsTrend" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={B.mid} stopOpacity="0.18" /><stop offset="100%" stopColor={B.mid} stopOpacity="0" /></linearGradient></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={alpha(theme.palette.text.primary, 0.07)} />
            <text x={L - 6} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill={theme.palette.text.secondary}>{Math.round(t)}</text>
          </g>
        ))}
        <path d={area} fill="url(#wsTrend)" />
        {lines.map(([key, , c]) => (
          <g key={key}>
            <path d={path(key)} fill="none" stroke={c} strokeWidth="2.5" strokeLinejoin="round" />
            {weeks.map((w, i) => <circle key={w.week} cx={x(i)} cy={y(w[key])} r="4" fill="#fff" stroke={c} strokeWidth="2.2"><title>{`${w.week}: ${w[key]}`}</title></circle>)}
          </g>
        ))}
        {weeks.map((w, i) => <text key={w.week} x={x(i)} y={H - 5} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={theme.palette.text.secondary}>{w.week}</text>)}
      </svg>
      </Box>
    </Glass>
  );
}

function Inventory({ inv, onAll }) {
  const B = useBrand();
  const tiles = [[InventoryIcon, 'Total items', inv.totalItems, B.main, 'text.primary'], [StorageIcon, 'Low stock', inv.lowStock, '#dc2626', '#dc2626'], [WarningIcon, 'Out of stock', inv.outOfStock, '#dc2626', '#dc2626']];
  return (
    <Glass sx={card}>
      <Title action={<ViewAll label="View inventory" onClick={onAll} />}>Spare Parts Inventory</Title>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 1 }}>
        {tiles.map(([Icon, label, v, c, numColor]) => (
          <Box key={label} sx={{ p: 1.5, borderRadius: '16px', textAlign: 'center', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Icon sx={{ fontSize: 32, color: c }} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 700, mt: 0.5 }} noWrap>{label}</Typography>
            <Typography sx={{ fontSize: 26, fontWeight: 900, color: numColor, letterSpacing: '-0.02em' }}>{(v ?? 0).toLocaleString()}</Typography>
          </Box>
        ))}
      </Box>
    </Glass>
  );
}

export default function WorkshopDashboard() {
  const B = useBrand();
  const nav = useNavigate();
  const { user } = useAuth() || {};
  const { toast } = useToast();
  const [d, setD] = useState(null);
  const [queue, setQueue] = useState({ jobs: [], pending: [] });
  const [due, setDue] = useState([]);
  const [, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [range, setRange] = useState(() => { const r = rangePresets()[0]; return { from: r.from, to: r.to }; });
  const [etaJob, setEtaJob] = useState(null);
  const [etaInput, setEtaInput] = useState('');
  const [bayDialog, setBayDialog] = useState(false);
  const [bayInput, setBayInput] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError(false);
    Promise.all([
      api.get('/workshop/analytics', { params: { from: range.from, to: range.to }, _silent: true }),
      api.get('/workshop/queue', { _silent: true }).catch(() => null),
      api.get('/workshop/maintenance/due', { _silent: true }).catch(() => null),
    ])
      .then(([a, q, m]) => {
        setD(a.data.data);
        setQueue({ jobs: q?.data?.data?.jobs || [], pending: q?.data?.data?.pending || [] });
        setDue(m?.data?.data || []);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [range]);
  useEffect(() => { load(); }, [load]);

  const openEta = (j) => { setEtaJob(j); setEtaInput(j.expectedReadyAt ? iso(j.expectedReadyAt) : iso(new Date(Date.now() + 2 * DAY))); };
  const saveEta = async () => {
    try {
      await api.patch(`/workshop/jobs/${etaJob.id}/advance`, { expectedReadyAt: etaInput ? `${etaInput}T17:00:00` : null }, { _silent: true });
      toast.success(`ETA for ${reg(etaJob)} saved`);
      setEtaJob(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the ETA');
    }
  };

  const saveBays = async () => {
    try {
      await api.put('/workshop/settings/bays', { capacity: Number(bayInput) }, { _silent: true });
      toast.success('Bay capacity saved');
      setBayDialog(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the bay capacity');
    }
  };

  const a = d?.alerts || {};
  const m = d?.maintenance || {};
  const fleet = d?.fleetStatus || {};
  const bays = d?.bays || {};
  const weeks = d?.weekTrend || [];
  // The truck being worked on first, then the rest of the queue by how long they have waited.
  const jobs = useMemo(() => [...queue.jobs].sort((x, y) => (IN_SERVICE.includes(y.status) - IN_SERVICE.includes(x.status)) || (new Date(x.createdAt) - new Date(y.createdAt))), [queue.jobs]);
  const inShop = new Set(queue.jobs.map((j) => j.vehicleId).filter(Boolean)).size;
  const inService = queue.jobs.filter((j) => IN_SERVICE.includes(j.status)).length;
  const canSetBays = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER'].includes(user?.role);
  const openJob = (j) => nav(`/workshop/issues?job=${j.id}`);
  const toQueue = () => nav('/workshop/issues');
  const toPlans = () => nav('/workshop/maintenance-plans');
  const now = d?.period || {};
  const before = d?.previous || {};
  const turnaround = now.turnaroundDays == null ? '—' : `${now.turnaroundDays} Days`;
  const shopChange = now.inWorkshopAtEnd != null ? now.inWorkshopAtEnd - now.inWorkshopAtStart : null;
  const utilChange = bays.capacity && shopChange != null ? Math.round((shopChange / bays.capacity) * 100) : null;
  const turnaroundChange = now.turnaroundDays != null && before.turnaroundDays != null ? Math.round((now.turnaroundDays - before.turnaroundDays) * 10) / 10 : null;
  const fixChange = now.firstFixRate != null && before.firstFixRate != null ? now.firstFixRate - before.firstFixRate : null;

  return (
    <Deck label="Workshop dashboard">
      {/* ── Title ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Workshop Dashboard</Typography>
          <Typography sx={{ fontSize: 15, color: 'text.secondary', fontWeight: 500 }}>Fleet Maintenance, Repairs &amp; Service Management</Typography>
        </Box>
        <DateRange value={range} onChange={setRange} />
      </Stack>

      {error ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the workshop dashboard.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : !d ? (
        <Stack spacing={1.75}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)', xl: 'repeat(6, 1fr)' } }}>{[0, 1, 2, 3, 4, 5].map((x) => <Skeleton key={x} variant="rounded" height={88} animation="wave" sx={{ borderRadius: '18px' }} />)}</Box>
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: '1.35fr 1fr' } }}>{[0, 1].map((x) => <Skeleton key={x} variant="rounded" height={300} animation="wave" sx={{ borderRadius: '22px' }} />)}</Box>
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, 1fr)' } }}>{[0, 1, 2].map((x) => <Skeleton key={x} variant="rounded" height={220} animation="wave" sx={{ borderRadius: '22px' }} />)}</Box>
        </Stack>
      ) : (
        <Stack spacing={1.75}>
          {/* ── Six figures ── */}
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' } }}>
            <Figure icon={LocalShippingIcon} color={B.main} label="Fleet in Workshop" value={inShop} hint={`Trucks with an open job card. Change since ${longDate(range.from)}${queue.pending.length ? ` · ${queue.pending.length} SHEQ report(s) waiting for a job card` : ''}`} onClick={toQueue}
              extra={<Change value={shopChange} goodWhenUp={false} unit="" />} />
            <Figure icon={HandymanIcon} color={B.main} label="In Service" value={inService} hint="Being diagnosed, repaired or inspected" onClick={toQueue} />
            <Figure icon={InventoryIcon} color={B.mid} label="Awaiting Parts" value={a.waitingParts || 0} hint="Held for parts" onClick={toQueue} />
            <Figure icon={EventIcon} color="#d97706" label="Due for Service" value={(m.due || 0) + (m.dueSoon || 0)} hint={`${m.due || 0} due now · ${m.dueSoon || 0} due soon`} onClick={toPlans} />
            <Figure icon={WarningIcon} color="#dc2626" label="Overdue Service" value={m.overdue || 0} hint="Maintenance past its date or distance" onClick={toPlans} />
            <Figure icon={ScheduleIcon} color={B.main} label="Workshop Utilization" value={bays.utilization == null ? '—' : `${bays.utilization}%`} extra={<Change value={utilChange} unit="pp" />} hint={bays.capacity ? `${bays.inUse} of ${bays.capacity} bays in use` : 'Set the bay capacity to measure this'} onClick={() => canSetBays && (setBayInput(String(bays.capacity || '')), setBayDialog(true))} />
          </Box>

          {/* ── The truck being worked on, and the queue ── */}
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.3fr) minmax(0, 1fr)' } }}>
            <VehicleInService jobs={jobs} onOpen={openJob} canSetEta={canSetBays} onSetEta={openEta} />
            <Queue jobs={jobs} onOpen={openJob} onAll={toQueue} />
          </Box>

          {/* ── KPIs, the fleet's service state, the maintenance schedule ── */}
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'minmax(0,1.15fr) minmax(0,1fr) minmax(0,1fr)' } }}>
            <Glass sx={card}>
              <Title>Workshop KPIs</Title>
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0,1fr))' } }}>
                <MiniKpi icon={HandymanIcon} label="Work Orders" value={now.workOrders ?? 0} change={pctChange(now.workOrders, before.workOrders)} />
                <MiniKpi icon={TaskAltIcon} label="Completed" value={now.completed ?? 0} change={pctChange(now.completed, before.completed)} />
                <MiniKpi icon={ScheduleIcon} label="Avg. Turnaround Time" value={turnaround} change={turnaroundChange} goodWhenUp={false} unit="" />
                <MiniKpi icon={SettingsIcon} label="First Fix Rate" value={now.firstFixRate == null ? '—' : `${now.firstFixRate}%`} change={fixChange} unit="pp" />
              </Box>
            </Glass>
            <ServiceStatus s={fleet} />
            <Schedule due={due} onAll={toPlans} />
          </Box>

          {/* ── Bays, the eight-week trend, spare parts ── */}
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr)' } }}>
            <Utilization bays={bays} canSet={canSetBays} onSet={() => { setBayInput(String(bays.capacity || '')); setBayDialog(true); }} />
            <ServiceTrend weeks={weeks} />
            <Inventory inv={d.inventory || {}} onAll={() => nav('/workshop/assets')} />
          </Box>
        </Stack>
      )}

      <Dialog open={Boolean(etaJob)} onClose={() => setEtaJob(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>ETA for {etaJob ? reg(etaJob) : ''}</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2 }}>When should this truck be ready to leave the workshop? It shows on the dashboard and the queue, and turns red once it is past.</Typography>
          <TextField autoFocus fullWidth type="date" label="Ready by" value={etaInput} onChange={(e) => setEtaInput(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: etaJob ? iso(etaJob.createdAt) : undefined }} InputProps={{ sx: { borderRadius: '12px' } }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {etaJob?.expectedReadyAt && <Button color="error" onClick={() => setEtaInput('')} sx={{ textTransform: 'none', fontWeight: 700, mr: 'auto' }}>Clear</Button>}
          <Button onClick={() => setEtaJob(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={saveEta} disabled={!etaInput && !etaJob?.expectedReadyAt} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={bayDialog} onClose={() => setBayDialog(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Workshop bays</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2 }}>How many trucks can the workshop hold at once? Utilization is the trucks in the workshop out of this number.</Typography>
          <TextField autoFocus fullWidth type="number" label="Bay capacity" value={bayInput} onChange={(e) => setBayInput(e.target.value)} inputProps={{ min: 1, max: 500 }} InputProps={{ sx: { borderRadius: '12px' } }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setBayDialog(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={!(Number(bayInput) >= 1)} onClick={saveBays} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Save</Button>
        </DialogActions>
      </Dialog>
    </Deck>
  );
}
