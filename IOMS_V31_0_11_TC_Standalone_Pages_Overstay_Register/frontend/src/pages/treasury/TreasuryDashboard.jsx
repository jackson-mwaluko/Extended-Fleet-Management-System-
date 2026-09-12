import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Grid, Card, CardContent, Typography, Stack, Chip, Button } from '@mui/material';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import { AreaChart, Area, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, EmptyState } from '../../components/common/ui.jsx';
import { useTreasuryPermissions } from '../../utils/treasuryPermissions.js';
import { money } from './_shared.js';

export default function TreasuryDashboard() {
  const nav = useNavigate();
  const { can, loading: permLoading } = useTreasuryPermissions();
  const [data, setData] = useState(null);
  const [outlook, setOutlook] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/treasury/cash-outlook?days=14').then((r) => setOutlook(r.data?.data || null)).catch(() => setOutlook(null));
    api.get('/treasury/dashboard').then((r) => setData(r.data?.data || null)).catch(() => setData(null)).finally(() => setLoading(false));
  }, []);

  if (!permLoading && !can('treasury.dashboard.view')) {
    return <Box><PageHeader title="Treasury" /><EmptyState title="No treasury access" subtitle="You need a treasury permission grant to view this dashboard. Ask an administrator to assign treasury access." /></Box>;
  }

  const c = data?.counts || {};
  const a = data?.amounts || {};

  return (
    <Box>
      <PageHeader title="Treasury" subtitle="Group cash position, approvals and payment execution across all your companies"
        action={<Button variant="contained" startIcon={<PaymentsIcon />} onClick={() => nav('/treasury/queue')}>Payment Queue</Button>} />

      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Total available cash" value={data?.totalAvailableCash != null ? money(data.totalAvailableCash) : '—'} icon={AccountBalanceWalletIcon} color="success" hint={data?.totalAvailableCash == null ? 'Needs bank-balance access' : undefined} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Awaiting Treasury" value={c.awaitingTreasury ?? 0} hint={money(a.awaitingTreasury)} icon={ReceiptLongIcon} color="info" onClick={() => nav('/treasury/queue')} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Pending approval" value={c.pendingApproval ?? 0} icon={GavelIcon} color="warning" onClick={() => nav('/treasury/payments')} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Overdue" value={c.overdue ?? 0} hint={money(a.overdue)} icon={WarningAmberIcon} color="error" /></Grid>
      </Grid>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Payroll awaiting" value={c.payrollAwaiting ?? 0} hint={money(a.payrollAwaiting)} icon={PaymentsIcon} color="secondary" onClick={() => nav('/treasury/payroll-queue')} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Pending verification" value={c.pendingVerification ?? 0} icon={ScheduleIcon} color="warning" onClick={() => nav('/treasury/queue')} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Paid this month" value={c.paidThisMonth ?? 0} hint={money(a.paidThisMonth)} icon={PaymentsIcon} color="success" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Failed / reversals" value={(c.failed ?? 0) + (c.reversalRequests ?? 0)} icon={WarningAmberIcon} color="error" /></Grid>
      </Grid>

      <Card variant="outlined" sx={{ mt: 3 }}>
        <CardContent>
          <Typography variant="h6" fontWeight={700} gutterBottom>Cash by currency</Typography>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : !data?.cashByCurrency?.length ? <EmptyState title="No balance visibility" subtitle="Bank balances appear here for users with the treasury.bankbalance.view permission." />
              : (
                <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                  {data.cashByCurrency.map((x) => (
                    <Chip key={x.currency} label={`${x.currency}: ${Number(x.amount).toLocaleString()}`} sx={{ fontWeight: 700, py: 2.2, px: 1 }} />
                  ))}
                </Stack>
              )}
          {data?.highRiskAlerts > 0 && (
            <Box sx={{ mt: 2 }}>
              <Chip color="error" icon={<WarningAmberIcon />} label={`${data.highRiskAlerts} high-risk payment(s) awaiting treasury`} />
            </Box>
          )}
        </CardContent>
      </Card>

      {can('treasury.cashflow.view') && outlook && outlook.series?.some((s) => Number(s.outflow) > 0) && (
        <Card variant="outlined" sx={{ mt: 3 }}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="h6" fontWeight={700}>Scheduled outflows — next 14 days</Typography>
              <Button size="small" onClick={() => nav('/treasury/cash-flow')}>Open cash flow</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" gutterBottom>Total due: {money(outlook.totalOutflow)}</Typography>
            <Box sx={{ height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={outlook.series.map((s) => ({ date: s.date.slice(5), outflow: Number(s.outflow) }))} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs><linearGradient id="ol" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#d32f2f" stopOpacity={0.3} /><stop offset="95%" stopColor="#d32f2f" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} width={70} tickFormatter={(v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : v)} />
                  <RTooltip formatter={(v) => money(v)} />
                  <Area type="monotone" dataKey="outflow" stroke="#d32f2f" strokeWidth={2} fill="url(#ol)" name="Scheduled out" />
                </AreaChart>
              </ResponsiveContainer>
            </Box>
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
