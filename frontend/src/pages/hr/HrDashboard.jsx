import { useEffect } from 'react';
import { Box, Button, Card, CardContent, Grid, Typography, Skeleton, Stack, Chip, Paper, LinearProgress, useTheme } from '@mui/material';
import PeopleAltIcon from '@mui/icons-material/PeopleAltOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveAlt1Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { BarChart, Bar, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { PageHeader, StatCard } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useNavigate } from 'react-router-dom';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const PIE = ['#6366f1', '#22c55e', '#f59e0b', '#0ea5e9', '#8b5cf6', '#ef4444'];
const motion = { animation: 'fleetopsFadeUp .35s ease both', transition: 'transform .2s ease, box-shadow .2s ease', '&:hover': { transform: 'translateY(-3px)', boxShadow: 6 } };

export default function HrDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  // Read-through cache: a revisit paints the previous snapshot at once and
  // refreshes quietly behind it, so the skeleton is only for a genuine cold load.
  const { data, loading, error } = useApiData('/hr/dashboard');
  useEffect(() => { if (error) toast.error('Could not load HR dashboard'); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <Box>
    <Skeleton variant="text" width={220} height={38} />
    <Skeleton variant="text" width={360} height={22} sx={{ mb: 2 }} />
    <Grid container spacing={2} sx={{ mb: 2 }}>
      {Array.from({ length: 8 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={100} /></Grid>)}
    </Grid>
    <Skeleton variant="rounded" height={64} sx={{ mb: 2 }} />
    <Grid container spacing={2}>
      <Grid item xs={12} lg={7}><Skeleton variant="rounded" height={380} /></Grid>
      <Grid item xs={12} lg={5}><Skeleton variant="rounded" height={380} /></Grid>
    </Grid>
  </Box>;
  if (!data) return null;

  const chart = (data.byStatus || []).map((s) => ({ status: s.status.replace(/_/g, ' '), count: s.count })).sort((a, b) => b.count - a.count);
  const workforce = [
    { name: 'Drivers', value: data.drivers?.total || 0 },
    { name: 'Other employees', value: Math.max(0, (data.total || 0) - (data.drivers?.total || 0)) },
  ];
  const shortcuts = [
    ['Employees', '/hr/employees', PeopleAltIcon], ['Onboarding', '/hr/onboarding', PersonAddIcon], ['Offboarding', '/hr/offboarding', PersonRemoveIcon],
    ['Leave Approvals', '/leave/approvals', CalendarMonthIcon], ['Team Attendance', '/attendance/team', EventAvailableIcon], ['Drivers', '/hr/employees?staffType=DRIVER', LocalShippingIcon],
  ];
  if (can('payroll.run.review') || can('payroll.run.create')) shortcuts.push(['Payroll', '/payroll/runs', PaymentsIcon]);

  return <Box>
    <PageHeader title="HR Dashboard" subtitle="People, drivers, attendance, workflow and payroll readiness in one clean view" />
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid item xs={6} md={3}><StatCard label="Total employees" value={data.total} icon={PeopleAltIcon} color="primary" onClick={() => navigate('/hr/employees')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Active employees" value={data.active} icon={CheckCircleIcon} color="success" onClick={() => navigate('/hr/employees')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Total drivers" value={data.drivers?.total || 0} icon={LocalShippingIcon} color="info" onClick={() => navigate('/hr/employees?staffType=DRIVER')} /></Grid>
      <Grid item xs={6} md={3}><Card sx={{ height: '100%', borderRadius: 3, ...motion, cursor: 'pointer' }} onClick={() => navigate('/hr/employees?staffType=DRIVER')}><CardContent><Stack direction="row" justifyContent="space-between"><Box><Typography variant="caption" color="text.secondary" fontWeight={800}>Active drivers</Typography><Typography variant="h5" fontWeight={950}>{data.drivers?.active || 0}</Typography><Typography variant="caption" color="text.secondary">{data.drivers?.activePercent || 0}% of driver pool</Typography></Box><Chip label={`${data.drivers?.activePercent || 0}%`} color={(data.drivers?.activePercent || 0) >= 80 ? 'success' : 'warning'} /></Stack><LinearProgress variant="determinate" value={data.drivers?.activePercent || 0} sx={{ mt: 1.5, height: 7, borderRadius: 7 }} /></CardContent></Card></Grid>
      <Grid item xs={6} md={3}><StatCard label="Onboarding" value={data.openOnboarding} icon={PersonAddIcon} color="info" hint={`${data.onboarding} employees in onboarding status`} onClick={() => navigate('/hr/onboarding')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Offboarding" value={data.openOffboarding} icon={PersonRemoveIcon} color="warning" onClick={() => navigate('/hr/offboarding')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Pending leave" value={data.pendingLeave || 0} icon={CalendarMonthIcon} color="warning" onClick={() => navigate('/leave/approvals')} /></Grid>
      <Grid item xs={6} md={3}><StatCard label="Payroll awaiting" value={data.payroll?.awaiting || 0} icon={PaymentsIcon} color={data.payroll?.awaiting ? 'warning' : 'success'} hint={data.payroll?.latest ? `Latest: ${String(data.payroll.latest.status).replaceAll('_',' ')}` : 'No payroll run'} onClick={(can('payroll.run.review') || can('payroll.run.create')) ? () => navigate('/payroll/runs') : undefined} /></Grid>
    </Grid>

    <Card sx={{ mb: 2, borderRadius: 3.5, ...motion }}><CardContent><Typography variant="h6" fontWeight={900} sx={{ mb: 1.2 }}>HR Shortcuts</Typography><Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 1 }}>{shortcuts.map(([label,to,Icon]) => <Button key={label} variant="outlined" startIcon={<Icon />} endIcon={<ArrowForwardIcon />} onClick={() => navigate(to)}>{label}</Button>)}</Stack></CardContent></Card>

    <Grid container spacing={2}>
      <Grid item xs={12} lg={7}><Card sx={{ height: 380, borderRadius: 3.5, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Headcount by status</Typography><ResponsiveContainer width="100%" height={310}><BarChart data={chart} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider}/><XAxis dataKey="status" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={62}/><YAxis allowDecimals={false}/><RTooltip/><Bar dataKey="count" fill={theme.palette.primary.main} radius={[7,7,0,0]} /></BarChart></ResponsiveContainer></CardContent></Card></Grid>
      <Grid item xs={12} lg={5}><Card sx={{ height: 380, borderRadius: 3.5, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Workforce composition</Typography><Typography variant="caption" color="text.secondary">Drivers versus the rest of the workforce.</Typography><ResponsiveContainer width="100%" height={300}><PieChart><Pie data={workforce} dataKey="value" nameKey="name" innerRadius={65} outerRadius={105} paddingAngle={4}>{workforce.map((_,i)=><Cell key={i} fill={PIE[i]}/>)}</Pie><Legend/><RTooltip/></PieChart></ResponsiveContainer></CardContent></Card></Grid>
    </Grid>

    <AdvanceLoanStrip />
  </Box>;
}

function AdvanceLoanStrip() {
  const { data } = useApiData('/advances/summary');
  const s = data || null;
  if (!s) return null;
  const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
  return <Grid container spacing={2} sx={{ mt: .5 }}><Grid item xs={6} md={3}><StatCard label="Advance outstanding" value={money(s.advances?.outstanding)} color="warning" /></Grid><Grid item xs={6} md={3}><StatCard label="Advances pending" value={s.advances?.pending || 0} color="info" /></Grid><Grid item xs={6} md={3}><StatCard label="Loan outstanding" value={money(s.loans?.outstanding)} color="warning" /></Grid><Grid item xs={6} md={3}><StatCard label="Overdue installments" value={s.loans?.overdue || 0} color="error" /></Grid></Grid>;
}
