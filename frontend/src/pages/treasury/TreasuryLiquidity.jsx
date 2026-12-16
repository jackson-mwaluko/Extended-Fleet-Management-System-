/*
 * Cash and liquidity: what each account can really pay (balance less the
 * minimum kept, restricted cash and what is already committed), borrowing
 * headroom, the 13-week forecast with what only Treasury knows, and alerts.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Grid, IconButton, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import EditIcon from '@mui/icons-material/EditOutlined';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHero, PillTabs, StatCard, TableCard, tableSx } from '../../components/design/index.jsx';
import WaterIcon from '@mui/icons-material/WaterDropOutlined';
import PositionIcon from '@mui/icons-material/AccountBalanceOutlined';
import ForecastIcon from '@mui/icons-material/InsightsOutlined';
import AlertIcon from '@mui/icons-material/NotificationsActiveOutlined';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import CheckIcon from '@mui/icons-material/TaskAltOutlined';
import BorrowIcon from '@mui/icons-material/RequestQuoteOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import { FormDialog, RESTRICTION_LABEL, SEVERITY_COLOR, SOURCE_LABEL, day, errorText, money } from './_ui.jsx';

const TABS = ['position', 'forecast', 'alerts'];

export default function TreasuryLiquidity() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'position';
  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={WaterIcon} art="drop" title="Cash & liquidity" subtitle="What each account can really pay, what can still be borrowed, where cash is heading over the next 13 weeks, and what needs attention." />
      <PillTabs value={tab} onChange={(v) => setParams(v === 'position' ? {} : { tab: v })} tabs={[
        { key: 'position', label: 'Position', icon: PositionIcon },
        { key: 'forecast', label: 'Forecast', icon: ForecastIcon },
        { key: 'alerts', label: 'Alerts', icon: AlertIcon },
      ]} />
      {tab === 'position' && <Position />}
      {tab === 'forecast' && <Forecast />}
      {tab === 'alerts' && <Alerts />}
    </Stack>
  );
}

function Position() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [minimum, setMinimum] = useState(null);
  const [hold, setHold] = useState(false);
  const load = () => api.get('/treasury/liquidity/position', { _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData({ accounts: [], totals: {}, restrictions: [] }); setError(errorText(e, 'Could not load the position.')); });
  useEffect(() => { load(); }, []);
  const release = async (r) => {
    try { await api.post(`/treasury/restrictions/${r.id}/release`, {}, { _silent: true }); toast.success('Released: the cash is available again'); load(); } catch (e) { toast.error(errorText(e, 'Could not release it.')); }
  };
  if (!data) return <LinearProgress />;
  const currencies = Object.keys(data.totals || {});
  return (
    <Stack spacing={2}>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {currencies.map((c) => {
        const t = data.totals[c];
        return (
          <Grid container spacing={1.5} key={c}>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={WalletIcon} label={`Cash · ${c}`} tone="primary" size={19} value={money(t.balance, c)} /></Grid>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={LockIcon} label="Held back" tone="warning" size={19} value={money(t.minimum + t.restricted, c)} hint="Minimums and restricted cash" /></Grid>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={ClockIcon} label="Committed" tone="info" size={19} value={money(t.committed, c)} hint="Payments and transfers on their way" /></Grid>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={CheckIcon} label="Available" tone={t.available < 0 ? 'error' : 'success'} size={19} value={money(t.available, c)} /></Grid>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={BorrowIcon} label="Can still borrow" tone="info" size={19} value={money(t.headroom, c)} hint={t.drawn ? `${money(t.drawn, c)} drawn` : null} /></Grid>
            <Grid item xs={12} sm={6} md={4}><StatCard icon={LayersIcon} label="Total liquidity" tone="primary" size={19} value={money(t.liquidity, c)} hint="Available plus what can be borrowed" /></Grid>
          </Grid>
        );
      })}
      <TableCard>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Balance</TableCell><TableCell align="right">Minimum</TableCell><TableCell align="right">Restricted</TableCell><TableCell align="right">Committed</TableCell><TableCell align="right">Available</TableCell></TableRow></TableHead>
            <TableBody>
              {!data.accounts.length && <TableRow><TableCell colSpan={6} sx={{ textAlign: 'center', color: 'text.secondary', py: 4 }}>No bank or cash accounts for the companies Treasury runs.</TableCell></TableRow>}
              {data.accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell><Typography variant="body2" fontWeight={800}>{a.name}</Typography><Typography variant="caption" color="text.secondary">{[a.company, a.bankName, a.accountNumber].filter(Boolean).join(' · ')}</Typography></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: a.balance < 0 ? 'error.main' : undefined }}>{money(a.balance, a.currency)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {a.minimum ? money(a.minimum, a.currency) : '—'}
                    {data.canOperate && <IconButton size="small" aria-label={`Set the minimum balance of ${a.name}`} onClick={() => setMinimum(a)}><EditIcon fontSize="inherit" /></IconButton>}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {a.restricted ? <Tooltip title={a.holds.map((h) => `${h.label}: ${money(h.amount, a.currency)}`).join(' · ')}><span>{money(a.restricted, a.currency)}</span></Tooltip> : '—'}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{a.committed ? money(a.committed, a.currency) : '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 900, color: a.available < 0 ? 'error.main' : 'success.main' }}>{money(a.available, a.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </TableCard>
      <TableCard sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Box>
            <Typography fontWeight={900}>Restricted cash</Typography>
            <Typography variant="body2" color="text.secondary">Cash in an account that cannot be paid out: liens, escrow, court orders, deposits. Guarantee margins are added from Financing.</Typography>
          </Box>
          {data.canOperate && <Button variant="outlined" onClick={() => setHold(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Hold back cash</Button>}
        </Stack>
        {!data.restrictions.length ? <Typography variant="body2" color="text.secondary">Nothing is held back.</Typography> : (
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow><TableCell>Why</TableCell><TableCell>Account</TableCell><TableCell align="right">Amount</TableCell><TableCell>Until</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {data.restrictions.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><Chip size="small" label={RESTRICTION_LABEL[r.kind] || r.kind} sx={{ mr: 1 }} />{r.reason}{!r.active && <Chip size="small" variant="outlined" label="Not in force" sx={{ ml: 1 }} />}</TableCell>
                  <TableCell>{r.account}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.amount, r.currency)}</TableCell>
                  <TableCell>{r.endDate ? day(r.endDate) : 'Until released'}</TableCell>
                  <TableCell align="right">{data.canOperate && <Button size="small" onClick={() => release(r)} sx={{ textTransform: 'none' }}>Release</Button>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
      {minimum && <MinimumDialog account={minimum} onClose={() => setMinimum(null)} onSaved={() => { setMinimum(null); load(); }} />}
      {hold && <HoldDialog accounts={data.accounts} onClose={() => setHold(false)} onSaved={() => { setHold(false); load(); }} />}
    </Stack>
  );
}

function MinimumDialog({ account, onClose, onSaved }) {
  const [value, setValue] = useState(account.minimum || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await api.patch(`/treasury/accounts/${account.id}/minimum`, { minimumBalance: Number(value || 0) }, { _silent: true }); onSaved(); } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={`Minimum balance · ${account.name}`} onClose={onClose} onSubmit={save} busy={busy} error={error} disabled={!(Number(value) >= 0)}>
      <Typography variant="body2" color="text.secondary">Always kept in the account: payments and transfers can only use what is above it.</Typography>
      <TextField size="small" type="number" label={`Minimum (${account.currency})`} value={value} onChange={(e) => setValue(e.target.value)} />
    </FormDialog>
  );
}

function HoldDialog({ accounts, onClose, onSaved }) {
  const [form, setForm] = useState({ accountId: '', amount: '', kind: 'LIEN', reason: '', endDate: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setError('');
    try { await api.post('/treasury/restrictions', { ...form, amount: Number(form.amount), endDate: form.endDate || null }, { _silent: true }); onSaved(); } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title="Hold back cash" onClose={onClose} onSubmit={save} busy={busy} error={error} disabled={!form.accountId || !(Number(form.amount) > 0) || form.reason.trim().length < 3}>
      <TextField select size="small" label="Account" value={form.accountId} onChange={set('accountId')}>
        {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.company} ({a.currency})</MenuItem>)}
      </TextField>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="number" label="Amount" value={form.amount} onChange={set('amount')} fullWidth />
        <TextField select size="small" label="Kind" value={form.kind} onChange={set('kind')} fullWidth>
          {Object.entries(RESTRICTION_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </Stack>
      <TextField size="small" label="Why" value={form.reason} onChange={set('reason')} placeholder="e.g. Lien for the CRDB truck loan" />
      <TextField size="small" type="date" label="Until (optional)" InputLabelProps={{ shrink: true }} value={form.endDate} onChange={set('endDate')} helperText="Left empty, it holds until released." />
    </FormDialog>
  );
}

function Forecast() {
  const navigate = useNavigate();
  const [data, setData] = useState(undefined);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/treasury/liquidity/forecast', { _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData(null); setError(errorText(e, 'Could not load the forecast.')); }); }, []);
  if (data === undefined) return <LinearProgress />;
  if (!data) return error ? <Alert severity="error">{error}</Alert> : <Typography color="text.secondary">Switch Treasury on for a company to see its forecast.</Typography>;
  const c = data.currency;
  const floor = data.floor ?? 0;
  const short = data.belowFloor?.expected;
  const down = data.belowFloor?.downside;
  const ours = (data.lines || []).filter((l) => ['TREASURY_QUEUE', 'FACILITY', 'RECURRING'].includes(l.source));
  return (
    <Stack spacing={2}>
      {short
        ? <Alert severity="error">Cash is forecast at {money(short.closing, c)} in week {short.week} (from {short.from}): {money(short.gap, c)} below the {money(floor, c)} that must stay in the accounts. Arrange funding{data.headroom ? ` (${money(data.headroom, c)} can still be borrowed)` : ''} or move payments.</Alert>
        : down
          ? <Alert severity="warning">If customers pay 30 days late, cash falls below what must stay in week {down.week} (from {down.from}).</Alert>
          : <Alert severity="success">Cash stays above what must stay in the accounts for all 13 weeks{data.floor == null ? '' : ` (${money(floor, c)})`}.</Alert>}
      {data.floor == null && <Alert severity="info">An exchange rate is missing, so the minimums and restricted cash could not be counted.</Alert>}
      {(data.exceptions || []).map((x) => <Alert key={x.code} severity="info">{x.message}</Alert>)}
      <TableCard>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow><TableCell>Week</TableCell><TableCell align="right">Money in</TableCell><TableCell align="right">Money out</TableCell><TableCell align="right">Closing (expected)</TableCell><TableCell align="right">Closing (customers pay late)</TableCell></TableRow></TableHead>
            <TableBody>
              {data.weeks.map((w) => (
                <TableRow key={w.week} sx={{ bgcolor: (t) => (w.closingExpected < floor ? alpha(t.palette.error.main, 0.06) : undefined) }}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}><b>{w.week}</b> · {w.from}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(w.inExpected, c)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(w.outTotal, c)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 900, color: w.closingExpected < floor ? 'error.main' : undefined }}>{money(w.closingExpected, c)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: w.closingDownside < floor ? 'error.main' : 'text.secondary' }}>{money(w.closingDownside, c)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </TableCard>
      <Typography variant="body2" color="text.secondary">
        Opening: {money(data.opening?.total, c)} in the bank. Must stay: {money(floor, c)} (minimum balances and restricted cash).
        The forecast is Finance's 13-week cash forecast, with {ours.length} line{ours.length === 1 ? '' : 's'} only Treasury knows: other departments' payments in its queue, loan repayments and recurring payments not yet raised.
      </Typography>
      {!!ours.length && (
        <TableCard>
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow><TableCell>Added by Treasury</TableCell><TableCell>When</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
            <TableBody>
              {ours.map((l) => (
                <TableRow key={l.id} hover sx={{ cursor: l.link ? 'pointer' : 'default' }} onClick={() => l.link && navigate(l.link)}>
                  <TableCell><Typography variant="body2" fontWeight={700}>{l.label}</Typography><Typography variant="caption" color="text.secondary">{[SOURCE_LABEL[l.category] || (l.source === 'FACILITY' ? 'Loan repayment' : l.source === 'RECURRING' ? 'Recurring payment' : l.category), l.ref, l.note].filter(Boolean).join(' · ')}</Typography></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{l.date ? day(l.date) : 'Now'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(l.amount, l.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </Stack>
  );
}

function Alerts() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/treasury/liquidity/alerts', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the alerts.')); }); }, []);
  if (!rows) return <LinearProgress />;
  return (
    <Stack spacing={1}>
      {error && <Alert severity="error">{error}</Alert>}
      {!rows.length && !error && <Alert severity="success">Nothing needs attention. Treasury and the Group CFO are told each morning when something does.</Alert>}
      {rows.map((a) => (
        <Alert key={a.id} severity={SEVERITY_COLOR[a.severity] || 'info'} action={a.link ? <Button size="small" color="inherit" onClick={() => navigate(a.link)} sx={{ textTransform: 'none' }}>Open</Button> : null}>
          <Typography fontWeight={800} variant="body2">{a.title}{a.company ? ` · ${a.company}` : ''}</Typography>
          <Typography variant="body2">{a.message}</Typography>
        </Alert>
      ))}
    </Stack>
  );
}
