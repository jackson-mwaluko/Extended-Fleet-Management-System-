/*
 * Leave Approvals: the requests waiting for this person's decision, plus the
 * ones they approved or rejected in a chosen period. Shimmer placeholders
 * stand in while the lists load.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Button, Dialog, DialogContent, IconButton, MenuItem, Skeleton, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import HeroIcon from '@mui/icons-material/EventAvailableOutlined';
import PendingIcon from '@mui/icons-material/AccessTimeRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import CrossIcon from '@mui/icons-material/CloseRounded';
import ReturnIcon from '@mui/icons-material/UndoRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), bgcolor: 'background.paper',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', fontSize: TYPE.body };
const GREEN = '#16a34a';
const RED = '#dc2626';
const AMBER = '#d97706';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (v) => Number(v || 0);
const fmtNum = (n) => String(Math.round(num(n) * 100) / 100);
const fmtShort = (v) => { if (!v) return ''; const d = new Date(v); return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const ymd = (v) => (v ? String(v).slice(0, 10) : '');
const fmtRange = (a, b) => (ymd(a) === ymd(b) ? fmtShort(a) : `${fmtShort(a)} – ${fmtShort(b)}`);
const nameOf = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ') || 'Employee';
const initials = (e) => `${e?.firstName?.[0] || ''}${e?.lastName?.[0] || ''}`.toUpperCase() || '?';

/** Periods for the decided lists: [key, label, short label for the cards]. */
export const PERIODS = [
  ['month', 'This Month', 'This Month'],
  ['lastMonth', 'Last Month', 'Last Month'],
  ['quarter', 'Last 3 Months', 'Last 3 Months'],
  ['year', 'This Year', 'This Year'],
];

/** { from, to } ISO strings for a period key, relative to `now`. */
export function periodRange(key, now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth();
  if (key === 'lastMonth') return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 0, 23, 59, 59, 999).toISOString() };
  if (key === 'quarter') return { from: new Date(y, m - 2, 1).toISOString(), to: now.toISOString() };
  if (key === 'year') return { from: new Date(y, 0, 1).toISOString(), to: now.toISOString() };
  return { from: new Date(y, m, 1).toISOString(), to: now.toISOString() };
}

const ACTIONS = {
  approve: { title: 'Approve request', verb: 'Approve', done: 'Request approved', color: GREEN, Icon: CheckIcon, label: 'Comment (optional)' },
  reject: { title: 'Reject request', verb: 'Reject', done: 'Request rejected', color: RED, Icon: CrossIcon, label: 'Reason' },
  return: { title: 'Return for changes', verb: 'Return', done: 'Request returned', color: AMBER, Icon: ReturnIcon, label: 'What should be changed' },
};

const DECISION_LOOK = { APPROVED: ['Approved', GREEN, CheckIcon], REJECTED: ['Rejected', RED, CrossIcon], RETURNED: ['Returned', AMBER, ReturnIcon] };

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function Hero() {
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2.5, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 }, minHeight: { md: 112 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha('#ddd6fe', 0.45)} 60%, ${alpha('#c4b5fd', 0.5)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '65%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
        <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
      </Box>
      <ApprovedCalendar />
      <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', pr: { md: 20 } }}>
        <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
          <HeroIcon sx={{ fontSize: 34 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Leave Approvals</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Requests awaiting your decision</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

/** A desk calendar with a tick and two leaves, drawn with boxes. */
function ApprovedCalendar() {
  const leaf = (side) => ({ position: 'absolute', bottom: 0, [side]: -18, width: 34, height: 58, borderRadius: '50% 50% 50% 50% / 70% 70% 30% 30%', bgcolor: alpha('#8b5cf6', 0.35), transform: `rotate(${side === 'left' ? -28 : 28}deg)`, transformOrigin: 'bottom center' });
  return (
    <Box aria-hidden sx={{ position: 'absolute', right: { md: 48 }, bottom: -4, display: { xs: 'none', md: 'block' }, width: 128, height: 104 }}>
      <Box sx={leaf('left')} />
      <Box sx={leaf('right')} />
      <Box sx={{ position: 'absolute', inset: '14px 0 0 0', borderRadius: '10px', bgcolor: 'background.paper', boxShadow: '0 12px 26px rgba(79,70,229,.25)', overflow: 'hidden' }}>
        <Box sx={{ height: 22, bgcolor: (t) => alpha(t.palette.primary.main, 0.85) }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', p: '9px' }}>
          {Array.from({ length: 12 }, (_, i) => <Box key={i} sx={{ height: 9, borderRadius: '2px', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }} />)}
        </Box>
      </Box>
      <Stack direction="row" justifyContent="space-around" sx={{ position: 'absolute', top: 4, left: 14, right: 14 }}>
        {Array.from({ length: 5 }, (_, i) => <Box key={i} sx={{ width: 6, height: 20, borderRadius: 3, border: '2px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.45) }} />)}
      </Stack>
      <Box sx={{ position: 'absolute', right: -8, bottom: 6, width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: 'primary.main', border: '3px solid', borderColor: 'background.paper' }}>
        <CheckIcon sx={{ fontSize: 20 }} />
      </Box>
    </Box>
  );
}

function StatCard({ icon: Icon, label, note, value, color, loading }) {
  return (
    <Box sx={{ ...card, p: 2, display: 'flex', alignItems: 'center', gap: 1.75, background: (t) => `linear-gradient(135deg, ${alpha(color, t.palette.mode === 'light' ? 0.07 : 0.16)}, ${alpha(color, 0.01)} 80%)` }}>
      <Box sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13) }}><Icon sx={{ fontSize: 28 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>
          {label}{note && <Box component="span" sx={{ fontWeight: 500, color: 'text.secondary' }}> ({note})</Box>}
        </Typography>
        {loading ? <Skeleton animation="wave" width={46} height={38} /> : <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2 }}>{value}</Typography>}
      </Box>
    </Box>
  );
}

function TypePill({ type }) {
  const color = type?.colorHex || '#4f46e5';
  return <Box component="span" sx={{ display: 'inline-block', px: 1.1, py: 0.3, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>{type?.name || 'Leave'}</Box>;
}

function DecisionPill({ status }) {
  const [label, color, Icon] = DECISION_LOOK[status] || [String(status || '').replace(/_/g, ' '), '#64748b', null];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.35, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      {Icon && <Icon sx={{ fontSize: 15 }} />}{label}
    </Box>
  );
}

function RequestRow({ r, onAct }) {
  const decided = r.myDecision;
  return (
    <Box sx={{ display: 'grid', alignItems: 'center', gap: 2, px: 2, py: 1.75, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), gridTemplateColumns: { xs: '1fr', md: 'minmax(200px, 1.4fr) minmax(220px, 1.6fr) auto' }, '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.3), bgcolor: (t) => alpha(t.palette.primary.main, 0.02) } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Avatar sx={{ width: 42, height: 42, fontSize: TYPE.body, fontWeight: 800, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}>{initials(r.employee)}</Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }} noWrap>{nameOf(r.employee)}</Typography>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }} noWrap>{[r.employee?.employeeNo, r.number].filter(Boolean).join(' · ')}</Typography>
        </Box>
      </Stack>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <TypePill type={r.leaveType} />
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{fmtRange(r.startDate, r.endDate)}</Typography>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>· {fmtNum(r.totalDays)} {num(r.totalDays) === 1 ? 'day' : 'days'}</Typography>
        </Stack>
        {(decided?.comment || r.reason) && (
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mt: 0.5 }} noWrap title={decided?.comment || r.reason}>
            {decided?.comment ? `Your note: ${decided.comment}` : r.reason}
          </Typography>
        )}
        {!decided && r.actingEmployee && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Acting: {nameOf(r.actingEmployee)}</Typography>}
      </Box>
      {decided ? (
        <Stack alignItems={{ xs: 'flex-start', md: 'flex-end' }} spacing={0.5}>
          <DecisionPill status={decided.status} />
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{fmtShort(decided.decidedAt)}</Typography>
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} alignItems="center" justifyContent={{ md: 'flex-end' }}>
          <Button variant="contained" startIcon={<CheckIcon />} onClick={() => onAct(r, 'approve')} sx={{ ...btn, height: 38, bgcolor: GREEN, '&:hover': { bgcolor: '#15803d', boxShadow: 'none' } }}>Approve</Button>
          <Button variant="outlined" startIcon={<CrossIcon />} onClick={() => onAct(r, 'reject')} sx={{ ...btn, height: 38, color: RED, borderColor: alpha(RED, 0.4), '&:hover': { borderColor: RED, bgcolor: alpha(RED, 0.05) } }}>Reject</Button>
          <Tooltip title="Return for changes">
            <IconButton aria-label="Return" onClick={() => onAct(r, 'return')} sx={{ width: 38, height: 38, borderRadius: '12px', border: '1px solid', borderColor: 'divider', color: AMBER }}><ReturnIcon fontSize="small" /></IconButton>
          </Tooltip>
        </Stack>
      )}
    </Box>
  );
}

/** A clipboard with ticks between two leaves. */
function EmptyClipboard() {
  const leaf = (side) => ({ position: 'absolute', bottom: 0, [side]: 0, width: 54, height: 92, borderRadius: '50% 50% 50% 50% / 70% 70% 30% 30%', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), transform: `rotate(${side === 'left' ? -30 : 30}deg)`, transformOrigin: 'bottom center' });
  return (
    <Box aria-hidden sx={{ position: 'relative', width: 220, height: 150, mx: 'auto' }}>
      <Box sx={leaf('left')} />
      <Box sx={leaf('right')} />
      <Box sx={{ position: 'absolute', left: '50%', bottom: 0, transform: 'translateX(-50%)', width: 108, height: 136, borderRadius: '12px', border: '5px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.55), bgcolor: 'background.paper', p: '28px 14px 0' }}>
        {[0, 1].map((i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
            <Box sx={{ width: 20, height: 20, borderRadius: '5px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), color: 'primary.main' }}><CheckIcon sx={{ fontSize: 16 }} /></Box>
            <Box sx={{ flex: 1, height: 5, borderRadius: 3, bgcolor: (t) => alpha(t.palette.primary.main, 0.35) }} />
          </Stack>
        ))}
      </Box>
      <Box sx={{ position: 'absolute', left: '50%', bottom: 122, transform: 'translateX(-50%)', width: 52, height: 22, borderRadius: '8px 8px 4px 4px', bgcolor: 'primary.main' }} />
    </Box>
  );
}

const EMPTY = {
  pending: ['Nothing to approve', "You're all caught up. There are no leave requests waiting for your decision."],
  approved: ['No approved requests', 'Requests you approve in this period appear here.'],
  rejected: ['No rejected requests', 'Requests you reject or return in this period appear here.'],
};

function RowsShimmer() {
  return (
    <Stack spacing={1.25} aria-label="Loading requests">
      {Array.from({ length: 4 }, (_, i) => (
        <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ px: 2, py: 1.75, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.06) }}>
          <Skeleton animation="wave" variant="circular" width={42} height={42} />
          <Box sx={{ flex: 1 }}><Skeleton animation="wave" width="35%" height={22} /><Skeleton animation="wave" width="22%" height={16} /></Box>
          <Box sx={{ flex: 1.2, display: { xs: 'none', md: 'block' } }}><Skeleton animation="wave" width="70%" height={22} /><Skeleton animation="wave" width="45%" height={16} /></Box>
          <Skeleton animation="wave" variant="rounded" width={110} height={38} sx={{ borderRadius: '12px' }} />
        </Stack>
      ))}
    </Stack>
  );
}

function DecisionDialog({ dialog, onClose, onDone }) {
  const { toast } = useToast();
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const a = ACTIONS[dialog.action];
  const r = dialog.request;
  const submit = async () => {
    setSaving(true);
    try {
      await api.post(`/leave/requests/${r.id}/${dialog.action}`, { comment }, { _silent: true });
      toast.success(a.done);
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="decision-title" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogContent sx={{ p: 3 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
          <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color: a.color, bgcolor: alpha(a.color, 0.12) }}><a.Icon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography id="decision-title" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{a.title}</Typography>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }} noWrap>{nameOf(r.employee)} · {r.number}</Typography>
          </Box>
        </Stack>
        <Box sx={{ p: 1.5, mb: 2, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <TypePill type={r.leaveType} />
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{fmtRange(r.startDate, r.endDate)}</Typography>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>· {fmtNum(r.totalDays)} {num(r.totalDays) === 1 ? 'day' : 'days'}</Typography>
          </Stack>
          {r.reason && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mt: 0.75 }}>{r.reason}</Typography>}
        </Box>
        <TextField label={a.label} fullWidth multiline minRows={2} value={comment} onChange={(e) => setComment(e.target.value)} inputProps={{ maxLength: 500 }}
          InputLabelProps={{ sx: { fontSize: TYPE.body } }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body } }} />
        <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ mt: 2.5 }}>
          <Button variant="outlined" onClick={onClose} sx={{ ...btn, height: 42, color: 'text.primary', borderColor: 'divider' }}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={saving} sx={{ ...btn, height: 42, bgcolor: a.color, '&:hover': { bgcolor: a.color, filter: 'brightness(.92)', boxShadow: 'none' } }}>
            {saving ? 'Working…' : 'Confirm'}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function LeaveApprovals() {
  const { toast } = useToast();
  const [pending, setPending] = useState([]);
  const [decided, setDecided] = useState([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingDecided, setLoadingDecided] = useState(true);
  const [tab, setTab] = useState('pending');
  const [period, setPeriod] = useState('month');
  const [dialog, setDialog] = useState(null);

  const loadPending = useCallback(async () => {
    setLoadingPending(true);
    try { setPending((await api.get('/leave/approvals')).data.data || []); } catch { toast.error('Could not load approvals'); } finally { setLoadingPending(false); }
  }, [toast]);
  const loadDecided = useCallback(async () => {
    setLoadingDecided(true);
    try { setDecided((await api.get('/leave/approvals/history', { params: periodRange(period) })).data.data || []); } catch { setDecided([]); } finally { setLoadingDecided(false); }
  }, [period]);
  useEffect(() => { loadPending(); }, [loadPending]);
  useEffect(() => { loadDecided(); }, [loadDecided]);

  const approved = useMemo(() => decided.filter((r) => r.myDecision?.status === 'APPROVED'), [decided]);
  const rejected = useMemo(() => decided.filter((r) => ['REJECTED', 'RETURNED'].includes(r.myDecision?.status)), [decided]);
  const lists = { pending, approved, rejected };
  const loading = tab === 'pending' ? loadingPending : loadingDecided;
  const rows = lists[tab];
  const note = PERIODS.find(([k]) => k === period)?.[2];

  return (
    <Box>
      <Hero />
      <Box sx={{ display: 'grid', gap: 2, mb: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <StatCard icon={PendingIcon} label="Pending Approvals" value={pending.length} color="#4f46e5" loading={loadingPending} />
        <StatCard icon={CheckIcon} label="Approved" note={note} value={approved.length} color={GREEN} loading={loadingDecided} />
        <StatCard icon={CrossIcon} label="Rejected" note={note} value={rejected.length} color={RED} loading={loadingDecided} />
        <StatCard icon={CalendarIcon} label="Total Requests" note={note} value={pending.length + decided.length} color="#2563eb" loading={loadingPending || loadingDecided} />
      </Box>

      <Box sx={{ ...card, overflow: 'hidden' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ px: { xs: 1.5, md: 2.5 }, borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile
            sx={{ minHeight: 60, '& .MuiTab-root': { minHeight: 60, textTransform: 'none', fontWeight: 750, fontSize: TYPE.cardTitle, px: 2.5 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
            <Tab value="pending" label={`Pending (${loadingPending ? '…' : pending.length})`} />
            <Tab value="approved" label={`Approved (${loadingDecided ? '…' : approved.length})`} />
            <Tab value="rejected" label={`Rejected (${loadingDecided ? '…' : rejected.length})`} />
          </Tabs>
          <TextField select size="small" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period"
            SelectProps={{ renderValue: (v) => <Stack direction="row" spacing={1} alignItems="center"><CalendarIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><span>{PERIODS.find(([k]) => k === v)?.[1]}</span></Stack> }}
            sx={{ minWidth: 180, my: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body, fontWeight: 650 } }}>
            {PERIODS.map(([k, l]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{l}</MenuItem>)}
          </TextField>
        </Stack>
        <Box sx={{ p: { xs: 1.5, md: 2.5 }, minHeight: 360 }}>
          {loading ? <RowsShimmer /> : rows.length ? (
            <Stack spacing={1.25}>
              {rows.map((r) => <RequestRow key={r.id} r={r} onAct={(request, action) => setDialog({ request, action })} />)}
            </Stack>
          ) : (
            <Box sx={{ textAlign: 'center', py: 5 }}>
              <EmptyClipboard />
              <Typography component="h2" sx={{ fontSize: TYPE.pageTitle, fontWeight: 850, mt: 2.5 }}>{EMPTY[tab][0]}</Typography>
              <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mt: 0.75 }}>{EMPTY[tab][1]}</Typography>
            </Box>
          )}
        </Box>
      </Box>

      {dialog && <DecisionDialog dialog={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadPending(); loadDecided(); }} />}
    </Box>
  );
}
