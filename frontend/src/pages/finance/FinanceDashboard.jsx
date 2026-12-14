/*
 * Finance → Financial overview: revenue, costs, gross profit and the key
 * per-km figures for the period (each against the same length of time just
 * before), the day-by-day trend, where the money goes, the best and costliest
 * trucks and routes, and — underneath — receivables, payables, cash and alerts.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { since } from '../../components/approvals/ApprovalChain.jsx';
import { TxnAmount, TxnStatus, txnDate } from './txnUi.jsx';
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, Grid, LinearProgress, Menu, MenuItem, Popover, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useNavigate } from 'react-router-dom';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import StatementIcon from '@mui/icons-material/AssessmentOutlined';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import BarChartIcon from '@mui/icons-material/InsertChartOutlinedRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import ProfitIcon from '@mui/icons-material/ShowChartRounded';
import MarginIcon from '@mui/icons-material/TrackChangesRounded';
import TripIcon from '@mui/icons-material/DirectionsBusOutlined';
import KmIcon from '@mui/icons-material/LocalShippingOutlined';
import InvoiceIcon from '@mui/icons-material/ReceiptLongOutlined';
import FuelIcon from '@mui/icons-material/LocalGasStationOutlined';
import RevKmIcon from '@mui/icons-material/PriceChangeOutlined';
import TrophyIcon from '@mui/icons-material/EmojiEventsOutlined';
import StackIcon from '@mui/icons-material/StackedBarChartRounded';
import PinIcon from '@mui/icons-material/PlaceOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import BellIcon from '@mui/icons-material/NotificationsNoneRounded';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import ChevronIcon from '@mui/icons-material/ChevronRightRounded';
import FilterIcon from '@mui/icons-material/FilterAltOutlined';
import OpenInvoiceIcon from '@mui/icons-material/DescriptionOutlined';
import SupplierIcon from '@mui/icons-material/CreditCardOutlined';
import OverdueIcon from '@mui/icons-material/ReportProblemOutlined';
import UnreconciledIcon from '@mui/icons-material/ReceiptOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  PRESETS, TRIP_STATUS_OPTIONS, compact, downloadExport, fmt, fmtMoney, usePeriod, useTripFilters,
} from './_ui.jsx';
import {
  Delta, FilterSelect, FxNotice, KpiCard, Pill, cardSx, pctChange,
} from './modernUi.jsx';
import { ChartShimmer, useShimmer } from '../../components/common/Shimmer.jsx';

const SEVERITY = { high: 'error', medium: 'warning', low: 'info' };
const EXPORTS = [['trips', 'Trip profitability'], ['trucks', 'Truck profitability'], ['routes', 'Route profitability'], ['monthly-fleet', 'Monthly fleet performance'], ['expenses', 'Expense report'], ['fuel', 'Fuel expense report']];

const shortcutSx = { height: 40, px: 2, borderRadius: '10px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' };
const shortDate = (d) => new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const money = (v, c) => `${c ? `${c} ` : ''}${fmt(v)}`;

/* ── Building blocks ──────────────────────────────────────────────────────── */

function Panel({ icon: Icon, title, subtitle, action, children, sx }) {
  const shimmer = useShimmer();
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box', ...sx }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.25} rowGap={1} sx={{ mb: 1.5 }}>
        {Icon && <Icon sx={{ color: 'primary.main' }} />}
        <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
          <Typography fontWeight={850} sx={{ fontSize: 16, lineHeight: 1.3 }}>{title}</Typography>
          {subtitle && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {shimmer ? <ChartShimmer h={200} /> : children}
    </Card>
  );
}

function MiniTable({ columns, rows, empty, onRowClick }) {
  return (
    <Table size="small" sx={{
      '& th': { fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderBottom: 0, py: 1, whiteSpace: 'nowrap' },
      '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5), py: 1.1, fontVariantNumeric: 'tabular-nums', fontSize: 13.5 },
      '& tr:last-of-type td': { borderBottom: 0 },
    }}
    >
      <TableHead><TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align}>{c.label}</TableCell>)}</TableRow></TableHead>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={r.key || r.vehicleId || i} hover={!!onRowClick} onClick={onRowClick ? () => onRowClick(r) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
            {columns.map((c) => <TableCell key={c.key} align={c.align}>{c.render ? c.render(r) : r[c.key]}</TableCell>)}
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={columns.length}><Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{empty}</Typography></TableCell></TableRow>}
      </TableBody>
    </Table>
  );
}

const fmtT = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

/**
 * Requires Attention (Finance Action Centre): money waiting on someone. The
 * approvals waiting in the chain lead, then the open documents behind it; each
 * row opens the page already filtered to those items.
 */
function RequiresAttention({ attention, currency }) {
  const navigate = useNavigate();
  const inbox = useApiData('/approvals/inbox');
  const mine = inbox.data?.mine?.length || 0;
  const pending = mine + (inbox.data?.others?.length || 0);
  const oldest = [...(inbox.data?.mine || []), ...(inbox.data?.others || [])].map((x) => x.waitingSince).filter(Boolean).sort()[0];
  const a = attention || {};
  const rows = [
    { key: 'open', icon: OpenInvoiceIcon, label: 'Outstanding Customer Invoices', item: a.openInvoices, to: '/finance/receivables?view=OPEN' },
    { key: 'due', icon: SupplierIcon, label: 'Supplier Payments Due', hint: 'due within 7 days or late', item: a.supplierPaymentsDue, to: '/finance/payables?view=OPEN' },
    { key: 'overdue', icon: OverdueIcon, label: 'Overdue Receivables', item: a.overdueReceivables, to: '/finance/receivables?view=OVERDUE', tone: 'error' },
    { key: 'unrec', icon: UnreconciledIcon, label: 'Unreconciled Transactions', item: a.unreconciledTransactions, to: '/finance/cash?view=false' },
  ];
  const go = (to) => () => navigate(to);
  const key = (to) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(to); } };
  return (
    <Panel icon={BellIcon} title="Requires Attention" action={<Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>Finance Action Centre</Typography>}>
      <Stack spacing={0.5}>
        <Box
          role="link" tabIndex={0} aria-label="Open pending approvals" onClick={go('/approvals')} onKeyDown={key('/approvals')}
          sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.25, mb: 0.75, borderRadius: '12px', cursor: 'pointer', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), transition: 'background-color .15s', '&:hover, &:focus-visible': { bgcolor: (t) => alpha(t.palette.primary.main, 0.14), outline: 'none' } }}
        >
          <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><HourglassIcon /></Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography variant="body2" fontWeight={800} noWrap>Pending Approvals</Typography>
            <Typography variant="caption" color={mine ? 'warning.dark' : 'text.secondary'} fontWeight={mine ? 700 : 400} noWrap sx={{ display: 'block' }}>
              {!inbox.data ? 'Loading…' : pending ? (mine ? `${mine} waiting for you` : `Oldest request: ${since(oldest)}`) : 'Nothing waiting'}
              {mine && oldest ? ` · oldest ${since(oldest)}` : ''}
            </Typography>
          </Box>
          <Typography sx={{ fontSize: 24, fontWeight: 850, color: 'primary.main', fontVariantNumeric: 'tabular-nums' }}>{inbox.data ? pending : '—'}</Typography>
          <ChevronIcon color="action" />
        </Box>
        {rows.map(({ key: k, icon: Icon, label, hint, item, to, tone }) => {
          const count = item?.count ?? null;
          return (
            <Box
              key={k} role="link" tabIndex={0} aria-label={`Open ${label}`} onClick={go(to)} onKeyDown={key(to)}
              sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1.25, py: 1, borderRadius: '10px', cursor: 'pointer', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), '&:last-of-type': { borderBottom: 0 }, '&:hover, &:focus-visible': { bgcolor: (t) => alpha(t.palette.text.primary, 0.04), outline: 'none' } }}
            >
              <Icon sx={{ color: 'text.secondary', flexShrink: 0 }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.35 }}>{label}</Typography>
                {count > 0 && item?.amount != null
                  ? <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }} title={hint}>{currency} {fmt(item.amount)}</Typography>
                  : null}
              </Box>
              <Typography variant="body2" fontWeight={800} color={count > 0 ? (tone === 'error' ? 'error.main' : 'text.primary') : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {count > 0 ? fmt(count) : '—'}
              </Typography>
              <ChevronIcon fontSize="small" color="action" />
            </Box>
          );
        })}
      </Stack>
    </Panel>
  );
}

/**
 * Recent Financial Transactions: the latest costs, trip revenue and money in
 * and out in the period. The cash and bank total sits in the header.
 */
function RecentTransactions({ items, currency, cash, accounts }) {
  const navigate = useNavigate();
  return (
    <Panel
      icon={HistoryIcon}
      title="Recent Financial Transactions"
      subtitle={accounts ? `Cash & bank ${currency} ${fmt(cash)} across ${accounts} account${accounts === 1 ? '' : 's'}` : 'No cash or bank accounts set up yet'}
      action={<Button size="small" endIcon={<ChevronIcon />} onClick={() => navigate('/finance/transactions')} sx={{ fontWeight: 800, textTransform: 'none' }}>View All</Button>}
    >
      <Box sx={{ overflowX: 'auto' }}>
        <MiniTable
          rows={items}
          empty="No transactions in this period."
          onRowClick={(r) => r.link && navigate(r.link)}
          columns={[
            { key: 'date', label: 'Date & Time', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{txnDate(r.date)}</Box> },
            { key: 'description', label: 'Description', render: (r) => <Typography fontSize="inherit" fontWeight={600} noWrap title={r.description} sx={{ maxWidth: 320 }}>{r.description}</Typography> },
            { key: 'category', label: 'Category', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{r.category}</Box> },
            { key: 'amount', label: `Amount (${currency})`, align: 'right', render: (r) => <TxnAmount row={r} /> },
            { key: 'status', label: 'Status', align: 'center', render: (r) => <TxnStatus status={r.status} /> },
          ]}
        />
      </Box>
    </Panel>
  );
}

/**
 * Offloaded trucks not on an invoice yet: revenue earned but not billed. The
 * ones waiting longest are listed by name, with what each will bill.
 */
function UnbilledTrucks({ unbilled: u, onBill }) {
  const urgent = u.overAWeek > 0 || u.missingRate > 0;
  const value = Object.entries(u.value || {}).map(([cur, v]) => `${cur} ${fmt(v)}`).join(' + ');
  return (
    <Panel
      icon={InvoiceIcon}
      title={`Offloaded, not billed yet · ${u.trucks} truck${u.trucks === 1 ? '' : 's'}`}
      action={<Button size="small" variant="contained" color={urgent ? 'warning' : 'primary'} disableElevation onClick={onBill} sx={{ fontWeight: 800, textTransform: 'none', borderRadius: '8px' }}>Bill them</Button>}
      sx={{ mb: 2.5, borderColor: (t) => alpha(urgent ? t.palette.warning.main : t.palette.primary.main, 0.35) }}
    >
      <Typography variant="body2" sx={{ mb: 1.25 }}>
        {value ? <><b>{value}</b> to invoice · </> : null}
        {[
          `${u.customers} customer${u.customers === 1 ? '' : 's'}`,
          u.oldestDays != null ? `oldest waiting ${u.oldestDays} day${u.oldestDays === 1 ? '' : 's'}` : null,
          u.overAWeek ? `${u.overAWeek} over a week` : null,
          u.missingRate ? `${u.missingRate} need a rate` : null,
        ].filter(Boolean).join(' · ')}
      </Typography>
      <Box sx={{ overflowX: 'auto' }}>
        <MiniTable
          rows={(u.rows || []).map((r) => ({ ...r, key: r.tripId }))}
          empty="Every offloaded truck is billed."
          onRowClick={onBill}
          columns={[
            { key: 'truck', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.truck || '—'}</Typography> },
            { key: 'shipmentNumber', label: 'Shipment', render: (r) => r.shipmentNumber || r.number },
            { key: 'customer', label: 'Customer', render: (r) => r.customer || <Typography variant="caption" fontWeight={700} color="warning.main">No customer</Typography> },
            {
              key: 'offloadedTonnes', label: 'Tonnes', align: 'right',
              render: (r) => {
                if (!r.offloadedTonnes) return '—';
                const diff = r.loadedTonnes ? Math.round((r.offloadedTonnes - r.loadedTonnes) * 100) / 100 : 0;
                return <>{fmtT(r.offloadedTonnes)}{diff ? <Typography component="span" variant="caption" fontWeight={800} color={diff < 0 ? 'error.main' : 'warning.main'}> ({diff > 0 ? '+' : '−'}{fmtT(Math.abs(diff))})</Typography> : null}</>;
              },
            },
            { key: 'amount', label: 'To bill', align: 'right', render: (r) => (r.amount != null ? <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.amount)}</Typography> : <Typography variant="caption" fontWeight={800} color="error.main">Add rate</Typography>) },
            { key: 'daysWaiting', label: 'Waiting', align: 'right', render: (r) => (r.daysWaiting == null ? '—' : <Typography fontWeight={800} fontSize="inherit" color={r.daysWaiting > 30 ? 'error.main' : r.daysWaiting > 7 ? 'warning.main' : 'text.primary'}>{r.daysWaiting === 0 ? 'today' : `${r.daysWaiting} d`}</Typography>) },
          ]}
        />
      </Box>
      {u.trucks > (u.rows || []).length && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Showing the {(u.rows || []).length} waiting longest of {u.trucks}. Bill them from Receivables → Ready to bill.
        </Typography>
      )}
    </Panel>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

/** A label and amount on one line, the amount optionally toned. */
function Figure({ label, value, tone, bold }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={1}>
      <Typography variant="body2" color={bold ? 'text.primary' : 'text.secondary'} fontWeight={bold ? 800 : 500}>{label}</Typography>
      <Typography variant="body2" fontWeight={bold ? 900 : 700} color={tone || 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{value}</Typography>
    </Stack>
  );
}

/** Fuel lost on trips against what came back, and fines (company and drivers'). */
function LossesPanels({ losses, currency, navigate }) {
  if (!losses) return null;
  const f = losses.fuel; const fi = losses.fines;
  const money = (v) => fmtMoney(v, currency);
  const unconverted = Object.entries(losses.unconverted || {});
  return (
    <>
      <Grid item xs={12} md={6}>
        <Panel title="Fuel loss & recovery" action={<Button size="small" onClick={() => navigate('/fuel?tab=loss')}>Open</Button>}>
          <Stack spacing={1}>
            <Figure label={`Fuel lost (${f.cases} case${f.cases === 1 ? '' : 's'} opened)`} value={money(f.lost)} tone="error.main" bold />
            <Figure label="Recovered in the period" value={money(f.recovered)} tone="success.main" bold />
            <Box>
              <LinearProgress variant="determinate" value={f.recoveredPct || 0} aria-label="Share of fuel loss recovered" sx={{ height: 8, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.error.main, 0.12), '& .MuiLinearProgress-bar': { bgcolor: 'success.main', borderRadius: '4px' } }} />
              <Typography variant="caption" color="text.secondary">{f.recoveredPct == null ? 'No fuel loss in this period' : `${f.recoveredPct}% of the period's loss recovered`}</Typography>
            </Box>
            <Figure label="Still to recover (all cases)" value={money(f.outstanding)} tone={f.outstanding ? 'warning.main' : undefined} />
            <Figure label="Being recovered from pay" value={money(f.beingRecovered)} />
            <Figure label="Under review" value={money(f.underReview)} />
            <Figure label="Waived" value={money(f.waived)} />
            <Figure label="Written off" value={money(f.writtenOff)} />
          </Stack>
        </Panel>
      </Grid>
      <Grid item xs={12} md={6}>
        <Panel title="Fines" action={<Button size="small" onClick={() => navigate('/fleet/fines')}>Open</Button>}>
          <Stack spacing={1}>
            <Figure label={`Paid by the company (${fi.company.count})`} value={money(fi.company.amount)} tone="error.main" bold />
            <Figure label={`Drivers' fines (${fi.driver.count})`} value={money(fi.driver.amount)} bold />
            <Figure label={`Being recovered from drivers' pay (${fi.driver.beingRecovered})`} value={money(fi.driver.beingRecoveredAmount)} tone="success.main" />
            <Typography variant="caption" color="text.secondary">
              Company fines are in the costs above and posted to Fines payable. A driver's fine recovered from pay is posted as a cost and the deductions as staff recoveries, so it nets to nothing once recovered.
            </Typography>
            {unconverted.length > 0 && <Typography variant="caption" color="warning.main">{`Not included (no rate): ${unconverted.map(([cc, a]) => `${fmt(a)} ${cc}`).join(' · ')}`}</Typography>}
          </Stack>
        </Panel>
      </Grid>
    </>
  );
}

/** This month's maintenance budget against what the workshop spent (job cards and workshop fuel). */
function MaintenanceBudgetPanel({ m, navigate }) {
  if (!m) return null;
  const money = (v) => fmtMoney(v, m.currency);
  const over = m.variance != null && m.variance > 0;
  return (
    <Grid item xs={12} md={6}>
      <Panel title={`Maintenance budget · ${m.month}`} action={<Button size="small" onClick={() => navigate('/workshop/reports')}>Open</Button>}>
        <Stack spacing={1}>
          <Figure label="Spent this month" value={money(m.actual)} tone={over ? 'error.main' : undefined} bold />
          <Figure label="Budget" value={m.budget == null ? 'Not set' : money(m.budget)} />
          {m.budget != null && (
            <Box>
              <LinearProgress variant="determinate" value={Math.min(100, m.usedPct || 0)} aria-label="Share of the maintenance budget used"
                sx={{ height: 8, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '& .MuiLinearProgress-bar': { bgcolor: over ? 'error.main' : (m.usedPct || 0) > 90 ? 'warning.main' : 'success.main', borderRadius: '4px' } }} />
              <Typography variant="caption" color={over ? 'error.main' : 'text.secondary'}>{over ? `${money(m.variance)} over budget` : `${m.usedPct || 0}% used · ${money(-(m.variance || 0))} left`}</Typography>
            </Box>
          )}
          <Figure label="Open job cards" value={String(m.openJobs)} />
          <Figure label="Garages waiting for payment" value={String(m.awaitingGaragePayment)} tone={m.awaitingGaragePayment ? 'warning.main' : undefined} />
          {!m.budgetSet && <Typography variant="caption" color="text.secondary">Set the maintenance budget in Workshop → Reports.</Typography>}
        </Stack>
      </Panel>
    </Grid>
  );
}

export default function FinanceDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('month');
  const { filters, setFilters, params: filterParams } = useTripFilters();
  const [mode, setMode] = useState('trend');
  const [rangeEl, setRangeEl] = useState(null);
  const [exportEl, setExportEl] = useState(null);
  const [allAlerts, setAllAlerts] = useState(false);
  const [moreEl, setMoreEl] = useState(null);
  const options = useApiData('/finance/filters');
  const dashboardParams = { ...params, ...filterParams };
  const summary = useApiData('/finance/dashboard', { params: { ...dashboardParams, view: 'summary' }, timeout: 90_000 });
  const needsDetails = Boolean(summary.data && !summary.data.previous);
  const details = useApiData('/finance/dashboard', {
    params: { ...dashboardParams, view: 'web' }, enabled: needsDetails, timeout: 90_000,
  });
  // Older API deployments already return the complete dashboard to the first request.
  const data = needsDetails ? (details.data ?? summary.data) : summary.data;
  const detailReady = Boolean(data?.previous);
  const loading = summary.loading || details.loading;
  const c = data?.currency || '';
  const k = data?.kpis || {};
  const p = data?.previous || {};

  const palette = {
    revenue: theme.palette.success.main,
    cost: theme.palette.error.main,
    profit: '#7c3aed',
    margin: theme.palette.info.main,
    trips: '#7c3aed',
    km: theme.palette.info.main,
    fuel: theme.palette.warning.main,
    revKm: '#7c3aed',
  };
  const chartColors = { revenue: '#22c55e', cost: '#fb7185', profit: '#8b5cf6' };

  // Trend or running total, labelled by day (or month).
  const series = useMemo(() => {
    const pts = data?.series?.points || [];
    if (mode !== 'cumulative') return pts;
    let r = 0; let co = 0;
    return pts.map((x) => { r += x.revenue; co += x.cost; return { ...x, revenue: r, cost: co, profit: r - co }; });
  }, [data, mode]);
  // Period totals for the bar card; a loss shows in red.
  const totals = [
    { key: 'revenue', label: 'Revenue', value: Number(k.revenue || 0), color: chartColors.revenue },
    { key: 'cost', label: 'Costs', value: Number(k.operatingCost || 0), color: chartColors.cost },
    { key: 'profit', label: 'Profit', value: Number(k.contribution || 0), color: Number(k.contribution || 0) < 0 ? theme.palette.error.main : chartColors.profit },
  ];
  const tickLabel = (b) => (data?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);

  // Cost breakdown: the four biggest drivers, the rest together.
  const breakdown = useMemo(() => {
    const mix = data?.costMix || [];
    const get = (g) => mix.find((m) => m.group === g)?.amount || 0;
    const named = [
      { key: 'FUEL', label: 'Fuel', amount: get('FUEL'), color: '#8b5cf6' },
      { key: 'DRIVER', label: 'Driver & allowances', amount: get('DRIVER'), color: '#3b82f6' },
      { key: 'BORDER', label: 'Tolls, weighbridges & border', amount: get('BORDER'), color: '#22c55e' },
      { key: 'WORKSHOP', label: 'Maintenance', amount: get('WORKSHOP'), color: '#facc15' },
    ];
    const other = mix.filter((m) => !named.some((n) => n.key === m.group)).reduce((s, m) => s + m.amount, 0);
    const all = [...named, { key: 'OTHER', label: 'Other costs', amount: other, color: '#f472b6' }];
    const total = all.reduce((s, x) => s + x.amount, 0);
    return { rows: all.map((x) => ({ ...x, pct: total ? (x.amount / total) * 100 : 0 })), total };
  }, [data]);

  const pickPreset = (preset) => preset && setPeriod((x) => ({ ...x, preset, from: PRESETS[preset].from(), to: PRESETS[preset].to() }));
  const filterDefs = [
    ['vehicleId', 'Truck', 'All trucks', options.data?.vehicles],
    ['routeId', 'Route', 'All routes', options.data?.routes],
    ['clientId', 'Customer', 'All customers', options.data?.clients],
    ['driverId', 'Driver', 'All drivers', options.data?.drivers],
    ['status', 'Trip status', 'All status', TRIP_STATUS_OPTIONS.map((o) => ({ id: o.value, label: o.label }))],
  ];
  const mainFilters = filterDefs.filter(([key]) => ['vehicleId', 'routeId', 'clientId'].includes(key));
  const moreFilters = filterDefs.filter(([key]) => ['driverId', 'status'].includes(key));
  const moreActive = moreFilters.filter(([key]) => filters[key]).length;
  const alerts = data?.alerts || [];

  return (
    <Deck label="Financial overview" loading={loading && !data}>
      {/* Header: title and the three shortcuts */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><BarChartIcon sx={{ fontSize: 24 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: { xs: 19, sm: 22 }, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>Financial Overview</Typography>
            <Typography variant="body2" color="text.secondary">Revenue, costs, profitability and key financial metrics across your fleet.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ rowGap: 1 }}>
          <Button variant="contained" disableElevation startIcon={<InsightsIcon />} onClick={() => navigate('/finance/overview')} sx={shortcutSx}>Business Overview</Button>
          <Button variant="outlined" startIcon={<StatementIcon />} onClick={() => navigate('/finance/statements')} sx={{ ...shortcutSx, bgcolor: 'background.paper' }}>Statements</Button>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={(e) => setExportEl(e.currentTarget)} sx={{ ...shortcutSx, bgcolor: 'background.paper' }}>Export Report</Button>
        </Stack>
      </Stack>

      {/* One filter bar: period, currency, truck, route, customer, more */}
      <Card sx={{ ...cardSx, p: 1.5, mb: 2.5, display: 'grid', gap: 1.25, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'minmax(0, 1.35fr) minmax(0, 0.8fr) repeat(3, minmax(0, 1fr)) auto' } }}>
        <TextField
          size="small" label="Period" value={`${shortDate(period.from)} – ${shortDate(period.to)}`} onClick={(e) => setRangeEl(e.currentTarget)}
          InputLabelProps={{ shrink: true }}
          InputProps={{ readOnly: true, startAdornment: <CalendarIcon fontSize="small" sx={{ mr: 1, color: 'text.secondary' }} />, endAdornment: <ExpandIcon fontSize="small" sx={{ color: 'text.secondary' }} />, sx: { cursor: 'pointer', '& input': { cursor: 'pointer', fontWeight: 700 } } }}
        />
        <ViewCurrencySelect
          emptyLabel={data?.currency && !period.currency ? data.currency : 'Company currency'} label="Currency" value={period.currency} fullWidth
          onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}
        />
        {mainFilters.map(([key, label, all, items]) => (
          <FilterSelect key={key} label={label} allLabel={all} value={filters[key]} items={items} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} />
        ))}
        <Button
          variant="outlined" startIcon={<FilterIcon />} onClick={(e) => setMoreEl(e.currentTarget)}
          sx={{ ...shortcutSx, height: 40, bgcolor: 'background.paper' }}
        >
          More Filters{moreActive ? ` (${moreActive})` : ''}
        </Button>
      </Card>
      <Popover open={!!rangeEl} anchorEl={rangeEl} onClose={() => setRangeEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}>
        <Stack spacing={1.5} sx={{ p: 2, width: 300 }}>
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.75} sx={{ rowGap: 0.75 }}>
            {Object.entries(PRESETS).map(([key, pr]) => (
              <Chip
                key={key} label={pr.label} clickable onClick={() => { pickPreset(key); setRangeEl(null); }}
                sx={{ borderRadius: '8px', fontWeight: 700, ...(period.preset === key ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }) }}
              />
            ))}
          </Stack>
          <TextField size="small" type="date" label="From" value={period.from} onChange={(e) => setPeriod((x) => ({ ...x, preset: null, from: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={period.to} onChange={(e) => setPeriod((x) => ({ ...x, preset: null, to: e.target.value }))} InputLabelProps={{ shrink: true }} />
          <Button variant="contained" onClick={() => setRangeEl(null)}>Apply</Button>
        </Stack>
      </Popover>
      <Popover open={!!moreEl} anchorEl={moreEl} onClose={() => setMoreEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Stack spacing={1.5} sx={{ p: 2, width: 300 }}>
          {moreFilters.map(([key, label, all, items]) => (
            <FilterSelect key={key} label={label} allLabel={all} value={filters[key]} items={items} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} />
          ))}
          <Button onClick={() => { setFilters((f) => ({ ...f, driverId: '', status: '' })); setMoreEl(null); }} disabled={!moreActive}>Clear these</Button>
        </Stack>
      </Popover>
      <Menu anchorEl={exportEl} open={!!exportEl} onClose={() => setExportEl(null)}>
        {EXPORTS.map(([kind, label]) => <MenuItem key={kind} onClick={() => { setExportEl(null); downloadExport(kind, { ...params, ...filterParams }, toast); }}>{label} (Excel)</MenuItem>)}
      </Menu>

      <FxNotice currency={data?.currency} />
      {data?.unbilled?.trucks > 0 && <UnbilledTrucks unbilled={data.unbilled} onBill={() => navigate('/finance/receivables?tab=ready')} />}
      {summary.error && !data && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => summary.refresh()}>Retry</Button>}>
          {summary.error}
        </Alert>
      )}
      {data && Object.keys(data.unconverted || {}).length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Some amounts have no exchange rate to {c} and are left out: {Object.entries(data.unconverted).map(([cc, v]) => `${cc} ${fmt(v)}`).join(', ')}.
        </Alert>
      )}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: RevenueIcon, color: palette.revenue, to: '/finance/receivables', label: `Revenue (${c})`, value: fmt(k.revenue), foot: detailReady && <Delta value={pctChange(k.revenue, p.revenue)} suffix="vs last period" /> },
          { icon: CostIcon, color: palette.cost, to: '/finance/trips', label: `Total Costs (${c})`, value: fmt(k.operatingCost), foot: detailReady && <Delta value={pctChange(k.operatingCost, p.operatingCost)} goodWhenUp={false} /> },
          { icon: ProfitIcon, color: palette.profit, to: '/finance/statements', label: 'Gross Profit', value: fmt(k.contribution), foot: detailReady && <Delta value={pctChange(k.contribution, p.contribution)} />, tooltip: 'Revenue less operating costs (fuel, driver, tolls, maintenance and other trip costs). Overheads, depreciation, finance costs and tax are not included.' },
          { icon: MarginIcon, color: palette.margin, to: '/finance/trucks', label: 'Profit Margin', value: k.marginPct != null ? `${k.marginPct}%` : '—', foot: detailReady && <Delta value={k.marginPct != null && p.marginPct != null ? k.marginPct - p.marginPct : null} unit="pp" /> },
          { icon: TripIcon, color: palette.trips, to: '/finance/trips', label: 'Active Trips', value: fmt(k.activeTrips), foot: <Typography variant="caption" color="text.secondary">{fmt(k.completedTrips)} delivered</Typography> },
          {
            icon: KmIcon, color: palette.km, to: '/finance/route-costs', label: 'Cost per KM', value: fmt(k.costPerKm), prefix: c,
            tooltip: k.costDistanceKm ? `Trip costs over ${fmt(k.costDistanceKm)} km on ${fmt(k.costTrips)} trip(s): actual km when recorded, otherwise the planned or route distance` : undefined,
            foot: k.costPerKm != null
              ? (p.costPerKm != null ? <Delta value={pctChange(k.costPerKm, p.costPerKm)} goodWhenUp={false} /> : <Typography variant="caption" color="text.secondary">over {fmt(k.costDistanceKm)} km</Typography>)
              : <Typography variant="caption" color="text.secondary">{k.costTrips ? 'no distance: set the route km' : 'no trip costs yet'}</Typography>,
          },
          { icon: FuelIcon, color: palette.fuel, to: '/fuel?tab=costs', label: 'Fuel Cost', value: fmt(k.fuelCost), prefix: c, foot: <Typography variant="caption" color="text.secondary">{k.fuelSharePct != null ? `${k.fuelSharePct}% of total cost` : '—'}</Typography> },
          {
            icon: RevKmIcon, color: palette.revKm, to: '/finance/routes', label: 'Revenue per KM', value: fmt(k.revenuePerKm), prefix: c,
            foot: k.revenuePerKm != null
              ? (detailReady && <Delta value={pctChange(k.revenuePerKm, p.revenuePerKm)} />)
              : <Typography variant="caption" color="text.secondary">{!k.completedTrips ? 'shows once a trip is offloaded' : !k.revenue ? 'delivered trips have no rate yet' : 'no distance on delivered trips'}</Typography>,
          },
        ].map(({ to, ...kpi }) => <Grid item xs={6} md={3} key={kpi.label}><KpiCard {...kpi} onClick={() => navigate(to)} /></Grid>)}
      </Grid>

      {/* Trend, breakdown and attention. Sized by the space the page has (the
          sidebar may be open), not the window: one column, then the trend over
          two, then three side by side. */}
      <Box sx={{ containerType: 'inline-size', containerName: 'finrow', mb: 2.5 }}>
      <Box sx={{
        display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)',
        gridAutoFlow: 'row dense',
        '@container finrow (min-width: 720px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '& > .fin-trend': { gridColumn: '1 / -1' } },
        // Trend beside Requires Attention, then the period totals beside the cost breakdown.
        '@container finrow (min-width: 960px)': {
          gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
          '& > .fin-trend': { gridColumn: 'span 8', order: 1 },
          '& > .fin-attention': { gridColumn: 'span 4', order: 2 },
          '& > .fin-totals': { gridColumn: 'span 5', order: 3 },
          '& > .fin-mix': { gridColumn: 'span 7', order: 4 },
        },
      }}
      >
        <Box className="fin-totals" sx={{ minWidth: 0 }}>
          <Panel icon={BarChartIcon} title="Revenue, Cost & Profit" subtitle="Current reporting period">
            <Box sx={{ height: 300 }}>
              <ResponsiveContainer>
                <BarChart data={totals} margin={{ left: 0, right: 8, top: 28 }} barCategoryGap="22%">
                  <defs>
                    {totals.map((t) => (
                      <linearGradient key={t.key} id={`fin-bar-${t.key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={t.color} stopOpacity={0.95} />
                        <stop offset="100%" stopColor={t.color} stopOpacity={0.55} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} formatter={(v) => money(v, c)} />
                  <Bar dataKey="value" name="Amount" radius={[8, 8, 0, 0]} maxBarSize={96}>
                    {totals.map((t) => <Cell key={t.key} fill={`url(#fin-bar-${t.key})`} />)}
                    <LabelList dataKey="value" position="top" formatter={(v) => `${c} ${fmt(v)}`} style={{ fontSize: 12, fontWeight: 800, fill: theme.palette.text.primary }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Box>
        <Box className="fin-trend" sx={{ minWidth: 0 }}>
          <Panel
            icon={StackIcon}
            title="Revenue, Cost & Profit Trend"
            action={(
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, px: 1.5, py: 0.5, borderRadius: '8px' }, '& .Mui-selected': { bgcolor: 'primary.main !important', color: 'primary.contrastText !important' } }}>
                <ToggleButton value="trend">Trend</ToggleButton>
                <ToggleButton value="bars">Bars</ToggleButton>
                <ToggleButton value="cumulative">Cumulative</ToggleButton>
              </ToggleButtonGroup>
            )}
          >
            <Box sx={{ height: 300 }}>
              <ResponsiveContainer>
                {mode === 'bars' ? (
                  <BarChart data={series} margin={{ left: 0, right: 8, top: 8 }} barGap={3} barCategoryGap={series.length > 20 ? '15%' : '28%'}>
                    <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                    <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} formatter={(v) => money(v, c)} labelFormatter={tickLabel} />
                    <Legend iconType="circle" />
                    <Bar dataKey="revenue" name="Revenue" fill={chartColors.revenue} radius={[4, 4, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="cost" name="Total Cost" fill={chartColors.cost} radius={[4, 4, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="profit" name="Gross Profit" fill={chartColors.profit} radius={[4, 4, 0, 0]} maxBarSize={22} />
                  </BarChart>
                ) : (
                <AreaChart data={series} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    {Object.entries(chartColors).map(([key, col]) => (
                      <linearGradient key={key} id={`fin-${key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={col} stopOpacity={0.28} />
                        <stop offset="100%" stopColor={col} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(v) => money(v, c)} labelFormatter={tickLabel} />
                  <Legend iconType="circle" />
                  <Area type="monotone" dataKey="revenue" name="Revenue" stroke={chartColors.revenue} strokeWidth={2.5} fill="url(#fin-revenue)" dot={series.length <= 31 ? { r: 3 } : false} />
                  <Area type="monotone" dataKey="cost" name="Total Cost" stroke={chartColors.cost} strokeWidth={2.5} fill="url(#fin-cost)" dot={series.length <= 31 ? { r: 3 } : false} />
                  <Area type="monotone" dataKey="profit" name="Gross Profit" stroke={chartColors.profit} strokeWidth={2.5} fill="url(#fin-profit)" dot={series.length <= 31 ? { r: 3 } : false} />
                </AreaChart>
                )}
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Box>
        <Box className="fin-mix" sx={{ minWidth: 0 }}>
          <Panel icon={StackIcon} title="Cost Breakdown">
            {breakdown.total > 0 ? (
              // Donut beside the legend when the card is wide, above it when narrow.
              <Box sx={{ containerType: 'inline-size', containerName: 'finpie' }}>
              <Box sx={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                '@container finpie (min-width: 500px)': { flexDirection: 'row', gap: 3 },
              }}
              >
                <Box sx={{ position: 'relative', width: 168, height: 168, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={breakdown.rows.filter((r) => r.amount > 0)} dataKey="amount" nameKey="label" innerRadius="64%" outerRadius="96%" paddingAngle={1.5} stroke="none" startAngle={90} endAngle={-270}>
                        {breakdown.rows.filter((r) => r.amount > 0).map((r) => <Cell key={r.key} fill={r.color} />)}
                      </Pie>
                      <Tooltip formatter={(v) => money(v, c)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography sx={{ fontSize: 22, fontWeight: 850, lineHeight: 1.1 }}>{compact(breakdown.total)}</Typography>
                    <Typography variant="caption" color="text.secondary">Total Cost</Typography>
                  </Stack>
                </Box>
                {/* One line per cost: name (shortened with … if it must), share, amount; a thin bar shows the share. */}
                <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0, width: '100%' }}>
                  {breakdown.rows.map((r) => (
                    <Box key={r.key} sx={{ minWidth: 0 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: r.color, flexShrink: 0 }} />
                        <Typography variant="body2" fontWeight={600} noWrap title={r.label} sx={{ flex: 1, minWidth: 0 }}>{r.label}</Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.pct.toFixed(1)}%</Typography>
                        <Typography variant="body2" fontWeight={800} sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', minWidth: 64, textAlign: 'right' }}>{c} {compact(r.amount)}</Typography>
                      </Box>
                      <Box sx={{ ml: '18px', mt: 0.5, height: 4, borderRadius: 2, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}>
                        <Box sx={{ width: `${Math.min(100, Math.max(0, r.pct))}%`, height: '100%', bgcolor: r.color, borderRadius: 2 }} />
                      </Box>
                    </Box>
                  ))}
                </Stack>
              </Box>
              </Box>
            ) : <Typography variant="body2" color="text.secondary">No costs recorded in this period.</Typography>}
          </Panel>
        </Box>
        <Box className="fin-attention" sx={{ minWidth: 0 }}>
          <RequiresAttention attention={data?.attention} currency={c} />
        </Box>
      </Box>
      </Box>

      {/* Trucks and routes */}
      {data && !detailReady && (details.error ? (
        <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => details.refresh()}>Retry</Button>}>
          Dashboard details could not be loaded. {details.error}
        </Alert>
      ) : (
        <Typography role="status" variant="body2" color="text.secondary">Loading dashboard details…</Typography>
      ))}
      {detailReady && <>
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={6}>
          <Panel icon={TrophyIcon} title="Most Profitable Trucks" action={<Button size="small" onClick={() => navigate('/finance/trucks')}>View All</Button>}>
            <MiniTable
              rows={data?.topTrucks || []}
              empty="No trips in this period."
              onRowClick={(r) => navigate(`/finance/trucks?vehicle=${r.vehicleId}`)}
              columns={[
                { key: 'registrationNumber', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.registrationNumber}</Typography> },
                { key: 'completedTrips', label: 'Trips', align: 'right' },
                { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
                { key: 'totalCost', label: `Cost (${c})`, align: 'right', render: (r) => fmt(r.totalCost) },
                { key: 'contribution', label: `Profit (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
                { key: 'marginPct', label: 'Margin', align: 'right', render: (r) => (r.marginPct == null ? '—' : `${r.marginPct}%`) },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={StackIcon} title="Highest Cost Trucks" action={<Button size="small" onClick={() => navigate('/finance/trucks')}>View All</Button>}>
            <MiniTable
              rows={data?.costliestTrucks || []}
              empty="No costs in this period."
              onRowClick={(r) => navigate(`/finance/trucks?vehicle=${r.vehicleId}`)}
              columns={[
                { key: 'registrationNumber', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.registrationNumber}</Typography> },
                { key: 'fuel', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.costs.FUEL) },
                { key: 'maintenance', label: `Maintenance (${c})`, align: 'right', render: (r) => fmt(r.costs.WORKSHOP) },
                { key: 'totalCost', label: `Total Cost (${c})`, align: 'right', render: (r) => <Pill value={r.totalCost} tone="error" /> },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={PinIcon} title="Most Profitable Routes" action={<Button size="small" onClick={() => navigate('/finance/routes')}>View All</Button>}>
            <MiniTable
              rows={data?.topRoutes || []}
              empty="No delivered trips in this period."
              onRowClick={() => navigate('/finance/routes')}
              columns={[
                { key: 'label', label: 'Route', render: (r) => <Typography fontWeight={700} fontSize="inherit">{r.label}</Typography> },
                { key: 'trips', label: 'Trips', align: 'right' },
                { key: 'revenue', label: `Revenue (${c})`, align: 'right', render: (r) => fmt(r.revenue) },
                { key: 'contribution', label: `Profit (${c})`, align: 'right', render: (r) => <Pill value={r.contribution} tone={r.contribution < 0 ? 'error' : 'success'} /> },
                { key: 'marginPct', label: 'Margin', align: 'right', render: (r) => (r.marginPct == null ? '—' : `${r.marginPct}%`) },
              ]}
            />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={WarnIcon} title="Highest-Cost Routes" action={<Button size="small" onClick={() => navigate('/finance/routes')}>View All</Button>}>
            <MiniTable
              rows={data?.costliestRoutes || []}
              empty="No delivered trips in this period."
              onRowClick={() => navigate('/finance/routes')}
              columns={[
                { key: 'label', label: 'Route', render: (r) => <Typography fontWeight={700} fontSize="inherit">{r.label}</Typography> },
                { key: 'fuelCost', label: `Fuel (${c})`, align: 'right', render: (r) => fmt(r.fuelCost) },
                { key: 'otherCost', label: `Other Costs (${c})`, align: 'right', render: (r) => fmt(r.otherCost) },
                { key: 'totalCost', label: `Total Cost (${c})`, align: 'right', render: (r) => <Pill value={r.totalCost} tone="error" /> },
              ]}
            />
          </Panel>
        </Grid>
      </Grid>

      {/* Latest money movements beside the alerts; each card only as tall as what it shows. */}
      <Grid container spacing={2} alignItems="flex-start">
        <Grid item xs={12} lg={8}>
          <RecentTransactions
            items={data?.recentTransactions || []}
            currency={c}
            cash={k.cash}
            accounts={data?.accounts?.length || 0}
          />
        </Grid>
        <Grid item xs={12} lg={4}>
          <Panel icon={WarnIcon} title={`Alerts (${alerts.length})`} action={alerts.length > 5 && <Button size="small" onClick={() => setAllAlerts((x) => !x)}>{allAlerts ? 'Show fewer' : 'View all'}</Button>}>
            {alerts.length ? (
              <Stack spacing={1} sx={{ maxHeight: 420, overflowY: 'auto', pr: 0.5 }}>
                {(allAlerts ? alerts : alerts.slice(0, 5)).map((a, i) => {
                  const go = a.tripId ? `/finance/trips?trip=${a.tripId}` : a.invoiceId ? '/finance/receivables' : a.billId ? '/finance/payables' : a.vehicleId ? `/finance/trucks?vehicle=${a.vehicleId}` : null;
                  return (
                    <ButtonBase key={`${a.type}-${i}`} disabled={!go} onClick={() => go && navigate(go)} sx={{ display: 'block', textAlign: 'left', borderRadius: '8px' }}>
                      <Alert severity={SEVERITY[a.severity]} sx={{ py: 0.25 }}>
                        <Typography variant="body2" fontWeight={700}>{a.title}</Typography>
                        <Typography variant="caption">{a.detail}</Typography>
                      </Alert>
                    </ButtonBase>
                  );
                })}
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No alerts. Budgets, receipts and payments are in order.</Typography>}
          </Panel>
        </Grid>
      </Grid>

      {/* Losses and recoveries */}
      {(data?.losses || data?.maintenance) && (
        <Grid container spacing={2} sx={{ mt: 0 }}>
          {data?.losses && <LossesPanels losses={data.losses} currency={c} navigate={navigate} />}
          <MaintenanceBudgetPanel m={data?.maintenance} navigate={navigate} />
        </Grid>
      )}
      </>}
    </Deck>
  );
}
