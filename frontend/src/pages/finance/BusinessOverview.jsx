/*
 * Finance → Business overview: the whole company at a glance from the books.
 * Profit after every cost (trip costs, overheads and payroll), cash, what
 * customers owe and what is owed to suppliers, how fast money comes in and
 * goes out, how long the cash lasts, the last twelve months, where the money
 * goes and the biggest customers and suppliers.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Grid, IconButton, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import OverviewIcon from '@mui/icons-material/InsightsOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import ProfitIcon from '@mui/icons-material/TrackChangesRounded';
import CashIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import CapitalIcon from '@mui/icons-material/BalanceOutlined';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import RunwayIcon from '@mui/icons-material/FlightTakeoffOutlined';
import GrossIcon from '@mui/icons-material/StackedLineChartRounded';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import HealthIcon from '@mui/icons-material/MonitorHeartOutlined';
import BulbIcon from '@mui/icons-material/LightbulbOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import QuoteIcon from '@mui/icons-material/RequestQuoteOutlined';
import {
  Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { OverviewShimmer } from '../../components/common/Shimmer.jsx';
import { compact, fmt, usePeriod } from './_ui.jsx';
import {
  Delta, KpiCard, ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx, iconButtonSx, monthLabel, pctChange,
} from './modernUi.jsx';
import { PeriodToolbar, UnconvertedNote, amt, downloadReport, ledgerFor, whole } from './_books.jsx';
import {
  Initials, InsightList, StatusChip, colourFor,
} from './statementUi.jsx';

const C = { revenue: '#16a34a', costs: '#7c3aed', profit: '#2563eb', cash: '#0891b2', out: '#e11d48', amber: '#d97706' };
const MIX = ['#7c3aed', '#2563eb', '#0891b2', '#16a34a', '#d97706', '#e11d48', '#db2777', '#94a3b8'];
const money = (v, c) => `${c ? `${c} ` : ''}${compact(v)}`;
const foot = (text, color = 'text.secondary') => <Typography variant="caption" color={color} fontWeight={color === 'text.secondary' ? 500 : 800}>{text}</Typography>;

/** good / watch / risk for a figure. */
const judge = (v, good, bad, higherIsBetter = true) => {
  if (v == null) return 'none';
  if (higherIsBetter) return v >= good ? 'good' : v <= bad ? 'risk' : 'watch';
  return v <= good ? 'good' : v >= bad ? 'risk' : 'watch';
};
const TONE_COLOUR = { good: 'success.main', watch: 'warning.main', risk: 'error.main', none: 'text.secondary' };

/** A ranked list with initials and a share bar; each row opens its ledger. */
function Ranked({ rows, currency, empty, onPick }) {
  if (!rows.length) return <Typography variant="body2" color="text.secondary">{empty}</Typography>;
  const max = Math.max(...rows.map((r) => r.amount), 1);
  return (
    <Stack spacing={1.5}>
      {rows.map((r, i) => {
        const name = r.name || r.label;
        const color = colourFor(name);
        return (
          <Stack
            key={name} direction="row" spacing={1.25} alignItems="center"
            {...(onPick ? { role: 'link', tabIndex: 0, 'aria-label': `Open ${name}`, onClick: () => onPick(r), onKeyDown: (e) => { if (e.key === 'Enter') onPick(r); } } : {})}
            sx={onPick ? { cursor: 'pointer', borderRadius: '10px', p: 0.5, mx: -0.5, outline: 'none', '&:hover, &:focus-visible': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } } : undefined}
          >
            <Typography variant="caption" color="text.disabled" fontWeight={800} sx={{ width: 14 }}>{i + 1}</Typography>
            <Initials name={name} color={color} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="baseline">
                <Typography variant="body2" fontWeight={750} noWrap sx={{ flex: 1 }}>{name}</Typography>
                <Typography variant="body2" fontWeight={850} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(r.amount, currency)}</Typography>
                {r.share != null && <Typography variant="caption" color="text.secondary" sx={{ minWidth: 40, textAlign: 'right' }}>{r.share}%</Typography>}
              </Stack>
              <LinearProgress variant="determinate" value={(r.amount / max) * 100} sx={{ mt: 0.6, height: 6, borderRadius: 3, bgcolor: alpha(color, 0.12), '& .MuiLinearProgress-bar': { bgcolor: color, borderRadius: 3 } }} />
            </Box>
          </Stack>
        );
      })}
    </Stack>
  );
}

/** One health figure: icon tile, name, explanation, value and a status chip. */
function HealthRow({ icon: Icon, color, label, hint, value, status, onClick }) {
  return (
    <Stack
      direction="row" spacing={1.25} alignItems="center"
      {...(onClick ? { role: 'link', tabIndex: 0, 'aria-label': `Open ${label}`, onClick, onKeyDown: (e) => { if (e.key === 'Enter') onClick(); } } : {})}
      sx={{ p: 1.1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025), ...(onClick ? { cursor: 'pointer', outline: 'none', '&:hover, &:focus-visible': { bgcolor: (t) => alpha(t.palette.primary.main, 0.06) } } : {}) }}
    >
      <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13) }}><Icon sx={{ fontSize: 18 }} /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={800} noWrap>{label}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap display="block">{hint}</Typography>
      </Box>
      <Stack alignItems="flex-end" spacing={0.35}>
        <Typography fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: 15 }}>{value}</Typography>
        {status && <StatusChip status={status} />}
      </Stack>
    </Stack>
  );
}

/** Cost mix as a donut with a legend. */
function CostDonut({ rows, currency }) {
  const total = rows.reduce((t, r) => t + r.amount, 0);
  if (!total) return <Typography variant="body2" color="text.secondary">No costs in this period.</Typography>;
  const top = rows.slice(0, 7);
  const rest = rows.slice(7).reduce((t, r) => t + r.amount, 0);
  const data = [...top, ...(rest > 0 ? [{ label: 'Everything else', amount: rest }] : [])].map((r, i) => ({ ...r, color: MIX[i % MIX.length] }));
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems="center">
      <Box sx={{ width: 180, height: 180, flexShrink: 0, position: 'relative' }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="amount" nameKey="label" innerRadius={58} outerRadius={86} paddingAngle={data.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
              {data.map((r) => <Cell key={r.label} fill={r.color} />)}
            </Pie>
            <ChartTooltip formatter={(v) => `${currency} ${whole(v)}`} />
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 18 }}>{compact(total)}</Typography>
            <Typography variant="caption" color="text.secondary">total costs</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={0.9} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
        {data.map((r) => (
          <Stack key={r.label} direction="row" alignItems="center" spacing={1}>
            <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: r.color, flexShrink: 0 }} />
            <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0 }}>{r.label}</Typography>
            <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{compact(r.amount)}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ width: 36, textAlign: 'right' }}>{`${((r.amount / total) * 100).toFixed(0)}%`}</Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

/** Plain-language findings for the period; worrying ones are flagged. */
function insightsFor(d, c) {
  const t = d.totals || {};
  const p = d.previous?.totals || {};
  const out = [];
  const rev = pctChange(t.revenue, p.revenue);
  if (rev != null) out.push({ text: `Revenue ${rev >= 0 ? 'grew' : 'fell'} by ${Math.abs(rev).toFixed(1)}% against the period before, to ${money(t.revenue, c)}.`, warn: rev < 0 });
  if (d.margins?.net != null) out.push({ text: `${t.netProfit >= 0 ? 'Net profit' : 'The loss'} is ${money(Math.abs(t.netProfit), c)}: ${Math.abs(d.margins.net)}% of revenue after every cost.`, warn: t.netProfit < 0 });
  if (d.receivables > 0 && d.overdueAR > 0) {
    const share = Math.round((d.overdueAR / d.receivables) * 100);
    out.push({ text: `${share}% of what customers owe (${money(d.overdueAR, c)}) is past its due date.`, warn: share >= 30 });
  }
  const mixTotal = (d.costMix || []).reduce((s, r) => s + r.amount, 0);
  if (d.costMix?.[0] && mixTotal) out.push(`${d.costMix[0].label} is the biggest cost, ${Math.round((d.costMix[0].amount / mixTotal) * 100)}% of all costs.`);
  if (d.topCustomers?.[0]?.share != null) out.push({ text: `The biggest customer brings ${d.topCustomers[0].share}% of revenue.`, warn: d.topCustomers[0].share >= 50 });
  if (d.dso != null && d.dpo != null) out.push({ text: `Customers take about ${d.dso} days to pay; suppliers are paid in about ${d.dpo}.`, warn: d.dso > d.dpo + 30 });
  if (d.runwayMonths != null) out.push({ text: `At the current net outflow the cash lasts about ${fmt(d.runwayMonths, 1)} months.`, warn: d.runwayMonths < 3 });
  return out.slice(0, 6);
}

export default function BusinessOverview() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('year');
  const [chart, setChart] = useState('profit');
  const [printing, setPrinting] = useState(false);
  const res = useApiData('/finance/overview', { params });
  const d = res.data;
  const c = d?.currency || '';
  const t = d?.totals || {};
  const p = d?.previous?.totals || {};
  const pipeline = d?.quotationPipeline;
  const quotations = (status) => {
    const query = new URLSearchParams({ from: period.from, to: period.to, ...(status ? { status } : {}) });
    navigate(`/finance/customer-quotes?${query}`);
  };
  const print = async () => {
    setPrinting(true);
    try { await downloadReport('/finance/overview', params, `business-overview-${period.to}.pdf`, toast, 'pdf'); }
    finally { setPrinting(false); }
  };
  const grid = alpha(theme.palette.text.primary, 0.08);
  const insights = d ? insightsFor(d, c) : [];
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke={grid} />
      <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
      <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={52} tickLine={false} axisLine={false} />
      <ChartTooltip formatter={(v, n) => [`${c} ${whole(v)}`, n]} labelFormatter={monthLabel} cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} />
      <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
    </>
  );

  return (
    <Deck label="Business overview">
      <PageHeader
        icon={OverviewIcon}
        title="Business Overview"
        subtitle="The whole company from the books: profit after every cost, cash, working capital and the last twelve months."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={res.refresh} disabled={res.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<PrintIcon />} disabled={!d || printing || res.refreshing} onClick={print} sx={actionButtonSx}>Print Business Overview</Button>
            <Button variant="contained" startIcon={<ReportIcon />} onClick={() => navigate('/finance/statements')} sx={actionButtonSx}>Financial statements</Button>
          </>
        )}
      />
      <PeriodToolbar period={period} setPeriod={setPeriod} currency currencyLabel={c || 'Company'} />
      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
      <UnconvertedNote unconverted={d?.unconverted} skipped={d?.skippedDocuments} />
      {res.loading && !d ? <OverviewShimmer /> : d && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid item xs={6} lg={3}>
              <KpiCard icon={RevenueIcon} color={C.revenue} label="Revenue" onClick={() => navigate('/finance/statements?kind=profit-and-loss')} prefix={c} value={compact(t.revenue)} foot={<Delta value={pctChange(t.revenue, p.revenue)} suffix="vs period before" />} />
            </Grid>
            <Grid item xs={6} lg={3}>
              <KpiCard icon={ProfitIcon} color={C.profit} label="Net profit" onClick={() => navigate('/finance/statements?kind=profit-and-loss')} prefix={c} value={compact(t.netProfit)} tooltip="Revenue less trip costs, overheads and payroll for the period." foot={foot(d.margins?.net == null ? '—' : `${d.margins.net}% margin`, TONE_COLOUR[judge(d.margins?.net, 10, 0)])} />
            </Grid>
            <Grid item xs={6} lg={3}>
              <KpiCard icon={InIcon} color={C.cash} label="Customers owe" onClick={() => navigate('/finance/ledgers/customers')} prefix={c} value={compact(d.receivables)} foot={foot(`${compact(d.overdueAR || 0)} overdue`, d.overdueAR ? 'error.main' : 'text.secondary')} />
            </Grid>
            <Grid item xs={6} lg={3}>
              <KpiCard icon={OutIcon} color={C.out} label="We owe" onClick={() => navigate('/finance/ledgers/vendors')} prefix={c} value={compact(d.payables)} tooltip="Suppliers, fuel providers, driver claims, VAT and payroll still to pay." foot={foot(`${compact(d.overdueAP || 0)} of bills overdue`, d.overdueAP ? 'error.main' : 'text.secondary')} />
            </Grid>
          </Grid>

          {pipeline && <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={12} md={4}>
              <Stack spacing={1.5}>
                <KpiCard icon={RevenueIcon} color={C.revenue} label="Total invoiced" prefix={c} value={amt(d.totalInvoiced)} foot={foot('Includes tax and reflects cancellations')} />
                <KpiCard icon={QuoteIcon} color={C.profit} label="Open pipeline value" prefix={c} value={amt(pipeline.openValue)} onClick={() => quotations()} />
              </Stack>
            </Grid>
            <Grid item xs={12} md={8}>
              <Panel icon={QuoteIcon} title="Quotation pipeline" hint="Current status of quotations created in this period" action={<Button onClick={() => quotations()} sx={actionButtonSx}>Customer Quotations</Button>}>
                {pipeline.unconverted.length > 0 && <Alert severity="warning" sx={{ mb: 1.5 }}>Amounts in {pipeline.unconverted.join(', ')} need an exchange rate. All quotations are included in the counts.</Alert>}
                <ModernTable dense rowKey="status" rows={pipeline.stages} pageSizes={[10]} defaultPageSize={10} noun="stages" columns={[
                  { key: 'status', label: 'Status', render: (row) => <Button onClick={() => quotations(row.status)} sx={actionButtonSx}>{row.status[0] + row.status.slice(1).toLowerCase()}</Button> },
                  { key: 'count', label: 'Quotations', align: 'right' },
                  { key: 'amount', label: `Value (${c})`, align: 'right', render: (row) => amt(row.amount) },
                ]} />
              </Panel>
            </Grid>
          </Grid>}

          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={12} lg={8}>
              <Panel
                icon={TrendIcon}
                title={chart === 'profit' ? 'Revenue, costs & profit' : 'Cash in and out'}
                hint={`last 12 months${c ? ` · ${c}` : ''}`}
                action={<Box sx={{ '& > div': { mb: '0 !important' } }}><SegmentTabs value={chart} onChange={setChart} tabs={[['profit', 'Profit'], ['cash', 'Cash']]} /></Box>}
              >
                <Box sx={{ height: 320 }}>
                  <ResponsiveContainer>
                    {chart === 'profit' ? (
                      <ComposedChart data={d.trend} margin={{ left: 0, right: 8, top: 8 }} barGap={4}>
                        {axes}
                        <Bar dataKey="revenue" name="Revenue" fill={C.revenue} radius={[6, 6, 0, 0]} maxBarSize={22} />
                        <Bar dataKey="costs" name="Costs" fill={C.costs} radius={[6, 6, 0, 0]} maxBarSize={22} />
                        <Line dataKey="netProfit" name="Net profit" stroke={C.profit} strokeWidth={2.5} dot={{ r: 3 }} />
                      </ComposedChart>
                    ) : (
                      <ComposedChart data={d.trend} margin={{ left: 0, right: 8, top: 8 }} barGap={4}>
                        {axes}
                        <Bar dataKey="cashIn" name="Money in" fill={C.revenue} radius={[6, 6, 0, 0]} maxBarSize={22} />
                        <Bar dataKey="cashOut" name="Money out" fill={C.out} radius={[6, 6, 0, 0]} maxBarSize={22} />
                        <Line dataKey="cash" name="Cash balance" stroke={C.cash} strokeWidth={2.5} dot={{ r: 3 }} />
                      </ComposedChart>
                    )}
                  </ResponsiveContainer>
                </Box>
              </Panel>
            </Grid>
            <Grid item xs={12} lg={4}>
              <Panel icon={HealthIcon} title="Business health">
                <Stack spacing={1}>
                  <HealthRow icon={CashIcon} color={C.cash} label="Cash & bank" hint={`net ${d.cashFlow.net >= 0 ? '+' : ''}${compact(d.cashFlow.net)} this period`} value={money(d.cash, c)} status={d.cashFlow.net >= 0 ? 'good' : 'watch'} onClick={() => navigate('/finance/bank-reconciliation')} />
                  <HealthRow icon={CapitalIcon} color={C.profit} label="Working capital" hint={d.currentRatio == null ? 'no liabilities' : `current ratio ${d.currentRatio}`} value={money(d.workingCapital, c)} status={d.currentRatio == null ? 'good' : judge(d.currentRatio, 1.5, 1)} onClick={() => navigate('/finance/statements?kind=balance-sheet')} />
                  <HealthRow icon={GrossIcon} color={C.costs} label="Gross profit" hint={d.margins?.gross == null ? 'after trip costs' : `${d.margins.gross}% after trip costs`} value={money(t.grossProfit, c)} status={judge(d.margins?.gross, 25, 10)} />
                  <HealthRow icon={ClockIcon} color={C.cash} label="Days to get paid" hint="what customers owe ÷ revenue, 90 days" value={d.dso == null ? '—' : `${d.dso} days`} status={judge(d.dso, 45, 75, false)} />
                  <HealthRow icon={ClockIcon} color={C.out} label="Days to pay" hint="what we owe ÷ costs, 90 days" value={d.dpo == null ? '—' : `${d.dpo} days`} />
                  <HealthRow icon={RunwayIcon} color={C.amber} label="Cash runway" hint={d.burn > 0 ? `${c} ${compact(d.burn)} a month going out, net` : 'more coming in than going out'} value={d.runwayMonths == null ? 'Cash growing' : `${fmt(d.runwayMonths, 1)} months`} status={d.runwayMonths == null ? 'good' : judge(d.runwayMonths, 6, 3)} onClick={() => navigate('/finance/statements?kind=cash-flow')} />
                </Stack>
              </Panel>
            </Grid>
          </Grid>

          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={12} lg={6}>
              <Panel icon={PieIcon} title="Where the money goes" hint="this period">
                <CostDonut rows={d.costMix || []} currency={c} />
              </Panel>
            </Grid>
            <Grid item xs={12} lg={6}>
              <Panel icon={BulbIcon} title="Key insights">
                {insights.length ? <InsightList items={insights} /> : <Typography variant="body2" color="text.secondary">Nothing to point out for this period.</Typography>}
              </Panel>
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Panel icon={PeopleIcon} title="Biggest customers" hint="invoiced value this period" action={<Button size="small" onClick={() => navigate('/finance/ledgers/customers')} sx={{ textTransform: 'none', fontWeight: 800 }}>Customer ledger</Button>}>
                <Ranked rows={d.topInvoicedCustomers || d.topCustomers || []} onPick={(r) => navigate(ledgerFor('customers', r.name))} currency={c} empty="No invoices in this period." />
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel icon={StoreIcon} title="Biggest suppliers" hint="bills this period" action={<Button size="small" onClick={() => navigate('/finance/ledgers/vendors')} sx={{ textTransform: 'none', fontWeight: 800 }}>Vendor ledger</Button>}>
                <Ranked rows={d.topSuppliers || []} onPick={(r) => navigate(ledgerFor('vendors', r.name))} currency={c} empty="No supplier bills in this period." />
              </Panel>
            </Grid>
          </Grid>
        </>
      )}
    </Deck>
  );
}
