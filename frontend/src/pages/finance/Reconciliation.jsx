/*
 * Finance → Trip reconciliation: delivered trips waiting to be closed
 * financially. Each is checked for pending approvals, missing receipts,
 * unmatched fuel, missing revenue and variances; a reviewer moves it through
 * the statuses and reconciles it. Separate from the trip's operational status.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, Grid, IconButton, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import ReadyIcon from '@mui/icons-material/TaskAltRounded';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import VarianceIcon from '@mui/icons-material/RuleOutlined';
import MoneyIcon from '@mui/icons-material/PaymentsOutlined';
import DoneIcon from '@mui/icons-material/VerifiedOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import ListIcon from '@mui/icons-material/ListAltOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  FormDialog, RECON_LABEL, ReasonDialog, ReconChip, compact, downloadExport, errorText, fmt, fmtDate,
} from './_ui.jsx';
import {
  DateField, FilterSelect, KpiCard, ModernTable, PageHeader, Pill, cardSx,
} from './modernUi.jsx';
import { TripDetail } from './TripCosting.jsx';

const VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'TREASURY', 'GCFO'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const SEVERITY = { block: 'error', variance: 'warning', review: 'info' };

/** Checks and actions for one trip; used here and in the trip dialog. */
export function ReconcilePanel({ row, onDone }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [mode, setMode] = useState(null); // 'reconcile' | 'status' | 'reopen'
  const issues = row?.checks?.issues || [];
  const blocked = row?.checks?.blocked;
  const status = row?.reconciliation?.status;
  const call = async (url, body, msg) => {
    try { await api.post(url, body, { _silent: true }); toast.success(msg); onDone?.(); } catch (e) { toast.error(errorText(e, 'Action failed')); throw e; }
  };
  if (!row?.delivered) return <Alert severity="info">Financial reconciliation starts once the trip is delivered.</Alert>;
  return (
    <Box>
      <Stack spacing={1} sx={{ mb: 2 }}>
        {issues.length ? issues.map((i) => <Alert key={i.code} severity={SEVERITY[i.severity]}>{i.text}</Alert>) : <Alert severity="success">Revenue, fuel, expenses and documents are all in order.</Alert>}
        {row.review?.varianceNote && <Alert severity="info" variant="outlined">Note: {row.review.varianceNote}</Alert>}
        {row.reconciliation?.changedSince && <Alert severity="warning">Costs changed after this trip was reconciled. Reopen and review it.</Alert>}
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {status !== 'RECONCILED' && APPROVE.includes(user?.role) && (
          <Button variant="contained" disabled={blocked} onClick={() => setMode('reconcile')}>{blocked ? 'Resolve the items above to reconcile' : 'Reconcile trip'}</Button>
        )}
        {status !== 'RECONCILED' && VERIFY.includes(user?.role) && <Button variant="outlined" onClick={() => setMode('status')}>Set status</Button>}
        {status === 'RECONCILED' && APPROVE.includes(user?.role) && <Button color="warning" onClick={() => setMode('reopen')}>Reopen</Button>}
      </Stack>
      {row.review?.history?.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>History</Typography>
          {row.review.history.map((h) => (
            <Typography key={h.at} variant="caption" display="block" color="text.secondary">
              {fmtDate(h.at)} · {RECON_LABEL[h.from] || h.from} → {RECON_LABEL[h.to] || h.to}{h.note ? ` · ${h.note}` : ''}
            </Typography>
          ))}
        </Box>
      )}
      <FormDialog
        open={mode === 'reconcile'}
        title={`Reconcile trip ${row.number}`}
        intro={row.checks?.needsNote ? 'This trip has a variance or needs review. Explain it before reconciling.' : 'Figures at this moment are kept with the reconciliation.'}
        fields={[{ name: 'note', label: row.checks?.needsNote ? 'Explanation (required)' : 'Note', type: 'textarea', required: !!row.checks?.needsNote }]}
        submitLabel="Reconcile"
        onClose={() => setMode(null)}
        onSubmit={(v) => call(`/finance/reconciliation/${row.tripId}/reconcile`, v, 'Trip reconciled')}
      />
      <FormDialog
        open={mode === 'status'}
        title="Set reconciliation status"
        initial={{ status: row.checks?.suggested || 'IN_PROGRESS' }}
        fields={[
          { name: 'status', label: 'Status', type: 'select', required: true, options: Object.entries(RECON_LABEL).filter(([k]) => k !== 'RECONCILED').map(([value, label]) => ({ value, label })) },
          { name: 'note', label: 'Note', type: 'textarea' },
        ]}
        onClose={() => setMode(null)}
        onSubmit={(v) => call(`/finance/reconciliation/${row.tripId}/status`, v, 'Status updated')}
      />
      <ReasonDialog open={mode === 'reopen'} title="Reopen reconciliation" confirmLabel="Reopen" onClose={() => setMode(null)} onConfirm={(reason) => call(`/finance/reconciliation/${row.tripId}/reopen`, { reason }, 'Reopened')} />
    </Box>
  );
}

const ISSUE_LABEL = {
  NOT_DELIVERED: 'Not delivered', PENDING_EXPENSES: 'Expenses awaiting approval', MISSING_DOCUMENTS: 'Missing receipts', FUEL_UNRECONCILED: 'Fuel not reconciled',
  NO_REVENUE: 'No revenue recorded', OVER_BUDGET: 'Over budget', FUEL_VARIANCE: 'Fuel variance', LOSS: 'Loss-making', NO_COSTS: 'No costs recorded',
};
const ISSUE_TONE = { block: 'error', variance: 'warning', review: 'info' };
const AGE_COLOURS = ['#22c55e', '#facc15', '#f97316', '#ef4444'];
const VARIANCE_STATUSES = ['VARIANCE_IDENTIFIED', 'REQUIRES_REVIEW'];
const daysAgo = (n) => new Date(Date.now() - n * 864e5 + 3 * 36e5).toISOString().slice(0, 10);
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } };

function ReconPanel({ icon: Icon, title, hint, children }) {
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{title}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Stack>
      {children}
    </Card>
  );
}

/** Waiting time since delivery, coloured as it gets older. */
function Waiting({ days }) {
  if (days == null) return null;
  const tone = days > 30 ? 'error' : days > 14 ? 'warning' : 'success';
  return (
    <Box component="span" sx={{ px: 1, py: 0.3, borderRadius: '6px', fontWeight: 800, fontSize: 12.5, color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, t.palette.mode === 'light' ? 0.14 : 0.25) }}>
      {days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} waiting`}
    </Box>
  );
}

function IssueTags({ issues }) {
  if (!issues?.length) return <Typography variant="caption" fontWeight={700} color="success.main">All clear</Typography>;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ maxWidth: 340, whiteSpace: 'normal' }}>
      {issues.map((i) => {
        const tone = ISSUE_TONE[i.severity] || 'info';
        return (
          <Box key={i.code} component="span" sx={{ px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 700, lineHeight: 1.5, color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, t.palette.mode === 'light' ? 0.12 : 0.22) }}>
            {i.text}
          </Box>
        );
      })}
    </Stack>
  );
}

export default function Reconciliation() {
  const { toast } = useToast();
  const theme = useTheme();
  const [view, setView] = useState('open');
  const [open, setOpen] = useState(null);
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(daysAgo(0));
  const [currency, setCurrency] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const params = { from, to, open: 'false', ...(currency ? { currency } : {}), ...(vehicleId ? { vehicleId } : {}) };
  const { data, loading, refreshing, error, refresh } = useApiData('/finance/reconciliation', { params });
  const options = useApiData('/finance/filters');
  const counts = data?.counts || {};
  const all = data?.rows || [];
  const c = data?.currency;
  const isOpen = (r) => r.reconciliation?.status !== 'RECONCILED' || r.reconciliation?.changedSince;
  const openRows = all.filter(isOpen);
  // Older payloads carried only counts and rows: work the totals out here then.
  const t = data?.totals || {
    trips: all.length,
    open: openRows.length,
    reconciled: all.length - openRows.length,
    blocked: openRows.filter((r) => r.checks?.blocked).length,
    ready: openRows.filter((r) => !r.checks?.blocked).length,
    openRevenue: openRows.reduce((x, r) => x + (r.revenue || 0), 0),
    openContribution: openRows.reduce((x, r) => x + (r.contribution || 0), 0),
  };
  const variances = VARIANCE_STATUSES.reduce((x, k) => x + (counts[k] || 0), 0);
  const rows = view === 'open' ? openRows : view === 'all' ? all : all.filter((r) => r.reconciliation?.status === view);
  const VIEWS = [
    ['open', 'Open items', 'primary', t.open],
    ...Object.entries(RECON_LABEL).filter(([k]) => k !== 'RECONCILED').map(([k, label]) => [k, label, VARIANCE_STATUSES.includes(k) ? 'error' : k.startsWith('AWAITING') ? 'warning' : 'info', counts[k] || 0]),
    ['RECONCILED', 'Reconciled', 'success', counts.RECONCILED || 0],
    ['all', 'All delivered', 'primary', t.trips],
  ];
  const issueMix = data?.issueMix || [];
  const issueMax = Math.max(1, ...issueMix.map((i) => i.trips));
  const ageing = (data?.ageing || []).map((a, i) => ({ ...a, label: `${a.bucket} days`, color: AGE_COLOURS[i] }));

  return (
    <Deck label="Trip reconciliation">
      <PageHeader
        icon={FactCheckIcon}
        title="Trip Reconciliation"
        subtitle="Delivered trips are reviewed for revenue, fuel, expenses and documents before they are closed financially."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => refresh()} disabled={refreshing} sx={{ ...cardSx, borderRadius: '10px', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('reconciliation', {}, toast)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 40, px: 2, whiteSpace: 'nowrap', boxShadow: 'none' }}>Pending report</Button>
          </>
        )}
      />

      {/* Window, currency, truck */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap">
        <DateField label="Delivered from" value={from} onChange={setFrom} />
        <DateField label="To" value={to} onChange={setTo} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...fieldSx, minWidth: 140 }} />
        <Box sx={{ minWidth: 220 }}>
          <FilterSelect icon={TruckIcon} label="Truck" allLabel="All trucks" value={vehicleId} items={options.data?.vehicles} onChange={setVehicleId} />
        </Box>
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 2.5, color: 'text.secondary' }}>
        <InfoIcon sx={{ fontSize: 16 }} />
        <Typography variant="caption">A trip&apos;s operational completion and its financial reconciliation are separate. Nothing is reconciled automatically.</Typography>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <LinearProgress sx={{ mb: 2, borderRadius: 1 }} />}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: PendingIcon, color: theme.palette.primary.main, label: 'Open trips', value: fmt(t.open), foot: <Typography variant="caption" color="text.secondary">{t.averageDaysWaiting != null ? `avg ${fmt(t.averageDaysWaiting)} days waiting` : `of ${fmt(t.trips)} delivered`}</Typography> },
          { icon: ReadyIcon, color: theme.palette.success.main, label: 'Ready to close', value: fmt(t.ready), foot: <Typography variant="caption" color="text.secondary">no blocking items</Typography> },
          { icon: BlockIcon, color: theme.palette.error.main, label: 'Blocked', value: fmt(t.blocked), foot: <Typography variant="caption" color="text.secondary">{t.pendingAmount ? `${compact(t.pendingAmount)} ${c} awaiting approval` : 'approvals, receipts or fuel'}</Typography> },
          { icon: VarianceIcon, color: theme.palette.warning.main, label: 'Variances to explain', value: fmt(variances), foot: <Typography variant="caption" color={t.changedSince ? 'warning.main' : 'text.secondary'} fontWeight={t.changedSince ? 700 : 400}>{t.changedSince ? `${t.changedSince} changed since reconciled` : 'need a note to close'}</Typography> },
          { icon: MoneyIcon, color: '#7c3aed', label: `Revenue not closed (${c || ''})`, value: compact(t.openRevenue), foot: <Typography variant="caption" color={t.openContribution < 0 ? 'error.main' : 'text.secondary'}>{`${compact(t.openContribution)} contribution`}</Typography> },
          { icon: DoneIcon, color: theme.palette.info.main, label: 'Reconciled', value: fmt(t.reconciled), foot: <Typography variant="caption" fontWeight={700} color="success.main">{t.trips ? `${((t.reconciled / t.trips) * 100).toFixed(0)}% of delivered` : '—'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* What holds trips back, and for how long */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <ReconPanel icon={WarnIcon} title="What’s Holding Trips Back" hint={`${fmt(t.open)} open trips`}>
            {!issueMix.length && <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>Nothing outstanding. Every open trip is clear to reconcile.</Typography>}
            <Stack spacing={1.5}>
              {issueMix.map((i) => {
                const tone = ISSUE_TONE[i.severity] || 'info';
                return (
                  <Box key={i.code}>
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: `${tone}.main` }} />
                      <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{ISSUE_LABEL[i.code] || i.code}</Typography>
                      <Typography variant="caption" color="text.secondary">{i.severity === 'block' ? 'blocks closing' : i.severity === 'variance' ? 'needs a note' : 'review'}</Typography>
                      <Typography variant="body2" fontWeight={850} sx={{ minWidth: 64, textAlign: 'right' }}>{i.trips} trip{i.trips === 1 ? '' : 's'}</Typography>
                    </Stack>
                    <LinearProgress variant="determinate" value={(i.trips / issueMax) * 100} color={tone} sx={{ height: 8, borderRadius: '6px', bgcolor: (th) => alpha(th.palette[tone].main, 0.12) }} />
                  </Box>
                );
              })}
            </Stack>
          </ReconPanel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <ReconPanel icon={ClockIcon} title="Waiting Since Delivery" hint={t.oldestDaysWaiting != null ? `oldest ${t.oldestDaysWaiting} days` : undefined}>
            <Box sx={{ height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={ageing} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={32} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v, name, item) => [`${v} trips · ${c} ${fmt(item.payload.revenue)} revenue`, 'Open']} />
                  <Bar dataKey="trips" radius={[6, 6, 0, 0]} maxBarSize={48}>
                    {ageing.map((a) => <Cell key={a.bucket} fill={a.color} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </ReconPanel>
        </Grid>
      </Grid>

      {/* Status views with counts */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
        {VIEWS.map(([key, label, tone, n]) => {
          const on = view === key;
          return (
            <Chip
              key={key}
              clickable
              onClick={() => setView(key)}
              label={(
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <span>{label}</span>
                  <Box component="span" sx={{ minWidth: 20, px: 0.6, borderRadius: '6px', fontSize: 12, fontWeight: 800, textAlign: 'center', bgcolor: on ? 'rgba(255,255,255,.25)' : (th) => alpha(th.palette[tone].main, n ? 0.16 : 0.08), color: on ? 'inherit' : n ? `${tone}.main` : 'text.secondary' }}>{n ?? 0}</Box>
                </Stack>
              )}
              sx={{ height: 34, borderRadius: '8px', fontWeight: 700, ...(on ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }) }}
            />
          );
        })}
      </Stack>

      <Card sx={{ ...cardSx, p: 2.25 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
          <ListIcon sx={{ color: 'primary.main' }} />
          <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{VIEWS.find(([k]) => k === view)?.[1]} ({rows.length})</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>Click a trip to review and reconcile it</Typography>
        </Stack>
        <ModernTable
          rowKey="tripId"
          rows={rows}
          noun="trips"
          onRowClick={(r) => setOpen(r.tripId)}
          empty="Nothing waiting for reconciliation."
          columns={[
            {
              key: 'number',
              label: 'Trip',
              render: (r) => (
                <Box>
                  <Typography fontWeight={800} fontSize="inherit">{r.number}</Typography>
                  {r.shipmentNumber && <Typography variant="caption" color="text.secondary">{r.shipmentNumber}</Typography>}
                </Box>
              ),
            },
            { key: 'vehicle', label: 'Truck' },
            { key: 'route', label: 'Route' },
            { key: 'customer', label: 'Customer' },
            {
              key: 'deliveredAt',
              label: 'Delivered',
              render: (r) => (
                <Stack spacing={0.4} alignItems="flex-start">
                  <Typography fontSize="inherit">{fmtDate(r.deliveredAt)}</Typography>
                  {isOpen(r) && <Waiting days={r.daysWaiting} />}
                </Stack>
              ),
            },
            { key: 'revenue', label: 'Revenue', align: 'right', render: (r) => fmt(r.revenue) },
            { key: 'totalCost', label: 'Cost', align: 'right', render: (r) => fmt(r.totalCost) },
            { key: 'contribution', label: 'Contribution', align: 'right', render: (r) => (r.contribution == null ? '—' : <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} />) },
            { key: 'issues', label: 'Outstanding', render: (r) => <IssueTags issues={r.checks?.issues} /> },
            { key: 'status', label: 'Status', render: (r) => <ReconChip status={r.reconciliation.status} changed={r.reconciliation.changedSince} /> },
          ]}
        />
      </Card>
      {open && <TripDetail tripId={open} onClose={() => setOpen(null)} onChanged={() => refresh()} />}
    </Deck>
  );
}
