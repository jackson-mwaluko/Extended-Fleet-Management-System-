import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Table, TableHead, TableRow, TableCell, TableBody, Button, Chip, Tabs, Tab } from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const BANK_COLOR = { VERIFIED: 'success', UNVERIFIED: 'default', PENDING: 'warning', REJECTED: 'error' };

export default function StatutoryBank() {
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [tab, setTab] = useState(0);
  const [rules, setRules] = useState([]);
  const [accounts, setAccounts] = useState([]);

  const load = () => {
    api.get('/payroll/statutory-rules').then((r) => setRules(r.data?.data || [])).catch(() => {});
    api.get('/payroll/bank-accounts').then((r) => setAccounts(r.data?.data || [])).catch(() => {});
  };
  useEffect(load, []);

  const verify = async (accountId, decision) => { try { await api.post(`/payroll/bank-accounts/${accountId}/verify`, { decision }); toast('Updated', 'success'); load(); } catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); } };

  return (
    <Box>
      <PageHeader title="Statutory & Bank" subtitle="Statutory rules and bank-account verification" />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ px: 2, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
          <Tab label={`Statutory rules (${rules.length})`} /><Tab label={`Bank accounts (${accounts.length})`} />
        </Tabs>
        <CardContent>
          {tab === 0 ? (
            rules.length === 0 ? <EmptyState title="No statutory rules" subtitle="Run the payroll seed to load NSSF, SDL, WCF and HESLB." />
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Type</TableCell><TableCell>Rule</TableCell><TableCell align="right">Employee %</TableCell><TableCell align="right">Employer %</TableCell><TableCell>Scope</TableCell><TableCell>From</TableCell></TableRow></TableHead>
                  <TableBody>
                    {rules.map((r) => (
                      <TableRow key={r.id}><TableCell>{r.type}</TableCell><TableCell>{r.ruleName}</TableCell><TableCell align="right">{Number(r.employeeRate || 0)}</TableCell><TableCell align="right">{Number(r.employerRate || 0)}</TableCell><TableCell>{r.companyId ? 'Company' : <Chip size="small" label="Global" />}</TableCell><TableCell>{new Date(r.effectiveFrom).toLocaleDateString()}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
          ) : (
            accounts.length === 0 ? <EmptyState title="No bank accounts" />
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Account name</TableCell><TableCell>Bank</TableCell><TableCell>Account no.</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {accounts.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{a.accountName}</TableCell><TableCell>{a.bankName}</TableCell><TableCell>{a.accountNumber}</TableCell>
                        <TableCell><Chip size="small" color={BANK_COLOR[a.verificationStatus] || 'default'} label={a.verificationStatus} /></TableCell>
                        <TableCell align="right">{a.verificationStatus !== 'VERIFIED' && can('payroll.bank.manage') && <Button size="small" onClick={() => verify(a.id, 'APPROVE')}>Verify</Button>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
