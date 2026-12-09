/*
 * What a locked payroll handed to Finance: the payroll journal (on Finance
 * posting keys), statutory payables with due dates, net pay batches, and
 * driver payroll cost shared across trucks. Finance pays them under
 * Finance → Payables → Payroll.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Chip, Grid, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { api } from '../../api/client.js';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const KEY_LABEL = {
  PAYROLL_EXPENSE: 'Salaries & wages', PAYROLL_EMPLOYER: 'Employer contributions', FLEET_PAYABLE: 'Driver & trip claims payable',
  PAYE_PAYABLE: 'PAYE payable', NSSF_PAYABLE: 'NSSF payable', SDL_PAYABLE: 'SDL payable', WCF_PAYABLE: 'WCF payable', HESLB_PAYABLE: 'HESLB payable',
  HEALTH_PAYABLE: 'Health insurance payable', NET_PAY_PAYABLE: 'Net salaries payable', STAFF_RECEIVABLE: 'Staff loans & advances', STAFF_RECOVERIES: 'Staff recoveries & other deductions',
};
const TYPE_LABEL = { NHIF: 'Health insurance' };

function Section({ title, children }) {
  return <Box sx={{ mb: 3 }}><Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>{title}</Typography>{children}</Box>;
}

export default function RunFinance({ runId, status }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    api.get(`/payroll/runs/${runId}/finance`, { _silent: true }).then((r) => live && setData(r.data.data)).catch(() => live && setError(true));
    return () => { live = false; };
  }, [runId, status]);

  if (error) return <Alert severity="error">Could not load the Finance hand-off.</Alert>;
  if (!data) return <Typography color="text.secondary">Loading…</Typography>;
  if (!data.journal) return <Typography color="text.secondary">Nothing goes to Finance until the payroll is locked.</Typography>;

  return (
    <Box>
      {status === 'REVERSED' && <Alert severity="warning" sx={{ mb: 2 }}>This payroll was reversed. The accounting export posts a reversing entry on the reversal date.</Alert>}
      <Grid container spacing={3}>
        <Grid item xs={12} md={6}>
          <Section title={`Journal ${data.journal.reference}`}>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>Posted on {day(data.journal.postingDate)} with the Finance accounting export, using the company's GL mapping.</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Debit</TableCell><TableCell align="right">Credit</TableCell></TableRow></TableHead>
              <TableBody>
                {data.journal.lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell><Typography variant="body2">{KEY_LABEL[l.account] || l.account}</Typography><Typography variant="caption" color="text.secondary">{l.description}</Typography></TableCell>
                    <TableCell align="right">{Number(l.debit) ? money(l.debit) : ''}</TableCell>
                    <TableCell align="right">{Number(l.credit) ? money(l.credit) : ''}</TableCell>
                  </TableRow>
                ))}
                <TableRow><TableCell><b>Total</b></TableCell><TableCell align="right"><b>{money(data.journal.totalDebit)}</b></TableCell><TableCell align="right"><b>{money(data.journal.totalCredit)}</b></TableCell></TableRow>
              </TableBody>
            </Table>
          </Section>
        </Grid>
        <Grid item xs={12} md={6}>
          <Section title="Statutory payments">
            {data.liabilities.length === 0 ? <Typography color="text.secondary">None.</Typography> : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Type</TableCell><TableCell>Pay to</TableCell><TableCell>Due</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.liabilities.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{TYPE_LABEL[l.type] || l.type}</TableCell><TableCell>{l.payee}</TableCell><TableCell>{day(l.dueDate)}</TableCell>
                      <TableCell align="right">{money(l.amount)}</TableCell>
                      <TableCell><Chip size="small" label={l.status === 'PAID' ? `Paid ${day(l.paidAt)}` : l.status.toLowerCase()} color={l.status === 'PAID' ? 'success' : 'default'} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
          <Section title="Net pay batches">
            {data.batches.length === 0 ? <Typography color="text.secondary">No bank file generated yet.</Typography> : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Batch</TableCell><TableCell align="right">Employees</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.batches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>{b.reference}</TableCell><TableCell align="right">{b.count}</TableCell><TableCell align="right">{money(b.totalAmount)}</TableCell>
                      <TableCell><Chip size="small" label={b.status === 'PAID' ? `Paid ${day(b.paidAt)}` : b.status.toLowerCase()} color={b.status === 'PAID' ? 'success' : 'default'} variant={b.status === 'CANCELLED' ? 'outlined' : 'filled'} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>Finance records these payments under Finance → Payables → Payroll.</Typography>
          </Section>
          <Section title="Driver payroll cost by truck">
            {data.trucks.length === 0 ? <Typography color="text.secondary">No drivers in this payroll.</Typography> : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Truck</TableCell><TableCell align="right">Drivers</TableCell><TableCell align="right">Days</TableCell><TableCell align="right">Cost</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.trucks.map((t) => (
                    <TableRow key={t.vehicleId || 'none'}>
                      <TableCell>{t.registration || <Typography variant="body2" color="text.secondary">Not on a truck</Typography>}</TableCell>
                      <TableCell align="right">{t.drivers}</TableCell><TableCell align="right">{t.days}</TableCell><TableCell align="right">{money(t.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </Grid>
      </Grid>
    </Box>
  );
}
