/*
 * What a locked payroll handed to Finance: the payroll journal (on Finance
 * posting keys), statutory payables with due dates, net pay batches, and
 * driver payroll cost shared across trucks. Finance pays them under
 * Finance → Payables → Payroll.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import JournalIcon from '@mui/icons-material/MenuBookOutlined';
import StatIcon from '@mui/icons-material/AccountBalanceOutlined';
import BatchIcon from '@mui/icons-material/PaymentsOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { Empty, IconTile, Pill, fit, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { dayText } from './payrollUi.jsx';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = dayText;
const KEY_LABEL = {
  PAYROLL_EXPENSE: 'Salaries & wages', PAYROLL_EMPLOYER: 'Employer contributions', FLEET_PAYABLE: 'Driver & trip claims payable',
  PAYE_PAYABLE: 'PAYE payable', NSSF_PAYABLE: 'NSSF payable', SDL_PAYABLE: 'SDL payable', WCF_PAYABLE: 'WCF payable', HESLB_PAYABLE: 'HESLB payable',
  HEALTH_PAYABLE: 'Health insurance payable', NET_PAY_PAYABLE: 'Net salaries payable', STAFF_RECEIVABLE: 'Staff loans & advances', STAFF_RECOVERIES: 'Staff recoveries & other deductions',
};
const TYPE_LABEL = { NHIF: 'Health insurance' };

/** A titled block with a tinted icon, its table scrolling sideways on narrow screens. */
function Section({ icon, title, children }) {
  return (
    <Box sx={{ mb: 3, minWidth: 0 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <IconTile icon={icon} size={30} />
        <Typography component="h3" sx={{ fontSize: TYPE.cardTitle, fontWeight: 850 }}>{title}</Typography>
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>{children}</Box>
    </Box>
  );
}
const note = { fontSize: TYPE.small, color: 'text.secondary' };
const paidPill = (status, paidAt) => (status === 'PAID' ? <Pill tone="success">{`Paid ${day(paidAt)}`}</Pill> : <Pill tone={status === 'CANCELLED' ? 'error' : 'warning'}>{status.toLowerCase()}</Pill>);

export default function RunFinance({ runId, status }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    api.get(`/payroll/runs/${runId}/finance`, { _silent: true }).then((r) => live && setData(r.data.data)).catch(() => live && setError(true));
    return () => { live = false; };
  }, [runId, status]);

  if (error) return <Alert severity="error" sx={{ borderRadius: '12px', fontSize: TYPE.body }}>Could not load the Finance hand-off.</Alert>;
  if (!data) return <Empty>Loading…</Empty>;
  if (!data.journal) return <Empty>Nothing goes to Finance until the payroll is locked.</Empty>;

  return (
    <Box>
      {status === 'REVERSED' && <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>This payroll was reversed. The accounting export posts a reversing entry on the reversal date.</Alert>}
      <Box sx={{ ...fit(420, 3), mb: 0 }}>
        <Box sx={{ minWidth: 0 }}>
          <Section icon={JournalIcon} title={`Journal ${data.journal.reference}`}>
            <Typography sx={{ ...note, mb: 1 }}>Posted on {day(data.journal.postingDate)} with the Finance accounting export, using the company's GL mapping.</Typography>
            <Table size="small" sx={hrTableSx}>
              <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Debit</TableCell><TableCell align="right">Credit</TableCell></TableRow></TableHead>
              <TableBody>
                {data.journal.lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 650 }}>{KEY_LABEL[l.account] || l.account}</Typography><Typography sx={note}>{l.description}</Typography></TableCell>
                    <TableCell align="right">{Number(l.debit) ? money(l.debit) : ''}</TableCell>
                    <TableCell align="right">{Number(l.credit) ? money(l.credit) : ''}</TableCell>
                  </TableRow>
                ))}
                <TableRow sx={{ '& td': { fontWeight: 850, bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}><TableCell><b>Total</b></TableCell><TableCell align="right"><b>{money(data.journal.totalDebit)}</b></TableCell><TableCell align="right"><b>{money(data.journal.totalCredit)}</b></TableCell></TableRow>
              </TableBody>
            </Table>
          </Section>
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Section icon={StatIcon} title="Statutory payments">
            {data.liabilities.length === 0 ? <Typography sx={note}>None.</Typography> : (
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>Type</TableCell><TableCell>Pay to</TableCell><TableCell>Due</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.liabilities.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{TYPE_LABEL[l.type] || l.type}</TableCell><TableCell>{l.payee}</TableCell><TableCell>{day(l.dueDate)}</TableCell>
                      <TableCell align="right">{money(l.amount)}</TableCell>
                      <TableCell>{paidPill(l.status, l.paidAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
          <Section icon={BatchIcon} title="Net pay batches">
            {data.batches.length === 0 ? <Typography sx={note}>No bank file generated yet.</Typography> : (
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>Batch</TableCell><TableCell align="right">Employees</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.batches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>{b.reference}</TableCell><TableCell align="right">{b.count}</TableCell><TableCell align="right">{money(b.totalAmount)}</TableCell>
                      <TableCell>{paidPill(b.status, b.paidAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Typography sx={{ ...note, mt: 1 }}>Finance records these payments under Finance → Payables → Payroll.</Typography>
          </Section>
          <Section icon={TruckIcon} title="Driver payroll cost by truck">
            {data.trucks.length === 0 ? <Typography sx={note}>No drivers in this payroll.</Typography> : (
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>Truck</TableCell><TableCell align="right">Drivers</TableCell><TableCell align="right">Days</TableCell><TableCell align="right">Cost</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.trucks.map((t) => (
                    <TableRow key={t.vehicleId || 'none'}>
                      <TableCell>{t.registration || <Typography sx={note}>Not on a truck</Typography>}</TableCell>
                      <TableCell align="right">{t.drivers}</TableCell><TableCell align="right">{t.days}</TableCell><TableCell align="right">{money(t.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </Box>
      </Box>
    </Box>
  );
}
