/*
 * Finance → Payables: supplier bills checked against the purchase order and
 * what was received, verified, approved and paid (in full or in part), plus
 * supplier balances and outside-workshop jobs still to be billed.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import LedgerIcon from '@mui/icons-material/MenuBookOutlined';
import { ledgerFor } from './_books.jsx';
import {
  Alert, Box, Button, Card, Chip, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import PayableIcon from '@mui/icons-material/RequestQuoteOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import SoonIcon from '@mui/icons-material/EventOutlined';
import ApprovalIcon from '@mui/icons-material/PendingActionsOutlined';
import PaidIcon from '@mui/icons-material/PaymentsOutlined';
import WorkshopIcon from '@mui/icons-material/BuildOutlined';
import StoresIcon from '@mui/icons-material/WarehouseOutlined';
import BillIcon from '@mui/icons-material/ReceiptLongOutlined';
import SupplierIcon from '@mui/icons-material/StorefrontOutlined';
import TrendIcon from '@mui/icons-material/BarChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import MissingIcon from '@mui/icons-material/RadioButtonUncheckedRounded';
import PayrollIcon from '@mui/icons-material/BadgeOutlined';
import PayrollPayables from './PayrollPayables.jsx';
import BillMatchDialog from './BillMatchDialog.jsx';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { isModuleEnabled } from '../../utils/moduleAccess.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  COST_GROUP_OPTIONS, COST_GROUPS, CURRENCY_OPTIONS, FormDialog, METHOD_OPTIONS, ReasonDialog, StatusChip, compact, downloadExport, fmt, fmtDate, isoDay, useFinanceAction,
} from './_ui.jsx';
import {
  AgeingDonut, CountPills, Delta, DueDate, KpiCard, ModernTable, PageHeader, Panel, Pill, ProgressCell, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, monthLabel, pageFieldSx,
  pctChange,
} from './modernUi.jsx';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const OPEN_STATUSES = ['APPROVED', 'PARTIALLY_PAID'];
const PENDING_STATUSES = ['SUBMITTED', 'VERIFIED'];
const STATUS_VIEWS = [
  ['PENDING', 'Awaiting approval', 'warning'],
  ['OPEN', 'Unpaid', 'warning'],
  ['OVERDUE', 'Past due', 'error'],
  ['PAID', 'Paid', 'success'],
  ['REJECTED', 'Rejected', 'error'],
  ['CANCELLED', 'Cancelled', 'primary'],
  ['all', 'All', 'primary'],
];
const inView = (b, view) => {
  if (view === 'all') return true;
  if (view === 'PENDING') return PENDING_STATUSES.includes(b.status);
  if (view === 'OPEN') return OPEN_STATUSES.includes(b.status);
  if (view === 'OVERDUE') return OPEN_STATUSES.includes(b.status) && b.daysOverdue > 0;
  return b.status === view;
};

/** One leg of the three-way check: ticked when it is in place. */
function Check({ ok, label, title }) {
  const Icon = ok ? CheckIcon : MissingIcon;
  return (
    <Tooltip title={title} arrow>
      <Stack direction="row" spacing={0.4} alignItems="center" sx={{ px: 0.75, py: 0.2, borderRadius: '6px', color: ok ? 'success.dark' : 'text.disabled', bgcolor: (t) => (ok ? alpha(t.palette.success.main, 0.12) : alpha(t.palette.text.primary, 0.04)) }}>
        <Icon sx={{ fontSize: 13 }} />
        <Typography variant="caption" fontWeight={700}>{label}</Typography>
      </Stack>
    </Tooltip>
  );
}

export default function Payables() {
  const { toast } = useToast();
  const { user, moduleVisibility } = useAuth();
  // With the Treasury module on, approved bills wait in the Treasury queue: Treasury pays them.
  const treasuryPays = isModuleEnabled(moduleVisibility, 'treasury');
  const theme = useTheme();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const billId = search.get('bill');
  const initialQ = (() => { try { return new URLSearchParams(window.location.search).get('q') || ''; } catch { return ''; } })();
  const [view, setView] = useState(() => { const v = search.get('view'); return STATUS_VIEWS.some(([k]) => k === v) ? v : (initialQ || billId ? 'all' : 'PENDING'); });
  const [q, setQ] = useState(initialQ);
  const [currency, setCurrency] = useState('');
  const [newBill, setNewBill] = useState(null);
  const [paying, setPaying] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [verifying, setVerifying] = useState(null);
  const [reversing, setReversing] = useState(null);
  const bills = useApiData('/finance/bills', { params: billId ? { id: billId } : null });
  const summary = useApiData('/finance/payables/summary', { params: currency ? { currency } : null });
  const workshop = useApiData('/finance/payables/workshop-candidates');
  const storesReceipts = useApiData('/finance/payables/stock-receipts');
  const suppliers = useApiData('/finance/suppliers');
  const lookups = useApiData('/finance/lookups');
  const accounts = useApiData('/finance/accounts');
  const refreshAll = () => { bills.refresh(); summary.refresh(); workshop.refresh(); storesReceipts.refresh(); };
  const act = useFinanceAction(refreshAll);
  const role = user?.role;
  const s = summary.data;
  const c = s?.currency;
  const ag = s?.ageing || {};
  const t = s?.totals || {};
  const allBills = bills.data || [];
  const jobs = workshop.data || [];
  const receipts = storesReceipts.data || [];
  const pastDue = (ag.total || 0) - (ag.current || 0);
  // Older payloads had no totals: count what is awaiting approval from the rows.
  const pending = t.pending ?? (s?.rows || []).reduce((a, r) => a + r.pending, 0);
  const pendingCount = t.pendingBills ?? allBills.filter((b) => PENDING_STATUSES.includes(b.status)).length;

  const needle = q.trim().toLowerCase();
  const shown = allBills.filter((b) => inView(b, view) && (!needle || `${b.number} ${b.supplierName} ${b.supplierInvoiceNo || ''}`.toLowerCase().includes(needle)));
  const views = STATUS_VIEWS.map(([k, label, tone]) => [k, label, tone, allBills.filter((b) => inView(b, k)).length]);
  const TABS = [['bills', `Bills (${allBills.length})`, BillIcon], ['suppliers', `Suppliers (${s?.rows?.length ?? 0})`, SupplierIcon], ['workshop', `Workshop jobs to bill (${jobs.length})`, WorkshopIcon], ['stores', `Stores receipts to bill (${receipts.length})`, StoresIcon], ['payroll', 'Payroll', PayrollIcon]];
  const requestedTab = search.get('tab');
  const tab = TABS.some(([key]) => key === requestedTab) ? requestedTab : 'bills';
  const setTab = (nextTab) => setSearch((previous) => {
    const next = new URLSearchParams(previous);
    if (nextTab === 'bills') next.delete('tab');
    else next.set('tab', nextTab);
    return next;
  });
  const jobsValue = jobs.reduce((m, j) => ({ ...m, [j.currency]: (m[j.currency] || 0) + Number(j.amountToBill ?? j.totalCost ?? 0) }), {});

  const billFields = [
    { name: 'vendorId', label: 'Supplier', type: 'select', options: (suppliers.data || []).map((v) => ({ value: v.id, label: v.name })), xs: 6 },
    { name: 'supplierName', label: 'Or supplier name', xs: 6, hidden: (v) => !!v.vendorId },
    { name: 'supplierInvoiceNo', label: 'Supplier invoice no.', xs: 6 },
    { name: 'purchaseOrderRef', label: 'Purchase order ref.', xs: 6 },
    { name: 'category', label: 'Cost category', type: 'select', options: COST_GROUP_OPTIONS, required: true, xs: 6 },
    { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 3 },
    { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, required: true, xs: 3 },
    { name: 'billDate', label: 'Bill date', type: 'date', required: true, xs: 6 },
    { name: 'dueDate', label: 'Due date', type: 'date', xs: 6, help: 'Blank = bill date + default terms' },
    { name: 'vehicleId', label: 'Truck', type: 'select', options: (lookups.data?.vehicles || []).map((v) => ({ value: v.id, label: v.registrationNumber })), xs: 6 },
    { name: 'tripId', label: 'Trip', type: 'select', options: (lookups.data?.trips || []).map((x) => ({ value: x.id, label: x.number })), xs: 6 },
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'goodsReceived', label: 'Goods / services received', type: 'switch', xs: 6 },
    { name: 'isInventory', label: 'Bulk stock (e.g. depot fuel) — not a truck expense', type: 'switch', xs: 6 },
  ];

  return (
    <Deck label="Payables" loading={(summary.loading && !summary.data) || (bills.loading && !bills.data)}>
      <PageHeader
        icon={PayableIcon}
        title="Payables"
        subtitle="Supplier bills, approvals and payments."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={refreshAll} disabled={bills.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<LedgerIcon />} onClick={() => navigate('/finance/ledgers/vendors')} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Vendor ledger</Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadExport('suppliers', {}, toast)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Supplier report</Button>
            {RECORD.includes(role) && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewBill({ billDate: isoDay(), currency: 'TZS', category: 'PROCUREMENT' })} sx={actionButtonSx}>New bill</Button>}
          </>
        )}
      />

      {summary.error && <Alert severity="error" sx={{ mb: 2 }}>{summary.error}</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: PayableIcon, color: theme.palette.primary.main, label: `Owed to suppliers (${c || ''})`, value: compact(ag.total), foot: <Typography variant="caption" color="text.secondary">{t.openBills != null ? `${fmt(t.openBills)} unpaid bills · ${fmt(t.suppliers)} suppliers` : 'approved, not yet paid'}</Typography> },
          { icon: WarnIcon, color: theme.palette.error.main, label: 'Past due', value: compact(pastDue), foot: <Typography variant="caption" fontWeight={700} color={pastDue ? 'error.main' : 'success.main'}>{ag.total ? `${((pastDue / ag.total) * 100).toFixed(0)}% of what is owed` : 'nothing past due'}{t.overdueBills ? ` · ${t.overdueBills} bills` : ''}</Typography> },
          { icon: SoonIcon, color: theme.palette.warning.main, label: 'Due in the next 7 days', value: compact(t.dueNext7Days), foot: <Typography variant="caption" color="text.secondary">{t.dueNext7DaysBills ? `${t.dueNext7DaysBills} bills to plan cash for` : 'nothing falling due'}</Typography> },
          { icon: ApprovalIcon, color: theme.palette.info.main, label: 'Awaiting approval', value: compact(pending), foot: <Typography variant="caption" color={pendingCount ? 'info.main' : 'text.secondary'} fontWeight={pendingCount ? 700 : 400}>{pendingCount ? `${pendingCount} bills to verify or approve` : 'nothing waiting'}</Typography> },
          { icon: PaidIcon, color: theme.palette.success.main, label: 'Paid this month', value: compact(t.paidThisMonth), foot: <Delta value={pctChange(t.paidThisMonth, t.paidLastMonth)} suffix="vs last month" /> },
          { icon: WorkshopIcon, color: '#7c3aed', label: 'Workshop jobs to bill', value: fmt(jobs.length), foot: <Typography variant="caption" color="text.secondary" noWrap display="block">{Object.entries(jobsValue).map(([k, v]) => `${compact(v)} ${k}`).join(' + ') || 'all billed'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Panel
            icon={TrendIcon}
            title="Billed vs Paid"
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
                  <Bar dataKey="billed" name="Billed" fill="#f97316" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="paid" name="Paid" fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Panel icon={PieIcon} title="Payable Ageing" hint={`${c || ''} ${compact(ag.total)}`}>
            <AgeingDonut ageing={ag} currency={c} centreLabel="owed" />
          </Panel>
        </Grid>
      </Grid>

      <SegmentTabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'bills' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}><CountPills items={views} value={view} onChange={setView} /></Box>
            <TextField
              size="small" placeholder="Search bill, supplier or invoice no." value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 260 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
          </Stack>
          <ModernTable
            rows={shown}
            noun="bills"
            empty={allBills.length ? 'No bills match.' : 'No supplier bills.'}
            columns={[
              {
                key: 'number',
                label: 'Bill',
                render: (r) => (
                  <Box>
                    <Typography fontWeight={800} fontSize="inherit">{r.number}</Typography>
                    {r.supplierInvoiceNo && <Typography variant="caption" color="text.secondary">Inv {r.supplierInvoiceNo}</Typography>}
                  </Box>
                ),
              },
              { key: 'supplierName', label: 'Supplier' },
              {
                key: 'category',
                label: 'Category',
                render: (r) => (
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <span>{COST_GROUPS[r.category] || r.category}</span>
                    {r.isInventory && <Box component="span" sx={{ px: 0.75, borderRadius: '6px', fontSize: 11.5, fontWeight: 800, color: 'info.dark', bgcolor: (th) => alpha(th.palette.info.main, 0.12) }}>stock</Box>}
                  </Stack>
                ),
              },
              {
                key: 'checks',
                label: 'Three-way check',
                render: (r) => (
                  <Stack direction="row" spacing={0.5}>
                    <Check ok={!!r.purchaseOrderRef} label="PO" title={r.purchaseOrderRef ? `Purchase order ${r.purchaseOrderRef}` : 'No purchase order reference'} />
                    <Check ok={!!r.goodsReceived} label="Received" title={r.goodsReceived ? 'Goods or services received' : 'Receipt of goods not confirmed'} />
                    <Check ok={!!r.supplierInvoiceNo} label="Invoice" title={r.supplierInvoiceNo ? `Supplier invoice ${r.supplierInvoiceNo}` : 'No supplier invoice number'} />
                  </Stack>
                ),
              },
              { key: 'dueDate', label: 'Due', render: (r) => <DueDate date={r.dueDate} daysLate={r.daysOverdue} late={OPEN_STATUSES.includes(r.status)} /> },
              { key: 'status', label: 'Status', render: (r) => (
                <Box>
                  <StatusChip status={r.status} overdue={OPEN_STATUSES.includes(r.status) && r.daysOverdue > 0} />
                  {r.matchStatus === 'MATCHED' && <Typography sx={{ fontSize: 11, display: 'block' }} color="success.main">3-way matched</Typography>}
                  {r.matchStatus === 'VARIANCE' && <Typography sx={{ fontSize: 11, display: 'block' }} color="warning.main" title={r.matchOverrideReason || ''}>Verified with a variance</Typography>}
                </Box>
              ) },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => `${r.currency} ${fmt(r.amount)}` },
              { key: 'paid', label: 'Paid', render: (r) => <ProgressCell pct={Number(r.amount) > 0 ? (Number(r.amountPaid || 0) / Number(r.amount)) * 100 : 0} minWidth={110} /> },
              { key: 'outstanding', label: 'Unpaid', align: 'right', render: (r) => (r.outstanding > 0 && OPEN_STATUSES.includes(r.status) ? <Pill value={r.outstanding} tone={r.daysOverdue > 0 ? 'error' : 'warning'} /> : <Typography variant="caption" color="text.secondary">—</Typography>) },
              {
                key: 'actions',
                label: '',
                align: 'right',
                render: (r) => (
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end" onClick={(e) => e.stopPropagation()}>
                    {r.status === 'SUBMITTED' && VERIFY.includes(role) && <Button size="small" variant="outlined" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setVerifying(r)}>Verify</Button>}
                    {r.status === 'VERIFIED' && APPROVE.includes(role) && <Button size="small" variant="contained" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none' }} onClick={() => act(`/finance/bills/${r.id}/approve`, {}, 'Bill approved')}>Approve</Button>}
                    {PENDING_STATUSES.includes(r.status) && APPROVE.includes(role) && <Button size="small" color="error" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setRejecting(r)}>Reject</Button>}
                    {OPEN_STATUSES.includes(r.status) && RECORD.includes(role) && !treasuryPays && <Button size="small" variant="contained" color="success" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none' }} onClick={() => setPaying(r)}>Pay</Button>}
                    {OPEN_STATUSES.includes(r.status) && treasuryPays && <Chip size="small" variant="outlined" label="Treasury pays" sx={{ fontWeight: 700 }} />}
                    {APPROVE.includes(role) && r.payments?.filter((p) => !p.reversedAt).length > 0 && <Button size="small" color="error" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setReversing(r.payments.filter((p) => !p.reversedAt).slice(-1)[0])}>Reverse last payment</Button>}
                  </Stack>
                ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'suppliers' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <SupplierIcon sx={{ color: 'primary.main' }} />
            <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>Supplier balances ({c})</Typography>
          </Stack>
          <ModernTable
            rowKey="supplier"
            onRowClick={(r) => r.supplier && navigate(ledgerFor('vendors', r.supplier))}
            rows={s?.rows || []}
            noun="suppliers"
            empty="No supplier bills yet."
            columns={[
              { key: 'supplier', label: 'Supplier', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.supplier}</Typography> },
              { key: 'bills', label: 'Bills', align: 'right' },
              { key: 'billed', label: 'Billed', align: 'right', render: (r) => fmt(r.billed) },
              { key: 'paid', label: 'Paid', render: (r) => <ProgressCell pct={r.billed > 0 ? (r.paid / r.billed) * 100 : 0} caption={fmt(r.paid)} minWidth={170} /> },
              { key: 'pending', label: 'Awaiting approval', align: 'right', render: (r) => (r.pending > 0 ? <Pill value={r.pending} tone="info" /> : '—') },
              { key: 'outstanding', label: 'Unpaid', align: 'right', render: (r) => (r.outstanding > 0 ? <Pill value={r.outstanding} tone="warning" /> : '—') },
              { key: 'overdue', label: 'Past due', align: 'right', render: (r) => (r.overdue > 0 ? <Pill value={r.overdue} tone="error" /> : <Typography variant="caption" color="success.main" fontWeight={700}>None</Typography>) },
            ]}
          />
        </Card>
      )}

      {tab === 'workshop' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <WorkshopIcon sx={{ color: 'primary.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>Outside workshop jobs with no bill</Typography>
              <Typography variant="caption" color="text.secondary">The repair cost is already on the truck from the job card; billing it here tracks what is owed to the supplier without counting it twice.</Typography>
            </Box>
          </Stack>
          <ModernTable
            rows={jobs}
            noun="jobs"
            empty="Every outside workshop job has a bill."
            columns={[
              { key: 'jobNumber', label: 'Job', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.jobNumber}</Typography> },
              { key: 'vehicle', label: 'Truck' },
              { key: 'supplierName', label: 'Supplier' },
              { key: 'description', label: 'Work', render: (r) => <Typography fontSize="inherit" noWrap sx={{ maxWidth: 260 }} title={r.description || ''}>{r.description || '—'}</Typography> },
              { key: 'releasedAt', label: 'Released', render: (r) => fmtDate(r.releasedAt) },
              { key: 'totalCost', label: 'Cost', align: 'right', render: (r) => (
                <Box>
                  <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.amountToBill ?? r.totalCost)}</Typography>
                  {r.claim && <Typography variant="caption" color="text.secondary" display="block">{r.claim.settlementMode === 'REPAIRER' ? `Company share · repair ${fmt(r.totalCost)} · claim ${r.claim.number}` : `Insured repair · claim ${r.claim.number}`}</Typography>}
                </Box>
              ) },
              {
                key: 'go',
                label: '',
                align: 'right',
                render: (r) => RECORD.includes(role) && (
                  <Button size="small" variant="outlined" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setNewBill({ workshopJobId: r.id, vendorId: r.vendorId, category: 'WORKSHOP', amount: Number(r.amountToBill ?? r.totalCost), currency: r.currency, vehicleId: r.vehicleId, billDate: isoDay(), goodsReceived: true, description: `Workshop job ${r.jobNumber}${r.claim ? ` (insurance claim ${r.claim.number})` : ''}${r.description ? ` — ${r.description}` : ''}` })}>
                    Create bill
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'stores' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <StoresIcon sx={{ color: 'primary.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>Goods received into Stores with no bill</Typography>
              <Typography variant="caption" color="text.secondary">The goods are already stock (goods received, not yet billed). A bill raised here clears that against the supplier; any price difference goes to stock adjustments. It is never a second expense.</Typography>
            </Box>
          </Stack>
          <ModernTable
            rows={receipts}
            rowKey="receiptNo"
            noun="receipts"
            empty="Every Stores receipt and goods received note has a bill."
            columns={[
              { key: 'receiptNo', label: 'Receipt', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.receiptNo}</Typography> },
              { key: 'receivedAt', label: 'Received', render: (r) => fmtDate(r.receivedAt) },
              { key: 'supplierName', label: 'Supplier' },
              { key: 'supplierRef', label: 'Delivery note / invoice', render: (r) => r.supplierRef || '—' },
              { key: 'po', label: 'Purchase order', render: (r) => (r.purchaseOrderNo ? `${r.purchaseOrderNo}${r.purchaseOrderTotal != null ? ` · ordered ${r.currency} ${fmt(r.purchaseOrderTotal)}` : ''}` : '—') },
              { key: 'lines', label: 'Lines', align: 'right' },
              { key: 'value', label: 'Value received', align: 'right', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.value)}</Typography> },
              {
                key: 'go',
                label: '',
                align: 'right',
                render: (r) => RECORD.includes(role) && (
                  <Button size="small" variant="outlined" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setNewBill({ stockReceiptNo: r.receiptNo, purchaseOrderRef: r.purchaseOrderNo || '', vendorId: r.vendorId || '', supplierName: r.vendorId ? '' : r.supplierName, supplierInvoiceNo: r.supplierRef || '', category: 'WORKSHOP', amount: r.value, currency: r.currency, billDate: isoDay(), goodsReceived: true, isInventory: true, description: r.isGrn ? `Goods received ${r.receiptNo} on ${r.purchaseOrderNo}` : `Stores receipt ${r.receiptNo}` })}>
                    Create bill
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'payroll' && <PayrollPayables canPay={RECORD.includes(role) && !treasuryPays} treasuryPays={treasuryPays} accounts={accounts.data || []} />}

      <FormDialog
        open={!!newBill}
        title={newBill?.workshopJobId ? 'Bill a workshop job' : newBill?.stockReceiptNo ? `Bill Stores receipt ${newBill.stockReceiptNo}` : 'New supplier bill'}
        initial={newBill || {}}
        fields={billFields}
        submitLabel="Save bill"
        onClose={() => setNewBill(null)}
        onSubmit={async (v) => { await api.post('/finance/bills', v, { _silent: true }); toast.success('Bill recorded'); refreshAll(); }}
      />
      <FormDialog
        open={!!paying}
        title={`Pay ${paying?.supplierName || ''} — ${paying?.number || ''}`}
        initial={{ amount: paying?.outstanding, paidAt: isoDay(), method: 'BANK' }}
        fields={[
          { name: 'amount', label: `Amount (${paying?.currency})`, type: 'number', required: true, xs: 6, help: `Unpaid ${fmt(paying?.outstanding, 2)}` },
          { name: 'paidAt', label: 'Date paid', type: 'date', required: true, xs: 6 },
          { name: 'method', label: 'Method', type: 'select', options: METHOD_OPTIONS, required: true, xs: 6 },
          { name: 'reference', label: 'Payment reference', xs: 6 },
          { name: 'accountId', label: 'Paid from', type: 'select', options: (accounts.data || []).filter((a) => a.currency === paying?.currency).map((a) => ({ value: a.id, label: a.name })), help: 'Takes the money out of this account in Cash & bank' },
        ]}
        submitLabel="Record payment"
        onClose={() => setPaying(null)}
        onSubmit={async (v) => { await api.post(`/finance/bills/${paying.id}/payments`, v, { _silent: true }); toast.success('Payment recorded'); refreshAll(); }}
      />
      {verifying && <BillMatchDialog bill={verifying} onClose={() => setVerifying(null)} onDone={() => { setVerifying(null); refreshAll(); }} />}
      <ReasonDialog open={!!rejecting} title={`Reject ${rejecting?.number || ''}`} confirmLabel="Reject" onClose={() => setRejecting(null)} onConfirm={(reason) => api.post(`/finance/bills/${rejecting.id}/reject`, { reason }, { _silent: true }).then(refreshAll)} />
      <ReasonDialog open={!!reversing} title={`Reverse payment ${reversing?.number || ''}`} confirmLabel="Reverse" onClose={() => setReversing(null)} onConfirm={(reason) => api.post(`/finance/payments/${reversing.id}/reverse`, { reason }, { _silent: true }).then(refreshAll)} />
    </Deck>
  );
}
