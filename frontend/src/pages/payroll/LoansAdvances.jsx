import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, Typography } from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { money, label, empName } from './payrollLookups.js';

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
  const person = (x) => <><Typography variant="body2" fontWeight={600}>{empName(x.employee) || x.employeeId}</Typography><Typography variant="caption" color="text.secondary">{x.employee?.employeeNo}</Typography></>;
  return (
    <Box>
      <PageHeader title="Loans & advances" subtitle="What payroll is recovering, and what is left"
        action={<Button component={RouterLink} to="/advances/approvals" variant="outlined">Approvals</Button>} />
      <Alert severity="info" sx={{ mb: 2 }}>New loans and advances are requested by employees and approved in the loans and advances workflow. Payroll takes the instalment or the balance, whichever is smaller.</Alert>
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ px: 2, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
          <Tab label={`Loans (${loans.length})`} /><Tab label={`Advances (${advances.length})`} />
        </Tabs>
        <CardContent>
          {tab === 0 ? (
            loans.length === 0 ? <EmptyState title="No loans" />
              : <Table size="small"><TableHead><TableRow><TableCell>Ref</TableCell><TableCell>Employee</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Instalment</TableCell><TableCell align="right">Outstanding</TableCell><TableCell>From</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{loans.map((l) => <TableRow key={l.id}><TableCell>{l.reference}</TableCell><TableCell>{person(l)}</TableCell><TableCell align="right">{money(l.principal)}</TableCell><TableCell align="right">{money(l.installment)}</TableCell><TableCell align="right"><b>{money(l.outstanding)}</b></TableCell><TableCell>{l.startPeriod || '—'}</TableCell><TableCell><Chip size="small" label={label(l.status)} /></TableCell></TableRow>)}</TableBody></Table>
          ) : (
            advances.length === 0 ? <EmptyState title="No advances" />
              : <Table size="small"><TableHead><TableRow><TableCell>Ref</TableCell><TableCell>Employee</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Instalment</TableCell><TableCell align="right">Outstanding</TableCell><TableCell>From</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{advances.map((a) => <TableRow key={a.id}><TableCell>{a.reference}</TableCell><TableCell>{person(a)}</TableCell><TableCell align="right">{money(a.approvedAmount ?? a.requestedAmount)}</TableCell><TableCell align="right">{money(a.installment)}</TableCell><TableCell align="right"><b>{money(a.outstanding)}</b></TableCell><TableCell>{a.firstRecoveryPeriod || '—'}</TableCell><TableCell><Chip size="small" label={label(a.status)} /></TableCell></TableRow>)}</TableBody></Table>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
