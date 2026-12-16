/*
 * Petty cash funds: each a cash account with a custodian, a float and a
 * low-balance level. A fund below its float is topped up from the Treasury
 * queue like any other payment (prepared, released by someone else, paid).
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, LinearProgress, MenuItem, Stack, Switch, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import FundIcon from '@mui/icons-material/SavingsOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import TopUpIcon from '@mui/icons-material/AddCardOutlined';
import LowIcon from '@mui/icons-material/BatteryAlertOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PersonPicker } from '../../components/docCentre/docUi.jsx';
import { ActionButton, Facts, IconTile, PageHero, Picker, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { errorText, money } from './_ui.jsx';

const sumBy = (rows, key) => {
  const by = {};
  for (const f of rows) by[f.currency] = (by[f.currency] || 0) + Number(f[key] || 0);
  return Object.entries(by).filter(([, v]) => v).sort((x, y) => y[1] - x[1]);
};
const Money = ({ list }) => (!list.length ? '—' : <Box>{list.map(([c, v]) => <Box key={c} sx={{ whiteSpace: 'nowrap' }}>{money(v, c)}</Box>)}</Box>);

/** How full a fund is, against its float. */
function Level({ f }) {
  if (f.balance == null || !f.float) return null;
  const pct = Math.max(0, Math.min(100, (f.balance / f.float) * 100));
  return <LinearProgress variant="determinate" value={pct} color={f.low ? 'error' : pct < 60 ? 'warning' : 'success'} sx={{ height: 6, borderRadius: 3, mt: 0.75, maxWidth: 160, ml: 'auto' }} />;
}

export default function TreasuryPettyCash() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [state, setState] = useState('');
  const [openId, setOpenId] = useState(null);
  const load = () => api.get('/treasury/petty-cash', { _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [] }); setError(errorText(e, 'Could not load the funds.')); });
  useEffect(() => { load(); }, []);
  const toggle = async (f) => {
    try { await api.patch(`/treasury/petty-cash/${f.id}`, { isActive: !f.isActive }, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not change it.')); }
  };
  const all = data?.rows || [];
  const active = useMemo(() => all.filter((f) => f.isActive), [all]);
  const filtered = all.filter((f) => (!state || (state === 'LOW' ? f.low : state === 'TOPUP' ? f.topUp > 0 : state === 'OFF' ? !f.isActive : f.isActive))
    && (!q.trim() || `${f.name} ${f.custodian || ''} ${f.account || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const open = all.find((f) => f.id === openId) || null;

  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={WalletIcon} art="wallet" title="Petty cash" subtitle="Each fund is a cash account with a custodian. Below its float, a top-up waits in the Treasury queue; below its low level, the custodian and Treasury are told every morning."
        actions={data?.canManage ? <ActionButton startIcon={<AddIcon />} onClick={() => setEditing({})}>Add a fund</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={FundIcon} label="Funds in use" tone="primary" value={data ? active.length : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={CashIcon} label="Cash in the funds" tone="success" size={20} value={<Money list={sumBy(active, 'balance')} />} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={TopUpIcon} label="Top-ups waiting" tone="warning" size={20} value={<Money list={sumBy(active, 'topUp')} />} onClick={() => navigate('/treasury/queue')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={LowIcon} label="Below their low level" tone="error" value={data ? active.filter((f) => f.low).length : '—'} /></Grid>
      </Grid>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
        <SearchField value={q} onChange={setQ} placeholder="Search fund, custodian or account" />
        <Picker label="Show" value={state} onChange={setState} options={{ '': 'Every fund', ON: 'In use', LOW: 'Low', TOPUP: 'Needs a top-up', OFF: 'Not in use' }} icon={<FlagIcon fontSize="small" />} />
      </Stack>

      <TableCard>
        {!data ? <LinearProgress sx={{ m: 2 }} /> : !filtered.length ? <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{all.length ? 'Nothing matches.' : 'No petty cash funds yet.'}</Typography> : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Fund</TableCell><TableCell>Custodian</TableCell><TableCell align="right">Balance</TableCell><TableCell align="right">Float</TableCell><TableCell align="right">To top up</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {filtered.map((f) => (
                  <TableRow key={f.id} hover onClick={() => setOpenId(f.id)} sx={{ cursor: 'pointer', opacity: f.isActive ? 1 : 0.55 }}>
                    <TableCell>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <IconTile icon={WalletIcon} tone={f.low ? 'error' : 'primary'} />
                        <Box><Typography variant="body2" fontWeight={900}>{f.name}</Typography><Typography variant="caption" color="text.secondary">{f.account}</Typography></Box>
                      </Stack>
                    </TableCell>
                    <TableCell>{f.custodian || '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 900, color: f.low ? 'error.main' : undefined }}>
                      {f.balance == null ? '—' : money(f.balance, f.currency)}
                      {f.low && <Chip size="small" color="error" label="Low" sx={{ ml: 1, fontWeight: 800 }} />}
                      <Level f={f} />
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(f.float, f.currency)}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>low at {money(f.lowLevel, f.currency)}</Typography></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      {f.topUp > 0 ? <Button size="small" onClick={() => navigate('/treasury/queue')} sx={{ textTransform: 'none', fontWeight: 800 }}>{money(f.topUp, f.currency)} in the queue</Button> : '—'}
                    </TableCell>
                    <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                      {data.canManage && (
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                          <Button size="small" onClick={() => setEditing(f)} sx={{ textTransform: 'none' }}>Edit</Button>
                          <Switch size="small" checked={f.isActive} onChange={() => toggle(f)} inputProps={{ 'aria-label': `${f.name} in use` }} />
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>

      <SidePanel open={!!open} onClose={() => setOpenId(null)} title={open?.name || 'Fund'}
        actions={open && (
          <>
            {data?.canManage && <Button variant="outlined" onClick={() => { setEditing(open); setOpenId(null); }} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Edit</Button>}
            {open.topUp > 0 && <Button variant="contained" disableElevation onClick={() => navigate('/treasury/queue')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', flex: 1 }}>Top up from the queue</Button>}
          </>
        )}>
        {open && (
          <Stack spacing={2.25}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: 26, color: open.low ? 'error.main' : 'text.primary' }}>{open.balance == null ? '—' : money(open.balance, open.currency)}</Typography>
              <Stack direction="row" spacing={0.75}>
                <TonePill style={{ label: open.isActive ? 'In use' : 'Not in use', color: open.isActive ? 'success' : 'info' }} />
                {open.low && <TonePill style={{ label: 'Below its low level', color: 'error' }} />}
              </Stack>
              <Level f={open} />
            </Box>
            <Facts labelWidth={130} rows={[
              ['Custodian', open.custodian], ['Cash account', open.account], ['Float', money(open.float, open.currency)], ['Low level', money(open.lowLevel, open.currency)],
              ['To top up', open.topUp > 0 ? `${money(open.topUp, open.currency)} (waiting in the queue)` : 'Nothing'],
            ]} />
            <Typography variant="body2" color="text.secondary">Spending is recorded by Finance as expenses paid from the fund's cash account. Top-ups are paid by Treasury like any other payment: prepared, released by someone else, then confirmed.</Typography>
          </Stack>
        )}
      </SidePanel>

      {editing && <FundDialog fund={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Stack>
  );
}

function FundDialog({ fund, onClose, onSaved }) {
  const isNew = !fund.id;
  const [form, setForm] = useState({ name: fund.name || '', accountId: fund.accountId || '', float: fund.float ?? '', lowLevel: fund.lowLevel ?? '' });
  const [custodian, setCustodian] = useState(fund.custodianId ? { id: fund.custodianId, name: fund.custodian } : null);
  const [accounts, setAccounts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (isNew) api.get('/treasury/accounts', { _silent: true }).then((r) => setAccounts((r.data.data || []).filter((a) => a.kind === 'CASH'))).catch(() => null); }, [isNew]);
  const save = async () => {
    setBusy(true); setError('');
    const body = { name: form.name, float: Number(form.float), lowLevel: Number(form.lowLevel || 0), custodianId: custodian?.id || null, ...(isNew ? { accountId: form.accountId } : {}) };
    try {
      if (isNew) await api.post('/treasury/petty-cash', body, { _silent: true }); else await api.patch(`/treasury/petty-cash/${fund.id}`, body, { _silent: true });
      onSaved();
    } catch (e) { setError(errorText(e, 'Could not save the fund.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{isNew ? 'Add a petty cash fund' : `Edit ${fund.name}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Head office petty cash" />
          {isNew && (
            <TextField select size="small" label="Cash account" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}
              helperText={accounts.length ? 'The fund\'s own cash account (Finance → Cash & Bank).' : 'No cash accounts: Finance adds one under Cash & Bank (kind Cash).'}>
              {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.company} ({a.currency})</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" type="number" label="Float (topped up to)" value={form.float} onChange={(e) => setForm({ ...form, float: e.target.value })} fullWidth />
            <TextField size="small" type="number" label="Low-balance level" value={form.lowLevel} onChange={(e) => setForm({ ...form, lowLevel: e.target.value })} fullWidth />
          </Stack>
          <Box>
            <Typography variant="body2" sx={{ mb: 0.5 }}>Custodian{custodian ? `: ${custodian.name}` : ''}</Typography>
            {custodian ? <Button size="small" onClick={() => setCustodian(null)}>Change</Button> : <PersonPicker label="Choose the custodian" onPick={setCustodian} />}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.name.trim() || !(Number(form.float) > 0) || (isNew && !form.accountId)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
