import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Grid, Card, CardContent, Typography, Button, Chip, Stack } from '@mui/material';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import GroupsIcon from '@mui/icons-material/Groups2Outlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, EmptyState } from '../../components/common/ui.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const money = (n) => `TZS ${Number(n || 0).toLocaleString()}`;
const STATUS_COLOR = { DRAFT: 'default', CALCULATED: 'info', REVIEW_REQUIRED: 'warning', PENDING_HR_REVIEW: 'warning', PENDING_FINANCE_REVIEW: 'warning', PENDING_GENERAL_MANAGER_REVIEW: 'warning', PENDING_FINAL_APPROVAL: 'warning', APPROVED: 'success', LOCKED: 'primary', PAID: 'success', REVERSED: 'error', CANCELLED: 'error' };

export default function PayrollDashboard() {
  const nav = useNavigate();
  const { can } = usePayrollPermissions();
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { api.get('/payroll/runs').then((r) => setRuns(r.data?.data || [])).catch(() => setRuns([])).finally(() => setLoading(false)); }, []);

  const latest = runs[0];
  const openExceptions = runs.reduce((a, r) => a + (r.status === 'REVIEW_REQUIRED' ? 1 : 0), 0);

  return (
    <Box>
      <PageHeader title="Payroll" subtitle="Tanzania payroll processing, statutory compliance and payments"
        action={can('payroll.run.create') && <Button variant="contained" startIcon={<PaymentsIcon />} onClick={() => nav('/payroll/runs')}>Payroll Runs</Button>} />

      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Latest gross" value={latest ? money(latest.totalGross) : '—'} icon={PaymentsIcon} /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Latest net pay" value={latest ? money(latest.totalNet) : '—'} icon={AccountBalanceIcon} color="success" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Employees (latest)" value={latest ? latest.employeeCount : '—'} icon={GroupsIcon} color="info" /></Grid>
        <Grid item xs={12} sm={6} md={3}><StatCard label="Runs needing review" value={openExceptions} icon={WarningAmberIcon} color="warning" /></Grid>
      </Grid>

      <Card variant="outlined" sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="h6" fontWeight={700} gutterBottom>Recent payroll runs</Typography>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : runs.length === 0 ? <EmptyState title="No payroll runs yet" subtitle="Create a period and a run to get started." />
              : (
                <Stack spacing={1}>
                  {runs.slice(0, 8).map((r) => (
                    <Box key={r.id} onClick={() => nav(`/payroll/runs/${r.id}`)} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 1.5, borderRadius: 2, border: (t) => `1px solid ${t.palette.divider}`, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                      <Box>
                        <Typography fontWeight={600}>{r.reference}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.category || 'All staff'} · {r.employeeCount} employees</Typography>
                      </Box>
                      <Stack direction="row" spacing={2} alignItems="center">
                        <Typography variant="body2">{money(r.totalNet)}</Typography>
                        <Chip size="small" label={r.status.replaceAll('_', ' ')} color={STATUS_COLOR[r.status] || 'default'} />
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              )}
        </CardContent>
      </Card>
    </Box>
  );
}
