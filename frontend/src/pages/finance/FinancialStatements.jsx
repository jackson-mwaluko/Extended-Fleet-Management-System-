/*
 * Finance → Financial statements: the income statement (against the period
 * before, with the monthly trend), balance sheet (against the end of the
 * period before), cash flow (by operating, investing and financing activity,
 * with the monthly trend) and trial balance. All built from the same
 * double-entry journal as the accounting export, in the reporting currency,
 * and downloadable as PDF or Excel.
 */
import { Fragment, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, Collapse, Grid, IconButton, InputAdornment, ListItemIcon, ListItemText, Menu, MenuItem, Stack,
  TableCell, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import ExcelIcon from '@mui/icons-material/GridOnOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import PlIcon from '@mui/icons-material/ShowChartRounded';
import BsIcon from '@mui/icons-material/LayersOutlined';
import CfIcon from '@mui/icons-material/SwapHorizRounded';
import TbIcon from '@mui/icons-material/BalanceRounded';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/StackedLineChartRounded';
import ProfitIcon from '@mui/icons-material/InsightsRounded';
import TargetIcon from '@mui/icons-material/TrackChangesRounded';
import AssetIcon from '@mui/icons-material/AccountBalanceOutlined';
import LiabilityIcon from '@mui/icons-material/CreditCardOutlined';
import EquityIcon from '@mui/icons-material/PieChartOutline';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import BulbIcon from '@mui/icons-material/LightbulbOutlined';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ListIcon from '@mui/icons-material/FormatListBulletedRounded';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FormShimmer, KpiShimmer } from '../../components/common/Shimmer.jsx';
import { compact, fmtDate, usePeriod } from './_ui.jsx';
import {
  Delta, KpiCard, PageHeader, Panel, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, pctChange,
} from './modernUi.jsx';
import {
  FLOW_LINK, PeriodToolbar, UnconvertedNote, accountLink, amt, downloadReport,
} from './_books.jsx';
import {
  ChangePill, InsightList, LineLabel, Row, Section, StatementTable,
} from './statementUi.jsx';

export const STATEMENTS = [
  ['profit-and-loss', 'Profit & Loss', PlIcon],
  ['balance-sheet', 'Balance Sheet', BsIcon],
  ['cash-flow', 'Cash Flow', CfIcon],
  ['trial-balance', 'Trial Balance', TbIcon],
];
const AS_AT = new Set(['balance-sheet', 'trial-balance']);
const C = { green: '#16a34a', red: '#e11d48', violet: '#7c3aed', blue: '#2563eb', amber: '#d97706' };
const ACTIVITY = { OPERATING: ['Operating activities', C.green], INVESTING: ['Investing activities', C.violet], FINANCING: ['Financing activities', C.blue] };

const monthLabel = (m) => (m ? new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '');
const money = (v, c) => `${c ? `${c} ` : ''}${amt(v)}`;

/* ── Shared pieces ─────────────────────────────────────────────────────── */

const foot = (text) => <Typography variant="caption" color="text.secondary">{text}</Typography>;
const fourKpis = (items) => (
  <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
    {items.map((k) => <Grid item xs={6} md={3} key={k.label}><KpiCard {...k} /></Grid>)}
  </Grid>
);

/* ── Profit & Loss ─────────────────────────────────────────────────────── */

function ProfitAndLoss({ d, c }) {
  const theme = useTheme();
  const prev = d.previous || {};
  const pt = prev.totals || {};
  const before = (key, label) => (prev[key] || []).find((x) => x.label === label)?.amount ?? 0;
  const share = (n) => (d.totals.revenue ? Math.round((n / d.totals.revenue) * 1000) / 10 : null);
  const pctText = (n) => (n == null ? '' : `${n}%`);
  const costs = d.totals.direct + d.totals.overheads;
  const prevCosts = (pt.direct || 0) + (pt.overheads || 0);
  const cells = (cur, was, isCost = false, p = share(cur)) => [
    amt(cur),
    <Typography key="p" variant="caption" color="text.secondary">{pctText(p)}</Typography>,
    <Typography key="w" fontSize="inherit" color="text.secondary">{amt(was)}</Typography>,
    <ChangePill key="c" value={pctChange(cur, was)} costs={isCost} />,
  ];
  const block = (title, key, isCost) => (
    <>
      <Section>{title}</Section>
      {d[key].map((r) => <Row key={r.label} label={r.label} cells={cells(r.amount, before(key, r.label), isCost)} to={key === 'revenue' ? '/finance/ledgers/customers' : undefined} />)}
      {!d[key].length && <Row label="None" cells={cells(0, 0, isCost, null)} />}
    </>
  );
  const trend = (d.trend || []).map((t) => ({ ...t, label: monthLabel(t.month) }));
  const revChange = pctChange(d.totals.revenue, pt.revenue);
  const costChange = pctChange(costs, prevCosts);
  const insights = [
    revChange != null && `Revenue ${revChange >= 0 ? 'increased' : 'fell'} by ${Math.abs(revChange).toFixed(1)}% (${money(Math.abs(d.totals.revenue - pt.revenue), c)}) against the period before.`,
    costChange != null && `Costs ${costChange >= 0 ? 'rose' : 'fell'} by ${Math.abs(costChange).toFixed(1)}% (${money(Math.abs(costs - prevCosts), c)}).`,
    d.direct[0] && `${d.direct[0].label} is the biggest direct cost: ${money(d.direct[0].amount, c)}${share(d.direct[0].amount) != null ? `, ${share(d.direct[0].amount)}% of revenue` : ''}.`,
    `${d.totals.netProfit >= 0 ? 'Profit' : 'Loss'} for the period ${money(Math.abs(d.totals.netProfit), c)}${d.margins.net != null ? `, a ${d.margins.net}% margin` : ''}.`,
  ].filter(Boolean);

  return (
    <>
      {fourKpis([
        { icon: RevenueIcon, color: C.green, label: 'Total Revenue', value: money(d.totals.revenue, c), foot: <Delta value={revChange} suffix="vs previous period" /> },
        { icon: CostIcon, color: C.red, label: 'Total Costs', value: money(costs, c), foot: <Delta value={costChange} goodWhenUp={false} suffix="vs previous period" /> },
        { icon: ProfitIcon, color: C.violet, label: 'Gross Profit', value: money(d.totals.grossProfit, c), foot: <Delta value={pctChange(d.totals.grossProfit, pt.grossProfit)} suffix="vs previous period" /> },
        { icon: TargetIcon, color: C.blue, label: 'Net Profit', value: money(d.totals.netProfit, c), foot: foot(d.margins.net != null ? `${d.margins.net}% net margin` : 'no revenue yet') },
      ])}
      <Grid container spacing={2}>
        <Grid item xs={12} lg={7}>
          <Panel icon={ReportIcon} title="Income Statement">
            <StatementTable columns={['Description', `This period (${c})`, '% of revenue', 'Period before', 'Change']}>
              {block('Revenue', 'revenue')}
              <Row kind="total" label="Total revenue" cells={cells(d.totals.revenue, pt.revenue, false, d.totals.revenue ? 100 : null)} />
              {block('Direct trip costs', 'direct', true)}
              <Row kind="total" label="Total direct costs" cells={cells(d.totals.direct, pt.direct, true)} />
              <Row kind="result" label="Gross profit" cells={cells(d.totals.grossProfit, pt.grossProfit, false, d.margins.gross)} />
              {block('Operating expenses (overheads)', 'overheads', true)}
              <Row kind="total" label="Total operating expenses" cells={cells(d.totals.overheads, pt.overheads, true)} />
              {d.otherIncome.length > 0 && block('Other income', 'otherIncome')}
              <Row kind="result" label="Net profit" cells={cells(d.totals.netProfit, pt.netProfit, false, d.margins.net)} />
            </StatementTable>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Stack spacing={2}>
            <Panel icon={PlIcon} title="Revenue vs Expenses" hint="by month">
              {trend.length ? (
                <Box sx={{ height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={trend} margin={{ top: 22, right: 8, left: 0 }} barGap={4}>
                      <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                      <XAxis dataKey="label" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                      <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={52} tickLine={false} axisLine={false} />
                      <ChartTooltip formatter={(v) => money(v, c)} cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} />
                      <Legend iconType="circle" />
                      <Bar dataKey="revenue" name="Revenue" fill={C.green} radius={[6, 6, 0, 0]} maxBarSize={48}>
                        {trend.length <= 6 && <LabelList dataKey="revenue" position="top" formatter={compact} style={{ fontSize: 11, fontWeight: 800 }} />}
                      </Bar>
                      <Bar dataKey="costs" name="Expenses" fill={C.violet} radius={[6, 6, 0, 0]} maxBarSize={48}>
                        {trend.length <= 6 && <LabelList dataKey="costs" position="top" formatter={compact} style={{ fontSize: 11, fontWeight: 800 }} />}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              ) : <Typography variant="body2" color="text.secondary">No months in this period.</Typography>}
            </Panel>
            <Panel icon={BulbIcon} title="Key Insights">
              <InsightList items={insights} />
            </Panel>
          </Stack>
        </Grid>
      </Grid>
    </>
  );
}

/* ── Balance sheet ─────────────────────────────────────────────────────── */

function SidePanel({ icon, title, total, c, children }) {
  return (
    <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1 }}>
        <Box sx={{ color: 'primary.main', display: 'grid' }}>{icon}</Box>
        <Typography fontWeight={850} sx={{ flex: 1, fontSize: 17 }}>{title}</Typography>
        <Typography fontWeight={900} sx={{ fontSize: 17, fontVariantNumeric: 'tabular-nums' }}>{money(total, c)}</Typography>
      </Stack>
      <StatementTable>{children}</StatementTable>
    </Card>
  );
}

function BalanceSheet({ d, c }) {
  const p = d.previous || {};
  const groups = (s) => s.groups.map((g) => (
    <Fragment key={g.group}>
      <Row kind="total" label={g.group} cells={[amt(g.total)]} />
      {g.items.map((i) => <Row key={i.key} label={i.label} cells={[amt(i.amount)]} to={accountLink(i.key)} />)}
    </Fragment>
  ));
  const parts = [{ name: 'Liabilities', value: Math.max(0, d.liabilities.total), color: alpha(C.violet, 0.45) }, { name: 'Equity', value: Math.max(0, d.equity.total), color: C.violet }];
  const partsTotal = parts.reduce((s, x) => s + x.value, 0) || 1;
  const biggest = Math.max(Math.abs(d.assets.total), Math.abs(d.liabilities.total), 1);
  return (
    <>
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Grid container spacing={1.5} sx={{ height: '100%' }}>
            {[
              { icon: AssetIcon, color: C.green, label: 'Total Assets', value: money(d.assets.total, c), foot: <Delta value={pctChange(d.assets.total, p.assets)} suffix="vs end of period before" /> },
              { icon: LiabilityIcon, color: C.red, label: 'Total Liabilities', value: money(d.liabilities.total, c), foot: <Delta value={pctChange(d.liabilities.total, p.liabilities)} goodWhenUp={false} suffix="vs end of period before" /> },
              { icon: EquityIcon, color: C.violet, label: "Owners' Equity", value: money(d.equity.total, c), foot: <Delta value={pctChange(d.equity.total, p.equity)} suffix="vs end of period before" /> },
            ].map((k) => <Grid item xs={12} sm={4} key={k.label}><KpiCard {...k} /></Grid>)}
          </Grid>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Card sx={{ ...cardSx, p: 2, height: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Box sx={{ position: 'relative', width: 132, height: 132, flexShrink: 0 }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={parts} dataKey="value" innerRadius="68%" outerRadius="98%" stroke="none" startAngle={90} endAngle={-270}>{parts.map((x) => <Cell key={x.name} fill={x.color} />)}</Pie>
                  <ChartTooltip formatter={(v) => money(v, c)} />
                </PieChart>
              </ResponsiveContainer>
              <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                <Typography fontWeight={900} sx={{ fontSize: 17, lineHeight: 1.1 }}>{compact(d.assets.total)}</Typography>
                <Typography variant="caption" color="text.secondary">Total assets</Typography>
              </Stack>
            </Box>
            <Stack spacing={1.25} sx={{ flex: 1, minWidth: 180 }}>
              {parts.map((x) => (
                <Stack key={x.name} direction="row" alignItems="center" spacing={1}>
                  <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: x.color }} />
                  <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{x.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{`${Math.round((x.value / partsTotal) * 1000) / 10}%`}</Typography>
                  <Typography variant="body2" fontWeight={800}>{compact(x.value)}</Typography>
                </Stack>
              ))}
              {[['Assets', d.assets.total, C.violet], ['Liabilities', d.liabilities.total, alpha(C.violet, 0.45)]].map(([k, v, col]) => (
                <Box key={k}>
                  <Typography variant="caption" color="text.secondary">{k}</Typography>
                  <Box sx={{ height: 8, borderRadius: 4, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}><Box sx={{ width: `${(Math.abs(v) / biggest) * 100}%`, height: '100%', bgcolor: col, borderRadius: 4 }} /></Box>
                </Box>
              ))}
            </Stack>
          </Card>
        </Grid>
      </Grid>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} lg={6}>
          <SidePanel icon={<AssetIcon />} title="Assets" total={d.assets.total} c={c}>{groups(d.assets)}</SidePanel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <SidePanel icon={<LiabilityIcon />} title="Liabilities & Owners' Equity" total={d.liabilitiesAndEquity} c={c}>
            <Section span={2}>Liabilities</Section>
            {groups(d.liabilities)}
            <Row kind="result" label="Total liabilities" cells={[amt(d.liabilities.total)]} />
            <Section span={2}>Owners&apos; equity</Section>
            {groups(d.equity)}
            <Row kind="result" label="Total equity" cells={[amt(d.equity.total)]} />
          </SidePanel>
        </Grid>
      </Grid>
      <Card sx={{ ...cardSx, p: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {[['Total Assets', d.assets.total], ['=', null], ['Total Liabilities', d.liabilities.total], ['+', null], ["Owners' Equity", d.equity.total]].map(([k, v]) => (v == null
          ? <Typography key={k} sx={{ fontSize: 26, fontWeight: 300, color: 'text.secondary' }}>{k}</Typography>
          : (
            <Box key={k} sx={{ px: 2, py: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.06), minWidth: 160 }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{k}</Typography>
              <Typography fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(v, c)}</Typography>
            </Box>
          )))}
        <Box sx={{ flex: 1 }} />
        <Chip
          icon={d.balanced ? <CheckIcon /> : <WarnIcon />} color={d.balanced ? 'success' : 'warning'} variant="outlined"
          label={d.balanced ? 'Assets = liabilities + equity' : 'Does not balance'}
          sx={{ fontWeight: 800, height: 36, borderRadius: '10px', px: 0.5 }}
        />
      </Card>
    </>
  );
}

/* ── Cash flow ─────────────────────────────────────────────────────────── */

function CashFlow({ d, c }) {
  const theme = useTheme();
  const p = d.previous || {};
  const [open, setOpen] = useState({ OPERATING: true, INVESTING: true, FINANCING: true });
  const allOpen = Object.values(open).every(Boolean);
  const acts = d.activities || [];
  const trend = (d.trend || []).map((t) => ({ ...t, label: monthLabel(t.month) }));
  const donut = acts.filter((a) => a.totalIn > 0).map((a) => ({ name: ACTIVITY[a.key][0], value: a.totalIn, color: ACTIVITY[a.key][1] }));
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const lineList = (rows, sign) => rows.map((r) => (
    <Stack key={r.label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
      <Typography variant="body2"><LineLabel to={FLOW_LINK[r.label]}>{r.label}</LineLabel></Typography>
      <Typography variant="body2" fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{amt(sign * r.amount)}</Typography>
    </Stack>
  ));
  return (
    <>
      {fourKpis([
        { icon: WalletIcon, color: C.blue, label: 'Opening Cash Balance', value: money(d.opening, c), foot: foot(`at ${fmtDate(d.from)}`) },
        { icon: InIcon, color: C.green, label: 'Cash Inflows', value: money(d.totalIn, c), foot: <Delta value={pctChange(d.totalIn, p.totalIn)} suffix="vs previous period" /> },
        { icon: OutIcon, color: C.red, label: 'Cash Outflows', value: money(d.totalOut, c), foot: <Delta value={pctChange(d.totalOut, p.totalOut)} goodWhenUp={false} suffix="vs previous period" /> },
        { icon: FlagIcon, color: C.violet, label: 'Closing Cash Balance', value: money(d.closing, c), foot: <Delta value={pctChange(d.closing, p.closing)} suffix="vs previous period" /> },
      ])}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} lg={8}>
          <Panel icon={CfIcon} title="Cash Flow Trend" hint="by month">
            <Box sx={{ height: 280 }}>
              <ResponsiveContainer>
                <ComposedChart data={trend} margin={{ top: 8, right: 8, left: 0 }}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={56} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v) => money(v, c)} cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} />
                  <Legend iconType="circle" />
                  <Bar dataKey="in" name="Cash Inflows" fill={C.green} radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="out" name="Cash Outflows" fill="#fb7185" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Line type="monotone" dataKey="closing" name="Closing Cash Balance" stroke={C.violet} strokeWidth={2.5} dot={{ r: 3.5, fill: '#fff', strokeWidth: 2 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Panel icon={EquityIcon} title="Cash Flow Summary">
            {donut.length ? (
              <Stack direction={{ xs: 'column', sm: 'row', lg: 'column' }} spacing={2} alignItems="center">
                <Box sx={{ position: 'relative', width: 170, height: 170, flexShrink: 0 }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={donut} dataKey="value" innerRadius="70%" outerRadius="98%" stroke="none" paddingAngle={donut.length > 1 ? 2 : 0} startAngle={90} endAngle={-270}>{donut.map((x) => <Cell key={x.name} fill={x.color} />)}</Pie>
                      <ChartTooltip formatter={(v) => money(v, c)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <Stack sx={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography variant="caption" fontWeight={800} color="text.secondary">{c}</Typography>
                    <Typography fontWeight={900} sx={{ fontSize: 19, lineHeight: 1.1 }}>{compact(d.totalIn)}</Typography>
                    <Typography variant="caption" color="text.secondary">Total inflows</Typography>
                  </Stack>
                </Box>
                <Stack spacing={1} sx={{ width: '100%' }}>
                  {donut.map((x) => (
                    <Stack key={x.name} direction="row" spacing={1} alignItems="center">
                      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: x.color }} />
                      <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{x.name.replace(' activities', ' inflows')}</Typography>
                      <Typography variant="caption" color="text.secondary">{`${Math.round((x.value / d.totalIn) * 1000) / 10}%`}</Typography>
                      <Typography variant="body2" fontWeight={800}>{compact(x.value)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            ) : <Typography variant="body2" color="text.secondary">No money came in during this period.</Typography>}
          </Panel>
        </Grid>
      </Grid>
      <Panel
        icon={BsIcon} title="Cash Flow Statement"
        action={<Button size="small" onClick={() => setOpen({ OPERATING: !allOpen, INVESTING: !allOpen, FINANCING: !allOpen })} sx={{ textTransform: 'none', fontWeight: 700 }}>{allOpen ? 'Collapse all' : 'Expand all'}</Button>}
      >
        <Stack spacing={1.25}>
          <Stack direction="row" justifyContent="space-between" sx={{ px: 1.5 }}>
            <Typography fontWeight={800}>Cash and bank at the start</Typography>
            <Typography fontWeight={850} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(d.opening, c)}</Typography>
          </Stack>
          {acts.map((a) => {
            const [label, color] = ACTIVITY[a.key];
            const empty = !a.inflows.length && !a.outflows.length;
            return (
              <Box key={a.key}>
                <Stack
                  direction="row" alignItems="center" spacing={1} role="button" tabIndex={0} aria-expanded={open[a.key]}
                  onClick={() => toggle(a.key)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(a.key); } }}
                  sx={{ px: 1.5, py: 1, borderRadius: '10px', cursor: 'pointer', bgcolor: alpha(color, 0.08) }}
                >
                  <ExpandIcon sx={{ transition: 'transform .2s', transform: open[a.key] ? 'none' : 'rotate(-90deg)' }} />
                  <Typography fontWeight={850} sx={{ flex: 1 }}>{label}</Typography>
                  <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{`Net cash from ${label.toLowerCase()}`}</Typography>
                  <Typography fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums', color: a.net < 0 ? 'error.main' : 'success.dark', minWidth: 110, textAlign: 'right' }}>{amt(a.net)}</Typography>
                </Stack>
                <Collapse in={open[a.key]}>
                  {empty ? <Typography variant="body2" color="text.secondary" sx={{ px: 5, py: 1 }}>No movements.</Typography> : (
                    <Grid container columnSpacing={4} sx={{ px: { xs: 1.5, sm: 5 }, py: 1 }}>
                      <Grid item xs={12} md={6}>{lineList(a.inflows, 1)}</Grid>
                      <Grid item xs={12} md={6} sx={{ borderLeft: { md: '1px solid' }, borderColor: { md: 'divider' } }}>{lineList(a.outflows, -1)}</Grid>
                    </Grid>
                  )}
                </Collapse>
              </Box>
            );
          })}
          <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1.25, borderRadius: '10px', bgcolor: 'primary.main', color: 'primary.contrastText' }}>
            <Typography fontWeight={850}>Net change in cash</Typography>
            <Typography fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(d.net, c)}</Typography>
          </Stack>
          <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1.25, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
            <Typography fontWeight={850}>Cash and bank at the end</Typography>
            <Typography fontWeight={900} sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(d.closing, c)}</Typography>
          </Stack>
        </Stack>
      </Panel>
    </>
  );
}

/* ── Trial balance ─────────────────────────────────────────────────────── */

function TrialBalance({ d, c }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return d.rows.filter((r) => !needle || `${r.label} ${r.group} ${r.type}`.toLowerCase().includes(needle));
  }, [d.rows, q]);
  const diff = Math.round((d.debit - d.credit) * 100) / 100;
  const drcr = (v) => (
    <Box component="span" sx={{ ml: 1, px: 0.75, py: 0.15, borderRadius: '6px', fontSize: 11, fontWeight: 800, color: v >= 0 ? 'success.dark' : 'error.main', bgcolor: (t) => alpha(v >= 0 ? t.palette.success.main : t.palette.error.main, 0.12) }}>{v >= 0 ? 'Dr' : 'Cr'}</Box>
  );
  return (
    <>
      {fourKpis([
        { icon: TbIcon, color: C.violet, label: 'Total Debits', value: money(d.debit, c), foot: foot(`${d.rows.filter((r) => r.debit).length} accounts`) },
        { icon: TbIcon, color: C.blue, label: 'Total Credits', value: money(d.credit, c), foot: foot(`${d.rows.filter((r) => r.credit).length} accounts`) },
        { icon: BsIcon, color: diff ? C.red : C.green, label: 'Difference', value: money(diff, c), foot: foot(diff ? 'debits and credits differ' : 'debits equal credits') },
        { icon: d.balanced ? CheckIcon : WarnIcon, color: d.balanced ? C.green : C.amber, label: 'Trial Balance Status', value: d.balanced ? 'Balanced' : 'Out of balance', foot: foot(d.balanced ? 'Debits = credits' : 'check the journal') },
      ])}
      <Panel
        icon={ListIcon} title="Trial Balance Details"
        action={(
          <TextField
            size="small" placeholder="Search account or group" value={q} onChange={(e) => setQ(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            inputProps={{ 'aria-label': 'Search accounts' }}
            sx={{ minWidth: { xs: '100%', sm: 260 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
          />
        )}
      >
        <StatementTable columns={['#', 'Account', `Debit (${c})`, `Credit (${c})`, `Balance (${c})`]}>
          {rows.map((r, i) => {
            const bal = (r.debit || 0) - (r.credit || 0);
            return (
              <TableRow key={r.key} hover>
                <TableCell sx={{ color: 'text.secondary', width: 40 }}>{i + 1}</TableCell>
                <TableCell>
                  <Typography fontSize="inherit" fontWeight={650}><LineLabel to={accountLink(r.key)}>{r.label}</LineLabel></Typography>
                  <Typography variant="caption" color="text.secondary">{`${r.group} · ${r.type.toLowerCase()}`}</Typography>
                </TableCell>
                <TableCell align="right">{r.debit ? amt(r.debit) : '—'}</TableCell>
                <TableCell align="right">{r.credit ? amt(r.credit) : '—'}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{amt(bal)}{drcr(bal)}</TableCell>
              </TableRow>
            );
          })}
          {!rows.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No accounts match.</Typography></TableCell></TableRow>}
          <Row kind="result" label="Total" indent={2} cells={['', money(d.debit, c), money(d.credit, c), <Box key="d" component="span" sx={{ color: diff ? 'error.main' : 'success.dark' }}>{money(diff, c)}</Box>]} />
        </StatementTable>
      </Panel>
    </>
  );
}

const BODY = { 'profit-and-loss': ProfitAndLoss, 'balance-sheet': BalanceSheet, 'cash-flow': CashFlow, 'trial-balance': TrialBalance };

export default function FinancialStatements() {
  const { toast } = useToast();
  const [search, setSearch] = useSearchParams();
  const kind = STATEMENTS.some(([k]) => k === search.get('kind')) ? search.get('kind') : 'profit-and-loss';
  const setKind = (k) => { const n = new URLSearchParams(search); n.set('kind', k); setSearch(n, { replace: true }); };
  const { period, setPeriod, params } = usePeriod('year', search);
  const asAt = AS_AT.has(kind);
  const gl = search.get('source') === 'gl';
  const statementParams = {
    ...params,
    ...(asAt && params.to && params.from > params.to ? { from: `${params.to.slice(0, 4)}-01-01` } : {}),
    ...(gl ? { source: 'gl' } : {}),
  };
  const res = useApiData(`/finance/statements/${kind}`, { params: statementParams });
  const d = res.data;
  const [exportEl, setExportEl] = useState(null);
  const [busy, setBusy] = useState(false);
  const Body = BODY[kind];
  const title = STATEMENTS.find(([k]) => k === kind)[1];
  const download = async (format) => {
    setExportEl(null);
    setBusy(true);
    await downloadReport(`/finance/statements/${kind}`, statementParams, `${kind}${gl ? '-posted-gl' : ''}-${period.to}.${format}`, toast, format);
    setBusy(false);
  };

  return (
    <Deck label="Financial statements">
      <PageHeader
        icon={ReportIcon}
        title="Financial Statements"
        subtitle="Income statement, balance sheet, cash flow and trial balance."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => res.refresh()} disabled={res.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Tooltip title="Download a print-ready PDF"><span><Button variant="outlined" startIcon={<PrintIcon />} onClick={() => download('pdf')} disabled={busy} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Print</Button></span></Tooltip>
            <Button variant="contained" startIcon={<DownloadIcon />} endIcon={<ExpandIcon />} onClick={(e) => setExportEl(e.currentTarget)} disabled={busy} sx={actionButtonSx}>Export</Button>
            <Menu anchorEl={exportEl} open={!!exportEl} onClose={() => setExportEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
              <MenuItem onClick={() => download('pdf')}><ListItemIcon><PdfIcon fontSize="small" color="error" /></ListItemIcon><ListItemText primary="PDF report" secondary={`${title}, ready to print or send`} /></MenuItem>
              <MenuItem onClick={() => download('xlsx')}><ListItemIcon><ExcelIcon fontSize="small" color="success" /></ListItemIcon><ListItemText primary="Excel workbook" secondary="the lines, to work with" /></MenuItem>
            </Menu>
          </>
        )}
      />
      <SegmentTabs tabs={STATEMENTS} value={kind} onChange={setKind} />
      <PeriodToolbar period={period} setPeriod={setPeriod} currency currencyLabel={d?.currency || 'Company'} asAt={asAt}>
        <TextField select size="small" label="Data source" value={gl ? 'gl' : 'documents'} sx={{ minWidth: 170 }} onChange={(event) => {
          const next = new URLSearchParams(search);
          if (event.target.value === 'gl') next.set('source', 'gl');
          else next.delete('source');
          setSearch(next, { replace: true });
        }}>
          <MenuItem value="documents">Source documents</MenuItem>
          <MenuItem value="gl">Posted G/L entries</MenuItem>
        </TextField>
        <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
          {asAt ? `As at ${fmtDate(period.to)}` : `${fmtDate(period.from)} – ${fmtDate(period.to)}`}{d?.currency ? ` · ${d.currency}` : ''}
        </Typography>
      </PeriodToolbar>
      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
      {gl && d?.documentCount === 0 && <Alert severity="info" sx={{ mb: 2 }}>There are no G/L entries posted by the selected end date. Register postings appear here after Finance posts them.</Alert>}
      <UnconvertedNote unconverted={d?.unconverted} skipped={d?.skippedDocuments} />

      {res.loading && !d ? (
        <><Box sx={{ mb: 2.5 }}><KpiShimmer n={4} /></Box><FormShimmer cards={1} fields={9} /></>
      ) : d && d.kind === kind && <Body d={d} c={d.currency || ''} />}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
        {gl ? 'Balances are drawn from posted G/L registers.' : 'Balances are drawn from Finance source documents.'} Amounts in other currencies use the Finance exchange rate for each entry date.
      </Typography>
    </Deck>
  );
}
