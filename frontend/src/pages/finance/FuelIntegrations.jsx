/*
 * Finance → Fuel: cards, vouchers, provider statements and company depots.
 * No provider API is assumed: statements are downloaded from the provider
 * (CSV / Excel) and matched here to the fuel FleetOps recorded.
 */
import { useRef, useState } from 'react';
import {
  Box, Button, ButtonBase, Card, Dialog, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import VoucherIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import StatementIcon from '@mui/icons-material/DescriptionOutlined';
import DepotIcon from '@mui/icons-material/PropaneTankOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import SpendIcon from '@mui/icons-material/PaymentsOutlined';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import MatchIcon from '@mui/icons-material/CompareArrowsRounded';
import MissingIcon from '@mui/icons-material/HelpOutlineRounded';
import CopyIcon from '@mui/icons-material/ContentCopyRounded';
import InIcon from '@mui/icons-material/SouthRounded';
import OutIcon from '@mui/icons-material/LocalShippingOutlined';
import DipIcon from '@mui/icons-material/StraightenRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  CURRENCY_OPTIONS, FormDialog, ReasonDialog, compact, errorText, fmt, fmtDate, isoDay,
} from './_ui.jsx';
import {
  CountPills, KpiCard, ModernTable, Panel, ProgressCell, cardSx, pageFieldSx,
} from './modernUi.jsx';

const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();
const cap = (s) => pretty(s).replace(/^\w/, (x) => x.toUpperCase());
const MATCH = {
  MATCHED: ['Matched', 'success'], MISMATCH: ['Figures differ', 'warning'], UNMATCHED: ['Not in FleetOps', 'error'], DUPLICATE: ['Already imported', 'primary'], RESOLVED: ['Settled', 'info'],
};
const smallBtn = { borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none' };
const daysUntil = (d) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 864e5) : null);

/** A small coloured label. `tone` is a theme palette key or a colour. */
function Tag({ tone = 'primary', children, title }) {
  const tag = (
    <Box
      component="span"
      sx={{
        px: 0.85, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap',
        color: (t) => (t.palette[tone] ? t.palette[tone].dark : tone),
        bgcolor: (t) => alpha(t.palette[tone] ? t.palette[tone].main : tone, 0.13),
      }}
    >
      {children}
    </Box>
  );
  return title ? <Tooltip title={title}>{tag}</Tooltip> : tag;
}

function Note({ children }) {
  return (
    <Stack direction="row" spacing={0.75} alignItems="flex-start" sx={{ mb: 2, color: 'text.secondary' }}>
      <InfoIcon sx={{ fontSize: 16, mt: 0.15 }} />
      <Typography variant="caption">{children}</Typography>
    </Stack>
  );
}

function Kpis({ items }) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      {items.map((k) => <Grid item xs={6} md={3} key={k.label}><KpiCard {...k} /></Grid>)}
    </Grid>
  );
}

const sumBy = (list, key) => {
  const m = {};
  for (const r of list) if (Number(r[key])) m[r.currency] = (m[r.currency] || 0) + Number(r[key]);
  return Object.entries(m).map(([c, v]) => `${compact(v)} ${c}`).join(' + ') || '0';
};

/* ── Cards ────────────────────────────────────────────────────────────────── */

export function CardsTab({ vehicles, canManage }) {
  const { toast } = useToast();
  const theme = useTheme();
  const cards = useApiData('/finance/fuel/cards');
  const [editing, setEditing] = useState(null);
  const [view, setView] = useState('all');
  const save = async (v) => {
    if (v.id) await api.patch(`/finance/fuel/cards/${v.id}`, v, { _silent: true }); else await api.post('/finance/fuel/cards', v, { _silent: true });
    toast.success('Fuel card saved');
    cards.refresh();
  };
  const all = cards.data || [];
  const active = all.filter((r) => r.status === 'ACTIVE');
  const expiring = active.filter((r) => { const d = daysUntil(r.expiresAt); return d != null && d <= 30; });
  const views = [['all', 'All cards', 'primary', all.length], ...['ACTIVE', 'BLOCKED', 'LOST', 'EXPIRED'].map((s) => [s, cap(s), s === 'ACTIVE' ? 'success' : 'error', all.filter((r) => r.status === s).length])];
  const rows = view === 'all' ? all : all.filter((r) => r.status === view);

  return (
    <Box>
      <Kpis items={[
        { icon: CardIcon, color: theme.palette.primary.main, label: 'Active cards', value: fmt(active.length), foot: <Typography variant="caption" color="text.secondary">{`${all.length - active.length} blocked, lost or expired`}</Typography> },
        { icon: SpendIcon, color: '#8b5cf6', label: 'Spent this month', value: sumBy(all, 'monthSpend'), foot: <Typography variant="caption" color="text.secondary">{`${fmt(all.reduce((x, r) => x + Number(r.monthLitres || 0), 0))} L on cards`}</Typography> },
        { icon: WarnIcon, color: theme.palette.error.main, label: 'Over the monthly limit', value: fmt(all.filter((r) => r.overLimit).length), foot: <Typography variant="caption" color="text.secondary">limits are checked on every fill</Typography> },
        { icon: ClockIcon, color: theme.palette.warning.main, label: 'Expiring within 30 days', value: fmt(expiring.length), foot: <Typography variant="caption" color="text.secondary">{expiring.length ? expiring.map((r) => `****${r.cardLast4}`).slice(0, 3).join(', ') : 'none soon'}</Typography> },
      ]}
      />
      <Panel
        icon={CardIcon}
        title="Fuel cards"
        action={canManage && <Button size="small" startIcon={<AddIcon />} variant="contained" sx={smallBtn} onClick={() => setEditing({ status: 'ACTIVE', currency: 'TZS' })}>Add card</Button>}
      >
        <Note>Only the last 4 digits are stored. Fuel recorded with a card is checked against it (blocked or lost cards are refused) and against its monthly limit.</Note>
        <Box sx={{ mb: 2 }}><CountPills items={views} value={view} onChange={setView} /></Box>
        {cards.loading && <LinearProgress sx={{ mb: 1 }} />}
        <ModernTable
          rows={rows}
          noun="cards"
          onRowClick={canManage ? (r) => setEditing({ ...r, monthlyLimit: r.monthlyLimit == null ? '' : Number(r.monthlyLimit), monthlyLimitLitres: r.monthlyLimitLitres == null ? '' : Number(r.monthlyLimitLitres), expiresAt: r.expiresAt ? r.expiresAt.slice(0, 10) : '', vehicleId: r.vehicleId || '' }) : undefined}
          empty="No fuel cards yet."
          columns={[
            {
              key: 'card',
              label: 'Card',
              render: (r) => (
                <Stack direction="row" spacing={1.25} alignItems="center">
                  <Box sx={{ width: 42, height: 28, borderRadius: '6px', flexShrink: 0, background: r.status === 'ACTIVE' ? 'linear-gradient(135deg,#6366f1,#8b5cf6)' : 'linear-gradient(135deg,#94a3b8,#64748b)', display: 'grid', placeItems: 'center', color: '#fff', fontSize: 10, fontWeight: 800 }}>{r.cardLast4}</Box>
                  <Box>
                    <Typography fontWeight={800} fontSize="inherit">{r.provider} ****{r.cardLast4}</Typography>
                    {r.label && <Typography variant="caption" color="text.secondary">{r.label}</Typography>}
                  </Box>
                </Stack>
              ),
            },
            { key: 'vehicle', label: 'Truck', render: (r) => (r.vehicle ? <Typography fontSize="inherit" fontWeight={700}>{r.vehicle}</Typography> : <Tag tone="#64748b">Pool</Tag>) },
            { key: 'spend', label: 'This month', align: 'right', render: (r) => <Box><Typography fontSize="inherit" fontWeight={800}>{r.currency} {fmt(r.monthSpend)}</Typography><Typography variant="caption" color="text.secondary">{fmt(r.monthLitres)} L</Typography></Box> },
            {
              key: 'limit',
              label: 'Limit used',
              render: (r) => {
                if (!r.monthlyLimit && !r.monthlyLimitLitres) return <Typography variant="caption" color="text.secondary">No limit</Typography>;
                const pct = r.monthlyLimit ? (Number(r.monthSpend || 0) / Number(r.monthlyLimit)) * 100 : (Number(r.monthLitres || 0) / Number(r.monthlyLimitLitres)) * 100;
                const limitText = [r.monthlyLimit && compact(r.monthlyLimit), r.monthlyLimitLitres && `${fmt(r.monthlyLimitLitres)} L`].filter(Boolean).join(' / ');
                return (
                  <Tooltip title={`Limit ${limitText}${r.overLimit ? ': over' : ''}`}>
                    <Box><ProgressCell pct={pct} color={r.overLimit || pct > 100 ? 'error' : pct > 85 ? 'warning' : 'primary'} caption={r.overLimit ? 'over' : `${Math.min(999, pct).toFixed(0)}%`} minWidth={120} /></Box>
                  </Tooltip>
                );
              },
            },
            {
              key: 'expiresAt',
              label: 'Expires',
              render: (r) => {
                const d = daysUntil(r.expiresAt);
                return (
                  <Box>
                    <Typography fontSize="inherit">{fmtDate(r.expiresAt)}</Typography>
                    {d != null && d <= 30 && r.status === 'ACTIVE' && <Typography variant="caption" fontWeight={700} color={d < 0 ? 'error.main' : 'warning.main'}>{d < 0 ? 'expired' : `in ${d} days`}</Typography>}
                  </Box>
                );
              },
            },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={r.status === 'ACTIVE' ? 'success' : r.status === 'BLOCKED' ? 'warning' : 'error'}>{cap(r.status)}</Tag> },
          ]}
        />
      </Panel>
      <FormDialog
        open={!!editing}
        title={editing?.id ? 'Edit fuel card' : 'New fuel card'}
        initial={editing || {}}
        fields={[
          { name: 'provider', label: 'Provider', required: true, xs: 6 },
          { name: 'cardLast4', label: 'Last 4 digits', required: true, xs: 6 },
          { name: 'label', label: 'Label', xs: 6 },
          { name: 'vehicleId', label: 'Assigned truck', type: 'select', options: vehicles.map((v) => ({ value: v.id, label: v.label })), xs: 6 },
          { name: 'monthlyLimit', label: 'Monthly limit (amount)', type: 'number', xs: 4 },
          { name: 'monthlyLimitLitres', label: 'Monthly limit (L)', type: 'number', xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, xs: 4 },
          { name: 'expiresAt', label: 'Expires', type: 'date', xs: 6 },
          { name: 'status', label: 'Status', type: 'select', required: true, options: ['ACTIVE', 'BLOCKED', 'LOST', 'EXPIRED'].map((s) => ({ value: s, label: pretty(s) })), xs: 6 },
        ]}
        onClose={() => setEditing(null)}
        onSubmit={save}
      />
    </Box>
  );
}

/* ── Vouchers ─────────────────────────────────────────────────────────────── */

export function VouchersTab({ vehicles, trips, canManage }) {
  const { toast } = useToast();
  const theme = useTheme();
  const [view, setView] = useState('ISSUED');
  const vouchers = useApiData('/finance/fuel/vouchers');
  const [issuing, setIssuing] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const all = vouchers.data || [];
  const outstanding = all.filter((r) => r.status === 'ISSUED' && !r.expired);
  const expired = all.filter((r) => r.status === 'ISSUED' && r.expired);
  const redeemed = all.filter((r) => r.status === 'REDEEMED');
  const inView = (r, v) => (v === 'all' ? true : v === 'ISSUED' ? r.status === 'ISSUED' && !r.expired : v === 'EXPIRED' ? r.status === 'ISSUED' && r.expired : r.status === v);
  const views = [['ISSUED', 'Outstanding', 'warning'], ['EXPIRED', 'Expired', 'error'], ['REDEEMED', 'Redeemed', 'success'], ['CANCELLED', 'Cancelled', 'primary'], ['all', 'All', 'primary']].map(([k, l, t]) => [k, l, t, all.filter((r) => inView(r, k)).length]);
  const rows = all.filter((r) => inView(r, view));

  return (
    <Box>
      <Kpis items={[
        { icon: VoucherIcon, color: theme.palette.warning.main, label: 'Outstanding vouchers', value: fmt(outstanding.length), foot: <Typography variant="caption" color="text.secondary">{`${fmt(outstanding.reduce((x, r) => x + Number(r.litres || 0), 0))} L · ${sumBy(outstanding, 'amount')}`}</Typography> },
        { icon: CheckIcon, color: theme.palette.success.main, label: 'Redeemed', value: fmt(redeemed.length), foot: <Typography variant="caption" color="text.secondary">once each, by the fill that quotes it</Typography> },
        { icon: ClockIcon, color: theme.palette.error.main, label: 'Expired, not cancelled', value: fmt(expired.length), foot: <Typography variant="caption" color={expired.length ? 'error.main' : 'text.secondary'} fontWeight={expired.length ? 700 : 400}>{expired.length ? 'cancel to tidy up' : 'none'}</Typography> },
        { icon: BlockIcon, color: '#64748b', label: 'Cancelled', value: fmt(all.filter((r) => r.status === 'CANCELLED').length), foot: <Typography variant="caption" color="text.secondary">kept with the reason</Typography> },
      ]}
      />
      <Panel
        icon={VoucherIcon}
        title="Fuel vouchers"
        action={canManage && <Button size="small" startIcon={<AddIcon />} variant="contained" sx={smallBtn} onClick={() => setIssuing(true)}>Issue voucher</Button>}
      >
        <Note>A voucher is redeemed by the fuel transaction that quotes its number, once only. Expired or cancelled vouchers are refused.</Note>
        <Box sx={{ mb: 2 }}><CountPills items={views} value={view} onChange={setView} /></Box>
        {vouchers.loading && <LinearProgress sx={{ mb: 1 }} />}
        <ModernTable
          rows={rows}
          noun="vouchers"
          empty="No vouchers."
          columns={[
            { key: 'number', label: 'Voucher', render: (r) => <Typography fontWeight={800} fontSize="inherit" sx={{ fontFamily: 'ui-monospace, monospace' }}>{r.number}</Typography> },
            { key: 'provider', label: 'Provider / station', render: (r) => <Box><Typography fontSize="inherit" fontWeight={700}>{r.provider || '—'}</Typography>{r.station && <Typography variant="caption" color="text.secondary">{r.station}</Typography>}</Box> },
            { key: 'for', label: 'For', render: (r) => [r.vehicle, r.trip].filter(Boolean).join(' · ') || '—' },
            { key: 'value', label: 'Value', align: 'right', render: (r) => <Box><Typography fontSize="inherit" fontWeight={800}>{r.litres ? `${fmt(r.litres)} L` : r.amount ? `${compact(r.amount)} ${r.currency}` : '—'}</Typography>{r.litres && r.amount ? <Typography variant="caption" color="text.secondary">{compact(r.amount)} {r.currency}</Typography> : null}</Box> },
            { key: 'issuedAt', label: 'Issued', render: (r) => <Box><Typography fontSize="inherit">{fmtDate(r.issuedAt)}</Typography>{r.expiresAt && <Typography variant="caption" color={r.expired ? 'error.main' : 'text.secondary'}>expires {fmtDate(r.expiresAt)}</Typography>}</Box> },
            { key: 'status', label: 'Status', render: (r) => <Tag tone={r.expired ? 'error' : r.status === 'REDEEMED' ? 'success' : r.status === 'ISSUED' ? 'warning' : '#64748b'}>{r.expired ? 'Expired' : r.status === 'ISSUED' ? 'Outstanding' : cap(r.status)}</Tag> },
            { key: 'x', label: '', align: 'right', render: (r) => canManage && r.status === 'ISSUED' && <Button size="small" color="error" sx={smallBtn} onClick={() => setCancelling(r)}>Cancel</Button> },
          ]}
        />
      </Panel>
      <FormDialog
        open={issuing}
        title="Issue a fuel voucher"
        initial={{ currency: 'TZS' }}
        fields={[
          { name: 'number', label: 'Voucher number', required: true, xs: 6 },
          { name: 'provider', label: 'Provider', xs: 6 },
          { name: 'station', label: 'Station', xs: 6 },
          { name: 'expiresAt', label: 'Expires', type: 'date', xs: 6 },
          { name: 'litres', label: 'Litres', type: 'number', xs: 4 },
          { name: 'amount', label: 'Amount', type: 'number', xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, xs: 4 },
          { name: 'tripId', label: 'Trip', type: 'select', options: trips.map((t) => ({ value: t.id, label: t.number })), xs: 6 },
          { name: 'vehicleId', label: 'Truck (if no trip)', type: 'select', options: vehicles.map((v) => ({ value: v.id, label: v.label })), xs: 6 },
        ]}
        submitLabel="Issue"
        onClose={() => setIssuing(false)}
        onSubmit={async (v) => { await api.post('/finance/fuel/vouchers', v, { _silent: true }); toast.success('Voucher issued'); vouchers.refresh(); }}
      />
      <ReasonDialog open={!!cancelling} title={`Cancel voucher ${cancelling?.number || ''}`} confirmLabel="Cancel voucher" onClose={() => setCancelling(null)} onConfirm={(reason) => api.post(`/finance/fuel/vouchers/${cancelling.id}/cancel`, { reason }, { _silent: true }).then(() => vouchers.refresh())} />
    </Box>
  );
}

/* ── Provider statements ──────────────────────────────────────────────────── */

function StatementDialog({ id, vehicles, onClose, onChanged }) {
  const { toast } = useToast();
  const theme = useTheme();
  const [filter, setFilter] = useState('all');
  const data = useApiData(`/finance/fuel/statements/${id}`, { enabled: !!id });
  const [acting, setActing] = useState(null); // { line, action }
  const s = data.data?.statement;
  const lines = data.data?.lines || [];
  const rows = filter === 'all' ? lines : lines.filter((l) => l.matchStatus === filter);
  const views = [['all', 'All lines', 'primary', lines.length], ...['UNMATCHED', 'MISMATCH', 'MATCHED', 'RESOLVED', 'DUPLICATE'].map((k) => [k, MATCH[k][0], MATCH[k][1], lines.filter((l) => l.matchStatus === k).length])];
  const resolve = async (v) => {
    await api.post(`/finance/fuel/statement-lines/${acting.line.id}/resolve`, { action: acting.action, ...v }, { _silent: true });
    toast.success('Line settled');
    data.refresh();
    onChanged?.();
  };
  return (
    <Dialog open={!!id} onClose={onClose} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '14px' } }}>
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center', gap: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><StatementIcon fontSize="small" /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850} noWrap>{s ? `${s.provider} statement` : 'Statement'}</Typography>
          {s && <Typography variant="caption" color="text.secondary">{fmtDate(s.periodFrom)} – {fmtDate(s.periodTo)}</Typography>}
        </Box>
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {data.loading && <LinearProgress sx={{ mb: 1 }} />}
        {s && (
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            {[
              { icon: StatementIcon, color: theme.palette.primary.main, label: 'Lines', value: fmt(s.lines), foot: <Typography variant="caption" color="text.secondary">{`${compact(s.totalAmount)} ${s.currency}`}</Typography> },
              { icon: CheckIcon, color: theme.palette.success.main, label: 'Matched', value: fmt(s.matched), foot: <Typography variant="caption" color="text.secondary">{s.lines ? `${((s.matched / s.lines) * 100).toFixed(0)}% of lines` : '—'}</Typography> },
              { icon: MatchIcon, color: theme.palette.warning.main, label: 'Figures differ', value: fmt(s.mismatched), foot: <Typography variant="caption" color="text.secondary">accept or dismiss</Typography> },
              { icon: MissingIcon, color: theme.palette.error.main, label: 'Not in FleetOps', value: fmt(s.unmatched), foot: <Typography variant="caption" color="text.secondary">record or dismiss</Typography> },
              { icon: CopyIcon, color: '#64748b', label: 'Already imported', value: fmt(s.duplicates), foot: <Typography variant="caption" color="text.secondary">skipped</Typography> },
            ].map((k) => <Grid item xs={6} md={2.4} key={k.label}><KpiCard {...k} /></Grid>)}
          </Grid>
        )}
        <Box sx={{ mb: 2 }}><CountPills items={views} value={filter} onChange={setFilter} /></Box>
        <ModernTable
          rows={rows}
          noun="lines"
          dense
          defaultPageSize={25}
          empty="No lines."
          columns={[
            { key: 'rowNumber', label: 'Row', render: (r) => <Typography variant="caption" color="text.secondary" fontWeight={700}>{r.rowNumber}</Typography> },
            { key: 'txnDate', label: 'Date', render: (r) => fmtDate(r.txnDate) },
            { key: 'who', label: 'Card / voucher / truck', render: (r) => [r.cardLast4 && `****${r.cardLast4}`, r.voucherNumber, r.vehicleReg].filter(Boolean).join(' · ') || '—' },
            { key: 'station', label: 'Station', render: (r) => r.station || '—' },
            { key: 'litres', label: 'Litres', align: 'right', render: (r) => fmt(r.litres, 1) },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={700}>{fmt(r.amount)}</Typography> },
            {
              key: 'diff',
              label: 'Difference',
              align: 'right',
              render: (r) => (r.matchStatus === 'MISMATCH'
                ? <Typography variant="caption" fontWeight={800} color="warning.dark">{Number(r.litresDiff) ? `${Number(r.litresDiff) > 0 ? '+' : ''}${fmt(r.litresDiff, 1)} L ` : ''}{Number(r.amountDiff) ? `${Number(r.amountDiff) > 0 ? '+' : ''}${fmt(r.amountDiff)}` : ''}</Typography>
                : ''),
            },
            {
              key: 'status',
              label: 'Status',
              render: (r) => (
                <Stack spacing={0.25} alignItems="flex-start">
                  <Tag tone={MATCH[r.matchStatus]?.[1] || 'primary'}>{MATCH[r.matchStatus]?.[0] || pretty(r.matchStatus)}</Tag>
                  {r.matchedBy && <Typography variant="caption" color="text.secondary">by {pretty(r.matchedBy)}</Typography>}
                  {r.resolvedNote && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'normal', maxWidth: 220 }}>{r.resolvedNote}</Typography>}
                </Stack>
              ),
            },
            {
              key: 'x',
              label: '',
              align: 'right',
              render: (r) => (
                <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                  {r.matchStatus === 'UNMATCHED' && <Button size="small" variant="outlined" sx={smallBtn} onClick={() => setActing({ line: r, action: 'CREATE' })}>Record</Button>}
                  {r.matchStatus === 'MISMATCH' && <Button size="small" variant="outlined" sx={smallBtn} onClick={() => setActing({ line: r, action: 'ACCEPT' })}>Accept</Button>}
                  {['UNMATCHED', 'MISMATCH'].includes(r.matchStatus) && <Button size="small" color="inherit" sx={smallBtn} onClick={() => setActing({ line: r, action: 'DISMISS' })}>Dismiss</Button>}
                </Stack>
              ),
            },
          ]}
        />
      </DialogContent>
      <FormDialog
        open={!!acting}
        title={acting?.action === 'CREATE' ? 'Record this fuel in FleetOps' : acting?.action === 'ACCEPT' ? 'Accept the provider’s figures' : 'Dismiss this line'}
        intro={acting?.action === 'CREATE' ? 'Fuel the provider charged that FleetOps never recorded. It is added to the truck (and the trip it was on that day).' : acting?.action === 'ACCEPT' ? 'The FleetOps transaction is corrected to the statement’s litres and amount.' : 'For example: not our truck, disputed with the provider, duplicate charge.'}
        initial={{ vehicleId: '' }}
        fields={[
          ...(acting?.action === 'CREATE' ? [{ name: 'vehicleId', label: acting?.line?.vehicleReg ? `Truck (statement says ${acting.line.vehicleReg})` : 'Truck', type: 'select', options: vehicles.map((v) => ({ value: v.id, label: v.label })) }] : []),
          { name: 'note', label: 'Note', type: 'textarea', required: acting?.action !== 'CREATE' },
        ]}
        onClose={() => setActing(null)}
        onSubmit={resolve}
      />
    </Dialog>
  );
}

export function StatementsTab({ vehicles, canVerify }) {
  const { toast } = useToast();
  const theme = useTheme();
  const statements = useApiData('/finance/fuel/statements');
  const [provider, setProvider] = useState('');
  const [currency, setCurrency] = useState('TZS');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  const file = useRef(null);
  const upload = async (f) => {
    if (!f) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('provider', provider);
      fd.append('currency', currency);
      const { data } = await api.post('/finance/fuel/statements', fd, { _silent: true });
      const st = data.data.statement;
      toast.success(`${st.lines} lines: ${st.matched} matched, ${st.mismatched} differ, ${st.unmatched} not in FleetOps${data.data.unreadable.length ? `, ${data.data.unreadable.length} unreadable` : ''}`);
      statements.refresh();
      setOpen(st.id);
    } catch (e) { toast.error(errorText(e, 'Could not import the statement')); } finally { setBusy(false); if (file.current) file.current.value = ''; }
  };
  const all = statements.data || [];
  const lines = all.reduce((x, r) => x + Number(r.lines || 0), 0);
  const matched = all.reduce((x, r) => x + Number(r.matched || 0), 0);
  const open_ = all.reduce((x, r) => x + Number(r.unmatched || 0) + Number(r.mismatched || 0), 0);

  return (
    <Box>
      <Kpis items={[
        { icon: StatementIcon, color: theme.palette.primary.main, label: 'Statements imported', value: fmt(all.length), foot: <Typography variant="caption" color="text.secondary">{`${fmt(lines)} lines`}</Typography> },
        { icon: CheckIcon, color: theme.palette.success.main, label: 'Lines matched', value: lines ? `${((matched / lines) * 100).toFixed(0)}%` : '—', foot: <Typography variant="caption" color="text.secondary">{`${fmt(matched)} of ${fmt(lines)}`}</Typography> },
        { icon: WarnIcon, color: theme.palette.warning.main, label: 'Lines to settle', value: fmt(open_), foot: <Typography variant="caption" color="text.secondary">differ or not in FleetOps</Typography> },
        { icon: SpendIcon, color: '#8b5cf6', label: 'Billed by providers', value: sumBy(all.map((r) => ({ ...r, v: r.totalAmount })), 'v'), foot: <Typography variant="caption" color="text.secondary">across these statements</Typography> },
      ]}
      />
      {canVerify && (
        <Card sx={{ ...cardSx, p: 2.25, mb: 2, borderStyle: 'dashed', borderWidth: 1.5, borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.03 : 0.08) }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
            <Box sx={{ width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), flexShrink: 0 }}><UploadIcon /></Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={850}>Import a provider statement</Typography>
              <Typography variant="caption" color="text.secondary">CSV or Excel. Needs date, litres and amount columns; card, voucher, truck, station and reference are used for matching when present.</Typography>
            </Box>
            <TextField size="small" label="Provider" value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="e.g. Puma" sx={{ ...pageFieldSx, minWidth: 160 }} />
            <TextField select size="small" label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} sx={{ ...pageFieldSx, minWidth: 110 }}>{CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}</TextField>
            <input ref={file} type="file" accept=".csv,.xlsx" hidden onChange={(e) => upload(e.target.files?.[0])} />
            <Button variant="contained" startIcon={<UploadIcon />} disabled={!provider.trim() || busy} onClick={() => file.current?.click()} sx={{ ...smallBtn, height: 40, px: 2, fontWeight: 800, whiteSpace: 'nowrap' }}>{busy ? 'Importing…' : 'Choose file'}</Button>
          </Stack>
        </Card>
      )}
      <Panel icon={StatementIcon} title="Provider statements" hint="Click a statement to settle its lines">
        {statements.loading && <LinearProgress sx={{ mb: 1 }} />}
        <ModernTable
          rows={all}
          noun="statements"
          onRowClick={(r) => setOpen(r.id)}
          empty="No statements imported yet."
          columns={[
            { key: 'provider', label: 'Provider', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.provider}</Typography> },
            { key: 'period', label: 'Period', render: (r) => `${fmtDate(r.periodFrom)} – ${fmtDate(r.periodTo)}` },
            { key: 'lines', label: 'Lines', align: 'right' },
            { key: 'match', label: 'Matched', render: (r) => <ProgressCell pct={r.lines ? (r.matched / r.lines) * 100 : 0} color={r.lines && r.matched === r.lines ? 'success' : 'primary'} minWidth={120} /> },
            { key: 'mismatched', label: 'Differ', align: 'right', render: (r) => (r.mismatched ? <Tag tone="warning">{r.mismatched}</Tag> : <Typography variant="caption" color="text.secondary">0</Typography>) },
            { key: 'unmatched', label: 'Not in FleetOps', align: 'right', render: (r) => (r.unmatched ? <Tag tone="error">{r.unmatched}</Tag> : <Typography variant="caption" color="text.secondary">0</Typography>) },
            { key: 'totalAmount', label: 'Total', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800}>{r.currency} {fmt(r.totalAmount)}</Typography> },
            { key: 'createdAt', label: 'Imported', render: (r) => fmtDate(r.createdAt) },
          ]}
        />
      </Panel>
      {open && <StatementDialog id={open} vehicles={vehicles} onClose={() => setOpen(null)} onChanged={() => statements.refresh()} />}
    </Box>
  );
}

/* ── Depots ───────────────────────────────────────────────────────────────── */

const MOVE = { RECEIPT: ['Delivery in', 'success'], ISSUE: ['Truck fill', 'primary'], DIP_ADJUSTMENT: ['Dip adjustment', 'warning'] };

export function DepotsTab({ vehicles, trips, canManage }) {
  const { toast } = useToast();
  const depots = useApiData('/finance/fuel/depots');
  const [selected, setSelected] = useState(null);
  const [dialog, setDialog] = useState(null); // 'new' | 'receive' | 'issue' | 'dip'
  const moves = useApiData(selected ? `/finance/fuel/depots/${selected}/movements` : '/finance/fuel/depots/none/movements', { enabled: !!selected });
  const list = depots.data || [];
  const depot = list.find((d) => d.id === selected);
  const done = (msg) => { toast.success(msg); depots.refresh(); moves.refresh(); };
  const mv = moves.data || [];

  return (
    <Box>
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {list.map((d) => {
          const low = d.fillPct != null && d.fillPct < 15;
          const on = selected === d.id;
          return (
            <Grid item xs={12} sm={6} md={4} key={d.id}>
              <Card
                onClick={() => setSelected(d.id)}
                sx={{
                  ...cardSx, p: 2, height: '100%', boxSizing: 'border-box', cursor: 'pointer', opacity: d.isActive ? 1 : 0.6, transition: 'border-color .15s, box-shadow .15s',
                  borderColor: on ? 'primary.main' : cardSx.borderColor, boxShadow: on ? (t) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.15)}` : cardSx.boxShadow, '&:hover': { borderColor: 'primary.main' },
                }}
              >
                <Stack direction="row" spacing={1.5} alignItems="stretch">
                  {/* Tank gauge */}
                  <Tooltip title={d.fillPct != null ? `${fmt(d.fillPct)}% of ${fmt(d.capacityL)} L` : 'No tank capacity set'}>
                    <Box sx={{ width: 26, borderRadius: '8px', border: '2px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.15), position: 'relative', overflow: 'hidden', flexShrink: 0, minHeight: 92 }}>
                      <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${Math.min(100, d.fillPct ?? 0)}%`, bgcolor: low ? 'error.main' : 'primary.main', opacity: 0.85, transition: 'height .3s' }} />
                    </Box>
                  </Tooltip>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography fontWeight={850} noWrap sx={{ flex: 1 }}>{d.name}</Typography>
                      <Tag tone={d.fuelType === 'PETROL' ? 'success' : 'warning'}>{cap(d.fuelType)}</Tag>
                    </Stack>
                    <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: 'text.secondary' }}>
                      <PlaceIcon sx={{ fontSize: 14 }} />
                      <Typography variant="caption" noWrap>{d.location || '—'}</Typography>
                    </Stack>
                    <Typography sx={{ fontSize: 22, fontWeight: 850, mt: 0.75, letterSpacing: '-0.02em', color: low ? 'error.main' : 'text.primary' }}>{fmt(d.balanceL)} L</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">Average {fmt(d.avgCost, 2)} {d.currency}/L · stock {compact(d.stockValue)}</Typography>
                    {low && <Typography variant="caption" fontWeight={800} color="error.main">Low: {fmt(d.fillPct)}% left</Typography>}
                  </Box>
                </Stack>
              </Card>
            </Grid>
          );
        })}
        {canManage && (
          <Grid item xs={12} sm={6} md={4}>
            <ButtonBase onClick={() => setDialog('new')} sx={{ width: '100%', height: '100%', minHeight: 126, borderRadius: '14px', border: '1.5px dashed', borderColor: 'divider', color: 'primary.main', fontWeight: 800, gap: 1, '&:hover': { borderColor: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
              <AddIcon /> Add depot
            </ButtonBase>
          </Grid>
        )}
        {!list.length && !canManage && !depots.loading && (
          <Grid item xs={12}><Typography variant="body2" color="text.secondary">No company depots.</Typography></Grid>
        )}
      </Grid>

      {!depot && list.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 2 }}>Pick a depot to see its deliveries, truck fills and dip readings.</Typography>}

      {depot && (
        <Panel
          icon={DepotIcon}
          title={`${depot.name}: movements`}
          hint="last 90 days"
          action={canManage && depot.isActive && (
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="outlined" startIcon={<InIcon />} sx={smallBtn} onClick={() => setDialog('receive')}>Delivery in</Button>
              <Button size="small" variant="contained" startIcon={<OutIcon />} sx={smallBtn} onClick={() => setDialog('issue')}>Fill a truck</Button>
              <Button size="small" startIcon={<DipIcon />} sx={smallBtn} onClick={() => setDialog('dip')}>Dip reading</Button>
            </Stack>
          )}
        >
          <Note>Bulk deliveries are stock, not a truck expense. Fuel becomes a truck’s cost when it is issued, at the depot’s average cost, so nothing is counted twice.</Note>
          <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
            {[
              ['Delivered', mv.filter((r) => r.type === 'RECEIPT').reduce((x, r) => x + Number(r.litres || 0), 0), 'success.main', InIcon],
              ['Issued to trucks', -mv.filter((r) => r.type === 'ISSUE').reduce((x, r) => x + Number(r.litres || 0), 0), 'primary.main', OutIcon],
              ['Dip adjustments', mv.filter((r) => r.type === 'DIP_ADJUSTMENT').reduce((x, r) => x + Number(r.litres || 0), 0), 'warning.main', DipIcon],
            ].map(([l, v, col, Icon]) => (
              <Stack key={l} direction="row" spacing={1} alignItems="center">
                <Icon sx={{ fontSize: 18, color: col }} />
                <Typography variant="body2" color="text.secondary">{l}</Typography>
                <Typography variant="body2" fontWeight={850}>{fmt(v)} L</Typography>
              </Stack>
            ))}
          </Stack>
          {moves.loading && <LinearProgress sx={{ mb: 1 }} />}
          <ModernTable
            rows={mv}
            noun="movements"
            empty="No movements yet."
            columns={[
              { key: 'movedAt', label: 'Date', render: (r) => fmtDate(r.movedAt) },
              { key: 'type', label: 'Movement', render: (r) => <Tag tone={MOVE[r.type]?.[1] || (r.litres < 0 ? 'error' : 'primary')}>{MOVE[r.type]?.[0] || cap(r.type)}</Tag> },
              { key: 'who', label: 'Detail', render: (r) => <Typography fontSize="inherit" noWrap sx={{ maxWidth: 300 }}>{[r.vehicle, r.supplierName, r.reference, r.note].filter(Boolean).join(' · ') || '—'}</Typography> },
              { key: 'litres', label: 'Litres', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800} color={r.litres < 0 ? 'text.primary' : 'success.main'}>{r.litres > 0 ? '+' : ''}{fmt(r.litres)}</Typography> },
              { key: 'unitCost', label: 'Cost / L', align: 'right', render: (r) => fmt(r.unitCost, 2) },
              { key: 'totalCost', label: 'Value', align: 'right', render: (r) => fmt(r.totalCost) },
              { key: 'balanceAfterL', label: 'Balance', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={700}>{fmt(r.balanceAfterL)} L</Typography> },
            ]}
          />
        </Panel>
      )}

      <FormDialog
        open={dialog === 'new'}
        title="New fuel depot"
        initial={{ fuelType: 'DIESEL', currency: 'TZS' }}
        fields={[
          { name: 'name', label: 'Name', required: true, xs: 6 },
          { name: 'location', label: 'Location', xs: 6 },
          { name: 'fuelType', label: 'Fuel', type: 'select', options: ['DIESEL', 'PETROL'].map((f) => ({ value: f, label: f.toLowerCase() })), xs: 4 },
          { name: 'capacityL', label: 'Tank capacity (L)', type: 'number', xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, xs: 4 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { const { data } = await api.post('/finance/fuel/depots', v, { _silent: true }); setSelected(data.data.id); done('Depot added'); }}
      />
      <FormDialog
        open={dialog === 'receive'}
        title={`Delivery into ${depot?.name || ''}`}
        initial={{ movedAt: isoDay() }}
        fields={[
          { name: 'litres', label: 'Litres delivered', type: 'number', required: true, xs: 6 },
          { name: 'unitCost', label: `Cost per litre (${depot?.currency || ''})`, type: 'number', required: true, xs: 6 },
          { name: 'supplierName', label: 'Supplier', xs: 6 },
          { name: 'movedAt', label: 'Date', type: 'date', xs: 6 },
          { name: 'reference', label: 'Delivery note', xs: 12 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post(`/finance/fuel/depots/${selected}/receive`, v, { _silent: true }); done('Delivery recorded'); }}
      />
      <FormDialog
        open={dialog === 'issue'}
        title={`Fill a truck from ${depot?.name || ''}`}
        intro={depot ? `${fmt(depot.balanceL)} L in stock at ${fmt(depot.avgCost, 2)} ${depot.currency}/L.` : ''}
        initial={{ movedAt: isoDay() }}
        fields={[
          { name: 'vehicleId', label: 'Truck', type: 'select', required: true, options: vehicles.map((v) => ({ value: v.id, label: v.label })), xs: 6 },
          { name: 'tripId', label: 'Trip', type: 'select', options: trips.map((t) => ({ value: t.id, label: t.number })), xs: 6 },
          { name: 'litres', label: 'Litres', type: 'number', required: true, xs: 4 },
          { name: 'odometer', label: 'Odometer', type: 'number', xs: 4 },
          { name: 'movedAt', label: 'Date', type: 'date', xs: 4 },
          { name: 'reference', label: 'Issue slip no.', xs: 12 },
        ]}
        submitLabel="Issue fuel"
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post(`/finance/fuel/depots/${selected}/issue`, v, { _silent: true }); done('Fuel issued to the truck'); }}
      />
      <FormDialog
        open={dialog === 'dip'}
        title={`Dip reading — ${depot?.name || ''}`}
        intro={depot ? `Book balance: ${fmt(depot.balanceL)} L.` : ''}
        initial={{ movedAt: isoDay() }}
        fields={[
          { name: 'dipReadingL', label: 'Litres measured', type: 'number', required: true, xs: 6 },
          { name: 'movedAt', label: 'Date', type: 'date', xs: 6 },
          { name: 'note', label: 'Explanation (required if it differs)', type: 'textarea' },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post(`/finance/fuel/depots/${selected}/dip`, v, { _silent: true }); done('Dip recorded'); }}
      />
    </Box>
  );
}
