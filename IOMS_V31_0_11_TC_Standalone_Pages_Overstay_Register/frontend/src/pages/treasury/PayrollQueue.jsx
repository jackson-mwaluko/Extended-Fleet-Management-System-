import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Table, TableHead, TableRow, TableCell, TableBody, Chip, Typography, Button } from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money, STATUS_COLOR, pretty } from './_shared.js';

export default function PayrollQueue() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api.get('/treasury/payroll-queue').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const resend = async (runId) => {
    try { await api.post(`/treasury/payroll-queue/${runId}/resend`); toast.success('Re-sent to treasury'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <Box>
      <PageHeader title="Payroll Payment Queue" subtitle="Approved and locked payroll runs handed to Treasury for disbursement. Individual salary figures are shown only to users with salary-view access." />
      <Card variant="outlined"><CardContent>
        {loading ? <Typography color="text.secondary">Loading…</Typography>
          : !rows.length ? <EmptyState title="No payroll in the queue" subtitle="Once HR submits payroll and it clears FM → GM → GCFO/GCEO approval and is locked, it lands here for payment." />
            : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Period</TableCell><TableCell>Reference</TableCell><TableCell align="right">Employees</TableCell>
                    <TableCell align="right">Net total</TableCell><TableCell>Status</TableCell><TableCell align="right">Paid</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>{r.payrollPeriod || '—'}</TableCell>
                        <TableCell><Typography variant="body2" fontWeight={700}>{r.payrollReference || r.approvalReference || '—'}</Typography></TableCell>
                        <TableCell align="right">{r.employeeCount}</TableCell>
                        <TableCell align="right"><Typography fontWeight={700}>{money(r.totalNet, r.currency)}</Typography></TableCell>
                        <TableCell><Chip size="small" label={pretty(r.paymentRequest?.status || r.treasuryStatus)} color={STATUS_COLOR[r.paymentRequest?.status || r.treasuryStatus] || 'default'} /></TableCell>
                        <TableCell align="right">{money(r.paidAmount, r.currency)}</TableCell>
                        <TableCell align="right"><Button size="small" onClick={() => resend(r.payrollRunId)}>Resend</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
      </CardContent></Card>
    </Box>
  );
}
