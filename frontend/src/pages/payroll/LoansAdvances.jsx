import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Card, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs } from '@mui/material';
import LoanIcon from '@mui/icons-material/HandshakeOutlined';
import AdvanceIcon from '@mui/icons-material/FastForwardOutlined';
import BalanceIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import MonthIcon from '@mui/icons-material/EventRepeatOutlined';
import { api } from '../../api/client.js';
import { Foot, HR, HrPageHeader, Kpi, fit, hrButtonSx, hrCard, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PayEmpty, Person, StatusPill, tabsSx } from './payrollUi.jsx';
import { money, empName } from './payrollLookups.js';

const sum = (list, pick) => list.reduce((t, x) => t + Number(pick(x) || 0), 0);
const isLive = (x) => Number(x.outstanding || 0) > 0;

// Balances payroll recovers. Loans and advances are requested and approved in
// their own workflow; each run deducts the lesser of the instalment and the
// balance, and locking the run books the repayment.
export default function LoansAdvances() {
  const [tab, setTab] = useState(0);
  const [loans, setLoans] = useState([]);
  const [advances, setAdvances] = useState([]);
  useEffect(() => {
    api.get('/payroll/loans').then((r) => setLoans(r.data?.data || [])).catch(() => {});
    api.get('/payroll/advances').then((r) => setAdvances(r.data?.data || [])).catch(() => {});
  }, []);
  const person = (x) => <Person name={empName(x.employee) || x.employeeId} sub={x.employee?.employeeNo} />;
  const loanOut = sum(loans, (l) => l.outstanding);
  const advOut = sum(advances, (a) => a.outstanding);
  const monthly = sum(loans.filter(isLive), (l) => Math.min(Number(l.installment || 0), Number(l.outstanding || 0)))
    + sum(advances.filter(isLive), (a) => Math.min(Number(a.installment || 0), Number(a.outstanding || 0)));
  const head = (cells) => <TableHead><TableRow>{cells.map(([h, right]) => <TableCell key={h} align={right ? 'right' : 'left'}>{h}</TableCell>)}</TableRow></TableHead>;
  return (
    <Box>
      <HrPageHeader icon={BalanceIcon} title="Loans & advances" subtitle="What payroll is recovering, and what is left"
        actions={<Button component={RouterLink} to="/advances/approvals" variant="outlined" sx={hrButtonSx}>Approvals</Button>} />
      <Box sx={fit(220)}>
        <Kpi icon={LoanIcon} color={HR.primary} label="Loans outstanding" value={money(loanOut)}><Foot>{`${loans.filter(isLive).length} of ${loans.length} still repaying`}</Foot></Kpi>
        <Kpi icon={AdvanceIcon} color={HR.blue} label="Advances outstanding" value={money(advOut)}><Foot>{`${advances.filter(isLive).length} of ${advances.length} still repaying`}</Foot></Kpi>
        <Kpi icon={MonthIcon} color={HR.orange} label="Recovered each month" value={money(monthly)}><Foot>Instalments in the next run</Foot></Kpi>
      </Box>
      <Alert severity="info" sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>New loans and advances are requested by employees and approved in the loans and advances workflow. Payroll takes the instalment or the balance, whichever is smaller.</Alert>
      <Card sx={hrCard}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={tabsSx}>
          <Tab label={`Loans (${loans.length})`} /><Tab label={`Advances (${advances.length})`} />
        </Tabs>
        <Box sx={{ p: 2.25, overflowX: 'auto' }}>
          {tab === 0 ? (
            loans.length === 0 ? <PayEmpty icon={LoanIcon} title="No loans" />
              : (
                <Table size="small" sx={hrTableSx}>
                  {head([['Ref'], ['Employee'], ['Principal', 1], ['Instalment', 1], ['Outstanding', 1], ['From'], ['Status']])}
                  <TableBody>{loans.map((l) => <TableRow key={l.id} hover><TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{l.reference}</TableCell><TableCell>{person(l)}</TableCell><TableCell align="right">{money(l.principal)}</TableCell><TableCell align="right">{money(l.installment)}</TableCell><TableCell align="right" sx={{ fontWeight: 850 }}>{money(l.outstanding)}</TableCell><TableCell>{l.startPeriod || '—'}</TableCell><TableCell><StatusPill status={l.status} /></TableCell></TableRow>)}</TableBody>
                </Table>
              )
          ) : (
            advances.length === 0 ? <PayEmpty icon={AdvanceIcon} title="No advances" />
              : (
                <Table size="small" sx={hrTableSx}>
                  {head([['Ref'], ['Employee'], ['Amount', 1], ['Instalment', 1], ['Outstanding', 1], ['From'], ['Status']])}
                  <TableBody>{advances.map((a) => <TableRow key={a.id} hover><TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{a.reference}</TableCell><TableCell>{person(a)}</TableCell><TableCell align="right">{money(a.approvedAmount ?? a.requestedAmount)}</TableCell><TableCell align="right">{money(a.installment)}</TableCell><TableCell align="right" sx={{ fontWeight: 850 }}>{money(a.outstanding)}</TableCell><TableCell>{a.firstRecoveryPeriod || '—'}</TableCell><TableCell><StatusPill status={a.status} /></TableCell></TableRow>)}</TableBody>
                </Table>
              )
          )}
        </Box>
      </Card>
    </Box>
  );
}
