/*
 * Out of office: who acts for me while I am away, on what, and until when;
 * and whom I act for. It can start from my approved HR leave. The delegate
 * acts under their own name ("for <me>"), never with unrestricted access, and
 * it ends by itself on the last day.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, CircularProgress, FormControlLabel, Grid, Stack, TextField, Typography,
} from '@mui/material';
import AwayIcon from '@mui/icons-material/FlightTakeoffOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHero, TableCard, TonePill } from '../../components/design/index.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { PeoplePicker, day } from '../../components/docCentre/officeShared.jsx';

const STATE = { ACTIVE: { label: 'Now', color: 'success' }, UPCOMING: { label: 'Upcoming', color: 'info' }, FINISHED: { label: 'Finished', color: 'secondary' }, ENDED: { label: 'Ended early', color: 'secondary' } };
const dateOnly = (d) => new Date(d).toISOString().slice(0, 10);
const blank = () => ({ startsAt: new Date().toISOString().slice(0, 10), endsAt: '', reason: '', limits: '', scopes: ['SIGNING', 'TASKS', 'DOCUMENT_REVIEW'], excludeConfidential: true, leaveRequestId: null });

export default function OutOfOffice() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [options, setOptions] = useState(null);
  const [person, setPerson] = useState(null);
  const [form, setForm] = useState(blank());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => api.get('/doc-centre/delegations', { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData({ given: [], received: [] }));
  useEffect(() => { load(); api.get('/doc-centre/delegations/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => setOptions({ scopes: [], leave: [] })); }, []);
  const label = (k) => options?.scopes?.find((s) => s.key === k)?.label || k;
  const fromLeave = (l) => {
    setForm((f) => ({ ...f, startsAt: dateOnly(l.startDate), endsAt: dateOnly(l.endDate), reason: `${l.type}${l.number ? ` (${l.number})` : ''}`, leaveRequestId: l.id }));
    if (l.acting) setPerson(l.acting);
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      await api.post('/doc-centre/delegations', {
        delegateId: person.id, startsAt: new Date(`${form.startsAt}T00:00:00`).toISOString(), endsAt: new Date(`${form.endsAt}T23:59:59`).toISOString(),
        reason: form.reason, limits: form.limits, scopes: form.scopes, excludeConfidential: form.excludeConfidential, leaveRequestId: form.leaveRequestId || undefined,
      }, { _silent: true });
      toast.success(`${person.name} acts for you in those dates — they were told`);
      setPerson(null); setForm(blank()); load();
    } catch (e) { setError(errorText(e, 'Could not save it.')); } finally { setBusy(false); }
  };
  const end = async (id) => {
    try { await api.post(`/doc-centre/delegations/${id}/end`, {}, { _silent: true }); toast.success('Ended'); load(); } catch (e) { setError(errorText(e, 'Could not end it.')); }
  };
  const row = (d, who) => (
    <Box key={d.id} sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={800}>{who}</Typography>
          <Typography variant="body2" color="text.secondary">{day(d.startsAt)} to {day(d.endsAt)}{d.reason ? ` · ${d.reason}` : ''}</Typography>
          <Typography variant="caption" color="text.secondary">{(d.scopes || ['SIGNING']).map(label).join(' · ')}{d.limits ? ` — Limits: ${d.limits}` : ''}{d.excludeConfidential === false ? ' — includes confidential items' : ''}</Typography>
        </Box>
        <TonePill style={STATE[d.state] || STATE.FINISHED} />
        {['ACTIVE', 'UPCOMING'].includes(d.state) && <Button size="small" onClick={() => end(d.id)}>End</Button>}
      </Stack>
    </Box>
  );
  return (
    <Stack spacing={2.5}>
      <PageHero icon={AwayIcon} title="Out of office" subtitle="Choose who acts for you while you are away, and on what. They act under their own name, marked “for” you, and it ends by itself." art="calendar" />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Card variant="outlined" sx={{ borderRadius: 4 }}>
            <CardContent>
              <Stack spacing={2}>
                <Typography fontWeight={900}>Someone acts for me</Typography>
                {!!options?.leave?.length && (
                  <Alert severity="info">
                    <Typography variant="body2" fontWeight={800}>Your approved leave</Typography>
                    {options.leave.map((l) => (
                      <Stack key={l.id} direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" sx={{ flex: 1 }}>{l.type}: {day(l.startDate)} – {day(l.endDate)}{l.acting ? ` (acting: ${l.acting.name})` : ''}</Typography>
                        <Button size="small" onClick={() => fromLeave(l)}>Use</Button>
                      </Stack>
                    ))}
                  </Alert>
                )}
                <PeoplePicker label="Who acts for me" value={person} onChange={setPerson} required />
                <Stack direction="row" spacing={1}>
                  <TextField fullWidth size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
                  <TextField fullWidth size="small" type="date" label="Until" InputLabelProps={{ shrink: true }} value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} helperText={`At most ${options?.maxDays || 90} days`} />
                </Stack>
                <Box>
                  <Typography variant="body2" fontWeight={800}>What they may do for me</Typography>
                  {!options ? <CircularProgress size={18} /> : options.scopes.map((s) => (
                    <FormControlLabel key={s.key} sx={{ display: 'flex' }} label={s.label}
                      control={<Checkbox size="small" checked={form.scopes.includes(s.key)} onChange={(e) => setForm((f) => ({ ...f, scopes: e.target.checked ? [...f.scopes, s.key] : f.scopes.filter((x) => x !== s.key) }))} />} />
                  ))}
                </Box>
                <TextField size="small" label="Limits (optional)" value={form.limits} onChange={(e) => setForm({ ...form, limits: e.target.value })} placeholder="e.g. Nothing above TZS 5,000,000; no contracts" inputProps={{ maxLength: 500 }} />
                <FormControlLabel control={<Checkbox size="small" checked={form.excludeConfidential} onChange={(e) => setForm({ ...form, excludeConfidential: e.target.checked })} />} label="Keep confidential items with me" />
                <TextField size="small" label="Reason (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} inputProps={{ maxLength: 300 }} />
                <Button variant="contained" disableElevation sx={{ alignSelf: 'flex-start' }} disabled={busy || !person || !form.endsAt || !form.scopes.length} onClick={save}>Save</Button>
              </Stack>
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <TableCard>
            <Box sx={{ p: 2.5 }}>
              <Typography fontWeight={900}>Acting for me</Typography>
              {!data ? <CircularProgress size={18} /> : !data.given.length ? <Typography variant="body2" color="text.secondary">Nobody.</Typography> : data.given.map((d) => row(d, d.delegate))}
              <Typography fontWeight={900} sx={{ mt: 3 }}>I act for</Typography>
              {!data ? null : !data.received.length ? <Typography variant="body2" color="text.secondary">Nobody.</Typography> : data.received.map((d) => row(d, d.user))}
            </Box>
          </TableCard>
        </Grid>
      </Grid>
    </Stack>
  );
}
