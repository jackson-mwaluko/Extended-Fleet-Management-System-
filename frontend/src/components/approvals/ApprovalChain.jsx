import { useMemo, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Card, Chip, DialogContent, Grid, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography, alpha,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { useNavigate, useSearchParams } from 'react-router-dom';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import HourglassTopIcon from '@mui/icons-material/HourglassTop';
import BoltIcon from '@mui/icons-material/Bolt';
import CheckIcon from '@mui/icons-material/CheckRounded';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import GroupIcon from '@mui/icons-material/GroupsOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import TripIcon from '@mui/icons-material/LocalShippingOutlined';
import CalendarIcon from '@mui/icons-material/EventOutlined';
import StoresIcon from '@mui/icons-material/Inventory2Outlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import ReasonDialog from '../common/ReasonDialog.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { CountPills, KpiCard, ModernTable, Panel, cardSx } from '../../pages/finance/modernUi.jsx';

const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const stamp = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
const names = (people) => (people || []).map((p) => p.name).filter(Boolean);

/** How long ago, in words ("3 h", "2 days"). */
export function since(d) {
  if (!d) return '';
  const mins = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const isPayment = (x) => x?.kind === 'PAYMENT_REQUEST';
// Treasury: a prepared payment waiting to be released (maker-checker).
// Treasury maker-checker: a prepared payment, or a transfer between the group's accounts.
const isRelease = (x) => x?.kind === 'PAYMENT_RELEASE' || x?.kind === 'TREASURY_TRANSFER';
const isTransfer = (x) => x?.kind === 'TREASURY_TRANSFER';
// A purchase requisition, or the second approval of the supplier chosen for one.
const isAward = (x) => x?.kind === 'PURCHASE_AWARD';
const isPurchase = (x) => x?.kind === 'PURCHASE_REQUISITION' || isAward(x);
/** A numbered document (payment request, purchase requisition) rather than a trip expense. */
const isDoc = (x) => isPayment(x) || isPurchase(x) || isRelease(x);
const DEPT = { COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', GENERAL: 'General', WORKSHOP_STORES: 'Workshop & Stores' };
const kindNoun = (x) => (isTransfer(x) ? 'transfer' : isRelease(x) ? 'payment release' : isPayment(x) ? 'payment request' : isAward(x) ? 'supplier choice' : isPurchase(x) ? 'purchase requisition' : 'expense');
const KindIcon = ({ item }) => (isPayment(item) || isRelease(item) ? <PaymentsIcon /> : isPurchase(item) ? <StoresIcon /> : <ReceiptIcon />);
const whatOf = (x) => (isDoc(x)
  ? [x.number, x.description].filter(Boolean).join(' · ')
  : x.description || String(x.category || '').replace(/_/g, ' ').toLowerCase());
/** Where a case comes from: the trip of an expense, the department and record of a payment request. */
function SourceChip({ item: x }) {
  if (isPurchase(x)) return <Chip size="small" icon={<StoresIcon />} label={[isAward(x) ? 'Supplier choice' : 'Workshop & Stores', x.categoryLabel].filter(Boolean).join(' · ')} variant="outlined" color="secondary" sx={{ borderRadius: '8px', fontWeight: 700, maxWidth: 260 }} />;
  if (isRelease(x)) return <Chip size="small" icon={<PaymentsIcon />} label={`Treasury · ${isTransfer(x) ? 'transfer to ' : ''}${x.payee || 'payment'}`} variant="outlined" color="secondary" sx={{ borderRadius: '8px', fontWeight: 700, maxWidth: 260 }} />;
  if (isPayment(x)) return <Chip size="small" icon={<PaymentsIcon />} label={[DEPT[x.department] || x.department, x.source?.label].filter(Boolean).join(' · ') || 'Payment request'} variant="outlined" color="secondary" sx={{ borderRadius: '8px', fontWeight: 700, maxWidth: 260 }} />;
  return x.tripNumber ? <Chip size="small" icon={<TripIcon />} label={x.tripNumber} variant="outlined" sx={{ borderRadius: '8px', fontWeight: 700 }} /> : '—';
}
const hoursSince = (d) => (d ? (Date.now() - new Date(d).getTime()) / 36e5 : 0);
/** How long a case has waited, as a tone: under a day calm, a day amber, two days red. */
const ageTone = (d) => (hoursSince(d) >= 48 ? 'error' : hoursSince(d) >= 24 ? 'warning' : 'info');

/** The levels of one item as a timeline: who approved each and when, and who it waits for now. */
export function ChainTrail({ item, dense = false }) {
  const { levels = [], approvals = [], waitingFor, waitingSince } = item;
  const size = dense ? 24 : 30;
  return (
    <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {levels.map((l, i) => {
        const a = approvals[i];
        const current = !a && waitingFor && waitingFor.step === l.step;
        const last = i === levels.length - 1;
        const tone = a ? 'success' : current ? 'warning' : null;
        return (
          <Box component="li" key={l.step} sx={{ position: 'relative', display: 'flex', gap: 1.5, pb: last ? 0 : dense ? 1.25 : 2 }}>
            {!last && <Box aria-hidden sx={{ position: 'absolute', left: size / 2 - 1, top: size + 2, bottom: 2, width: 2, borderRadius: 1, bgcolor: (t) => (a ? alpha(t.palette.success.main, 0.5) : t.palette.divider) }} />}
            <Box sx={{
              width: size, height: size, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 800,
              color: a ? '#fff' : current ? 'warning.dark' : 'text.secondary',
              bgcolor: (t) => (a ? t.palette.success.main : current ? alpha(t.palette.warning.main, 0.16) : 'transparent'),
              border: tone ? 0 : '2px solid', borderColor: 'divider',
              boxShadow: (t) => (current ? `0 0 0 4px ${alpha(t.palette.warning.main, 0.12)}` : 'none'),
            }}
            >
              {a ? <CheckIcon sx={{ fontSize: size * 0.6 }} /> : current ? <HourglassTopIcon sx={{ fontSize: size * 0.55 }} /> : l.step}
            </Box>
            <Box sx={{ minWidth: 0, pt: dense ? 0.25 : 0.5 }}>
              <Typography variant="body2" sx={{ fontWeight: current ? 850 : 700, lineHeight: 1.35, color: a || current ? 'text.primary' : 'text.secondary' }}>
                {`${l.step}. ${l.label}`}
                {a?.emergency && <Chip size="small" icon={<BoltIcon />} label="Emergency" color="warning" variant="outlined" sx={{ ml: 0.75, height: 20 }} />}
              </Typography>
              {a && (
                <Typography variant="caption" color="text.secondary" display="block">
                  {`Approved by ${a.by?.name || 'unknown'} · ${stamp(a.at)}${a.note ? ` · “${a.note}”` : ''}`}
                </Typography>
              )}
              {current && (
                <Typography variant="caption" color="warning.dark" display="block" fontWeight={700}>
                  {`Waiting for ${names(waitingFor.people).join(', ') || waitingFor.label} · since ${stamp(waitingSince)} (${since(waitingSince)})`}
                </Typography>
              )}
              {!a && !current && <Typography variant="caption" color="text.disabled" display="block">Not yet</Typography>}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

/** Approve / Return / Reject for the person whose turn it is (or an emergency approver). */
export function ApprovalButtons({ item, onDone, size = 'small' }) {
  const { toast } = useToast();
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!item?.canAct) return null;
  const act = async (what, reason) => {
    setBusy(true);
    try {
      await api.post(`${item.actionPath || `/approvals/${isPayment(item) ? 'payment' : 'expense'}/${item.id}`}/${what}`, what === 'approve' ? { note: reason || null } : { reason }, { _silent: true });
      toast.success(what === 'approve' ? (item.done + 1 >= item.total ? 'Approved: every level done' : 'Approved: sent to the next level') : what === 'reject' ? 'Rejected' : 'Returned');
      onDone?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); } finally { setBusy(false); }
  };
  return (
    <>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
        <Tooltip title={item.actsAsEmergency ? 'You are approving as an emergency approver, on behalf of this level' : ''}>
          <span><Button size={size} variant="contained" color={item.actsAsEmergency ? 'warning' : 'primary'} disableElevation disabled={busy} onClick={() => act('approve')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px', px: 2 }}>
            {item.actsAsEmergency ? 'Approve (emergency)' : 'Approve'}
          </Button></span>
        </Tooltip>
        <Button size={size} variant="outlined" disabled={busy} onClick={() => setAsk('return')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Return</Button>
        <Button size={size} color="error" disabled={busy} onClick={() => setAsk('reject')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Reject</Button>
      </Stack>
      <ReasonDialog
        open={!!ask}
        title={`${ask === 'reject' ? 'Reject' : 'Return'} ${kindNoun(item)}`}
        label={ask === 'reject' ? 'Reason for rejecting' : 'What needs fixing'}
        required={ask === 'reject'}
        minLength={ask === 'reject' ? 3 : 0}
        confirmLabel={ask === 'reject' ? 'Reject' : 'Return'}
        onCancel={() => setAsk(null)}
        onConfirm={(reason) => { const w = ask; setAsk(null); act(w, reason); }}
      />
    </>
  );
}

/**
 * Emergency and planned-vs-asked, beside an expense's amount: what the trip's
 * plan had left for its category, and whether it asks for more.
 */
export function PlanFlags({ item }) {
  if (!item?.isEmergency && item?.plannedAmount == null) return null;
  const over = item.overPlan;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
      {item.isEmergency && <Chip size="small" color="error" label="Emergency" sx={{ height: 20, fontSize: 11, fontWeight: 800, borderRadius: '6px' }} />}
      {item.plannedAmount != null && (
        <Chip size="small" variant="outlined" color={over ? 'error' : 'success'}
          label={over ? `Over plan: planned ${money(item.plannedAmount, item.currency)}` : `Within plan (${money(item.plannedAmount, item.currency)} left)`}
          sx={{ height: 20, fontSize: 11, fontWeight: 700, borderRadius: '6px' }} />
      )}
    </Stack>
  );
}

function ItemCard({ item, onDone, mine }) {
  return (
    <Card variant="outlined" sx={{ p: 1.75, borderRadius: '12px', borderColor: (t) => (mine ? alpha(t.palette.warning.main, 0.5) : t.palette.divider), bgcolor: (t) => (mine ? alpha(t.palette.warning.main, 0.05) : 'background.paper') }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between">
        <Box sx={{ minWidth: 0, flex: '1 1 260px' }}>
          <Typography sx={{ fontWeight: 850, fontSize: TYPE.cardTitle }}>{money(item.amount, item.currency)}</Typography>
          <PlanFlags item={item} />
          <Typography variant="body2" color="text.secondary">
            {[whatOf(item), item.tripNumber && `Trip ${item.tripNumber}`, isPayment(item) && item.source?.label, isPurchase(item) && item.justification].filter(Boolean).join(' · ')}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {`Recorded by ${item.createdBy?.name || '—'} · ${stamp(item.createdAt)}`}
          </Typography>
          <Box sx={{ mt: 1.25 }}><ApprovalButtons item={item} onDone={onDone} /></Box>
        </Box>
        <Box sx={{ flex: '1 1 320px', minWidth: 0 }}><ChainTrail item={item} /></Box>
      </Stack>
    </Card>
  );
}

/**
 * Trip expenses still on their approval chain: first what waits for you, then
 * (for managers) the rest, each with who approved what and when.
 */
export function ApprovalsList({ tripId = null, hideWhenEmpty = false, limit = null, title = 'Approvals in progress', showOthers = true, onChanged }) {
  const res = useApiData('/approvals/inbox', { params: tripId ? { tripId } : null });
  const mine = res.data?.mine || [];
  const others = showOthers ? res.data?.others || [] : [];
  if (hideWhenEmpty && !mine.length && !others.length) return null;
  const cut = (rows) => (limit ? rows.slice(0, limit) : rows);
  const done = () => { res.refresh(); onChanged?.(); };
  return (
    <Box>
      {title && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
          <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section }}>{title}</Typography>
          {mine.length > 0 && <Chip size="small" color="warning" label={`${mine.length} waiting for you`} />}
          {others.length > 0 && <Chip size="small" variant="outlined" label={`${others.length} with others`} />}
        </Stack>
      )}
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {!res.loading && !mine.length && !others.length && <Typography variant="body2" color="text.secondary">Nothing waiting for approval.</Typography>}
      <Stack spacing={1.25}>
        {cut(mine).map((x) => <ItemCard key={x.id} item={x} mine onDone={done} />)}
        {cut(others).map((x) => <ItemCard key={x.id} item={x} onDone={done} />)}
      </Stack>
    </Box>
  );
}

/* ── Dashboard card ──────────────────────────────────────────────────────── */
/** A small card: how many approvals are pending (and how many wait for you). Opens the Approvals page. */
export function PendingApprovalsCard({ hideWhenEmpty = false, sx }) {
  const navigate = useNavigate();
  const { data } = useApiData('/approvals/inbox');
  const mine = data?.mine?.length || 0;
  const others = data?.others?.length || 0;
  if (!data || (hideWhenEmpty && !mine && !others)) return null;
  const oldest = [...(data.mine || []), ...(data.others || [])].map((x) => x.waitingSince).filter(Boolean).sort()[0];
  return (
    <Card
      role="link" tabIndex={0} aria-label="Open pending approvals"
      onClick={() => navigate('/approvals')}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate('/approvals'); } }}
      sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: (t) => (mine ? alpha(t.palette.warning.main, 0.45) : t.palette.divider), boxShadow: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 2, transition: 'transform .15s, border-color .15s', '&:hover, &:focus-visible': { borderColor: 'primary.main', transform: 'translateY(-1px)', outline: 'none' }, ...sx }}
    >
      <Box sx={{ width: 46, height: 46, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: mine ? 'warning.dark' : 'primary.main', bgcolor: (t) => alpha(mine ? t.palette.warning.main : t.palette.primary.main, 0.14) }}>
        <HourglassTopIcon />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" color="text.secondary" fontWeight={700}>Pending approvals</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2 }}>{mine + others}</Typography>
        <Typography variant="caption" color={mine ? 'warning.dark' : 'text.secondary'} fontWeight={mine ? 800 : 400}>
          {mine ? `${mine} waiting for you` : 'none waiting for you'}{others ? ` · ${others} with others` : ''}{oldest ? ` · oldest ${since(oldest)}` : ''}
        </Typography>
      </Box>
      <ChevronRightIcon color="action" />
    </Card>
  );
}

/* ── Cases list and the case view ────────────────────────────────────────── */
function Person({ name, role, you = false }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0 }}>
      <Avatar sx={{ width: 30, height: 30, fontSize: 12, fontWeight: 800, bgcolor: (t) => alpha(you ? t.palette.warning.main : t.palette.primary.main, 0.14), color: you ? 'warning.dark' : 'primary.main' }}>{you ? 'You' : initials(name)}</Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={700} noWrap>{name}</Typography>
        {role && <Typography variant="caption" color="text.secondary" noWrap display="block">{role}</Typography>}
      </Box>
    </Stack>
  );
}

/** Level n of total as small segments: done green, current amber, the rest grey. */
function LevelProgress({ item }) {
  return (
    <Box sx={{ minWidth: 96 }}>
      <Typography variant="caption" fontWeight={800} color="text.secondary">{`Level ${item.done + 1} of ${item.total}`}</Typography>
      <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
        {Array.from({ length: item.total }, (_, i) => (
          <Box key={i} sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: (t) => (i < item.done ? t.palette.success.main : i === item.done ? t.palette.warning.main : alpha(t.palette.text.primary, 0.1)) }} />
        ))}
      </Stack>
    </Box>
  );
}

function WaitPill({ at }) {
  const tone = ageTone(at);
  return <Chip size="small" icon={<AlarmIcon />} label={since(at) || '—'} sx={{ fontWeight: 800, borderRadius: '8px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12), '& .MuiChip-icon': { color: `${tone}.main` } }} />;
}

function InfoTile({ icon: Icon, label, value, hint }) {
  return (
    <Box sx={{ p: 1.5, height: '100%', boxSizing: 'border-box', borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5, color: 'text.secondary' }}>
        <Icon sx={{ fontSize: 16 }} />
        <Typography variant="caption" fontWeight={800} sx={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</Typography>
      </Stack>
      <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Box>
  );
}

function CaseDialog({ item, onClose, onDone }) {
  if (!item) return null;
  const left = item.levels.filter((l) => !l.done);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, pb: 1.5 }}>
        <Box sx={{ width: 46, height: 46, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.14) }}><KindIcon item={item} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: 22, fontWeight: 900, letterSpacing: '-0.01em' }}>{money(item.amount, item.currency)}</Typography>
            <Chip size="small" label={`Level ${item.done + 1} of ${item.total}`} sx={{ fontWeight: 800, borderRadius: '8px', color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.14) }} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ textTransform: isDoc(item) ? 'none' : 'capitalize' }}>{whatOf(item)}</Typography>
          <PlanFlags item={item} />
        </Box>
        <IconButton aria-label="Close" onClick={onClose} sx={{ mt: -0.5 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent sx={{ pt: '4px !important' }}>
        {item.canAct && item.actsAsEmergency && (
          <Alert severity="warning" icon={<BoltIcon />} sx={{ mb: 2, borderRadius: '12px' }}>You are approving as an emergency approver, on behalf of this level.</Alert>
        )}
        <Grid container spacing={1.25} sx={{ mb: 2.5 }}>
          {isAward(item) ? (
            <>
              <Grid item xs={6}><InfoTile icon={StoresIcon} label="Recommended supplier" value={item.supplierName || '—'} hint={item.requisition?.number ? `for ${item.requisition.number}` : null} /></Grid>
              <Grid item xs={6}><InfoTile icon={PersonIcon} label="Recommended by" value={item.createdBy?.name || '—'} hint={stamp(item.createdAt)} /></Grid>
              <Grid item xs={12}><InfoTile icon={ReceiptIcon} label="Why approval is needed" value={(item.reasonText || []).join(' and ') || '—'} hint={item.approvedAmount ? `Requisition approved at ${money(item.approvedAmount, item.currency)}` : null} /></Grid>
              <Grid item xs={12}><InfoTile icon={ReceiptIcon} label="Why this supplier" value={item.justification || '—'} /></Grid>
            </>
          ) : isPurchase(item) ? (
            <>
              <Grid item xs={6}><InfoTile icon={StoresIcon} label="Workshop & Stores" value={item.categoryLabel || '—'} hint={item.urgency && item.urgency !== 'NORMAL' ? item.urgency.toLowerCase() : null} /></Grid>
              <Grid item xs={6}><InfoTile icon={PersonIcon} label="Requested by" value={item.createdBy?.name || '—'} hint={stamp(item.createdAt)} /></Grid>
              <Grid item xs={12}><InfoTile icon={ReceiptIcon} label="Why" value={item.justification || '—'} /></Grid>
            </>
          ) : isRelease(item) ? (
            <>
              <Grid item xs={6}><InfoTile icon={PaymentsIcon} label={isTransfer(item) ? 'Treasury transfer to' : 'Treasury payment'} value={item.payee || '—'} hint={item.isEmergency ? 'Emergency' : null} /></Grid>
              <Grid item xs={6}><InfoTile icon={PersonIcon} label="Prepared by" value={item.createdBy?.name || '—'} hint={stamp(item.createdAt)} /></Grid>
              <Grid item xs={12}><InfoTile icon={CalendarIcon} label={isTransfer(item) ? 'Send on' : 'Pay on'} value={item.dueDate ? new Date(item.dueDate).toLocaleDateString() : 'No date'} hint={isTransfer(item) ? 'Open the transfer to see both accounts and the funds available.' : "Open the payment to see every line, the beneficiaries' accounts and the funds available."} /></Grid>
              {item.link && <Grid item xs={12}><Button size="small" href={item.link} sx={{ textTransform: 'none' }}>{isTransfer(item) ? 'Open the transfer' : 'Open the payment'}</Button></Grid>}
            </>
          ) : isPayment(item) ? (
            <>
              <Grid item xs={6}><InfoTile icon={PaymentsIcon} label={DEPT[item.department] || 'Department'} value={item.source?.label || '—'} hint={item.payee ? `Pay to ${item.payee}` : null} /></Grid>
              <Grid item xs={6}><InfoTile icon={PersonIcon} label="Requested by" value={item.createdBy?.name || '—'} hint={stamp(item.createdAt)} /></Grid>
              <Grid item xs={12}><InfoTile icon={CalendarIcon} label="Pay by" value={item.dueDate ? new Date(item.dueDate).toLocaleDateString() : 'No date'} hint={[item.additional && 'Additional funds on a record already paid for', item.justification].filter(Boolean).join(' · ') || null} /></Grid>
            </>
          ) : (
            <>
              <Grid item xs={6}><InfoTile icon={TripIcon} label="Trip" value={item.tripNumber || '—'} /></Grid>
              <Grid item xs={6}><InfoTile icon={PersonIcon} label="Recorded by" value={item.createdBy?.name || '—'} hint={stamp(item.createdAt)} /></Grid>
            </>
          )}
          <Grid item xs={6}><InfoTile icon={CalendarIcon} label="Submitted" value={stamp(item.submittedAt || item.createdAt)} /></Grid>
          <Grid item xs={6}><InfoTile icon={AlarmIcon} label="Waiting" value={since(item.waitingSince) || '—'} hint={item.waitingFor ? `on ${item.waitingFor.label}` : null} /></Grid>
        </Grid>
        <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1.5 }}>
          <Typography sx={{ fontWeight: 850 }}>Approval chain</Typography>
          <Typography variant="caption" color="text.secondary">{`Still to approve: ${left.map((l) => l.label).join(' → ') || 'none'}`}</Typography>
        </Stack>
        <ChainTrail item={item} />
      </DialogContent>
      {item.canAct && (
        <DialogActions sx={{ px: 3, py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
          <ApprovalButtons item={item} size="medium" onDone={() => { onDone?.(); onClose(); }} />
        </DialogActions>
      )}
    </Dialog>
  );
}

const sumByCurrency = (rows) => {
  const m = new Map();
  for (const x of rows) m.set(x.currency || 'TZS', (m.get(x.currency || 'TZS') || 0) + Number(x.amount || 0));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

/**
 * The approvals page: what waits for you and in total, where cases are
 * waiting, and each case on one line (amount, what, level, who, since when).
 * Clicking a case opens its full chain.
 */
export function ApprovalCases({ tripId = null, onChanged, summary = true }) {
  const [params, setParams] = useSearchParams();
  const res = useApiData('/approvals/inbox', { params: tripId ? { tripId } : null });
  const mine = res.data?.mine || [];
  const others = res.data?.others || [];
  const everything = useMemo(() => [...mine, ...others], [mine, others]);
  const [view, setView] = useState(mine.length ? 'mine' : 'all');
  const [level, setLevel] = useState('');
  const [q, setQ] = useState('');
  const openId = params.get('case');
  const open = everything.find((x) => x.id === openId) || null;
  const setOpen = (id) => { const p = new URLSearchParams(params); if (id) p.set('case', id); else p.delete('case'); setParams(p, { replace: true }); };
  const done = () => { res.refresh(); onChanged?.(); };

  const overdue = everything.filter((x) => hoursSince(x.waitingSince) >= 48);
  const oldest = everything.map((x) => x.waitingSince).filter(Boolean).sort()[0];
  const value = sumByCurrency(everything);
  const levels = useMemo(() => {
    const m = new Map();
    for (const x of everything) {
      const k = x.waitingFor?.label || 'Unassigned';
      const e = m.get(k) || { label: k, count: 0, mine: 0 };
      e.count += 1; if (x.yourTurn) e.mine += 1;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [everything]);
  const maxLevel = Math.max(1, ...levels.map((l) => l.count));

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const base = view === 'mine' ? mine : view === 'others' ? others : view === 'overdue' ? overdue : everything;
    return base
      .filter((x) => !level || (x.waitingFor?.label || 'Unassigned') === level)
      .filter((x) => !needle || [whatOf(x), x.tripNumber, x.source?.label, x.payee, x.createdBy?.name, x.waitingFor?.label, ...names(x.waitingFor?.people)].filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [view, mine, others, overdue, everything, level, q]);

  const table = (
    <Panel
      icon={LayersIcon}
      title="Cases"
      action={(
        <TextField
          size="small" placeholder="Search expense, request, trip or person" value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          inputProps={{ 'aria-label': 'Search approvals' }}
          sx={{ minWidth: { xs: '100%', sm: 260 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
        />
      )}
    >
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <CountPills
          value={view} onChange={setView}
          items={[['mine', 'Waiting for me', 'warning', mine.length], ['all', 'All pending', 'primary', everything.length], ['others', 'With others', 'info', others.length], ['overdue', 'Over 2 days', 'error', overdue.length]]}
        />
        {level && <Chip label={`Level: ${level}`} onDelete={() => setLevel('')} color="primary" variant="outlined" sx={{ borderRadius: '8px', fontWeight: 700 }} />}
      </Stack>
      {res.error && <Alert severity="error" sx={{ mb: 1.5 }}>{res.error}</Alert>}
      <ModernTable
        loading={res.loading} rows={rows} noun="cases"
        empty={view === 'mine' && !q && !level ? 'Nothing is waiting for you.' : q || level ? 'No cases match.' : 'Nothing waiting for approval.'}
        onRowClick={(x) => setOpen(x.id)}
        columns={[
          {
            key: 'amount', label: 'Amount',
            render: (x) => (
              <Box>
                <Typography fontWeight={850} fontSize="inherit">{money(x.amount, x.currency)}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ textTransform: isDoc(x) ? 'none' : 'capitalize' }}>{whatOf(x)}</Typography>
                <PlanFlags item={x} />
              </Box>
            ),
          },
          { key: 'trip', label: 'Trip / source', render: (x) => <SourceChip item={x} /> },
          {
            key: 'by', label: 'Recorded by',
            render: (x) => <Box><Typography variant="body2" fontWeight={600}>{x.createdBy?.name || '—'}</Typography><Typography variant="caption" color="text.secondary">{stamp(x.createdAt)}</Typography></Box>,
          },
          { key: 'level', label: 'Progress', render: (x) => <LevelProgress item={x} /> },
          {
            key: 'waiting', label: 'Waiting for',
            render: (x) => (x.yourTurn
              ? <Person you name="You" role={x.waitingFor?.label} />
              : <Person name={names(x.waitingFor?.people).join(', ') || x.waitingFor?.label || '—'} role={x.waitingFor?.label} />),
          },
          { key: 'since', label: 'Since', render: (x) => <WaitPill at={x.waitingSince} /> },
          { key: 'go', label: '', align: 'right', render: () => <ChevronRightIcon color="action" /> },
        ]}
      />
    </Panel>
  );

  return (
    <Box>
      {summary && (
        <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
          <Grid item xs={6} md={3}>
            <KpiCard
              icon={PersonIcon} color="#d97706" label="Waiting for you" value={String(mine.length)} loading={res.loading}
              foot={<Typography variant="caption" color={mine.length ? 'warning.dark' : 'text.secondary'} fontWeight={mine.length ? 800 : 400}>{mine.length ? 'your turn to decide' : 'nothing on your desk'}</Typography>}
              onClick={() => setView('mine')}
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <KpiCard
              icon={GroupIcon} color="#7c3aed" label="All pending" value={String(everything.length)} loading={res.loading}
              foot={<Typography variant="caption" color="text.secondary">{`${others.length} with others${oldest ? ` · oldest ${since(oldest)}` : ''}`}</Typography>}
              onClick={() => setView('all')}
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <KpiCard
              icon={AlarmIcon} color="#e11d48" label="Waiting over 2 days" value={String(overdue.length)} loading={res.loading}
              foot={<Typography variant="caption" color={overdue.length ? 'error.main' : 'text.secondary'}>{overdue.length ? 'needs chasing' : 'all moving on time'}</Typography>}
              onClick={() => setView('overdue')}
            />
          </Grid>
          <Grid item xs={6} md={3}>
            <KpiCard
              icon={PaymentsIcon} color="#2563eb" label="Value pending" loading={res.loading}
              value={value.length ? `${value[0][0]} ${Number(value[0][1]).toLocaleString(undefined, { maximumFractionDigits: 0 })}` : '—'}
              foot={<Typography variant="caption" color="text.secondary">{value.length > 1 ? value.slice(1).map(([c, v]) => `+ ${c} ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`).join(' ') : 'across every pending case'}</Typography>}
            />
          </Grid>
        </Grid>
      )}
      {summary ? (
        <Grid container spacing={2} alignItems="flex-start">
          <Grid item xs={12} lg={9}>{table}</Grid>
          <Grid item xs={12} lg={3}>
            <Card sx={{ ...cardSx, p: 2.25 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>Where they are waiting</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>Pending cases by level. Click one to filter.</Typography>
              {!levels.length && <Typography variant="body2" color="text.secondary">Nothing pending.</Typography>}
              <Stack spacing={1}>
                {levels.map((l) => {
                  const on = level === l.label;
                  return (
                    <Box
                      key={l.label} role="button" tabIndex={0} aria-pressed={on} aria-label={`Filter by ${l.label}`}
                      onClick={() => setLevel(on ? '' : l.label)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLevel(on ? '' : l.label); } }}
                      sx={{ p: 1.25, borderRadius: '10px', cursor: 'pointer', border: '1px solid', borderColor: (t) => (on ? t.palette.primary.main : 'transparent'), bgcolor: (t) => alpha(t.palette.primary.main, on ? 0.08 : 0.03), '&:hover, &:focus-visible': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08), outline: 'none' } }}
                    >
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <Typography variant="body2" fontWeight={700} sx={{ flex: 1, minWidth: 0 }} noWrap title={l.label}>{l.label}</Typography>
                        {l.mine > 0 && <Chip size="small" label={`${l.mine} you`} sx={{ height: 20, fontWeight: 800, color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.14) }} />}
                        <Typography fontWeight={900}>{l.count}</Typography>
                      </Stack>
                      <Box sx={{ mt: 0.75, height: 5, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.07), overflow: 'hidden' }}>
                        <Box sx={{ width: `${(l.count / maxLevel) * 100}%`, height: '100%', borderRadius: 3, bgcolor: 'primary.main' }} />
                      </Box>
                    </Box>
                  );
                })}
              </Stack>
            </Card>
          </Grid>
        </Grid>
      ) : table}
      <CaseDialog item={open} onClose={() => setOpen(null)} onDone={done} />
    </Box>
  );
}
