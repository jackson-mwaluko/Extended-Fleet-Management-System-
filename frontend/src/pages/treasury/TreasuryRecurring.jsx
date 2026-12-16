/*
 * Recurring payments (rent, utilities, subscriptions…). Each raises an
 * ordinary payment request a few days before it falls due: the request goes
 * through its approval chain and Finance's check, then waits in the Treasury
 * queue. A template never pays anything by itself.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, MenuItem, Stack, Switch, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import RepeatIcon from '@mui/icons-material/EventRepeatOutlined';
import ActiveIcon from '@mui/icons-material/PlayCircleOutline';
import PausedIcon from '@mui/icons-material/PauseCircleOutline';
import SoonIcon from '@mui/icons-material/AlarmOutlined';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, Facts, IconTile, PageHero, Paging, Picker, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill, pillIcon } from '../../components/design/index.jsx';
import { day, errorText, money } from './_ui.jsx';

const FREQ = { WEEKLY: 'Weekly', MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', YEARLY: 'Yearly' };
const PER_MONTH = { WEEKLY: 52 / 12, MONTHLY: 1, QUARTERLY: 1 / 3, YEARLY: 1 / 12 };
const PAGE_SIZE = 10;
const daysTo = (d) => Math.ceil((new Date(d) - new Date(new Date().toDateString())) / 864e5);

/** The next few due dates of a template (months keep their day, or the month's last day). */
export function nextDates(t, n = 3) {
  const out = [];
  let d = new Date(t.nextDueDate);
  for (let i = 0; i < n; i += 1) {
    if (t.endDate && d > new Date(t.endDate)) break;
    out.push(new Date(d));
    if (t.frequency === 'WEEKLY') { d = new Date(d.getTime() + 7 * 864e5); continue; }
    const months = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 }[t.frequency] || 1;
    const day0 = new Date(t.nextDueDate).getUTCDate();
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
    const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
    x.setUTCDate(Math.min(day0, last));
    d = x;
  }
  return out;
}

export default function TreasuryRecurring() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [freq, setFreq] = useState('');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);
  const load = () => api.get('/treasury/recurring', { _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], categories: [] }); setError(errorText(e, 'Could not load recurring payments.')); });
  useEffect(() => { load(); }, []);
  useEffect(() => { setPage(1); }, [q, freq, state]);
  const toggle = async (t) => {
    try { await api.patch(`/treasury/recurring/${t.id}`, { isActive: !t.isActive }, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not change it.')); }
  };
  const all = data?.rows || [];
  const active = all.filter((t) => t.isActive);
  const soon = active.filter((t) => daysTo(t.nextDueDate) <= 30);
  const monthly = useMemo(() => {
    const by = {};
    for (const t of active) by[t.currency] = (by[t.currency] || 0) + Number(t.amount) * (PER_MONTH[t.frequency] || 1);
    return Object.entries(by).sort((a, b) => b[1] - a[1]);
  }, [active]);
  const filtered = all.filter((t) => (!freq || t.frequency === freq) && (!state || (state === 'ACTIVE' ? t.isActive : !t.isActive))
    && (!q.trim() || `${t.name} ${t.payee || ''} ${t.company || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const open = all.find((t) => t.id === openId) || null;
  const catLabel = Object.fromEntries((data?.categories || []).map((c) => [c.code, c.label]));

  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={RepeatIcon} art="calendar" title="Recurring payments" subtitle="Each one raises a payment request before it falls due; it is approved and checked as usual, then paid from the queue."
        actions={data?.canManage ? <ActionButton startIcon={<AddIcon />} onClick={() => setEditing({})}>Add a recurring payment</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={ActiveIcon} label="Active" tone="success" value={data ? active.length : '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={SoonIcon} label="Due in 30 days" tone="warning" value={data ? soon.length : '—'} /></Grid>
        <Grid item xs={6} md={3}>
          <StatCard icon={CoinsIcon} label="About a month" tone="primary" size={20} hint="What the active ones cost a month"
            value={!monthly.length ? '—' : <Box>{monthly.map(([c, v]) => <Box key={c} sx={{ whiteSpace: 'nowrap' }}>{money(Math.round(v), c)}</Box>)}</Box>} />
        </Grid>
        <Grid item xs={6} md={3}><StatCard icon={PausedIcon} label="Paused" tone="info" value={data ? all.length - active.length : '—'} /></Grid>
      </Grid>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
        <SearchField value={q} onChange={setQ} placeholder="Search name, payee or company" />
        <Picker label="How often" value={freq} onChange={setFreq} options={{ '': 'Any frequency', ...FREQ }} icon={<RepeatIcon fontSize="small" />} />
        <Picker label="State" value={state} onChange={setState} options={{ '': 'Active and paused', ACTIVE: 'Active', PAUSED: 'Paused' }} icon={<FlagIcon fontSize="small" />} />
      </Stack>

      <TableCard>
        {!data ? <LinearProgress sx={{ m: 2 }} /> : !filtered.length ? <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{all.length ? 'Nothing matches.' : 'None yet.'}</Typography> : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Payment</TableCell><TableCell>How often</TableCell><TableCell>Next due</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
                <TableBody>
                  {shown.map((t) => {
                    const d = daysTo(t.nextDueDate);
                    return (
                      <TableRow key={t.id} hover onClick={() => setOpenId(t.id)} sx={{ cursor: 'pointer', opacity: t.isActive ? 1 : 0.6 }}>
                        <TableCell>
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <IconTile icon={RepeatIcon} />
                            <Box><Typography variant="body2" fontWeight={900}>{t.name}</Typography><Typography variant="caption" color="text.secondary">{[t.payee, t.company].filter(Boolean).join(' · ')}</Typography></Box>
                          </Stack>
                        </TableCell>
                        <TableCell><TonePill style={{ label: FREQ[t.frequency] || t.frequency, color: 'primary', icon: pillIcon(RepeatIcon) }} /><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>raised {t.leadDays} days before</Typography></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <TonePill style={{ label: day(t.nextDueDate), color: t.isActive && d <= t.leadDays ? 'warning' : 'info', icon: pillIcon(CalendarIcon) }} />
                          {t.endDate && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>until {day(t.endDate)}</Typography>}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2" fontWeight={900}>{money(t.amount, t.currency)}</Typography></TableCell>
                        <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                          {data.canManage && (
                            <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                              <Button size="small" onClick={() => setEditing(t)} sx={{ textTransform: 'none' }}>Edit</Button>
                              <Switch size="small" checked={t.isActive} onChange={() => toggle(t)} inputProps={{ 'aria-label': `${t.name} active` }} />
                            </Stack>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={filtered.length} pageSize={PAGE_SIZE} onChange={setPage} noun="recurring payment" />
          </>
        )}
      </TableCard>

      <SidePanel open={!!open} onClose={() => setOpenId(null)} title={open?.name || 'Recurring payment'}
        actions={open && (
          <>
            {data?.canManage && <Button variant="outlined" onClick={() => { setEditing(open); setOpenId(null); }} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Edit</Button>}
            {open.lastRequestId && <Button variant="contained" disableElevation onClick={() => navigate(`/finance/payment-requests?id=${open.lastRequestId}`)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', flex: 1 }}>Open the last request</Button>}
          </>
        )}>
        {open && (
          <Stack spacing={2.25}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: 26 }}>{money(open.amount, open.currency)}</Typography>
              <Stack direction="row" spacing={0.75}><TonePill style={{ label: FREQ[open.frequency] || open.frequency, color: 'primary' }} /><TonePill style={{ label: open.isActive ? 'Active' : 'Paused', color: open.isActive ? 'success' : 'info' }} /></Stack>
            </Box>
            <Facts labelWidth={130} rows={[
              ['Pay to', open.payee], ['Company', open.company], ['Category', catLabel[open.category] || open.category], ['Department', open.department],
              ['Amount source', open.amountSourceNumber],
              ['Raised', `${open.leadDays} days before it is due`], ['Ends', open.endDate ? day(open.endDate) : 'No end date'], ['Last raised for', open.lastRaisedFor ? day(open.lastRaisedFor) : 'Not yet'],
            ]} />
            {open.description && <Typography variant="body2" color="text.secondary">{open.description}</Typography>}
            {open.isActive && (
              <Box>
                <Typography variant="caption" fontWeight={900} color="text.secondary">NEXT DUE DATES</Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
                  {nextDates(open).map((d) => <TonePill key={d.toISOString()} style={{ label: day(d), color: 'info', icon: pillIcon(CalendarIcon) }} />)}
                </Stack>
              </Box>
            )}
          </Stack>
        )}
      </SidePanel>

      {editing && <RecurringDialog value={editing} categories={data?.categories || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Stack>
  );
}

function RecurringDialog({ value, categories, onClose, onSaved }) {
  const isNew = !value.id;
  const [form, setForm] = useState({
    name: value.name || '', category: value.category || 'GENERAL', payee: value.payee || '',
    frequency: value.frequency || 'MONTHLY', nextDueDate: value.nextDueDate ? String(value.nextDueDate).slice(0, 10) : '', leadDays: value.leadDays ?? 7,
    endDate: value.endDate ? String(value.endDate).slice(0, 10) : '', description: value.description || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState(null);
  const [sourceQuery, setSourceQuery] = useState('');
  const [sources, setSources] = useState([]);
  const [loadingSources, setLoadingSources] = useState(true);
  const [sourceError, setSourceError] = useState('');
  const companyId = value.companyId;
  const set = (p) => setForm((f) => ({ ...f, ...p }));
  useEffect(() => {
    let active = true;
    setLoadingSources(true);
    setSourceError('');
    const timeout = setTimeout(() => {
      api.get('/treasury/recurring/amount-sources', { params: { q: sourceQuery, companyId }, _silent: true })
        .then((r) => { if (active) setSources(r.data.data || []); })
        .catch((e) => { if (active) { setSources([]); setSourceError(errorText(e, 'Could not load approved records.')); } })
        .finally(() => { if (active) setLoadingSources(false); });
    }, sourceQuery ? 250 : 0);
    return () => { active = false; clearTimeout(timeout); };
  }, [sourceQuery, companyId]);

  const chooseSource = (_, option) => {
    setSource(option);
    if (!option || !isNew) return;
    setForm((current) => ({
      ...current, name: current.name || option.title || option.number, payee: option.payee || current.payee,
      category: categories.some((c) => c.code === option.category) ? option.category : current.category,
    }));
  };
  const amount = source?.amount ?? value.amount;
  const currency = source?.currency ?? value.currency;
  const sourceDate = source?.dueDate ? String(source.dueDate).slice(0, 10) : '';
  const tooEarly = Boolean(sourceDate && form.nextDueDate && form.nextDueDate <= sourceDate);
  const endsEarly = Boolean(form.endDate && form.nextDueDate && form.endDate < form.nextDueDate);
  const ready = (!isNew || source) && form.name.trim() && form.nextDueDate && !tooEarly && !endsEarly;
  const save = async (event) => {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true); setError('');
    const body = {
      ...form, leadDays: Number(form.leadDays), endDate: form.endDate || null,
      ...(source ? { amountSourceType: source.type, amountSourceId: source.id } : {}),
    };
    try {
      if (isNew) await api.post('/treasury/recurring', body, { _silent: true }); else await api.patch(`/treasury/recurring/${value.id}`, body, { _silent: true });
      onSaved();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="recurring-payment-title"
      PaperProps={{ component: 'form', onSubmit: save, sx: { borderRadius: 4, m: { xs: 1, sm: 3 }, maxHeight: { xs: 'calc(100% - 16px)', sm: 'calc(100% - 48px)' } } }}>
      <DialogTitle id="recurring-payment-title" component="div" sx={{ px: { xs: 2, sm: 3 }, py: 2.25 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <IconTile icon={RepeatIcon} />
          <Typography component="h2" variant="h6" fontWeight={850} sx={{ flex: 1 }}>{isNew ? 'Add a recurring payment' : `Edit ${value.name}`}</Typography>
          <IconButton aria-label="Close" size="small" disabled={busy} onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
        <Stack spacing={2.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Box component="section" aria-label="Amount source" sx={{ p: 2, borderRadius: 3, bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}>
            <Stack spacing={1.5}>
              <Box>
                <Typography variant="caption" color="text.secondary">Amount per request</Typography>
                <Typography variant="h5" fontWeight={900}>{amount != null ? money(amount, currency) : '—'}</Typography>
                {(source || value.amountSourceNumber) && <Typography variant="body2" color="text.secondary">{[source?.number || value.amountSourceNumber, source?.company].filter(Boolean).join(' · ')}</Typography>}
              </Box>
              <Autocomplete size="small" options={sources} value={source} loading={loadingSources} onChange={chooseSource}
                onInputChange={(_, text, reason) => { if (reason === 'input' || reason === 'clear') setSourceQuery(text); }}
                filterOptions={(items) => items} getOptionKey={(item) => `${item.type}:${item.id}`} isOptionEqualToValue={(a, b) => a.type === b.type && a.id === b.id}
                getOptionLabel={(item) => `${item.number} · ${item.title}`} noOptionsText={sourceError || 'No approved records found'}
                renderOption={({ key, ...props }, item) => <Box component="li" key={key} {...props}>
                  <Box sx={{ py: 0.5, width: '100%' }}>
                    <Typography variant="body2" fontWeight={750}>{item.number} · {item.title}</Typography>
                    <Typography variant="caption" color="text.secondary">{[item.payee, item.company, money(item.amount, item.currency)].filter(Boolean).join(' · ')}</Typography>
                  </Box>
                </Box>}
                renderInput={(params) => <TextField {...params} label={isNew ? 'Approved request or supplier bill' : 'Replace amount source'} error={Boolean(sourceError)}
                  helperText={sourceError || (isNew ? 'The schedule uses the amount and currency from this record.' : 'Choose another approved record to change the amount.')}
                  sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper' } }} />} />
            </Stack>
          </Box>
          <Box component="section" aria-label="Payment details">
            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1.25 }}>Payment details</Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
              <TextField size="small" label="Name" required value={form.name} onChange={(e) => set({ name: e.target.value })} sx={{ gridColumn: '1 / -1' }} />
              <TextField select size="small" label="Category" value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {categories.map((c) => <MenuItem key={c.code} value={c.code}>{c.label}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Pay to" value={form.payee} onChange={(e) => set({ payee: e.target.value })} />
            </Box>
          </Box>
          <Box component="section" aria-label="Schedule">
            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1.25 }}>Schedule</Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
              <TextField select size="small" label="How often" value={form.frequency} onChange={(e) => set({ frequency: e.target.value })}>
                {Object.entries(FREQ).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
              <TextField size="small" type="date" label="Next due" slotProps={{ inputLabel: { shrink: true } }} value={form.nextDueDate} onChange={(e) => set({ nextDueDate: e.target.value })}
                error={tooEarly} helperText={tooEarly ? `Choose a date after ${day(sourceDate)}.` : undefined} />
              <TextField size="small" type="number" label="Raise days before" value={form.leadDays} onChange={(e) => set({ leadDays: e.target.value })} inputProps={{ min: 0, max: 60 }} />
              <TextField size="small" type="date" label="End date (optional)" slotProps={{ inputLabel: { shrink: true } }} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })}
                error={endsEarly} helperText={endsEarly ? 'Choose a date on or after the next due date.' : undefined} />
            </Box>
          </Box>
          <TextField size="small" label="Notes for approvers (optional)" value={form.description} onChange={(e) => set({ description: e.target.value })} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 1.75 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="contained" disableElevation disabled={busy || !ready} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
