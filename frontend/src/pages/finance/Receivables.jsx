/*
 * Finance → Receivables: invoices (draft → approved → issued → paid),
 * delivered trips ready to bill, and what each customer owes.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import TripInvoiceDialog from './TripInvoiceDialog.jsx';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import LedgerIcon from '@mui/icons-material/MenuBookOutlined';
import { ledgerFor } from './_books.jsx';
import {
  Alert, Box, Button, Card, Checkbox, Chip, DialogContent, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import ReceivableIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import CollectedIcon from '@mui/icons-material/SavingsOutlined';
import InvoiceIcon from '@mui/icons-material/ReceiptLongOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import TrendIcon from '@mui/icons-material/BarChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  CURRENCY_OPTIONS, DataTable, downloadInvoicePdf, FormDialog, METHOD_OPTIONS, Money, ReasonDialog, Section, StatusChip, compact, downloadExport,
  errorText, fmt, fmtDate, isoDay, useFinanceAction,
} from './_ui.jsx';
import {
  AgeingDonut, CountPills, Delta, DueDate, KpiCard, ModernTable, PageHeader, Panel, Pill, ProgressCell, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, monthLabel, pageFieldSx,
  pctChange,
} from './modernUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';
import SendForSignature from '../../components/docCentre/SendForSignature.jsx';
import { RatesToApprove } from '../../components/fleet/RateApproval.jsx';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];

function InvoiceDialog({ id, accounts, onClose, onChanged }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [pdfBusy, setPdfBusy] = useState(false);
  const { data: inv, loading, refresh } = useApiData(`/finance/invoices/${id}`, { enabled: !!id });
  const done = () => { refresh(); onChanged(); };
  const act = useFinanceAction(done);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reversing, setReversing] = useState(null);
  const canRecord = RECORD.includes(user?.role);
  const canApprove = APPROVE.includes(user?.role);
  const open = inv && ['ISSUED', 'PARTIALLY_PAID'].includes(inv.status);

  return (
    <Dialog open={!!id} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center', gap: 1 }}>
        Invoice {inv?.number}
        {inv && <StatusChip status={inv.status} overdue={inv.daysOverdue > 0} />}
        <Box sx={{ flex: 1 }} />
        {inv && (
          <Button
            variant="contained" disableElevation startIcon={<PdfIcon />} disabled={pdfBusy}
            onClick={async () => { setPdfBusy(true); await downloadInvoicePdf(inv.id, inv.number, toast); setPdfBusy(false); }}
            sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}
          >
            {pdfBusy ? 'Preparing…' : 'Download PDF'}
          </Button>
        )}
        {inv && !['DRAFT', 'CANCELLED'].includes(inv.status) && <SendForSignature source="INVOICE" id={inv.id} />}
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {loading && !inv && <DetailShimmer />}
        {inv?.status === 'DRAFT' && (
          <Alert severity="info" sx={{ mb: 2, borderRadius: '10px' }}>
            {inv.source === 'AUTO_DELIVERY' ? 'Drafted automatically when the truck offloaded (transport and any detention). Check it, ' : 'This invoice is a draft: the PDF is marked “Draft · not approved”. '}
            Have it approved, then download it again to send to the customer.{inv.source === 'AUTO_DELIVERY' ? ' To bill this trip on a combined invoice instead, cancel this draft.' : ''}
          </Alert>
        )}
        {inv && (
          <>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid item xs={12} sm={6}>
                <Typography variant="caption" color="text.secondary">Customer</Typography>
                <Typography fontWeight={700}>{inv.customerName}</Typography>
                <Typography variant="body2" color="text.secondary">Issued {fmtDate(inv.issueDate)} · due {fmtDate(inv.dueDate)} ({inv.paymentTermsDays} days)</Typography>
              </Grid>
              <Grid item xs={4} sm={2}><Typography variant="caption" color="text.secondary">Total</Typography><Typography fontWeight={800}><Money value={inv.total} currency={inv.currency} /></Typography></Grid>
              <Grid item xs={4} sm={2}><Typography variant="caption" color="text.secondary">Paid</Typography><Typography fontWeight={800}><Money value={inv.amountPaid} /></Typography></Grid>
              <Grid item xs={4} sm={2}><Typography variant="caption" color="text.secondary">Outstanding</Typography><Typography fontWeight={800} color={inv.outstanding > 0 ? 'warning.main' : 'success.main'}><Money value={inv.outstanding} tone="inherit" /></Typography></Grid>
            </Grid>
            {inv.cancelReason && <Alert severity="info" sx={{ mb: 2 }}>Cancelled: {inv.cancelReason}</Alert>}
            <Section title="Lines">
              <DataTable
                rows={inv.lines}
                columns={[
                  { key: 'description', label: 'Description' },
                  { key: 'quantity', label: 'Qty', align: 'right', render: (r) => Number(r.quantity).toLocaleString(undefined, { maximumFractionDigits: 3 }) },
                  { key: 'unitPrice', label: 'Unit price', align: 'right', render: (r) => <Money value={r.unitPrice} /> },
                  ...(Number(inv.discountAmount) > 0 ? [{ key: 'discount', label: 'Discount', align: 'right', render: (r) => (Number(r.discount) > 0 ? <Money value={-Number(r.discount)} /> : '—') }] : []),
                  { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} /> },
                ]}
              />
              <Stack sx={{ p: 2 }} alignItems="flex-end" spacing={0.25}>
                <Typography variant="body2">Subtotal <Money value={inv.subtotal} /></Typography>
                {Number(inv.discountAmount) > 0 && (
                  <Typography variant="body2">
                    Discount{inv.discountType === 'PERCENT' ? ` ${Number(inv.discountValue)}%` : ''} <Money value={-Number(inv.discountAmount)} />
                    {inv.discountReason && <Typography component="span" variant="caption" color="text.secondary" display="block" textAlign="right">{inv.discountReason}</Typography>}
                  </Typography>
                )}
                {Number(inv.taxAmount) > 0 && <Typography variant="body2">Tax <Money value={inv.taxAmount} /></Typography>}
                <Typography fontWeight={800}>Total <Money value={inv.total} currency={inv.currency} bold /></Typography>
              </Stack>
            </Section>
            <Section title={`Payments received (${inv.receipts.length})`}>
              <DataTable
                rows={inv.receipts}
                empty="No payments recorded yet."
                columns={[
                  { key: 'number', label: 'Receipt' },
                  { key: 'receivedAt', label: 'Date', render: (r) => fmtDate(r.receivedAt) },
                  { key: 'method', label: 'Method', render: (r) => r.method.replace(/_/g, ' ').toLowerCase() },
                  { key: 'reference', label: 'Reference' },
                  { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Money value={r.amount} tone={r.reversedAt ? 'text.disabled' : 'auto'} /> },
                  { key: 'actions', label: '', align: 'right', render: (r) => (r.reversedAt ? <Typography variant="caption" color="text.secondary">Reversed: {r.reversalReason}</Typography> : canApprove && <Button size="small" color="error" onClick={() => setReversing(r)}>Reverse</Button>) },
                ]}
              />
            </Section>
          </>
        )}
      </DialogContent>
      {inv && (
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          {canApprove && !['CANCELLED', 'PAID'].includes(inv.status) && Number(inv.amountPaid) === 0 && <Button color="error" onClick={() => setCancelling(true)}>Cancel invoice</Button>}
          <Box sx={{ flex: 1 }} />
          {inv.status === 'DRAFT' && canApprove && <Button variant="contained" onClick={() => act(`/finance/invoices/${inv.id}/approve`, {}, 'Invoice approved')}>Approve</Button>}
          {inv.status === 'APPROVED' && canRecord && <Button variant="contained" onClick={() => act(`/finance/invoices/${inv.id}/issue`, {}, 'Invoice issued')}>Issue to customer</Button>}
          {open && canRecord && <Button variant="contained" onClick={() => setPaying(true)}>Record payment</Button>}
        </DialogActions>
      )}
      <FormDialog
        open={paying}
        title="Record customer payment"
        initial={{ amount: inv?.outstanding, receivedAt: isoDay(), method: 'BANK' }}
        fields={[
          { name: 'amount', label: `Amount (${inv?.currency})`, type: 'number', required: true, xs: 6, help: `Outstanding ${fmt(inv?.outstanding, 2)}` },
          { name: 'receivedAt', label: 'Date received', type: 'date', required: true, xs: 6 },
          { name: 'method', label: 'Method', type: 'select', options: METHOD_OPTIONS, required: true, xs: 6 },
          { name: 'reference', label: 'Payment reference', xs: 6 },
          { name: 'accountId', label: 'Deposited to', type: 'select', options: accounts.filter((a) => a.currency === inv?.currency).map((a) => ({ value: a.id, label: a.name })), help: 'Adds the money to this account in Cash & bank' },
          { name: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        submitLabel="Record payment"
        onClose={() => setPaying(false)}
        onSubmit={async (v) => { await api.post(`/finance/invoices/${inv.id}/receipts`, v, { _silent: true }); done(); }}
      />
      <ReasonDialog open={cancelling} title="Cancel invoice" confirmLabel="Cancel invoice" onClose={() => setCancelling(false)} onConfirm={(reason) => api.post(`/finance/invoices/${inv.id}/cancel`, { reason }, { _silent: true }).then(done)} />
      <ReasonDialog open={!!reversing} title={`Reverse receipt ${reversing?.number || ''}`} confirmLabel="Reverse" onClose={() => setReversing(null)} onConfirm={(reason) => api.post(`/finance/receipts/${reversing.id}/reverse`, { reason }, { _silent: true }).then(done)} />
    </Dialog>
  );
}

function CreateInvoiceDialog({ open, trips, customers, onClose, onCreated }) {
  const { toast } = useToast();
  const first = trips[0];
  const [form, setForm] = useState({});
  const [lastOpen, setLastOpen] = useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setForm({ issueDate: isoDay(), paymentTermsDays: 30, taxRatePct: 0, currency: first?.currency || 'TZS', clientId: first?.clientId || '', customerName: '', notes: '', extraDescription: '', extraAmount: '' });
  }
  const total = trips.reduce((s, t) => s + Number(t.amount || 0), 0) + Number(form.extraAmount || 0);
  const submit = async () => {
    try {
      const body = {
        tripIds: trips.map((t) => t.tripId), clientId: form.clientId || undefined, customerName: form.customerName || undefined,
        currency: form.currency, issueDate: form.issueDate, paymentTermsDays: Number(form.paymentTermsDays), taxRatePct: Number(form.taxRatePct || 0), notes: form.notes,
        lines: form.extraDescription && form.extraAmount ? [{ description: form.extraDescription, unitPrice: Number(form.extraAmount), quantity: 1 }] : [],
      };
      const { data } = await api.post('/finance/invoices', body, { _silent: true });
      toast.success(`Draft invoice ${data.data.number} created`);
      onCreated(data.data.id);
    } catch (e) { toast.error(errorText(e, 'Could not create the invoice')); }
  };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 850 }}>New invoice</DialogTitle>
      <DialogContent dividers>
        {trips.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>{trips.length} delivered trip(s): {trips.map((t) => t.number).join(', ')}</Alert>}
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={7}>
            <TextField select fullWidth size="small" label="Customer" value={form.clientId || ''} onChange={set('clientId')}>
              <MenuItem value="">— Type a name instead —</MenuItem>
              {customers.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={5}><TextField fullWidth size="small" label="Or customer name" value={form.customerName || ''} onChange={set('customerName')} disabled={!!form.clientId} /></Grid>
          <Grid item xs={6} sm={4}><TextField select fullWidth size="small" label="Currency" value={form.currency || 'TZS'} onChange={set('currency')}>{CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="date" label="Issue date" value={form.issueDate || ''} onChange={set('issueDate')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Terms (days)" value={form.paymentTermsDays ?? ''} onChange={set('paymentTermsDays')} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Tax %" value={form.taxRatePct ?? ''} onChange={set('taxRatePct')} /></Grid>
          <Grid item xs={8}><TextField fullWidth size="small" label="Extra line (detention, demurrage…)" value={form.extraDescription || ''} onChange={set('extraDescription')} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Amount" value={form.extraAmount || ''} onChange={set('extraAmount')} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Notes" value={form.notes || ''} onChange={set('notes')} /></Grid>
        </Grid>
        <Typography sx={{ mt: 2 }} fontWeight={800}>Subtotal: <Money value={total} currency={form.currency} bold /></Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!form.clientId && !form.customerName}>Create draft</Button>
      </DialogActions>
    </Dialog>
  );
}

const STATUS_VIEWS = [
  ['all', 'All', 'primary'],
  ['OPEN', 'Unpaid', 'warning'],
  ['OVERDUE', 'Overdue', 'error'],
  ['DRAFT', 'Draft', 'info'],
  ['APPROVED', 'Approved', 'info'],
  ['ISSUED', 'Issued', 'info'],
  ['PARTIALLY_PAID', 'Partially paid', 'warning'],
  ['PAID', 'Paid', 'success'],
  ['CANCELLED', 'Cancelled', 'primary'],
];
const OPEN_STATUSES = ['ISSUED', 'PARTIALLY_PAID'];
const inView = (inv, view) => {
  if (view === 'all') return true;
  if (view === 'OPEN') return OPEN_STATUSES.includes(inv.status);
  if (view === 'OVERDUE') return OPEN_STATUSES.includes(inv.status) && inv.daysOverdue > 0;
  return inv.status === view;
};
export default function Receivables() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  // ?tab=ready comes from the "Ready to bill" notice and the dashboard.
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const initialQ = (() => { try { return new URLSearchParams(window.location.search).get('q') || ''; } catch { return ''; } })();
  const [tab, setTab] = useState(() => { try { return new URLSearchParams(window.location.search).get('tab') === 'ready' && !initialQ ? 'ready' : 'invoices'; } catch { return 'invoices'; } });
  const [view, setView] = useState(() => { const v = (() => { try { return new URLSearchParams(window.location.search).get('view'); } catch { return null; } })(); return STATUS_VIEWS.some(([k]) => k === v) ? v : (initialQ ? 'all' : 'OPEN'); });
  const [q, setQ] = useState(initialQ);
  const [currency, setCurrency] = useState('');
  const [openId, setOpenId] = useState(() => search.get('invoice'));
  const [selected, setSelected] = useState([]);
  const [creating, setCreating] = useState(false);
  const [billing, setBilling] = useState(false);
  const invoices = useApiData('/finance/invoices');
  const billable = useApiData('/finance/receivables/billable-trips');
  const summary = useApiData('/finance/receivables/summary', { params: currency ? { currency } : null });
  const customers = useApiData('/finance/customers');
  const accounts = useApiData('/finance/accounts');
  const canRecord = RECORD.includes(user?.role);
  const refreshAll = () => { invoices.refresh(); billable.refresh(); summary.refresh(); };
  const s = summary.data;
  const c = s?.currency;
  const ag = s?.ageing || {};
  const t = s?.totals || {};
  const allInvoices = invoices.data || [];
  const ready = useMemo(() => [...(billable.data || [])].sort((a, b) => (b.daysWaiting ?? -1) - (a.daysWaiting ?? -1)), [billable.data]);
  const chosen = useMemo(() => ready.filter((x) => selected.includes(x.tripId)), [ready, selected]);
  const mixed = new Set(chosen.map((x) => x.clientId || '')).size > 1;
  const toggle = (id) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const needle = q.trim().toLowerCase();
  const shown = allInvoices.filter((inv) => inView(inv, view) && (!needle || `${inv.number} ${inv.customerName}`.toLowerCase().includes(needle)));
  const views = STATUS_VIEWS.map(([k, label, tone]) => [k, label, tone, allInvoices.filter((inv) => inView(inv, k)).length]);
  const awaiting = allInvoices.filter((inv) => ['DRAFT', 'APPROVED'].includes(inv.status));
  const overdue = (ag.d1_30 || 0) + (ag.d31_60 || 0) + (ag.d61_90 || 0) + (ag.d90_plus || 0);
  const readyByCcy = ready.reduce((m, x) => ({ ...m, [x.currency]: (m[x.currency] || 0) + Number(x.amount || 0) }), {});
  const readyText = Object.entries(readyByCcy).filter(([, v]) => v > 0).map(([k, v]) => `${compact(v)} ${k}`).join(' + ');
  const TABS = [['invoices', `Invoices (${allInvoices.length})`, InvoiceIcon], ['ready', `Ready to bill (${ready.length})`, TruckIcon], ['customers', `Customers (${s?.rows?.length ?? 0})`, PeopleIcon]];

  return (
    <Deck label="Receivables" loading={(summary.loading && !summary.data) || (invoices.loading && !invoices.data)}>
      <PageHeader
        icon={ReceivableIcon}
        title="Receivables"
        subtitle="Bill delivered trips, track customer payments and outstanding balances."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={refreshAll} disabled={invoices.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<LedgerIcon />} onClick={() => navigate('/finance/ledgers/customers')} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Customer ledger</Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadExport('customers', {}, toast)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Customer report</Button>
            {canRecord && <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setSelected([]); if (ready.length) setBilling(true); else setCreating(true); }} sx={actionButtonSx}>New invoice</Button>}
          </>
        )}
      />

      {summary.error && <Alert severity="error" sx={{ mb: 2 }}>{summary.error}</Alert>}
      <RatesToApprove />

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: ReceivableIcon, color: theme.palette.primary.main, label: `Outstanding (${c || ''})`, value: compact(ag.total), foot: <Typography variant="caption" color="text.secondary">{fmt(t.openInvoices)} open invoices · {fmt(t.customers)} customers</Typography> },
          { icon: WarnIcon, color: theme.palette.error.main, label: 'Overdue', value: compact(overdue), foot: <Typography variant="caption" fontWeight={700} color={overdue ? 'error.main' : 'success.main'}>{ag.total ? `${((overdue / ag.total) * 100).toFixed(0)}% of outstanding` : 'nothing overdue'}{t.overdueInvoices ? ` · ${t.overdueInvoices} invoices` : ''}</Typography> },
          { icon: CollectedIcon, color: theme.palette.success.main, label: 'Collected this month', value: compact(t.collectedThisMonth), foot: <Delta value={pctChange(t.collectedThisMonth, t.collectedLastMonth)} suffix="vs last month" /> },
          { icon: InvoiceIcon, color: '#7c3aed', label: 'Invoiced this month', value: compact(t.invoicedThisMonth), foot: <Delta value={pctChange(t.invoicedThisMonth, t.invoicedLastMonth)} suffix="vs last month" /> },
          { icon: ClockIcon, color: theme.palette.info.main, label: 'Average days to pay', value: t.avgDaysToPay != null ? fmt(t.avgDaysToPay) : '—', foot: <Typography variant="caption" color="text.secondary">issue to final payment</Typography> },
          { icon: TruckIcon, color: theme.palette.warning.main, label: 'Trips ready to bill', value: fmt(ready.length), foot: <Typography variant="caption" color="text.secondary" noWrap display="block">{readyText || (awaiting.length ? `${awaiting.length} invoices not issued` : 'all billed')}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Panel
            icon={TrendIcon}
            title="Invoiced vs Collected"
            hint="last 6 months"
            action={(
              <ViewCurrencySelect emptyLabel={c || 'Company'} value={currency} onChange={(e) => setCurrency(e.target.value)} SelectProps={{ displayEmpty: true }} sx={{ ...pageFieldSx, minWidth: 110, '& .MuiInputBase-input': { py: 0.6 } }} />
            )}
          >
            <Box sx={{ height: 250 }}>
              <ResponsiveContainer>
                <BarChart data={s?.trend || []} margin={{ left: 0, right: 8, top: 8 }} barGap={4}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="period" tickFormatter={monthLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={48} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} labelFormatter={monthLabel} />
                  <Legend iconType="circle" />
                  <Bar dataKey="invoiced" name="Invoiced" fill="#8b5cf6" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="collected" name="Collected" fill="#22c55e" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Panel icon={PieIcon} title="Receivable Ageing" hint={`${c || ''} ${compact(ag.total)}`}>
            <AgeingDonut ageing={ag} currency={c} />
          </Panel>
        </Grid>
      </Grid>

      {/* Sections */}
      <SegmentTabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'invoices' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}><CountPills items={views} value={view} onChange={setView} /></Box>
            <TextField
              size="small" placeholder="Search invoice or customer" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 240 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
          </Stack>
          <ModernTable
            rows={shown}
            noun="invoices"
            onRowClick={(r) => setOpenId(r.id)}
            empty={allInvoices.length ? 'No invoices match.' : 'No invoices yet. Bill delivered trips from “Ready to bill”.'}
            columns={[
              { key: 'number', label: 'Invoice', render: (r) => <Stack direction="row" spacing={0.75} alignItems="center"><Typography fontWeight={800} fontSize="inherit">{r.number}</Typography>{r.source === 'AUTO_DELIVERY' && r.status === 'DRAFT' && <Chip size="small" variant="outlined" color="info" label="Auto draft" sx={{ height: 20, fontSize: 11 }} />}</Stack> },
              { key: 'customerName', label: 'Customer' },
              { key: 'issueDate', label: 'Issued', render: (r) => fmtDate(r.issueDate) },
              { key: 'dueDate', label: 'Due', render: (r) => <DueDate date={r.dueDate} daysLate={r.daysOverdue} late={OPEN_STATUSES.includes(r.status)} /> },
              { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} overdue={OPEN_STATUSES.includes(r.status) && r.daysOverdue > 0} /> },
              { key: 'total', label: 'Total', align: 'right', render: (r) => `${r.currency} ${fmt(r.total)}` },
              {
                key: 'paid',
                label: 'Paid',
                render: (r) => <ProgressCell pct={Number(r.total) > 0 ? (Number(r.amountPaid || 0) / Number(r.total)) * 100 : 0} />,
              },
              { key: 'outstanding', label: 'Outstanding', align: 'right', render: (r) => (r.outstanding > 0 && r.status !== 'CANCELLED' ? <Pill value={r.outstanding} tone={r.daysOverdue > 0 && OPEN_STATUSES.includes(r.status) ? 'error' : 'warning'} /> : <Typography variant="caption" color="text.secondary">—</Typography>) },
              { key: 'pdf', label: '', align: 'right', render: (r) => <Tooltip title="Download PDF"><IconButton size="small" aria-label={`Download ${r.number} as PDF`} onClick={(e) => { e.stopPropagation(); downloadInvoicePdf(r.id, r.number, toast); }}><PdfIcon fontSize="small" /></IconButton></Tooltip> },
            ]}
          />
        </Card>
      )}

      {tab === 'ready' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <TruckIcon sx={{ color: 'primary.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>Delivered trips not yet invoiced</Typography>
              {canRecord && <Typography variant="caption" color="text.secondary">Tick one customer&apos;s offloaded trucks and invoice them together, at each trip&apos;s rate × offloaded tonnes, in the currency you choose.</Typography>}
            </Box>
            {canRecord && (
              <Button variant="contained" disabled={!ready.length || mixed} onClick={() => setBilling(true)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>
                {mixed ? 'Pick one customer' : chosen.length ? `Invoice ${chosen.length} selected` : 'Invoice a customer'}
              </Button>
            )}
          </Stack>
          <ModernTable
            loading={billable.loading}
            rowKey="tripId"
            rows={ready}
            noun="trips"
            onRowClick={canRecord ? (r) => toggle(r.tripId) : undefined}
            empty="Every delivered trip has been invoiced."
            columns={[
              ...(canRecord ? [{ key: 'pick', label: '', render: (r) => <Checkbox size="small" checked={selected.includes(r.tripId)} sx={{ p: 0.25 }} /> }] : []),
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
              { key: 'customer', label: 'Customer', render: (r) => r.customer || <Typography variant="caption" fontWeight={700} color="warning.main">No customer</Typography> },
              { key: 'vehicle', label: 'Truck' },
              { key: 'route', label: 'Route' },
              { key: 'deliveredAt', label: 'Offloaded', render: (r) => fmtDate(r.deliveredAt) },
              { key: 'daysWaiting', label: 'Waiting', align: 'right', render: (r) => (r.daysWaiting == null ? '—' : <Typography fontSize="inherit" fontWeight={800} color={r.daysWaiting > 30 ? 'error.main' : r.daysWaiting > 7 ? 'warning.main' : 'text.primary'}>{r.daysWaiting} d</Typography>) },
              { key: 'tonnes', label: 'Tonnes', align: 'right', render: (r) => (r.tonnes ? `${Number(r.tonnes).toLocaleString(undefined, { maximumFractionDigits: 3 })}${r.tonnesSource === 'LOADED' ? ' (loaded)' : ''}` : '—') },
              { key: 'rate', label: 'Rate', align: 'right', render: (r) => (r.rate ? `${r.currency} ${fmt(r.rate)}/${({ PER_CONTAINER: 'cont.', PER_TRIP: 'trip', PER_KM: 'km' })[r.rateBasis] || 't'}${r.minimumApplied ? ' (min.)' : ''}` : <Typography variant="caption" fontWeight={700} color="error.main">Add rate</Typography>) },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => (r.amount ? <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.amount)}</Typography> : <Typography variant="caption" fontWeight={700} color="error.main">{r.needsTonnes ? 'No tonnes' : 'No rate'}</Typography>) },
            ]}
          />
        </Card>
      )}

      {tab === 'customers' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <PeopleIcon sx={{ color: 'primary.main' }} />
            <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>Customer balances ({c})</Typography>
          </Stack>
          <ModernTable
            rowKey="customer"
            onRowClick={(r) => r.customer && navigate(ledgerFor('customers', r.customer))}
            rows={s?.rows || []}
            noun="customers"
            empty="No invoiced customers yet."
            columns={[
              { key: 'customer', label: 'Customer', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.customer}</Typography> },
              { key: 'invoices', label: 'Invoices', align: 'right' },
              { key: 'invoiced', label: 'Invoiced', align: 'right', render: (r) => fmt(r.invoiced) },
              {
                key: 'paid',
                label: 'Collected',
                render: (r) => {
                  const pct = r.invoiced > 0 ? (r.paid / r.invoiced) * 100 : 0;
                  return <ProgressCell pct={pct} caption={fmt(r.paid)} color={pct >= 90 ? 'success' : pct >= 60 ? 'primary' : 'warning'} minWidth={170} />;
                },
              },
              { key: 'outstanding', label: 'Outstanding', align: 'right', render: (r) => (r.outstanding > 0 ? <Pill value={r.outstanding} tone="warning" /> : '—') },
              { key: 'overdue', label: 'Overdue', align: 'right', render: (r) => (r.overdue > 0 ? <Pill value={r.overdue} tone="error" /> : <Typography variant="caption" color="success.main" fontWeight={700}>None</Typography>) },
              { key: 'avgDaysToPay', label: 'Avg days to pay', align: 'right', render: (r) => (r.avgDaysToPay == null ? '—' : <Typography fontSize="inherit" fontWeight={700} color={r.avgDaysToPay > 45 ? 'error.main' : r.avgDaysToPay > 30 ? 'warning.main' : 'text.primary'}>{r.avgDaysToPay}</Typography>) },
            ]}
          />
        </Card>
      )}

      <CreateInvoiceDialog
        open={creating}
        trips={chosen}
        customers={customers.data || []}
        onClose={() => setCreating(false)}
        onCreated={(id) => { setCreating(false); setSelected([]); refreshAll(); setTab('invoices'); setView('all'); setOpenId(id); }}
      />
      <TripInvoiceDialog
        open={billing}
        ready={ready}
        initialSelected={selected}
        customers={customers.data || []}
        defaultCurrency={c || 'TZS'}
        onClose={() => setBilling(false)}
        onRatesChanged={() => billable.refresh()}
        onCreated={(id, number) => { setBilling(false); setSelected([]); refreshAll(); setTab('invoices'); setView('all'); setOpenId(id); if (id) downloadInvoicePdf(id, number, toast); }}
      />
      {openId && <InvoiceDialog id={openId} accounts={accounts.data || []} onClose={() => setOpenId(null)} onChanged={refreshAll} />}
    </Deck>
  );
}
