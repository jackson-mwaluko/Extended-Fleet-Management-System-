import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Grid, Typography, CircularProgress, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack, Chip } from '@mui/material';
import { alpha } from '@mui/material/styles';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { BarChart, Bar, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/advancePermissions.js';

const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
const TITLES = {
  GCEO: 'Group CEO Dashboard', GCFO: 'Group CFO Dashboard', GENERAL_MANAGER: 'General Manager Dashboard',
  FINANCE_MANAGER: 'Finance Manager Dashboard', FINANCE_ASSISTANT: 'Finance Assistant Dashboard', HR_MANAGER: 'HR Manager Dashboard', TREASURY: 'Treasury Dashboard',
};
const COLORS = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#0891b2', '#64748b'];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const tooltipStyle = { borderRadius: 14, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' };

function StatTile({ label, value, sub, hint, icon: Icon, color = 'primary', onClick }) {
  return (
    <Card onClick={onClick} sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'fleetopsFadeUp .5s ease both', transition: '.22s ease',
      ...(onClick && { '&:hover': { transform: 'translateY(-5px)', boxShadow: (t) => `0 24px 45px -22px ${alpha(t.palette[color].main, 0.6)}`, borderColor: (t) => alpha(t.palette[color].main, 0.4) } }),
    }}>
      <Box sx={{ position: 'absolute', top: -30, right: -30, width: 92, height: 92, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
      <CardContent sx={{ position: 'relative', p: 2.25 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
            <Typography variant="h5" fontWeight={950} letterSpacing="-0.03em" sx={{ mt: 0.25, lineHeight: 1.05 }}>{value}</Typography>
            {(sub || hint) && <Typography variant="caption" color="text.secondary">{sub || hint}</Typography>}
          </Box>
          <Box sx={{ width: 42, height: 42, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}>
            <Icon fontSize="small" />
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

// Soft table styling shared by the panels below
const tableSx = {
  '& .MuiTableCell-root': { borderColor: (t) => alpha(t.palette.divider, 0.6), py: 1 },
  '& .MuiTableCell-head': { fontWeight: 800, color: 'text.secondary', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.04em' },
  '& .MuiTableBody-root .MuiTableRow-root:last-of-type .MuiTableCell-root': { borderBottom: 'none' },
};

export default function ExecutiveDashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [dept, setDept] = useState([]);
  const [loading, setLoading] = useState(true);
  const title = TITLES[user?.role] || 'Management Dashboard';
  const isExec = ['GCEO', 'GCFO', 'SUPER_ADMIN'].includes(user?.role);

  useEffect(() => {
    (async () => {
      try {
        const [s, d] = await Promise.all([
          api.get('/advances/summary'),
          can(user, 'loan.report.view') ? api.get('/advances/reports/by-department').catch(() => ({ data: { data: [] } })) : Promise.resolve({ data: { data: [] } }),
        ]);
        setData(s.data?.data || null); setDept(d.data?.data || []);
      } catch { setData(null); } finally { setLoading(false); }
    })();
  }, [user]);

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: 360 }}><CircularProgress /></Box>;
  if (!data) return <Box><Typography variant="h5" fontWeight={950} sx={{ mb: 2 }}>{title}</Typography><EmptyState title="No data in scope" subtitle="Advance and loan activity will appear here." /></Box>;

  const adv = data.advances; const loan = data.loans;
  const totalExposure = (adv.outstanding || 0) + (loan.outstanding || 0);
  const statusChart = (adv.byStatus || []).map((s) => ({ name: s.status.replace(/_/g, ' '), value: s.count })).filter((x) => x.value > 0);
  const stageRows = adv.pendingByStage || [];
  const showDept = (isExec || can(user, 'loan.report.view')) && dept.length > 0;

  return (
    <Box sx={{
      '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
      animation: 'fleetopsFadeUp .42s ease both',
    }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 220, height: 220, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <Box sx={{ position: 'absolute', bottom: -80, left: '42%', width: 180, height: 180, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.08) }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.5 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2}>
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 50, height: 50, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)' }}><AccountBalanceIcon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{title}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88 }}>Salary advance &amp; employee loan exposure across your scope</Typography>
              </Box>
            </Stack>
            <Box sx={{ textAlign: { md: 'right' }, px: 2, py: 1.25, borderRadius: 3, bgcolor: (t) => alpha(t.palette.common.white, 0.14), backdropFilter: 'blur(6px)' }}>
              <Typography variant="caption" sx={{ opacity: 0.85 }}>Total exposure</Typography>
              <Typography variant="h5" fontWeight={950} letterSpacing="-0.02em">{money(totalExposure)}</Typography>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={12} sm={6} md={3}><StatTile label="Advance outstanding" value={money(adv.outstanding)} icon={PaidIcon} color="warning" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatTile label="Loan outstanding" value={money(loan.outstanding)} icon={AccountBalanceIcon} color="warning" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatTile label="Total exposure" value={money(totalExposure)} icon={PaidIcon} color="error" hint="advances + loans" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatTile label="Pending approvals" value={adv.pending} icon={PendingActionsIcon} color="info" onClick={() => nav('/advances/approvals')} hint={`${loan.overdue} overdue loan installments`} /></Grid>
      </Grid>

      <Grid container spacing={2.5} sx={{ mt: 0.25 }}>
        <Grid item xs={12} md={7}>
          <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
            <Typography variant="subtitle1" fontWeight={900} gutterBottom>Advances by status</Typography>
            {statusChart.length === 0 ? <EmptyState title="No advances yet" /> : (
              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={statusChart} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} stroke={(t) => t.palette.divider} opacity={0.35} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={70} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                  <RTooltip contentStyle={tooltipStyle} cursor={{ fill: alpha('#6366f1', 0.08) }} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={54}>{statusChart.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'info.main', bgcolor: (t) => alpha(t.palette.info.main, 0.14) }}><PendingActionsIcon fontSize="small" /></Box>
              <Typography variant="subtitle1" fontWeight={900}>Approvals awaiting action</Typography>
            </Stack>
            {stageRows.length === 0 ? <Typography color="text.secondary">Nothing pending.</Typography> : (
              <Table size="small" sx={tableSx}><TableBody>
                {stageRows.map((s) => (
                  <TableRow key={s.status}><TableCell>{s.status.replace('PENDING_', '').replace(/_/g, ' ')}</TableCell><TableCell align="right"><Chip size="small" label={s.count} sx={{ borderRadius: 2, fontWeight: 800, bgcolor: (t) => alpha(t.palette.info.main, 0.15), color: 'info.main' }} /></TableCell></TableRow>
                ))}
              </TableBody></Table>
            )}
            {(can(user, 'advance.final.approve') || can(user, 'advance.team.review') || can(user, 'advance.hr.review') || can(user, 'advance.finance.review')) && (
              <Button size="small" endIcon={<ArrowForwardIcon fontSize="small" />} sx={{ mt: 1.5, borderRadius: 2, fontWeight: 700, textTransform: 'none' }} onClick={() => nav('/advances/approvals')}>Go to approvals</Button>
            )}
          </CardContent></Card>
        </Grid>

        {showDept && (
          <Grid item xs={12} md={7}>
            <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
              <Typography variant="subtitle1" fontWeight={900} gutterBottom>Advances by department</Typography>
              <Table size="small" sx={tableSx}>
                <TableHead><TableRow><TableCell>Department</TableCell><TableCell align="right">Count</TableCell><TableCell align="right">Disbursed</TableCell><TableCell align="right">Outstanding</TableCell></TableRow></TableHead>
                <TableBody>{dept.map((d) => (
                  <TableRow key={d.department} sx={{ '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}><TableCell>{d.department}</TableCell><TableCell align="right">{d.count}</TableCell><TableCell align="right">{money(d.disbursed)}</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{money(d.outstanding)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </CardContent></Card>
          </Grid>
        )}

        <Grid item xs={12} md={showDept ? 5 : 12}>
          <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'secondary.main', bgcolor: (t) => alpha(t.palette.secondary.main, 0.14) }}><AccountBalanceIcon fontSize="small" /></Box>
              <Typography variant="subtitle1" fontWeight={900}>Loan portfolio</Typography>
            </Stack>
            <Table size="small" sx={tableSx}><TableBody>
              {(loan.byStatus || []).map((s) => (
                <TableRow key={s.status}><TableCell>{s.status.replace(/_/g, ' ')}</TableCell><TableCell align="right">{s.count}</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{money(s.principal)}</TableCell></TableRow>
              ))}
              {loan.overdue > 0 && <TableRow><TableCell colSpan={3} sx={{ borderBottom: 'none' }}><Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.error.main, 0.08) }}><WarningIcon fontSize="small" color="error" /><Typography variant="body2" color="error.main" fontWeight={700}>{loan.overdue} overdue installment(s)</Typography></Stack></TableCell></TableRow>}
            </TableBody></Table>
          </CardContent></Card>
        </Grid>
      </Grid>
    </Box>
  );
}