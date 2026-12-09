import { useEffect } from 'react';
import { Box, Button, Card, CardContent, Grid, Typography, Skeleton, Stack, Chip, Paper, useTheme } from '@mui/material';
import PeopleAltIcon from '@mui/icons-material/PeopleAltOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveAlt1Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ApartmentIcon from '@mui/icons-material/ApartmentOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { BarChart, Bar, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { PageHeader, StatCard } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useNavigate } from 'react-router-dom';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';

const PIE = ['#6366f1', '#22c55e', '#f59e0b', '#0ea5e9', '#8b5cf6', '#ef4444'];
const motion = { animation: 'fleetopsFadeUp .35s ease both', transition: 'transform .2s ease, box-shadow .2s ease', '&:hover': { transform: 'translateY(-3px)', boxShadow: 6 } };

/*
 * The headline cards sit on one row, sharing the width equally. When the
 * screen is too narrow for every card at a readable size the row scrolls
 * sideways; phones keep two cards per row.
 */
const cardRow = {
  display: 'grid', gap: 2, mb: 2,
  gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'none' },
  gridAutoFlow: { md: 'column' },
  gridAutoColumns: { md: 'minmax(150px, 1fr)' },
  overflowX: { md: 'auto' },
  pb: { md: 0.5 },
  '& > *': { minWidth: 0 },
};

export default function HrDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const { user } = useAuth();
  const canDocs = hasHrPermission(user, 'hr.employee.documents.view');
  const { data: expiringDocs } = useApiData('/hr/documents/expiring', { enabled: canDocs });
  const docs = expiringDocs || [];
  const expiredDocs = docs.filter((d) => d.expired).length;
  // Read-through cache: a revisit paints the previous snapshot at once and
  // refreshes quietly behind it, so the skeleton is only for a genuine cold load.
  const { data, loading, error } = useApiData('/hr/dashboard');
  useEffect(() => { if (error) toast.error('Could not load HR dashboard'); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <Box>
    <Skeleton variant="text" width={220} height={38} />
    <Skeleton variant="text" width={360} height={22} sx={{ mb: 2 }} />
    <Box sx={cardRow}>
      {Array.from({ length: 9 }).map((_, i) => <Skeleton key={i} variant="rounded" height={124} />)}
    </Box>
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
    ['Drivers', '/hr/employees?staffType=DRIVER', LocalShippingIcon],
  ];
  const canApproveLeave = hasHrPermission(user, 'leave.team.approve') || hasHrPermission(user, 'leave.hr.manage');
  if (canApproveLeave) shortcuts.splice(3, 0, ['Leave Approvals', '/leave/approvals', CalendarMonthIcon]);
  if (hasHrPermission(user, 'hr.organization.manage')) shortcuts.push(['Organisation', '/hr/organization', ApartmentIcon]);
  if (can('payroll.run.review') || can('payroll.run.create')) shortcuts.push(['Payroll', '/payroll/runs', PaymentsIcon]);

  return <Box>
    <PageHeader title="HR Dashboard" subtitle="People, drivers, documents and onboarding in one view" />
    <Box sx={cardRow}>
      <StatCard label="Total employees" value={data.total} icon={PeopleAltIcon} color="primary" onClick={() => navigate('/hr/employees')} />
      <StatCard label="Active employees" value={data.active} icon={CheckCircleIcon} color="success" onClick={() => navigate('/hr/employees')} />
      <StatCard label="Total drivers" value={data.drivers?.total || 0} icon={LocalShippingIcon} color="info" onClick={() => navigate('/hr/employees?staffType=DRIVER')} />
      <StatCard label="Active drivers" value={data.drivers?.active || 0} icon={LocalShippingIcon} color={(data.drivers?.activePercent || 0) >= 80 ? 'success' : 'warning'} hint={`${data.drivers?.activePercent || 0}% of driver pool`} onClick={() => navigate('/hr/employees?staffType=DRIVER')} />
      <StatCard label="Onboarding" value={data.openOnboarding} icon={PersonAddIcon} color="info" hint={`${data.onboarding} employees in onboarding status`} onClick={() => navigate('/hr/onboarding')} />
      <StatCard label="Offboarding" value={data.openOffboarding} icon={PersonRemoveIcon} color="warning" onClick={() => navigate('/hr/offboarding')} />
      {canApproveLeave && <StatCard label="Pending leave" value={data.pendingLeave || 0} icon={CalendarMonthIcon} color={data.pendingLeave ? 'warning' : 'success'} onClick={() => navigate('/leave/approvals')} />}
      {canDocs && <StatCard label="Documents to renew" value={docs.length} icon={DescriptionIcon} color={expiredDocs ? 'error' : docs.length ? 'warning' : 'success'} hint={expiredDocs ? `${expiredDocs} already expired` : 'Expiring within 30 days'} />}
      {(can('payroll.run.review') || can('payroll.run.create')) && <StatCard label="Payroll awaiting" value={data.payroll?.awaiting || 0} icon={PaymentsIcon} color={data.payroll?.awaiting ? 'warning' : 'success'} hint={data.payroll?.latest ? `Latest: ${String(data.payroll.latest.status).replaceAll('_',' ')}` : 'No payroll run'} onClick={() => navigate('/payroll/runs')} />}
    </Box>

    <Card sx={{ mb: 2, borderRadius: 3.5, ...motion }}><CardContent><Typography variant="h6" fontWeight={900} sx={{ mb: 1.2 }}>HR Shortcuts</Typography><Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 1 }}>{shortcuts.map(([label,to,Icon]) => <Button key={label} variant="outlined" startIcon={<Icon />} endIcon={<ArrowForwardIcon />} onClick={() => navigate(to)}>{label}</Button>)}</Stack></CardContent></Card>

    <Grid container spacing={2}>
      <Grid item xs={12} lg={7}><Card sx={{ height: 380, borderRadius: 3.5, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Headcount by status</Typography><ResponsiveContainer width="100%" height={310}><BarChart data={chart} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider}/><XAxis dataKey="status" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={62}/><YAxis allowDecimals={false}/><RTooltip/><Bar dataKey="count" fill={theme.palette.primary.main} radius={[7,7,0,0]} /></BarChart></ResponsiveContainer></CardContent></Card></Grid>
      <Grid item xs={12} lg={5}><Card sx={{ height: 380, borderRadius: 3.5, ...motion }}><CardContent sx={{ height: '100%' }}><Typography variant="h6" fontWeight={900}>Workforce composition</Typography><Typography variant="caption" color="text.secondary">Drivers versus the rest of the workforce.</Typography><ResponsiveContainer width="100%" height={300}><PieChart><Pie data={workforce} dataKey="value" nameKey="name" innerRadius={65} outerRadius={105} paddingAngle={4}>{workforce.map((_,i)=><Cell key={i} fill={PIE[i]}/>)}</Pie><Legend/><RTooltip/></PieChart></ResponsiveContainer></CardContent></Card></Grid>
    </Grid>

    {canDocs && docs.length > 0 && <ExpiringDocuments docs={docs} onOpen={(employeeId) => navigate(`/hr/employees/${employeeId}?tab=documents`)} />}
  </Box>;
}

function ExpiringDocuments({ docs, onOpen }) {
  return <Card sx={{ mt: 2, borderRadius: 3.5 }}><CardContent>
    <Typography variant="h6" fontWeight={900}>Documents to renew</Typography>
    <Typography variant="caption" color="text.secondary">Contracts, IDs and permits that have expired or expire within 30 days.</Typography>
    <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />} sx={{ mt: 1 }}>
      {docs.slice(0, 12).map((d) => <Stack key={d.id} direction="row" alignItems="center" spacing={1.5} sx={{ py: 1, cursor: 'pointer' }} onClick={() => onOpen(d.employee.id)}>
        <DescriptionIcon fontSize="small" color={d.expired ? 'error' : 'warning'} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700} noWrap>{d.title}</Typography>
          <Typography variant="caption" color="text.secondary">{[d.employee.firstName, d.employee.lastName].filter(Boolean).join(' ')} · {d.employee.employeeNo}</Typography>
        </Box>
        <Chip size="small" color={d.expired ? 'error' : 'warning'} variant="outlined" label={`${d.expired ? 'Expired' : 'Expires'} ${new Date(d.expiresAt).toLocaleDateString()}`} />
      </Stack>)}
    </Stack>
  </CardContent></Card>;
}

