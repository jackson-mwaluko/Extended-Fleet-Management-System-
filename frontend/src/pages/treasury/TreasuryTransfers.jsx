/*
 * Transfers between the group's own accounts: inside one company or to
 * another group company. Released on the "Payment release" chain like a
 * payment (never by whoever prepared it), then completed with the bank's
 * reference. Intercompany balances show what group companies owe each other.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Grid, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api, downloadFile } from '../../api/client.js';
import SendForSignature from '../../components/docCentre/SendForSignature.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, IconTile, PageHero, Picker, PillTabs, SearchField, StatCard, TableCard, TonePill, tableSx } from '../../components/design/index.jsx';
import SwapIcon from '@mui/icons-material/SwapHorizOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import DoneIcon from '@mui/icons-material/CheckCircleOutline';
import GroupIcon from '@mui/icons-material/HubOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import AddIcon from '@mui/icons-material/Add';
import { FormDialog, PURPOSE_LABEL, ReasonPrompt, StatusChip, TRANSFER_STATUS, day, errorText, isoDay, money } from './_ui.jsx';

export default function TreasuryTransfers() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'intercompany' ? 'intercompany' : 'transfers';
  const openId = params.get('id');
  const [rows, setRows] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [canOperate, setCanOperate] = useState(false);
  const [creating, setCreating] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const count = (st) => (rows || []).filter((t) => t.status === st).length;
  const shownRows = (rows || []).filter((t) => (!status || t.status === status)
    && (!q.trim() || `${t.number} ${t.from.account} ${t.from.company} ${t.to.account} ${t.to.company} ${t.reason || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const load = () => api.get('/treasury/transfers', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the transfers.')); });
  useEffect(() => {
    load();
    api.get('/treasury/liquidity/position', { _silent: true }).then((r) => { setAccounts(r.data.data.accounts || []); setCanOperate(!!r.data.data.canOperate); }).catch(() => null);
  }, []);
  const openRow = (id) => setParams(id ? { ...(tab === 'intercompany' ? { tab } : {}), id } : (tab === 'intercompany' ? { tab } : {}));
  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={SwapIcon} art="swap" title="Transfers" subtitle="Move money between the group's own accounts. Someone other than the preparer releases it; it is committed on the paying account from the moment it is prepared."
        actions={canOperate ? <ActionButton startIcon={<AddIcon />} onClick={() => setCreating({})}>New transfer</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={HourglassIcon} label="Awaiting release" tone="warning" value={rows ? count('PENDING_APPROVAL') : '—'} onClick={() => { setParams({}); setStatus('PENDING_APPROVAL'); }} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={SendIcon} label="Released, to send" tone="info" value={rows ? count('APPROVED') : '—'} onClick={() => { setParams({}); setStatus('APPROVED'); }} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={DoneIcon} label="Completed this month" tone="success" value={rows ? (rows || []).filter((t) => t.status === 'COMPLETED' && t.completedAt && new Date(t.completedAt) >= monthStart).length : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={GroupIcon} label="Intercompany" tone="primary" value={rows ? (rows || []).filter((t) => t.kind === 'INTERCOMPANY').length : '—'} hint="Transfers between group companies" onClick={() => setParams({ tab: 'intercompany' })} /></Grid>
      </Grid>
      <PillTabs value={tab} onChange={(v) => setParams(v === 'transfers' ? {} : { tab: v })} tabs={[
        { key: 'transfers', label: 'Transfers', icon: SwapIcon, count: rows ? rows.length : null },
        { key: 'intercompany', label: 'Intercompany balances', icon: GroupIcon },
      ]} />
      {tab === 'transfers' && (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
          <SearchField value={q} onChange={setQ} placeholder="Search number, account, company or reason" />
          <Picker label="Status" value={status} onChange={setStatus} icon={<FlagIcon fontSize="small" />} options={{ '': 'Any status', ...Object.fromEntries(Object.entries(TRANSFER_STATUS).map(([k, v]) => [k, v.label])) }} />
        </Stack>
      )}
      {tab === 'transfers' ? (
        <TableCard>
          {!rows ? <LinearProgress sx={{ m: 2 }} /> : !shownRows.length ? <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{rows.length ? 'Nothing matches.' : 'No transfers yet.'}</Typography> : (
            <Box sx={{ overflowX: 'auto', px: 1, pt: 1, pb: 1 }}>
              <Table size="small" sx={tableSx}>
                <TableHead><TableRow><TableCell>Transfer</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell align="right">Amount</TableCell><TableCell>Date</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {shownRows.map((t) => (
                    <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => openRow(t.id)}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}><Stack direction="row" spacing={1.25} alignItems="center"><IconTile icon={t.kind === 'INTERCOMPANY' ? GroupIcon : SwapIcon} /><Box><Typography variant="body2" fontWeight={900}>{t.number}</Typography><Typography variant="caption" color="text.secondary">{t.kind === 'INTERCOMPANY' ? 'Intercompany' : 'Internal'} · {PURPOSE_LABEL[t.purpose] || t.purpose}</Typography></Box></Stack></TableCell>
                      <TableCell>{t.from.account}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t.from.company}</Typography></TableCell>
                      <TableCell>{t.to.account}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t.to.company}</Typography></TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800 }}>{money(t.amount, t.currency)}{t.toCurrency !== t.currency && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>→ {money(t.toAmount, t.toCurrency)}</Typography>}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(t.valueDate)}</TableCell>
                      <TableCell><TonePill style={{ label: TRANSFER_STATUS[t.status]?.label || t.status, color: TRANSFER_STATUS[t.status]?.color === 'default' ? 'info' : TRANSFER_STATUS[t.status]?.color || 'info' }} />{t.status === 'PENDING_APPROVAL' && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t.release.done} of {t.release.total} released</Typography>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
        </TableCard>
      ) : <Intercompany canOperate={canOperate} onSettle={(preset) => setCreating(preset)} />}
      {creating && <NewTransfer accounts={accounts} preset={creating} onClose={() => setCreating(null)} onSaved={(t) => { setCreating(null); load(); openRow(t.id); }} />}
      {openId && <TransferDialog id={openId} accounts={accounts} onClose={() => openRow(null)} onChanged={load} />}
    </Stack>
  );
}

function NewTransfer({ accounts, preset, onClose, onSaved, transfer = null }) {
  const [form, setForm] = useState({
    fromAccountId: transfer?.from.accountId || '', toAccountId: transfer?.to.accountId || '',
    amount: transfer?.amount ?? preset?.amount ?? '', toAmount: transfer?.toAmount ?? '', valueDate: isoDay(transfer?.valueDate || new Date()),
    purpose: transfer?.purpose || preset?.purpose || 'FUNDING', reason: transfer?.reason || preset?.reason || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const fromList = accounts.filter((a) => !preset?.fromCompanyId || a.companyId === preset.fromCompanyId);
  const toList = accounts.filter((a) => a.id !== form.fromAccountId && (!preset?.toCompanyId || a.companyId === preset.toCompanyId));
  const from = accounts.find((a) => a.id === form.fromAccountId);
  const to = accounts.find((a) => a.id === form.toAccountId);
  const crossCurrency = from && to && from.currency !== to.currency;
  const save = async () => {
    setBusy(true); setError('');
    const body = { ...form, amount: Number(form.amount), toAmount: crossCurrency ? Number(form.toAmount) : undefined };
    try {
      const r = transfer ? await api.patch(`/treasury/transfers/${transfer.id}`, body, { _silent: true }) : await api.post('/treasury/transfers', body, { _silent: true });
      onSaved(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not save the transfer.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={transfer ? `Fix ${transfer.number} and send it again` : 'New transfer'} onClose={onClose} onSubmit={save} busy={busy} error={error} submitLabel="Send for release"
      disabled={!form.fromAccountId || !form.toAccountId || !(Number(form.amount) > 0) || (crossCurrency && !(Number(form.toAmount) > 0))}>
      <TextField select size="small" label="From" value={form.fromAccountId} onChange={set('fromAccountId')} disabled={!!transfer}
        helperText={from ? `${money(from.available, from.currency)} available` : ' '}>
        {fromList.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.company} ({a.currency})</MenuItem>)}
      </TextField>
      <TextField select size="small" label="To" value={form.toAccountId} onChange={set('toAccountId')} disabled={!!transfer}
        helperText={to && from && to.companyId !== from.companyId ? 'Another group company: each company posts its side to its intercompany balance.' : ' '}>
        {toList.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} · {a.company} ({a.currency})</MenuItem>)}
      </TextField>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="number" label={`Amount${from ? ` (${from.currency})` : ''}`} value={form.amount} onChange={set('amount')} fullWidth />
        {crossCurrency && <TextField size="small" type="number" label={`Received (${to.currency})`} value={form.toAmount} onChange={set('toAmount')} fullWidth />}
      </Stack>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="date" label="Send on" InputLabelProps={{ shrink: true }} value={form.valueDate} onChange={set('valueDate')} fullWidth />
        <TextField select size="small" label="For" value={form.purpose} onChange={set('purpose')} fullWidth>
          {Object.entries(PURPOSE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </Stack>
      <TextField size="small" label="Why (optional)" value={form.reason} onChange={set('reason')} />
    </FormDialog>
  );
}

function TransferDialog({ id, accounts, onClose, onChanged }) {
  const { toast } = useToast();
  const [t, setT] = useState(null);
  const [ask, setAsk] = useState(null);
  const [editing, setEditing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => api.get(`/treasury/transfers/${id}`, { _silent: true }).then((r) => setT(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the transfer.')));
  useEffect(() => { load(); }, [id]);
  const act = async (path, body = {}, done = 'Done') => {
    setBusy(true); setError('');
    try { const r = await api.post(`/treasury/transfers/${id}/${path}`, body, { _silent: true }); setT(r.data.data); toast.success(done); onChanged(); } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  if (editing && t) return <NewTransfer accounts={accounts} transfer={t} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); onChanged(); }} />;
  return (
    <FormDialog title={t ? `${t.number} · ${t.kind === 'INTERCOMPANY' ? 'Intercompany transfer' : 'Transfer'}` : 'Transfer'} onClose={onClose} error={error} maxWidth="sm">
      {!t ? <LinearProgress /> : (
        <>
          <Stack direction="row" spacing={1} alignItems="center"><StatusChip status={t.status} map={TRANSFER_STATUS} /><Chip size="small" variant="outlined" label={PURPOSE_LABEL[t.purpose] || t.purpose} /></Stack>
          {t.returnedReason && t.status === 'DRAFT' && <Alert severity="warning">Sent back: {t.returnedReason}</Alert>}
          {t.cancelReason && <Alert severity="info">{t.cancelReason}</Alert>}
          <Box>
            <Typography variant="body2"><b>From</b> {t.from.account} · {t.from.company}</Typography>
            <Typography variant="body2"><b>To</b> {t.to.account} · {t.to.company}{t.to.accountNumber ? ` · ${[t.to.bankName, t.to.accountNumber].filter(Boolean).join(' ')}` : ''}</Typography>
            <Typography sx={{ fontSize: 22, fontWeight: 900, mt: 1 }}>{money(t.amount, t.currency)}{t.toCurrency !== t.currency ? ` → ${money(t.toAmount, t.toCurrency)}` : ''}</Typography>
            <Typography variant="body2" color="text.secondary">{t.reason || 'No reason given'} · send on {day(t.valueDate)} · prepared by {t.preparedBy || '—'}</Typography>
            {t.reference && <Typography variant="body2" color="text.secondary">Bank reference {t.reference} · completed {day(t.completedAt)} by {t.completedBy || '—'}</Typography>}
          </Box>
          {t.funds && <Alert severity={t.funds.available >= t.amount ? 'info' : 'error'}>{money(t.funds.available, t.currency)} available in the paying account, besides this transfer.</Alert>}
          {!!t.release?.levels?.length && (
            <Box>
              <Typography variant="caption" fontWeight={800} color="text.secondary">RELEASE</Typography>
              {t.release.levels.map((l) => {
                const by = (t.approvals || []).find((a) => a.step === l.step);
                return <Typography key={l.step} variant="body2">{l.done ? '✓' : '○'} {l.label}{by ? ` · ${by.by?.name} ${day(by.at)}${by.emergency ? ' (emergency)' : ''}` : ''}</Typography>;
              })}
              {t.release.waitingFor && <Typography variant="caption" color="text.secondary">Waiting for {t.release.waitingFor.people.map((p) => p.name).join(', ') || t.release.waitingFor.label}</Typography>}
            </Box>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {t.me.canDecide && <Button variant="contained" disableElevation disabled={busy} onClick={() => act('release/approve', {}, 'Released')} sx={{ textTransform: 'none', fontWeight: 800 }}>{t.release.actsAsEmergency ? 'Release (emergency)' : 'Release'}</Button>}
            {t.me.canDecide && <Button variant="outlined" disabled={busy} onClick={() => setAsk('return')} sx={{ textTransform: 'none' }}>Send back</Button>}
            {t.me.canDecide && <Button color="error" disabled={busy} onClick={() => setAsk('reject')} sx={{ textTransform: 'none' }}>Reject</Button>}
            {t.me.canEdit && <Button variant="contained" disableElevation disabled={busy} onClick={() => setEditing(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Fix and send again</Button>}
            {t.me.canComplete && <Button variant="contained" color="success" disableElevation disabled={busy} onClick={() => setCompleting(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Sent: confirm</Button>}
            {t.me.canCancel && <Button color="error" disabled={busy} onClick={() => setAsk('cancel')} sx={{ textTransform: 'none' }}>Cancel transfer</Button>}
          </Stack>
          {['APPROVED', 'COMPLETED'].includes(t.status) && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" onClick={() => downloadFile(`/treasury/transfers/${t.id}/instruction.pdf`, `${t.number}-instruction.pdf`).catch(() => toast.error('Could not download it.'))} sx={{ textTransform: 'none' }}>Bank instruction</Button>
              <SendForSignature size="small" source="TREASURY_TRANSFER" id={t.id} />
            </Stack>
          )}
        </>
      )}
      {ask && (
        <ReasonPrompt
          title={{ return: 'Send it back', reject: 'Reject the transfer', cancel: 'Cancel the transfer' }[ask]} label={ask === 'return' ? 'What needs fixing' : 'Why'}
          confirmLabel={{ return: 'Send back', reject: 'Reject', cancel: 'Cancel it' }[ask]} onCancel={() => setAsk(null)}
          onConfirm={(reason) => { const a = ask; setAsk(null); act(a === 'cancel' ? 'cancel' : `release/${a}`, { reason }, { return: 'Sent back', reject: 'Rejected', cancel: 'Cancelled' }[a]); }}
        />
      )}
      {completing && <CompleteDialog onClose={() => setCompleting(false)} onConfirm={(body) => { setCompleting(false); act('complete', body, 'Completed: both accounts updated'); }} />}
    </FormDialog>
  );
}

function CompleteDialog({ onClose, onConfirm }) {
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(isoDay(new Date()));
  return (
    <FormDialog title="The bank has sent it" onClose={onClose} onSubmit={() => onConfirm({ reference, date })} disabled={!reference.trim()} submitLabel="Confirm">
      <TextField autoFocus size="small" label="Bank reference" value={reference} onChange={(e) => setReference(e.target.value)} />
      <TextField size="small" type="date" label="Sent on" InputLabelProps={{ shrink: true }} value={date} onChange={(e) => setDate(e.target.value)} />
    </FormDialog>
  );
}

function Intercompany({ canOperate, onSettle }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/treasury/transfers/intercompany', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the balances.')); }); }, []);
  const owing = useMemo(() => (rows || []).filter((r) => r.net < 0), [rows]);
  if (!rows) return <LinearProgress />;
  return (
    <Stack spacing={1.5}>
      {error && <Alert severity="error">{error}</Alert>}
      <Typography variant="body2" color="text.secondary">From completed intercompany transfers, in each company's own currency. A positive balance is owed to the company; settle it by sending the money back (purpose: settling a balance).</Typography>
      <TableCard>
        {!rows.length ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>No open intercompany balances.</Typography> : (
          <Table size="small" sx={tableSx}>
            <TableHead><TableRow><TableCell>Company</TableCell><TableCell>With</TableCell><TableCell align="right">Sent</TableCell><TableCell align="right">Received</TableCell><TableCell align="right">Balance</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.companyId}-${r.counterpartyId}-${r.currency}`}>
                  <TableCell sx={{ fontWeight: 800 }}>{r.company}</TableCell>
                  <TableCell>{r.counterparty}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.sent, r.currency)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(r.received, r.currency)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 900, color: r.net < 0 ? 'error.main' : 'success.main' }}>{r.net < 0 ? `owes ${money(-r.net, r.currency)}` : `owed ${money(r.net, r.currency)}`}</TableCell>
                  <TableCell align="right">
                    {canOperate && owing.includes(r) && (
                      <Button size="small" onClick={() => onSettle({ fromCompanyId: r.companyId, toCompanyId: r.counterpartyId, amount: -r.net, purpose: 'SETTLEMENT', reason: `Settling the balance with ${r.counterparty}` })} sx={{ textTransform: 'none' }}>Settle</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableCard>
    </Stack>
  );
}
