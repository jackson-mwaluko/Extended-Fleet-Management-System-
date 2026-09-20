import {
  Alert, Box, Button, Card, CardContent, Chip, Grid, LinearProgress, Paper, Skeleton,
  Stack, Typography, useTheme,
} from '@mui/material';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import PayrollIcon from '@mui/icons-material/RequestQuoteOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as ChartTooltip,
  PieChart, Pie, Cell, Legend, BarChart, Bar,
} from 'recharts';
import { useNavigate } from 'react-router-dom';
import { setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { moduleForPath } from '../utils/moduleAccess.js';

const PIE = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6'];
const compact = (n) => {
  if (n == null) return 'Restricted';
  const v = Number(n || 0);
  if (Math.abs(v) >= 1e9) return `TZS ${(v / 1e9).toFixed(1)}B`;
  if (Math.abs(v) >= 1e6) return `TZS ${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e3) return `TZS ${(v / 1e3).toFixed(0)}K`;
  return `TZS ${v.toLocaleString()}`;
};
const motion = { animation: 'fleetopsFadeUp .35s ease both', transition: 'transform .2s ease, box-shadow .2s ease', '&:hover': { transform: 'translateY(-4px)', boxShadow: 7 } };

function Kpi({ label, value, sub, icon: Icon, onClick, tone = 'primary', delay = 0 }) {
  return <Card onClick={onClick} sx={{ height: '100%', cursor: onClick ? 'pointer' : 'default', ...motion, animationDelay: `${delay}ms`, borderRadius: 3.5, overflow: 'hidden', position: 'relative' }}>
    <Box sx={{ position: 'absolute', right: -28, bottom: -36, width: 82, height: 82, borderRadius: '50%', bgcolor: `${tone}.main`, opacity: .08 }} />
    <CardContent sx={{ p: 1.7, '&:last-child': { pb: 1.7 } }}>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Box><Typography variant="caption" fontWeight={800} color="text.secondary">{label}</Typography><Typography variant="h5" fontWeight={950} sx={{ mt: .25 }}>{value}</Typography>{sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}</Box>
        <Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: `${tone}.main`, color: `${tone}.contrastText` }}><Icon fontSize="small" /></Box>
      </Stack>
    </CardContent>
  </Card>;
}

export default function FinanceDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user, moduleVisibility } = useAuth();
  const treasuryEnabled = moduleVisibility?.treasury !== false;
  const peopleEnabled = moduleVisibility?.peoplePayroll !== false;
  // Read-through cache: a revisit renders the previous finance snapshot at once
  // and refreshes behind it; the skeleton is only for a genuine cold load.
  const { data, loading, refresh } = useApiData('/dashboard/finance');
  if (loading || !data) return <Box><Skeleton height={100} /><Grid container spacing={2}>{Array.from({ length: 8 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={118} /></Grid>)}</Grid></Box>;

  const k = data.kpis || {};
  const manager = user?.role === 'FINANCE_MANAGER';
  const visibleActions = (data.actions || []).filter((action) => { const key = moduleForPath(action.to); return !key || moduleVisibility?.[key] !== false; });
  const chartPayments = treasuryEnabled ? (data.paymentStatus || []).filter((x) => x.count > 0).map((x) => ({ name: x.status.replaceAll('_', ' '), value: x.count })) : [];
  const companyFinanceChart = (data.companyWise || []).map((row) => ({
    name: row.company.shortName || row.company.code || row.company.name,
    availableCash: treasuryEnabled ? Number(row.availableCash || 0) : 0,
    payrollNet: peopleEnabled ? Number(row.payrollNetMtd || 0) : 0,
    outstanding: treasuryEnabled ? Number(row.outstanding || 0) : 0,
  }));

  const focus = (companyId) => { setActingCompany(companyId); window.location.reload(); };
  return <Box>
    <Card sx={{ mb: 2.5, borderRadius: 4, overflow: 'hidden', color: '#fff', background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark}, ${t.palette.primary.main} 58%, ${t.palette.secondary.main})`, position: 'relative', ...motion }}>
      <Box sx={{ position: 'absolute', width: 250, height: 250, borderRadius: '50%', right: -70, top: -110, bgcolor: 'rgba(255,255,255,.09)' }} />
      <CardContent sx={{ p: { xs: 2.2, md: 3 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={2} alignItems={{ md: 'center' }}>
          <Box><Chip size="small" label={manager ? 'FINANCE MANAGER' : 'FINANCE ASSISTANT'} sx={{ bgcolor: 'rgba(255,255,255,.17)', color: '#fff', fontWeight: 900, mb: 1 }} /><Typography variant="h4" fontWeight={950}>My Finance Dashboard</Typography><Typography sx={{ opacity: .9, maxWidth: 720 }}>{treasuryEnabled && peopleEnabled ? 'Treasury, payments and payroll actions only — no unrelated operational noise.' : treasuryEnabled ? 'Treasury and payment operations for this company.' : 'Payroll and people-finance actions for this company.'}</Typography></Box>
          <Button variant="contained" onClick={() => refresh({ fresh: 1 })} sx={{ bgcolor: '#fff', color: 'primary.main', '&:hover': { bgcolor: 'rgba(255,255,255,.9)' } }}>Refresh</Button>
        </Stack>
      </CardContent>
    </Card>

    {visibleActions.length > 0 && <Paper variant="outlined" sx={{ p: 1.5, mb: 2.5, borderRadius: 3, bgcolor: 'warning.main', color: 'warning.contrastText', ...motion }}>
      <Typography fontWeight={950} sx={{ mb: 1 }}>Finance attention · {visibleActions.length} exception type(s)</Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} flexWrap="wrap">
        {visibleActions.map((a) => <Button key={a.key} size="small" variant="contained" endIcon={<ArrowForwardIcon />} onClick={() => navigate(a.to)} sx={{ bgcolor: 'background.paper', color: 'text.primary' }}>{a.label} · {a.value}</Button>)}
      </Stack>
    </Paper>}

    <Grid container spacing={2} sx={{ mb: 2.5 }}>
      {treasuryEnabled && <Grid item xs={6} md={3}><Kpi label="Available Cash" value={compact(k.availableCash)} sub={k.availableCash == null ? 'Balance permission required' : `${k.bankAccounts} bank account(s)`} icon={AccountBalanceWalletIcon} tone="success" delay={0} onClick={() => navigate('/treasury/bank-accounts')} /></Grid>}
      {treasuryEnabled && <Grid item xs={6} md={3}><Kpi label="Outstanding Payments" value={compact(k.outstanding)} sub={`${k.openPayments} open requests`} icon={PaymentsIcon} tone="warning" delay={35} onClick={() => navigate('/treasury/queue')} /></Grid>}
      {treasuryEnabled && <Grid item xs={6} md={3}><Kpi label="Finance Review" value={k.financeReviewCount} sub="payment requests awaiting Finance" icon={FactCheckIcon} tone={k.financeReviewCount ? 'warning' : 'success'} delay={70} onClick={() => navigate('/treasury/queue')} /></Grid>}
      {peopleEnabled && <Grid item xs={6} md={3}><Kpi label="Payroll Awaiting" value={k.payrollAwaiting} sub={`${k.payrollRunsMtd} run(s) this month`} icon={PayrollIcon} tone={k.payrollAwaiting ? 'info' : 'success'} delay={105} onClick={() => navigate('/payroll/runs')} /></Grid>}
      {peopleEnabled && <Grid item xs={6} md={3}><Kpi label="Payroll Net MTD" value={compact(k.payrollNetMtd)} sub={`Employer cost ${compact(k.employerCostMtd)}`} icon={PayrollIcon} tone="primary" delay={140} onClick={() => navigate('/payroll/runs')} /></Grid>}
      {treasuryEnabled && <Grid item xs={6} md={3}><Kpi label="Overdue Payments" value={k.overduePayments} sub="past due and still open" icon={WarningIcon} tone={k.overduePayments ? 'error' : 'success'} delay={175} onClick={() => navigate('/treasury/queue')} /></Grid>}
      {peopleEnabled && <Grid item xs={6} md={3}><Kpi label="Advance Outstanding" value={compact(k.advancesOutstanding)} sub={`${k.advancesOpen} open advance(s)`} icon={PaymentsIcon} tone="secondary" delay={210} onClick={() => navigate('/advances')} /></Grid>}
      {treasuryEnabled && <Grid item xs={6} md={3}><Kpi label="Paid / Processed" value={compact(k.paid)} sub={`Requested ${compact(k.totalRequested)}`} icon={FactCheckIcon} tone="success" delay={245} onClick={() => navigate('/treasury/queue')} /></Grid>}
    </Grid>

    <Grid container spacing={2.2} sx={{ mb: 2.5 }}>
      <Grid item xs={12} lg={treasuryEnabled ? 8 : 12}><Card sx={{ borderRadius: 3.5, height: 390, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>6-Month Finance Movement</Typography><Typography variant="caption" color="text.secondary">Only movements from subscribed finance modules are shown.</Typography><ResponsiveContainer width="100%" height={310}><AreaChart data={data.trend || []}><defs><linearGradient id="finReq" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor={theme.palette.primary.main} stopOpacity={.35}/><stop offset="95%" stopColor={theme.palette.primary.main} stopOpacity={0}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider}/><XAxis dataKey="month"/><YAxis tickFormatter={(v) => Number(v)>=1e6 ? `${(v/1e6).toFixed(0)}M` : v}/><ChartTooltip formatter={(v) => compact(v)}/>{treasuryEnabled && <Area type="monotone" dataKey="requested" name="Payments requested" stroke={theme.palette.primary.main} fill="url(#finReq)" strokeWidth={2.5}/>} {peopleEnabled && <Area type="monotone" dataKey="payrollNet" name="Payroll net" stroke={theme.palette.secondary.main} fillOpacity={0} strokeWidth={2.5}/>} </AreaChart></ResponsiveContainer></CardContent></Card></Grid>
      {treasuryEnabled && <Grid item xs={12} lg={4}><Card sx={{ borderRadius: 3.5, height: 390, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Payment Pipeline</Typography><Typography variant="caption" color="text.secondary">Where current requests sit.</Typography><ResponsiveContainer width="100%" height={310}><PieChart><Pie data={chartPayments} dataKey="value" nameKey="name" innerRadius={65} outerRadius={100} paddingAngle={3}>{chartPayments.map((_, i) => <Cell key={i} fill={PIE[i % PIE.length]}/>)}</Pie><Legend wrapperStyle={{ fontSize: 10 }}/><ChartTooltip/></PieChart></ResponsiveContainer></CardContent></Card></Grid>}
    </Grid>

    {companyFinanceChart.length > 1 && <Card sx={{ borderRadius: 3.5, mb: 2.5, height: 365, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Company Finance Comparison</Typography><Typography variant="caption" color="text.secondary">Available cash, payroll net and outstanding obligations by company.</Typography><ResponsiveContainer width="100%" height={285}><BarChart data={companyFinanceChart}><CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider}/><XAxis dataKey="name"/><YAxis tickFormatter={(v) => Number(v)>=1e6 ? `${(v/1e6).toFixed(0)}M` : v}/><ChartTooltip formatter={(v) => compact(v)}/><Legend/><Bar dataKey="availableCash" name="Available Cash" fill={theme.palette.success.main} radius={[6,6,0,0]}/><Bar dataKey="payrollNet" name="Payroll Net" fill={theme.palette.primary.main} radius={[6,6,0,0]}/><Bar dataKey="outstanding" name="Outstanding" fill={theme.palette.warning.main} radius={[6,6,0,0]}/></BarChart></ResponsiveContainer></CardContent></Card>}

    <Card sx={{ borderRadius: 3.5, mb: 2.5, ...motion }}><CardContent><Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}><BusinessIcon color="primary"/><Box><Typography variant="h6" fontWeight={900}>Company-wise Finance</Typography><Typography variant="caption" color="text.secondary">Click a company to focus the finance workspace.</Typography></Box></Stack><Grid container spacing={1.5}>{(data.companyWise || []).map((row, i) => <Grid item xs={12} md={6} xl={4} key={row.company.id}><Paper variant="outlined" onClick={() => focus(row.company.id)} sx={{ p: 1.6, borderRadius: 3, cursor: 'pointer', ...motion, animationDelay: `${i*35}ms` }}><Stack direction="row" justifyContent="space-between"><Box><Typography fontWeight={950}>{row.company.shortName || row.company.name}</Typography><Typography variant="caption" color="text.secondary">{treasuryEnabled ? `${row.paymentCount} payment request(s)` : 'Payroll finance view'}</Typography></Box>{treasuryEnabled && <Chip size="small" label={`${row.pendingFinanceReview} review`} color={row.pendingFinanceReview ? 'warning' : 'success'} />}</Stack><Stack spacing={.9} sx={{ mt: 1.4 }}>{treasuryEnabled && <Box><Stack direction="row" justifyContent="space-between"><Typography variant="caption">Outstanding</Typography><Typography variant="caption" fontWeight={800}>{compact(row.outstanding)}</Typography></Stack><LinearProgress variant="determinate" value={row.requested ? Math.min(100, (row.paid/row.requested)*100) : 100} sx={{ mt: .4, height: 6, borderRadius: 6 }}/></Box>}{treasuryEnabled && <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color="text.secondary">Available cash</Typography><Typography variant="caption" fontWeight={800}>{compact(row.availableCash)}</Typography></Stack>}{peopleEnabled && <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color="text.secondary">Payroll net MTD</Typography><Typography variant="caption" fontWeight={800}>{compact(row.payrollNetMtd)}</Typography></Stack>}</Stack></Paper></Grid>)}</Grid></CardContent></Card>

    {!manager && <Alert severity="info">Finance Assistant is intentionally operational: prepare/support payment and payroll work, but does not approve Finance Manager, GM or final approval stages.</Alert>}
  </Box>;
}
