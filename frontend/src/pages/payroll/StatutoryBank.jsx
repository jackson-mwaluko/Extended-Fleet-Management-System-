import { useEffect, useState } from 'react';
import { Box, Card, Table, TableHead, TableRow, TableCell, TableBody, Button, Tabs, Tab, Typography } from '@mui/material';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import RuleIcon from '@mui/icons-material/GavelOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import PendingIcon from '@mui/icons-material/HourglassTopOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { Foot, HR, HrPageHeader, Kpi, Pill, fit, hrButtonSx, hrCard, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PayEmpty, dayText, tabsSx } from './payrollUi.jsx';

const BANK_TONE = { VERIFIED: 'success', UNVERIFIED: 'info', PENDING: 'warning', REJECTED: 'error' };
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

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

  const verify = async (accountId, decision) => { try { await api.post(`/payroll/bank-accounts/${accountId}/verify`, { decision }); toast.success('Updated'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const verified = accounts.filter((a) => a.verificationStatus === 'VERIFIED').length;

  return (
    <Box>
      <HrPageHeader icon={BankIcon} title="Statutory & Bank" subtitle="Statutory rules and bank-account verification" />
      <Box sx={fit(220)}>
        <Kpi icon={RuleIcon} color={HR.primary} label="Statutory rules" value={rules.length}><Foot>{`${rules.filter((r) => r.companyId).length} set by the company`}</Foot></Kpi>
        <Kpi icon={VerifiedIcon} color={HR.green} label="Verified accounts" value={verified}><Foot>{`of ${accounts.length} bank accounts`}</Foot></Kpi>
        <Kpi icon={PendingIcon} color={HR.orange} label="Awaiting verification" value={accounts.length - verified}><Foot>Checked before any bank file</Foot></Kpi>
      </Box>
      <Card sx={hrCard}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={tabsSx}>
          <Tab label={`Statutory rules (${rules.length})`} /><Tab label={`Bank accounts (${accounts.length})`} />
        </Tabs>
        <Box sx={{ p: 2.25, overflowX: 'auto' }}>
          {tab === 0 ? (
            rules.length === 0 ? <PayEmpty icon={RuleIcon} title="No statutory rules" subtitle="Run the payroll seed to load NSSF, SDL, WCF and HESLB." />
              : (
                <Table size="small" sx={hrTableSx}>
                  <TableHead><TableRow><TableCell>Type</TableCell><TableCell>Rule</TableCell><TableCell align="right">Employee %</TableCell><TableCell align="right">Employer %</TableCell><TableCell>Scope</TableCell><TableCell>From</TableCell></TableRow></TableHead>
                  <TableBody>
                    {rules.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell><Pill tone="primary">{r.type}</Pill></TableCell>
                        <TableCell sx={{ fontWeight: 650 }}>{r.ruleName}</TableCell>
                        <TableCell align="right">{Number(r.employeeRate || 0)}</TableCell>
                        <TableCell align="right">{Number(r.employerRate || 0)}</TableCell>
                        <TableCell>{r.companyId ? 'Company' : <Pill tone="info">Global</Pill>}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayText(r.effectiveFrom)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
          ) : (
            accounts.length === 0 ? <PayEmpty icon={BankIcon} title="No bank accounts" />
              : (
                <Table size="small" sx={hrTableSx}>
                  <TableHead><TableRow><TableCell>Account name</TableCell><TableCell>Bank</TableCell><TableCell>Account no.</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {accounts.map((a) => (
                      <TableRow key={a.id} hover>
                        <TableCell sx={{ fontWeight: 650 }}>{a.accountName}</TableCell><TableCell>{a.bankName}</TableCell>
                        <TableCell><Typography component="span" sx={{ fontSize: TYPE.body, fontVariantNumeric: 'tabular-nums' }}>{a.accountNumber}</Typography></TableCell>
                        <TableCell><Pill tone={BANK_TONE[a.verificationStatus] || 'info'}>{words(a.verificationStatus)}</Pill></TableCell>
                        <TableCell align="right">{a.verificationStatus !== 'VERIFIED' && can('payroll.bank.manage') && <Button size="small" variant="outlined" sx={{ ...hrButtonSx, height: 32, fontSize: TYPE.small }} onClick={() => verify(a.id, 'APPROVE')}>Verify</Button>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
          )}
        </Box>
      </Card>
    </Box>
  );
}
