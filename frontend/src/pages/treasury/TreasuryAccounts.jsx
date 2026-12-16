/*
 * Bank, cash and mobile money accounts as Treasury sees them: balance, the
 * minimum kept and restricted cash held back, what is committed to payments
 * and transfers, and what is available. Tap an account to see the breakdown.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import PhoneIcon from '@mui/icons-material/PhoneAndroidOutlined';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import CheckIcon from '@mui/icons-material/TaskAltOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import { api } from '../../api/client.js';
import { Facts, IconTile, PageHero, Paging, Picker, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { RESTRICTION_LABEL, day, errorText, money } from './_ui.jsx';

const KIND = { BANK: 'Bank', CASH: 'Cash', MOBILE_MONEY: 'Mobile money' };
const KIND_ICON = { BANK: BankIcon, CASH: CashIcon, MOBILE_MONEY: PhoneIcon };
const PAGE_SIZE = 10;

export default function TreasuryAccounts() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [company, setCompany] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  useEffect(() => { api.get('/treasury/accounts', { _silent: true }).then((r) => setRows(r.data.data || [])).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the accounts.')); }); }, []);
  useEffect(() => { setPage(1); }, [q, kind, company]);

  const all = rows || [];
  const companies = useMemo(() => [...new Set(all.map((a) => a.company).filter(Boolean))].sort(), [all]);
  const filtered = all.filter((a) => (!kind || a.kind === kind) && (!company || a.company === company)
    && (!q.trim() || `${a.name} ${a.bankName || ''} ${a.accountNumber || ''} ${a.company || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // Figures in the currency holding the most cash.
  const sums = useMemo(() => {
    const by = {};
    for (const a of all) {
      const x = by[a.currency] || (by[a.currency] = { balance: 0, held: 0, committed: 0, available: 0 });
      x.balance += a.balance; x.held += (a.minimum || 0) + (a.restricted || 0); x.committed += a.committed; x.available += a.available;
    }
    return Object.entries(by).sort((x, y) => y[1].balance - x[1].balance);
  }, [all]);
  const [ccy, t] = sums[0] || ['TZS', null];

  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={BankIcon} art="bank" title="Bank & cash accounts" subtitle="The same accounts Finance keeps under Cash & Bank, with what each one can really pay." />
      {error && <Alert severity="error">{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={WalletIcon} label={`Balance · ${ccy}`} tone="primary" value={t ? money(t.balance, ccy) : '—'} size={21} hint={sums.length > 1 ? `${sums.length - 1} other currenc${sums.length === 2 ? 'y' : 'ies'} below` : null} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={LockIcon} label="Held back" tone="warning" value={t ? money(t.held, ccy) : '—'} size={21} hint="Minimum balances and restricted cash" /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={ClockIcon} label="Committed" tone="info" value={t ? money(t.committed, ccy) : '—'} size={21} hint="Payments and transfers on their way" /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={CheckIcon} label="Available" tone={t && t.available < 0 ? 'error' : 'success'} value={t ? money(t.available, ccy) : '—'} size={21} /></Grid>
      </Grid>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
        <SearchField value={q} onChange={setQ} placeholder="Search account, bank or number" />
        <Picker label="Kind" value={kind} onChange={setKind} options={{ '': 'Every kind', ...KIND }} icon={<CategoryIcon fontSize="small" />} />
        {companies.length > 1 && <Picker label="Company" value={company} onChange={setCompany} options={{ '': 'Every company', ...Object.fromEntries(companies.map((c) => [c, c])) }} icon={<BusinessIcon fontSize="small" />} />}
      </Stack>

      <TableCard>
        {!rows ? <LinearProgress sx={{ m: 2 }} /> : !filtered.length ? <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{all.length ? 'Nothing matches.' : 'No open accounts.'}</Typography> : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Account</TableCell><TableCell>Company</TableCell><TableCell align="right">Balance</TableCell><TableCell align="right">Held back</TableCell><TableCell align="right">Committed</TableCell><TableCell align="right">Available</TableCell></TableRow></TableHead>
                <TableBody>
                  {shown.map((a) => (
                    <TableRow key={a.id} hover onClick={() => setOpen(a)} sx={{ cursor: 'pointer' }}>
                      <TableCell>
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <IconTile icon={KIND_ICON[a.kind] || BankIcon} />
                          <Box><Typography variant="body2" fontWeight={900}>{a.name}</Typography><Typography variant="caption" color="text.secondary">{[KIND[a.kind] || a.kind, a.bankName, a.accountNumber].filter(Boolean).join(' · ')}</Typography></Box>
                        </Stack>
                      </TableCell>
                      <TableCell>{a.company}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800, color: a.balance < 0 ? 'error.main' : undefined }}>{money(a.balance, a.currency)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{(a.minimum || 0) + (a.restricted || 0) ? money((a.minimum || 0) + (a.restricted || 0), a.currency) : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{a.committed ? money(a.committed, a.currency) : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><TonePill style={{ label: money(a.available, a.currency), color: a.available < 0 ? 'error' : 'success' }} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={filtered.length} pageSize={PAGE_SIZE} onChange={setPage} noun="account" />
          </>
        )}
      </TableCard>

      <SidePanel open={!!open} onClose={() => setOpen(null)} title={open?.name || 'Account'}
        actions={open && <Button variant="contained" disableElevation onClick={() => navigate('/treasury/liquidity')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', flex: 1 }}>Manage minimums and restrictions</Button>}>
        {open && (
          <Stack spacing={2.25}>
            <Facts rows={[['Kind', KIND[open.kind] || open.kind], ['Bank', open.bankName], ['Number', open.accountNumber], ['Company', open.company], ['Currency', open.currency]]} />
            <Box sx={{ p: 2, borderRadius: '16px', bgcolor: 'action.hover' }}>
              <Facts labelWidth={150} rows={[
                ['Balance', money(open.balance, open.currency)],
                ['Minimum kept', open.minimum ? `− ${money(open.minimum, open.currency)}` : '—'],
                ['Restricted', open.restricted ? `− ${money(open.restricted, open.currency)}` : '—'],
                ['Committed', open.committed ? `− ${money(open.committed, open.currency)}` : '—'],
                ['Available', <Typography key="v" component="span" fontWeight={900} color={open.available < 0 ? 'error.main' : 'success.main'}>{money(open.available, open.currency)}</Typography>],
              ]} />
            </Box>
            {!!open.holds?.length && (
              <Box>
                <Typography variant="caption" fontWeight={900} color="text.secondary">HELD BACK</Typography>
                <Stack spacing={1} sx={{ mt: 0.75 }}>
                  {open.holds.map((h) => (
                    <Stack key={h.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800} noWrap>{h.label}</Typography>
                        <Typography variant="caption" color="text.secondary">{h.type === 'GUARANTEE_MARGIN' ? 'Guarantee margin' : RESTRICTION_LABEL[h.kind] || h.kind}{h.endDate ? ` · until ${day(h.endDate)}` : ''}</Typography>
                      </Box>
                      <Typography variant="body2" fontWeight={900}>{money(h.amount, open.currency)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            )}
          </Stack>
        )}
      </SidePanel>
    </Stack>
  );
}
