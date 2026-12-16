/*
 * Treasury dashboard: cash at bank and on hand, money in and out this month
 * (against the same days of last month), the month's cash flow, the bank
 * accounts, what is waiting for Treasury, what Treasury paid by department,
 * and recent movements and payments under way. One currency at a time.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Avatar, Box, Button, Card, Chip, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import InIcon from '@mui/icons-material/NorthEast';
import OutIcon from '@mui/icons-material/SouthEast';
import BalanceIcon from '@mui/icons-material/BalanceOutlined';
import TrendIcon from '@mui/icons-material/InsightsOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import DonutIcon from '@mui/icons-material/DonutLargeOutlined';
import ListIcon from '@mui/icons-material/FormatListBulleted';
import ReleaseIcon from '@mui/icons-material/HowToRegOutlined';
import QueueIcon from '@mui/icons-material/PlaylistAddCheckCircleOutlined';
import SwapIcon from '@mui/icons-material/SwapHorizOutlined';
import ReconcileIcon from '@mui/icons-material/SyncAltOutlined';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import ArrowIcon from '@mui/icons-material/ArrowForward';
import UpIcon from '@mui/icons-material/ArrowUpward';
import DownIcon from '@mui/icons-material/ArrowDownward';
import DoneIcon from '@mui/icons-material/CheckCircleOutline';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import { api } from '../../api/client.js';
import { DEPARTMENT_LABEL, FormDialog, TonePill as Pill, TreasuryHero, day, errorText, inkOf, money } from './_ui.jsx';
import { PaymentPreview } from './TreasuryPayments.jsx';

// Series colours (validated as a pair for colour blindness, light and dark).
const FLOW = { light: { in: '#00b894', out: '#6a4ce2' }, dark: { in: '#00a888', out: '#9887ef' } };
// Categorical slots, in fixed order; anything past the fifth folds into "Other".
const SLOTS = { light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'], dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'] };
const OTHER = { light: '#b5b5b5', dark: '#6b6b6b' };

const compact = (n) => {
  const a = Math.abs(Number(n || 0));
  const f = (v, s) => `${(Number(n) < 0 ? '-' : '')}${(Math.round(v * 10) / 10).toLocaleString()}${s}`;
  if (a >= 1e9) return f(a / 1e9, 'B');
  if (a >= 1e6) return f(a / 1e6, 'M');
  if (a >= 1e3) return f(a / 1e3, 'K');
  return String(Math.round(Number(n || 0)));
};
const shortDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: '2-digit' });
const initials = (s) => String(s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function Panel({ icon: Icon, title, action, onAction, children, sx }) {
  return (
    <Card variant="outlined" sx={{ borderRadius: '18px', p: 2.25, height: '100%', boxShadow: (t) => (t.palette.mode === 'dark' ? 'none' : '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.04)'), ...sx }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Icon sx={{ color: 'primary.main', fontSize: 22 }} />
        <Typography sx={{ fontWeight: 900, fontSize: 17, flex: 1 }}>{title}</Typography>
        {action && <Button size="small" endIcon={<ArrowIcon fontSize="small" />} onClick={onAction} sx={{ textTransform: 'none', fontWeight: 800 }}>{action}</Button>}
      </Stack>
      {children}
    </Card>
  );
}

/** A month-to-date figure with its change; `goodWhenUp` false makes a rise red (outflows). */
function StatCard({ icon: Icon, label, value, currency, change, tone, goodWhenUp = true }) {
  const theme = useTheme();
  const c = theme.palette[tone]?.main || tone;
  const up = change != null && change >= 0;
  const good = change == null ? null : up === goodWhenUp;
  return (
    <Box sx={{
      p: 2, borderRadius: '18px', height: '100%', border: 1, borderColor: alpha(c, 0.25),
      background: `linear-gradient(135deg, ${alpha(c, theme.palette.mode === 'dark' ? 0.16 : 0.08)} 0%, ${theme.palette.background.paper} 70%)`,
    }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.14), color: c, flexShrink: 0 }}><Icon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 800 }}>{label}</Typography>
          <Typography sx={{ fontWeight: 900, fontSize: { xs: 19, lg: 21 }, lineHeight: 1.3, whiteSpace: 'nowrap' }}>
            <Box component="span" sx={{ fontSize: '0.72em', mr: 0.5 }}>{currency}</Box>{Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}
          </Typography>
          {change != null && (
            <Chip
              size="small"
              icon={up ? <UpIcon sx={{ fontSize: '15px !important' }} /> : <DownIcon sx={{ fontSize: '15px !important' }} />}
              label={`${up ? '+' : ''}${change}%`}
              sx={{ mt: 0.75, height: 24, fontWeight: 800, bgcolor: alpha(good ? theme.palette.success.main : theme.palette.error.main, 0.12), color: inkOf(theme, good ? 'success' : 'error'), '& .MuiChip-icon': { color: 'inherit' } }}
            />
          )}
        </Box>
      </Stack>
    </Box>
  );
}

function FlowChart({ trend, currency }) {
  const theme = useTheme();
  const col = FLOW[theme.palette.mode === 'dark' ? 'dark' : 'light'];
  const ink = theme.palette.text.secondary;
  if (!trend?.length) return <Typography color="text.secondary" variant="body2">No movements this month yet.</Typography>;
  const every = Math.max(1, Math.ceil(trend.length / 10));
  return (
    <>
      <Box sx={{ height: 230 }} role="img" aria-label={`Money in and out this month, running totals: in ${money(trend.at(-1).inflows, currency)}, out ${money(trend.at(-1).outflows, currency)}`}>
        <ResponsiveContainer>
          <AreaChart data={trend} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="tdIn" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={col.in} stopOpacity={0.28} /><stop offset="100%" stopColor={col.in} stopOpacity={0.02} /></linearGradient>
              <linearGradient id="tdOut" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={col.out} stopOpacity={0.22} /><stop offset="100%" stopColor={col.out} stopOpacity={0.02} /></linearGradient>
            </defs>
            <CartesianGrid stroke={theme.palette.divider} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDay} interval={every - 1} tick={{ fill: ink, fontSize: 11.5 }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={compact} tick={{ fill: ink, fontSize: 11.5 }} axisLine={false} tickLine={false} width={48} />
            <ChartTooltip
              cursor={{ stroke: ink, strokeDasharray: '3 3' }}
              content={({ active, payload, label }) => (active && payload?.length ? (
                <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: 'background.paper', border: 1, borderColor: 'divider', boxShadow: 3 }}>
                  <Typography variant="caption" fontWeight={800}>{shortDay(label)} · so far this month</Typography>
                  {payload.map((x) => (
                    <Stack key={x.dataKey} direction="row" spacing={1} alignItems="center">
                      <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: x.dataKey === 'inflows' ? col.in : col.out }} />
                      <Typography variant="body2">{x.dataKey === 'inflows' ? 'In' : 'Out'}: <b>{money(x.value, currency)}</b></Typography>
                    </Stack>
                  ))}
                </Box>
              ) : null)}
            />
            <Area isAnimationActive={false} type="monotone" dataKey="inflows" stroke={col.in} strokeWidth={2} fill="url(#tdIn)" dot={{ r: 4, strokeWidth: 2, stroke: theme.palette.background.paper, fill: col.in }} activeDot={{ r: 5 }} />
            <Area isAnimationActive={false} type="monotone" dataKey="outflows" stroke={col.out} strokeWidth={2} fill="url(#tdOut)" dot={{ r: 4, strokeWidth: 2, stroke: theme.palette.background.paper, fill: col.out }} activeDot={{ r: 5 }} />
          </AreaChart>
        </ResponsiveContainer>
      </Box>
      <Stack direction="row" spacing={3} justifyContent="center" sx={{ mt: 1 }}>
        {[['Inflows', col.in, trend.at(-1).inflows], ['Outflows', col.out, trend.at(-1).outflows]].map(([l, c, v]) => (
          <Stack key={l} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: c }} />
            <Typography variant="body2" fontWeight={700}>{l}</Typography>
            <Typography variant="body2" color="text.secondary">{compact(v)}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  );
}

function Donut({ rows, currency }) {
  const theme = useTheme();
  const mode = theme.palette.mode === 'dark' ? 'dark' : 'light';
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const top = rows.slice(0, 5);
  const rest = rows.slice(5).reduce((s, r) => s + r.amount, 0);
  const data = [...top.map((r, i) => ({ name: DEPARTMENT_LABEL[r.department] || r.department, value: r.amount, color: SLOTS[mode][i] })), ...(rest > 0 ? [{ name: 'Other', value: rest, color: OTHER[mode] }] : [])];
  if (!total) return <Typography color="text.secondary" variant="body2">Treasury has not paid anything this month yet.</Typography>;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
      <Box sx={{ position: 'relative', width: 190, height: 190, flexShrink: 0 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="value" innerRadius={62} outerRadius={92} startAngle={90} endAngle={-270} stroke={theme.palette.background.paper} strokeWidth={2} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
            <ChartTooltip content={({ active, payload }) => (active && payload?.length ? (
              <Box sx={{ p: 1, borderRadius: 2, bgcolor: 'background.paper', border: 1, borderColor: 'divider', boxShadow: 3 }}>
                <Typography variant="body2"><b>{payload[0].name}</b>: {money(payload[0].value, currency)}</Typography>
              </Box>
            ) : null)} />
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 15, lineHeight: 1 }}>{currency}</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 26, lineHeight: 1.15 }}>{compact(total)}</Typography>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Paid</Typography>
          </Box>
        </Box>
      </Box>
      <Stack spacing={1.1} sx={{ flex: 1, width: '100%' }}>
        {data.map((d) => (
          <Stack key={d.name} direction="row" spacing={1} alignItems="center">
            <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: d.color, flexShrink: 0 }} />
            <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }} noWrap>{d.name}</Typography>
            <Chip size="small" label={`${Math.round((d.value / total) * 100)}%`} sx={{ fontWeight: 800, height: 22 }} />
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

const TYPE_STYLE = {
  PAYMENT: { label: 'Payment', icon: <UpIcon sx={{ fontSize: '14px !important' }} />, color: 'error' },
  RECEIPT: { label: 'Receipt', icon: <DownIcon sx={{ fontSize: '14px !important' }} />, color: 'success' },
  TRANSFER: { label: 'Transfer', icon: <SwapIcon sx={{ fontSize: '14px !important' }} />, color: 'info' },
};
const STATUS_STYLE = {
  COMPLETED: { label: 'Completed', icon: <DoneIcon sx={{ fontSize: '15px !important' }} />, color: 'success' },
  RECONCILED: { label: 'Reconciled', icon: <DoneIcon sx={{ fontSize: '15px !important' }} />, color: 'success' },
  RELEASED: { label: 'In progress', icon: <ClockIcon sx={{ fontSize: '15px !important' }} />, color: 'info' },
  AT_BANK: { label: 'At the bank', icon: <ClockIcon sx={{ fontSize: '15px !important' }} />, color: 'info' },
};
export default function TreasuryDashboard() {
  const navigate = useNavigate();
  const theme = useTheme();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [currency, setCurrency] = useState(null);
  const [paymentId, setPaymentId] = useState(null);
  const [movement, setMovement] = useState(null);
  useEffect(() => {
    api.get('/treasury/dashboard', { _silent: true }).then((r) => setD(r.data.data)).catch((e) => setError(errorText(e, 'Could not load Treasury.')));
    api.get('/treasury/liquidity/alerts', { _silent: true }).then((r) => setAlerts((r.data.data || []).filter((a) => a.severity !== 'INFO'))).catch(() => null);
  }, []);
  // The currency with the most cash first.
  const currencies = useMemo(() => Object.entries(d?.cash || {}).sort((a, b) => b[1] - a[1]).map(([c]) => c), [d]);
  if (error) return <Alert severity="warning">{error}</Alert>;
  if (!d) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!d.enabled) return <Alert severity="info">Treasury is not switched on for your companies. While it is off, Finance pays as before. The Super Admin switches it on under Settings → Modules.</Alert>;

  const ccy = currency || currencies[0] || 'TZS';
  const o = d.overview?.byCurrency?.[ccy] || {};
  const accounts = d.accounts.filter((a) => a.currency === ccy).sort((a, b) => b.balance - a.balance);
  const pending = [
    { icon: ReleaseIcon, label: 'Payments to release', count: d.awaitingRelease.count, to: '/treasury/payments?status=PENDING_APPROVAL', tone: 'primary' },
    { icon: QueueIcon, label: 'Waiting to be paid', count: d.awaitingTreasury.count, to: '/treasury/queue', tone: 'warning' },
    { icon: SwapIcon, label: 'Transfers to release', count: d.overview?.pending?.transfersToRelease || 0, to: '/treasury/transfers', tone: 'info' },
    { icon: ReconcileIcon, label: 'Bank lines to reconcile', count: d.overview?.pending?.unreconciled || 0, to: '/finance/bank-reconciliation', tone: 'info' },
    { icon: WarningIcon, label: 'Liquidity alerts', count: alerts.length, to: '/treasury/liquidity?tab=alerts', tone: 'error' },
  ];
  const recent = (d.overview?.recent || []);

  return (
    <Stack spacing={2.25}>
      <TreasuryHero compact icon={WalletIcon} title="Treasury" subtitle="Manage cash, payments, bank accounts and liquidity." />

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={1} alignItems="center">
          {currencies.length > 1 && currencies.map((c) => (
            <Chip key={c} label={c} clickable color={c === ccy ? 'primary' : 'default'} variant={c === ccy ? 'filled' : 'outlined'} onClick={() => setCurrency(c)} sx={{ fontWeight: 800 }} />
          ))}
          <Typography variant="body2" color="text.secondary">Month to date, against the same days of last month.</Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => navigate('/treasury/payments')} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '12px' }}>Payments</Button>
          <Button variant="contained" disableElevation onClick={() => navigate('/treasury/queue')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Pay from the queue</Button>
        </Stack>
      </Stack>

      {!!alerts.length && (
        <Alert severity={alerts.some((a) => a.severity === 'CRITICAL') ? 'error' : 'warning'} sx={{ borderRadius: '14px' }} action={<Button color="inherit" size="small" onClick={() => navigate('/treasury/liquidity?tab=alerts')} sx={{ textTransform: 'none' }}>See all</Button>}>
          <b>{alerts.length} liquidity alert{alerts.length === 1 ? '' : 's'}:</b> {alerts.slice(0, 2).map((a) => a.title).join(' · ')}{alerts.length > 2 ? ' …' : ''}
        </Alert>
      )}

      <Grid container spacing={1.75}>
        <Grid item xs={12} sm={6} lg={2.4}><StatCard icon={WalletIcon} label="Cash at bank" value={o.cashAtBank} currency={ccy} change={o.cashAtBankChange} tone="primary" /></Grid>
        <Grid item xs={12} sm={6} lg={2.4}><StatCard icon={CashIcon} label="Cash on hand" value={o.cashOnHand} currency={ccy} change={o.cashOnHandChange} tone="info" /></Grid>
        <Grid item xs={12} sm={6} lg={2.4}><StatCard icon={InIcon} label="Total inflows (MTD)" value={o.inflows} currency={ccy} change={o.inflowsChange} tone="success" /></Grid>
        <Grid item xs={12} sm={6} lg={2.4}><StatCard icon={OutIcon} label="Total outflows (MTD)" value={o.outflows} currency={ccy} change={o.outflowsChange} tone="error" goodWhenUp={false} /></Grid>
        <Grid item xs={12} lg={2.4}><StatCard icon={BalanceIcon} label="Net cash flow (MTD)" value={o.net} currency={ccy} tone={(o.net || 0) < 0 ? 'error' : 'success'} /></Grid>
      </Grid>

      <Grid container spacing={1.75}>
        <Grid item xs={12} lg={5}>
          <Panel icon={TrendIcon} title="Cash flow trend">
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1, mb: 1 }}>Running totals this month · transfers between own accounts left out</Typography>
            <FlowChart trend={o.trend} currency={ccy} />
          </Panel>
        </Grid>
        <Grid item xs={12} md={7} lg={4}>
          <Panel icon={BankIcon} title="Bank accounts" action="View all" onAction={() => navigate('/treasury/liquidity')}>
            <Stack spacing={1.5}>
              {!accounts.length && <Typography variant="body2" color="text.secondary">No {ccy} accounts.</Typography>}
              {accounts.slice(0, 4).map((a) => (
                <Stack key={a.id} direction="row" spacing={1.5} alignItems="center">
                  <Avatar variant="rounded" sx={{ width: 44, height: 44, borderRadius: '12px', fontWeight: 900, fontSize: 14, bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'primary.main' }}>{initials(a.bankName || a.name)}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={800} noWrap>{a.bankName || a.name}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>{a.accountNumber || a.name}{d.companies.length > 1 ? ` · ${a.company}` : ''}</Typography>
                  </Box>
                  <Box sx={{ px: 1.5, py: 0.75, borderRadius: '10px', bgcolor: 'action.hover', textAlign: 'right' }}>
                    <Typography fontWeight={900} sx={{ whiteSpace: 'nowrap', fontSize: 14.5, color: a.balance < 0 ? 'error.main' : 'text.primary' }}>{money(a.balance, a.currency)}</Typography>
                    {Math.abs(a.available - a.balance) > 0.5 && <Typography variant="caption" color={a.available < 0 ? 'error.main' : 'text.secondary'} sx={{ whiteSpace: 'nowrap' }}>{money(a.available, a.currency)} available</Typography>}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Panel>
        </Grid>
        <Grid item xs={12} md={5} lg={3}>
          <Panel icon={LayersIcon} title="Pending actions">
            <Stack spacing={1}>
              {pending.map((p) => {
                const c = theme.palette[p.tone].main;
                return (
                  <Stack key={p.label} direction="row" spacing={1.5} alignItems="center" onClick={() => navigate(p.to)} sx={{ p: 1.25, borderRadius: '12px', cursor: 'pointer', bgcolor: alpha(c, 0.05), '&:hover': { bgcolor: alpha(c, 0.1) } }}>
                    <p.icon sx={{ color: c }} />
                    <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{p.label}</Typography>
                    <Chip size="small" label={p.count} sx={{ fontWeight: 900, minWidth: 34, bgcolor: alpha(c, p.count ? 0.16 : 0.06), color: p.count ? inkOf(theme, p.tone) : 'text.secondary' }} />
                  </Stack>
                );
              })}
            </Stack>
          </Panel>
        </Grid>

        <Grid item xs={12} lg={4}>
          <Panel icon={DonutIcon} title="Payment summary">
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1, mb: 1.5 }}>Paid by Treasury this month, by department</Typography>
            <Donut rows={o.paidByDepartment || []} currency={ccy} />
          </Panel>
        </Grid>
        <Grid item xs={12} lg={8}>
          <Panel icon={ListIcon} title="Recent transactions" action="View all" onAction={() => navigate('/treasury/payments')}>
            {!recent.length ? <Typography variant="body2" color="text.secondary">No movements yet.</Typography> : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ '& td, & th': { borderColor: 'divider' }, '& th': { fontWeight: 800, bgcolor: 'action.hover' } }}>
                  <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Reference</TableCell><TableCell>Description</TableCell><TableCell>Type</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {recent.map((r) => (
                      <TableRow key={r.id} hover onClick={() => (r.paymentId ? setPaymentId(r.paymentId) : setMovement(r))} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(r.date)}</TableCell>
                        <TableCell sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{r.reference || '—'}</TableCell>
                        <TableCell sx={{ maxWidth: 280 }}><Typography variant="body2" noWrap>{r.description}</Typography>{r.account && <Typography variant="caption" color="text.secondary">{r.account}</Typography>}</TableCell>
                        <TableCell><Pill style={TYPE_STYLE[r.type] || TYPE_STYLE.PAYMENT} /></TableCell>
                        <TableCell align="right" sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{money(r.amount, r.currency)}</TableCell>
                        <TableCell><Pill style={STATUS_STYLE[r.status] || STATUS_STYLE.COMPLETED} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
          </Panel>
        </Grid>
      </Grid>
      <PaymentPreview id={paymentId} onClose={() => setPaymentId(null)} />
      {movement && <MovementDialog m={movement} onClose={() => setMovement(null)} />}
    </Stack>
  );
}

const SOURCE_TEXT = {
  RECEIPT: 'Customer receipt', SUPPLIER_PAYMENT: 'Supplier payment', EXPENSE: 'Expense', TRANSFER: 'Transfer between own accounts', MANUAL: 'Entered by Finance',
  REVERSAL: 'Reversal', TREASURY_PAYMENT: 'Treasury payment', TREASURY_FACILITY: 'Loan or facility', INTERCOMPANY: 'Intercompany transfer',
};

/** A bank or cash movement, opened from Recent transactions. */
function MovementDialog({ m, onClose }) {
  const navigate = useNavigate();
  return (
    <FormDialog title={m.reference || 'Bank or cash movement'} onClose={onClose}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Pill style={TYPE_STYLE[m.type] || TYPE_STYLE.PAYMENT} />
        <Pill style={STATUS_STYLE[m.status] || STATUS_STYLE.COMPLETED} />
      </Stack>
      <Typography sx={{ fontWeight: 900, fontSize: 26, color: m.direction === 'IN' ? 'success.main' : 'text.primary' }}>{m.direction === 'IN' ? '+' : '−'}{money(m.amount, m.currency)}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: '130px 1fr', rowGap: 1, columnGap: 1.5 }}>
        {[
          ['Description', m.description], ['Account', m.account], ['Date', day(m.date)], ['Reference', m.reference || '—'],
          ['From', SOURCE_TEXT[m.source] || m.source || '—'], ['Reconciled', m.reconciledAt ? day(m.reconciledAt) : 'Not yet'],
        ].map(([k, v]) => [
          <Typography key={`${k}k`} variant="body2" color="text.secondary">{k}</Typography>,
          <Typography key={`${k}v`} variant="body2" fontWeight={700}>{v || '—'}</Typography>,
        ])}
      </Box>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" onClick={() => navigate('/treasury/reports')} sx={{ textTransform: 'none', borderRadius: '10px' }}>Treasury reports</Button>
        {!m.reconciledAt && <Button variant="outlined" onClick={() => navigate('/finance/bank-reconciliation')} sx={{ textTransform: 'none', borderRadius: '10px' }}>Reconcile</Button>}
      </Stack>
    </FormDialog>
  );
}
