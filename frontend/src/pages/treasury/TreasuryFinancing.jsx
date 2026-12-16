/*
 * Borrowing and bank guarantees.
 *   Facilities: loans, revolving lines, asset finance and overdrafts, with
 *   drawdowns, the bank's charges and a repayment schedule. A due instalment
 *   waits in the Treasury queue and is paid like any other payment.
 *   Guarantees: bid, performance, customs bonds... tracked to expiry, with
 *   any cash margin held back from the account.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Grid, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, PageHero, PillTabs, StatCard, TableCard, tableSx } from '../../components/design/index.jsx';
import LoanIcon from '@mui/icons-material/RequestQuoteOutlined';
import ShieldIcon from '@mui/icons-material/VerifiedUserOutlined';
import DrawnIcon from '@mui/icons-material/CallMadeOutlined';
import RoomIcon from '@mui/icons-material/OpenInFullOutlined';
import WarnIcon from '@mui/icons-material/ReportProblemOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import AddIcon from '@mui/icons-material/Add';
import { FACILITY_LABEL, FormDialog, GUARANTEE_LABEL, GUARANTEE_STATUS, StatusChip, day, errorText, isoDay, money } from './_ui.jsx';

const METHOD_LABEL = { ANNUITY: 'Equal instalments', EQUAL_PRINCIPAL: 'Equal principal', BULLET: 'Interest only, principal at the end' };
const FREQ_LABEL = { MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', SEMI_ANNUAL: 'Every six months', ANNUAL: 'Yearly' };

export default function TreasuryFinancing() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'guarantees' ? 'guarantees' : 'facilities';
  const [position, setPosition] = useState({ companies: [], accounts: [], canOperate: false });
  useEffect(() => { api.get('/treasury/liquidity/position', { _silent: true }).then((r) => setPosition(r.data.data)).catch(() => null); }, []);
  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={LoanIcon} art="bank" title="Financing" subtitle="Loans, overdrafts and bank guarantees: what is drawn, what can still be borrowed, what is due and what expires." />
      <PillTabs value={tab} onChange={(v) => setParams(v === 'facilities' ? {} : { tab: v })} tabs={[
        { key: 'facilities', label: 'Loans & facilities', icon: LoanIcon },
        { key: 'guarantees', label: 'Guarantees', icon: ShieldIcon },
      ]} />
      {tab === 'facilities' ? <Facilities position={position} /> : <Guarantees position={position} />}
    </Stack>
  );
}

/** Totals by currency of a field (or a function of the row). */
function Sums({ rows, k }) {
  const by = {};
  for (const r of rows) by[r.currency] = (by[r.currency] || 0) + Number(typeof k === 'function' ? k(r) : r[k] || 0);
  const list = Object.entries(by).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
  return !list.length ? '—' : <Box>{list.map(([c, v]) => <Box key={c} sx={{ whiteSpace: 'nowrap' }}>{money(v, c)}</Box>)}</Box>;
}

const CompanyField = ({ companies, value, onChange }) => (companies.length > 1 ? (
  <TextField select size="small" label="Company" value={value} onChange={onChange}>
    {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
  </TextField>
) : null);

/* ── Facilities ───────────────────────────────────────────────────────── */

function Facilities({ position }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const load = () => api.get('/treasury/facilities', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the facilities.')); });
  const live = (rows || []).filter((f) => f.status === 'ACTIVE');
  const next = live.filter((f) => f.next).sort((a, b) => new Date(a.next.dueDate) - new Date(b.next.dueDate))[0] || null;
  useEffect(() => { load(); }, []);
  return (
    <Stack spacing={1.75}>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={DrawnIcon} label="Drawn" tone="primary" size={19} value={<Sums rows={live} k="drawn" />} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={RoomIcon} label="Can still draw" tone="success" size={19} value={<Sums rows={live} k="headroom" />} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={WarnIcon} label="Overdue repayments" tone="error" size={19} value={<Sums rows={live} k={(f) => f.overdue?.amount || 0} />} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={CalendarIcon} label="Next repayment" tone="warning" size={19} value={next ? money(next.next.amount, next.currency) : '—'} hint={next ? `${next.name} · ${day(next.next.dueDate)}` : null} /></Grid>
      </Grid>
      {position.canOperate && <Box><ActionButton startIcon={<AddIcon />} onClick={() => setAdding(true)}>Add a facility</ActionButton></Box>}
      <TableCard>
        {!rows ? <LinearProgress sx={{ m: 2 }} /> : !rows.length ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>No loans or facilities recorded.</Typography> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow><TableCell>Facility</TableCell><TableCell align="right">Limit</TableCell><TableCell align="right">Drawn</TableCell><TableCell align="right">Can still draw</TableCell><TableCell>Used</TableCell><TableCell>Next repayment</TableCell></TableRow></TableHead>
              <TableBody>
                {rows.map((f) => (
                  <TableRow key={f.id} hover sx={{ cursor: 'pointer', opacity: f.status === 'ACTIVE' ? 1 : 0.55 }} onClick={() => setOpen(f.id)}>
                    <TableCell><Typography variant="body2" fontWeight={800}>{f.name}</Typography><Typography variant="caption" color="text.secondary">{[FACILITY_LABEL[f.kind], f.lender, f.company, f.status === 'CLOSED' ? 'Closed' : null].filter(Boolean).join(' · ')}</Typography></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(f.limit, f.currency)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800 }}>{money(f.drawn, f.currency)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(f.headroom, f.currency)}</TableCell>
                    <TableCell sx={{ minWidth: 120 }}>
                      <LinearProgress variant="determinate" value={Math.min(100, f.utilisation)} color={f.utilisation >= 90 ? 'error' : f.utilisation >= 75 ? 'warning' : 'primary'} sx={{ height: 6, borderRadius: 3 }} />
                      <Typography variant="caption" color="text.secondary">{f.utilisation}%</Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {f.overdue?.count ? <Chip size="small" color="error" label={`${money(f.overdue.amount, f.currency)} overdue`} /> : f.next ? `${money(f.next.amount, f.currency)} · ${day(f.next.dueDate)}` : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </TableCard>
      {adding && <FacilityForm position={position} onClose={() => setAdding(false)} onSaved={(f) => { setAdding(false); load(); setOpen(f.id); }} />}
      {open && <FacilityDialog id={open} position={position} onClose={() => setOpen(null)} onChanged={load} />}
    </Stack>
  );
}

function FacilityForm({ position, facility = null, onClose, onSaved }) {
  const [form, setForm] = useState({
    companyId: facility?.companyId || position.companies[0]?.id || '', name: facility?.name || '', lender: facility?.lender || '', kind: facility?.kind || 'TERM_LOAN',
    reference: facility?.reference || '', limitAmount: facility?.limit ?? '', interestRate: facility?.interestRate ?? '', startDate: isoDay(facility?.startDate || new Date()),
    maturityDate: isoDay(facility?.maturityDate), accountId: facility?.accountId || '', covenants: facility?.covenants || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const accounts = position.accounts.filter((a) => a.companyId === form.companyId && (!facility || a.currency === facility.currency));
  const save = async () => {
    setBusy(true); setError('');
    const body = { ...form, limitAmount: Number(form.limitAmount), interestRate: Number(form.interestRate || 0), maturityDate: form.maturityDate || null };
    try {
      const r = facility ? await api.patch(`/treasury/facilities/${facility.id}`, body, { _silent: true }) : await api.post('/treasury/facilities', body, { _silent: true });
      onSaved(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not save the facility.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={facility ? `Edit ${facility.name}` : 'Add a facility'} onClose={onClose} onSubmit={save} busy={busy} error={error}
      disabled={!form.name.trim() || !form.lender.trim() || !(Number(form.limitAmount) > 0) || !form.accountId}>
      {!facility && <CompanyField companies={position.companies} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, accountId: '' })} />}
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" label="Name" value={form.name} onChange={set('name')} placeholder="e.g. Truck loan 2026" fullWidth />
        <TextField select size="small" label="Kind" value={form.kind} onChange={set('kind')} disabled={!!facility} fullWidth>
          {Object.entries(FACILITY_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
      </Stack>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" label="Lender" value={form.lender} onChange={set('lender')} fullWidth />
        <TextField size="small" label="Reference (optional)" value={form.reference} onChange={set('reference')} fullWidth />
      </Stack>
      <TextField select size="small" label={form.kind === 'OVERDRAFT' ? 'Overdrawn account' : 'Drawn into and repaid from'} value={form.accountId} onChange={set('accountId')}>
        {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name} ({a.currency})</MenuItem>)}
      </TextField>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="number" label="Limit" value={form.limitAmount} onChange={set('limitAmount')} fullWidth />
        <TextField size="small" type="number" label="Interest (% a year)" value={form.interestRate} onChange={set('interestRate')} fullWidth />
      </Stack>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="date" label="Start" InputLabelProps={{ shrink: true }} value={form.startDate} onChange={set('startDate')} fullWidth />
        <TextField size="small" type="date" label="Maturity (optional)" InputLabelProps={{ shrink: true }} value={form.maturityDate} onChange={set('maturityDate')} fullWidth />
      </Stack>
      <TextField size="small" label="Covenants and conditions (optional)" value={form.covenants} onChange={set('covenants')} multiline minRows={2} />
    </FormDialog>
  );
}

function FacilityDialog({ id, position, onClose, onChanged }) {
  const { toast } = useToast();
  const [f, setF] = useState(null);
  const [form, setForm] = useState(null); // which action form is open
  const [error, setError] = useState('');
  const load = () => api.get(`/treasury/facilities/${id}`, { _silent: true }).then((r) => setF(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the facility.')));
  useEffect(() => { load(); }, [id]);
  const done = (msg) => (data) => { setF(data); setForm(null); toast.success(msg); onChanged(); };
  const cancelInstalment = async (i) => {
    try { const r = await api.post(`/treasury/facilities/${id}/instalments/${i.id}/cancel`, {}, { _silent: true }); done('Instalment cancelled')(r.data.data); } catch (e) { toast.error(errorText(e, 'Could not cancel it.')); }
  };
  const setStatus = async (status) => {
    try { const r = await api.patch(`/treasury/facilities/${id}`, { status }, { _silent: true }); done(status === 'CLOSED' ? 'Facility closed' : 'Facility reopened')(r.data.data); } catch (e) { toast.error(errorText(e, 'Could not change it.')); }
  };
  const can = position.canOperate && f?.status === 'ACTIVE';
  return (
    <FormDialog title={f ? `${f.name} · ${f.lender}` : 'Facility'} onClose={onClose} error={error} maxWidth="md">
      {!f ? <LinearProgress /> : (
        <>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            {[['Limit', money(f.limit, f.currency)], ['Drawn', money(f.drawn, f.currency)], ['Can still draw', money(f.headroom, f.currency)], ['Guarantees on it', money(f.guarantees, f.currency)], ['Interest paid', money(f.interestPaid, f.currency)], ['Rate', `${f.interestRate}% a year`]].map(([k, v]) => (
              <Box key={k}><Typography variant="caption" color="text.secondary" fontWeight={800}>{k.toUpperCase()}</Typography><Typography fontWeight={900}>{v}</Typography></Box>
            ))}
          </Stack>
          <Typography variant="body2" color="text.secondary">{[FACILITY_LABEL[f.kind], f.reference, f.account, `from ${day(f.startDate)}`, f.maturityDate ? `matures ${day(f.maturityDate)}` : null].filter(Boolean).join(' · ')}</Typography>
          {f.covenants && <Alert severity="info">{f.covenants}</Alert>}
          {position.canOperate && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {can && f.kind !== 'OVERDRAFT' && <Button variant="contained" disableElevation onClick={() => setForm('drawdown')} sx={{ textTransform: 'none', fontWeight: 800 }}>Record a drawdown</Button>}
              {can && f.kind !== 'OVERDRAFT' && <Button variant="outlined" onClick={() => setForm('schedule')} sx={{ textTransform: 'none' }}>Repayment schedule</Button>}
              {can && <Button variant="outlined" onClick={() => setForm('instalment')} sx={{ textTransform: 'none' }}>Add an instalment</Button>}
              <Button variant="outlined" onClick={() => setForm('charge')} sx={{ textTransform: 'none' }}>Interest or fees charged</Button>
              <Button onClick={() => setForm('edit')} sx={{ textTransform: 'none' }}>Edit</Button>
              <Button color={f.status === 'ACTIVE' ? 'error' : 'primary'} onClick={() => setStatus(f.status === 'ACTIVE' ? 'CLOSED' : 'ACTIVE')} sx={{ textTransform: 'none' }}>{f.status === 'ACTIVE' ? 'Close facility' : 'Reopen'}</Button>
            </Stack>
          )}
          <Box>
            <Typography fontWeight={900} sx={{ mb: 0.5 }}>Repayments</Typography>
            {!f.instalments.filter((i) => i.status !== 'CANCELLED').length ? <Typography variant="body2" color="text.secondary">{f.kind === 'OVERDRAFT' ? 'An overdraft is repaid by money coming into its account.' : 'No schedule yet.'}</Typography> : (
              <Box sx={{ maxHeight: 280, overflowY: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead><TableRow><TableCell>#</TableCell><TableCell>Due</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Interest</TableCell><TableCell align="right">Total</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {f.instalments.filter((i) => i.status !== 'CANCELLED').map((i) => {
                      const late = i.status === 'DUE' && new Date(i.dueDate) < new Date(new Date().toDateString());
                      return (
                        <TableRow key={i.id}>
                          <TableCell>{i.sequence}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap', color: late ? 'error.main' : undefined }}>{day(i.dueDate)}</TableCell>
                          <TableCell align="right">{money(i.principal, i.currency)}</TableCell>
                          <TableCell align="right">{money(i.interest + i.fees, i.currency)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>{money(i.amount, i.currency)}</TableCell>
                          <TableCell>{i.status === 'PAID' ? <Chip size="small" color="success" label={`Paid ${day(i.paidAt)}`} /> : late ? <Chip size="small" color="error" label="Overdue" /> : 'Due'}</TableCell>
                          <TableCell align="right">{can && i.status === 'DUE' && <Button size="small" onClick={() => cancelInstalment(i)} sx={{ textTransform: 'none' }}>Cancel</Button>}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            )}
            <Typography variant="caption" color="text.secondary">Each instalment appears in the Treasury queue 30 days before it is due and is paid like any other payment.</Typography>
          </Box>
          {!!f.movements.length && (
            <Box>
              <Typography fontWeight={900} sx={{ mb: 0.5 }}>Movements</Typography>
              <Table size="small" sx={tableSx}>
                <TableBody>
                  {f.movements.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(m.date)}</TableCell>
                      <TableCell>{{ DRAWDOWN: 'Drawdown', REPAYMENT: 'Repayment', CHARGE: 'Interest & fees' }[m.kind]}{m.note ? ` · ${m.note}` : ''}{m.reference ? ` · ${m.reference}` : ''}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: m.kind === 'DRAWDOWN' ? 'success.main' : undefined }}>{m.kind === 'DRAWDOWN' ? '+' : '−'}{money(m.amount, m.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
        </>
      )}
      {form === 'edit' && <FacilityForm position={position} facility={f} onClose={() => setForm(null)} onSaved={done('Saved')} />}
      {['drawdown', 'charge', 'instalment', 'schedule'].includes(form) && <MovementForm kind={form} facility={f} onClose={() => setForm(null)} onSaved={done({ drawdown: 'Drawdown recorded', charge: 'Charge recorded', instalment: 'Instalment added', schedule: 'Schedule saved' }[form])} />}
    </FormDialog>
  );
}

function MovementForm({ kind, facility: f, onClose, onSaved }) {
  const [form, setForm] = useState({ date: isoDay(new Date()), principal: kind === 'schedule' ? f.drawn || '' : '', interest: '', fees: '', reference: '', note: '', dueDate: '', count: 12, frequency: 'MONTHLY', method: 'ANNUITY', firstDueDate: '', annualRate: f.interestRate });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const n = (k) => Number(form[k] || 0);
  const path = { drawdown: 'drawdown', charge: 'charge', instalment: 'instalments', schedule: 'schedule' }[kind];
  const save = async () => {
    setBusy(true); setError('');
    const body = kind === 'drawdown' ? { date: form.date, principal: n('principal'), fees: n('fees'), reference: form.reference, note: form.note }
      : kind === 'charge' ? { date: form.date, interest: n('interest'), fees: n('fees'), reference: form.reference, note: form.note }
        : kind === 'instalment' ? { dueDate: form.dueDate, principal: n('principal'), interest: n('interest'), fees: n('fees') }
          : { principal: n('principal'), count: n('count'), frequency: form.frequency, method: form.method, firstDueDate: form.firstDueDate, annualRate: n('annualRate') };
    try { const r = await api.post(`/treasury/facilities/${f.id}/${path}`, body, { _silent: true }); onSaved(r.data.data); } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  const ok = kind === 'drawdown' ? n('principal') > 0 : kind === 'charge' ? n('interest') + n('fees') > 0 : kind === 'instalment' ? form.dueDate && n('principal') + n('interest') + n('fees') > 0 : n('principal') > 0 && n('count') >= 1 && form.firstDueDate;
  const title = { drawdown: 'Record a drawdown', charge: 'Interest or fees the bank charged', instalment: 'Add an instalment', schedule: 'Repayment schedule' }[kind];
  return (
    <FormDialog title={title} onClose={onClose} onSubmit={save} busy={busy} error={error} disabled={!ok}>
      {kind === 'drawdown' && <Typography variant="body2" color="text.secondary">Money received from {f.lender} into {f.account}. Fees the lender kept are booked as finance costs.</Typography>}
      {kind === 'charge' && <Typography variant="body2" color="text.secondary">Already taken from the account by the bank, so it is recorded at once (no release).</Typography>}
      {kind === 'schedule' && <Alert severity="info">Replaces the instalments still due. Paid ones stay as they are.</Alert>}
      {(kind === 'drawdown' || kind === 'charge') && <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={form.date} onChange={set('date')} />}
      {kind === 'instalment' && <TextField size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} value={form.dueDate} onChange={set('dueDate')} />}
      {kind === 'schedule' && (
        <>
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" type="number" label={`Principal to repay (${f.currency})`} value={form.principal} onChange={set('principal')} fullWidth />
            <TextField size="small" type="number" label="Interest (% a year)" value={form.annualRate} onChange={set('annualRate')} fullWidth />
          </Stack>
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" type="number" label="Instalments" value={form.count} onChange={set('count')} fullWidth />
            <TextField select size="small" label="How often" value={form.frequency} onChange={set('frequency')} fullWidth>{Object.entries(FREQ_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
          </Stack>
          <Stack direction="row" spacing={1.5}>
            <TextField select size="small" label="Method" value={form.method} onChange={set('method')} fullWidth>{Object.entries(METHOD_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
            <TextField size="small" type="date" label="First due" InputLabelProps={{ shrink: true }} value={form.firstDueDate} onChange={set('firstDueDate')} fullWidth />
          </Stack>
        </>
      )}
      {(kind === 'drawdown' || kind === 'instalment') && <TextField size="small" type="number" label={kind === 'drawdown' ? `Amount drawn (${f.currency})` : 'Principal'} value={form.principal} onChange={set('principal')} />}
      {(kind === 'charge' || kind === 'instalment') && <TextField size="small" type="number" label="Interest" value={form.interest} onChange={set('interest')} />}
      {kind !== 'schedule' && <TextField size="small" type="number" label={kind === 'drawdown' ? 'Fees the lender kept' : 'Fees'} value={form.fees} onChange={set('fees')} />}
      {(kind === 'drawdown' || kind === 'charge') && <TextField size="small" label="Bank reference (optional)" value={form.reference} onChange={set('reference')} />}
    </FormDialog>
  );
}

/* ── Guarantees ───────────────────────────────────────────────────────── */

function Guarantees({ position }) {
  const [rows, setRows] = useState(null);
  const [facilities, setFacilities] = useState([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [closing, setClosing] = useState(null);
  const load = () => api.get('/treasury/guarantees', { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the guarantees.')); });
  const activeG = (rows || []).filter((x) => x.status === 'ACTIVE');
  useEffect(() => { load(); api.get('/treasury/facilities', { _silent: true }).then((r) => setFacilities(r.data.data || [])).catch(() => null); }, []);
  return (
    <Stack spacing={1.75}>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={ShieldIcon} label="Active guarantees" tone="primary" value={rows ? activeG.length : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={DrawnIcon} label="Amount guaranteed" tone="info" size={19} value={<Sums rows={activeG} k="amount" />} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={CalendarIcon} label="Expire in 30 days" tone="warning" value={rows ? activeG.filter((x) => x.daysToExpiry != null && x.daysToExpiry >= 0 && x.daysToExpiry <= 30).length : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={WarnIcon} label="Past expiry, still open" tone="error" value={rows ? activeG.filter((x) => x.pastExpiry).length : '—'} /></Grid>
      </Grid>
      {position.canOperate && <Box><ActionButton startIcon={<AddIcon />} onClick={() => setEditing({})}>Add a guarantee</ActionButton></Box>}
      <TableCard>
        {!rows ? <LinearProgress sx={{ m: 2 }} /> : !rows.length ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>No guarantees recorded.</Typography> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={tableSx}>
              <TableHead><TableRow><TableCell>Guarantee</TableCell><TableCell>Beneficiary</TableCell><TableCell align="right">Amount</TableCell><TableCell>Expires</TableCell><TableCell align="right">Cash margin</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {rows.map((g) => (
                  <TableRow key={g.id} sx={{ opacity: g.status === 'ACTIVE' ? 1 : 0.6 }}>
                    <TableCell><Typography variant="body2" fontWeight={800}>{g.reference}</Typography><Typography variant="caption" color="text.secondary">{[GUARANTEE_LABEL[g.kind], g.issuingBank, g.facility ? `on ${g.facility}` : null, g.company].filter(Boolean).join(' · ')}</Typography></TableCell>
                    <TableCell>{g.beneficiary}{g.purpose && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{g.purpose}</Typography>}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800 }}>{money(g.amount, g.currency)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {day(g.expiryDate)}
                      {g.pastExpiry ? <Chip size="small" color="error" label="Expired" sx={{ ml: 1 }} /> : g.daysToExpiry != null && g.daysToExpiry <= 30 ? <Chip size="small" color="warning" label={`${g.daysToExpiry} days`} sx={{ ml: 1 }} /> : null}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{g.marginAmount ? <>{money(g.marginAmount, g.currency)}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{g.marginAccount}</Typography></> : '—'}</TableCell>
                    <TableCell><StatusChip status={g.status} map={GUARANTEE_STATUS} /></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {position.canOperate && g.status === 'ACTIVE' && (
                        <>
                          <Button size="small" onClick={() => setEditing(g)} sx={{ textTransform: 'none' }}>Edit</Button>
                          <Button size="small" onClick={() => setClosing(g)} sx={{ textTransform: 'none' }}>Close</Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </TableCard>
      {editing && <GuaranteeForm position={position} facilities={facilities} guarantee={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {closing && <CloseGuarantee guarantee={closing} onClose={() => setClosing(null)} onSaved={() => { setClosing(null); load(); }} />}
    </Stack>
  );
}

function GuaranteeForm({ position, facilities, guarantee: g, onClose, onSaved }) {
  const [form, setForm] = useState({
    companyId: g?.companyId || position.companies[0]?.id || '', kind: g?.kind || 'PERFORMANCE', reference: g?.reference || '', issuingBank: g?.issuingBank || '', beneficiary: g?.beneficiary || '',
    purpose: g?.purpose || '', amount: g?.amount ?? '', currency: g?.currency || 'TZS', issueDate: isoDay(g?.issueDate || new Date()), expiryDate: isoDay(g?.expiryDate),
    facilityId: g?.facilityId || '', marginAccountId: g?.marginAccountId || '', marginAmount: g?.marginAmount ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const accounts = position.accounts.filter((a) => a.companyId === form.companyId && a.currency === form.currency);
  const lines = facilities.filter((f) => f.companyId === form.companyId && f.currency === form.currency && f.status === 'ACTIVE');
  const save = async () => {
    setBusy(true); setError('');
    const body = { ...form, amount: Number(form.amount), marginAmount: Number(form.marginAmount || 0), facilityId: form.facilityId || null, marginAccountId: form.marginAccountId || null };
    try {
      if (g) await api.patch(`/treasury/guarantees/${g.id}`, body, { _silent: true }); else await api.post('/treasury/guarantees', body, { _silent: true });
      onSaved();
    } catch (e) { setError(errorText(e, 'Could not save the guarantee.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={g ? `Edit ${g.reference}` : 'Add a guarantee'} onClose={onClose} onSubmit={save} busy={busy} error={error}
      disabled={!form.reference.trim() || !form.issuingBank.trim() || !form.beneficiary.trim() || !(Number(form.amount) > 0) || !form.expiryDate}>
      {!g && <CompanyField companies={position.companies} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, facilityId: '', marginAccountId: '' })} />}
      <Stack direction="row" spacing={1.5}>
        <TextField select size="small" label="Kind" value={form.kind} onChange={set('kind')} fullWidth>{Object.entries(GUARANTEE_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
        <TextField size="small" label="Guarantee number" value={form.reference} onChange={set('reference')} fullWidth />
      </Stack>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" label="Issuing bank" value={form.issuingBank} onChange={set('issuingBank')} fullWidth />
        <TextField size="small" label="Beneficiary" value={form.beneficiary} onChange={set('beneficiary')} fullWidth />
      </Stack>
      <TextField size="small" label="For (contract, tender)" value={form.purpose} onChange={set('purpose')} />
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="number" label="Amount" value={form.amount} onChange={set('amount')} fullWidth />
        <TextField size="small" label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase().slice(0, 3), facilityId: '', marginAccountId: '' })} disabled={!!g} sx={{ width: 110 }} />
      </Stack>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="date" label="Issued" InputLabelProps={{ shrink: true }} value={form.issueDate} onChange={set('issueDate')} fullWidth />
        <TextField size="small" type="date" label="Expires" InputLabelProps={{ shrink: true }} value={form.expiryDate} onChange={set('expiryDate')} fullWidth />
      </Stack>
      <TextField select size="small" label="Issued against a facility (optional)" value={form.facilityId} onChange={set('facilityId')} helperText="It then uses that facility's limit.">
        <MenuItem value="">None</MenuItem>
        {lines.map((f) => <MenuItem key={f.id} value={f.id}>{f.name} · {money(f.headroom, f.currency)} room</MenuItem>)}
      </TextField>
      <Stack direction="row" spacing={1.5}>
        <TextField size="small" type="number" label="Cash margin held (optional)" value={form.marginAmount} onChange={set('marginAmount')} fullWidth />
        <TextField select size="small" label="Held in" value={form.marginAccountId} onChange={set('marginAccountId')} fullWidth>
          <MenuItem value="">None</MenuItem>
          {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
        </TextField>
      </Stack>
    </FormDialog>
  );
}

function CloseGuarantee({ guarantee: g, onClose, onSaved }) {
  const [status, setStatus] = useState('RELEASED');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await api.post(`/treasury/guarantees/${g.id}/close`, { status, note }, { _silent: true }); onSaved(); } catch (e) { setError(errorText(e, 'Could not close it.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={`Close ${g.reference}`} onClose={onClose} onSubmit={save} busy={busy} error={error} disabled={status === 'CALLED' && note.trim().length < 3} submitLabel="Close it">
      <TextField select size="small" label="What happened" value={status} onChange={(e) => setStatus(e.target.value)}>
        <MenuItem value="RELEASED">Released by the beneficiary</MenuItem>
        <MenuItem value="EXPIRED">Expired</MenuItem>
        <MenuItem value="CALLED">Called (the beneficiary claimed it)</MenuItem>
      </TextField>
      <TextField size="small" label={status === 'CALLED' ? 'What was claimed and how it is paid' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
      <Typography variant="body2" color="text.secondary">Its cash margin is no longer held back, and any facility room it used is freed.</Typography>
    </FormDialog>
  );
}
