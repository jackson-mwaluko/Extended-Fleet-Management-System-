/*
 * My signature: draw it or upload a photo/scan, confirmed with the PIN or app
 * password. The page only ever shows a SPECIMEN copy. Also: set the PIN used
 * to confirm signing (the same PIN as salary privacy).
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Grid, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { AuthImage, IdentityFields, PersonPicker, SignaturePad, errorText, identityReady } from '../../components/docCentre/docUi.jsx';

export default function MySignature() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [state, setState] = useState(null);
  const [mode, setMode] = useState('DRAW');
  const [drawn, setDrawn] = useState(null);
  const [file, setFile] = useState(null);
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  const load = () => api.get('/doc-centre/signature', { _silent: true }).then((r) => setState(r.data.data)).catch((e) => setError(errorText(e, 'Could not load your signature.')));
  useEffect(() => { load(); }, []);

  const save = async () => {
    setBusy(true); setError('');
    try {
      if (mode === 'DRAW') await api.post('/doc-centre/signature', { dataUrl: drawn, ...who }, { _silent: true });
      else {
        const body = new FormData();
        body.append('image', file);
        Object.entries(who).forEach(([k, v]) => body.append(k, v));
        await api.post('/doc-centre/signature', body, { _silent: true });
      }
      toast.success('Your signature is saved.');
      setDrawn(null); setFile(null); setWho({}); setVersion((v) => v + 1);
      load();
    } catch (e) { setError(errorText(e, 'Could not save your signature.')); } finally { setBusy(false); }
  };

  if (!state && !error) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  const ready = (mode === 'DRAW' ? !!drawn : !!file) && identityReady(who);

  return (
    <Stack spacing={2} sx={{ maxWidth: 980 }}>
      <Box>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Document Centre</Button>
        <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>My signature</Typography>
        <Typography color="text.secondary">Your signature is kept encrypted and only ever placed on a document when you confirm it with your PIN or app password.</Typography>
      </Box>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900} gutterBottom>Current signature</Typography>
              {state?.signature ? (
                <>
                  <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5, bgcolor: '#fff' }}>
                    <AuthImage path="/doc-centre/signature/preview" version={version} alt="Your signature (specimen)" />
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                    Version {state.signature.version} · {state.signature.method === 'DRAW' ? 'drawn' : 'uploaded'} {new Date(state.signature.createdAt).toLocaleDateString()}.
                    Shown here with SPECIMEN across it; documents get the clean signature.
                  </Typography>
                </>
              ) : <Alert severity="info">You have not set up a signature yet.</Alert>}
            </CardContent>
          </Card>
          <PinCard hasPin={!!state?.hasPin} onSet={load} />
          <DelegationCard />
        </Grid>
        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900}>{state?.signature ? 'Change my signature' : 'Set up my signature'}</Typography>
              <Tabs value={mode} onChange={(_e, v) => setMode(v)} sx={{ minHeight: 40, mb: 1.5 }}>
                <Tab value="DRAW" label="Draw" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 40 }} />
                <Tab value="UPLOAD" label="Upload a photo or scan" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 40 }} />
              </Tabs>
              {mode === 'DRAW' ? <SignaturePad onChange={setDrawn} /> : (
                <Stack spacing={1}>
                  <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ textTransform: 'none', py: 2, borderStyle: 'dashed' }}>
                    {file ? file.name : 'Choose an image (PNG, JPG or WEBP, 4 MB at most)'}
                    <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                  </Button>
                  <Typography variant="caption" color="text.secondary">Sign in dark ink on plain white paper and photograph it straight on. The white background is removed for you.</Typography>
                </Stack>
              )}
              <Box sx={{ mt: 2 }}>
                <Typography variant="body2" sx={{ mb: 1 }}>Confirm it is you</Typography>
                <IdentityFields hasPin={!!state?.hasPin} value={who} onChange={setWho} />
              </Box>
              <Button variant="contained" disableElevation sx={{ mt: 2, textTransform: 'none', fontWeight: 800 }} disabled={!ready || busy} onClick={save}
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Save signature</Button>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Stack>
  );
}

function PinCard({ hasPin, onSet }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ password: '', pin: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const digits = (v) => v.replace(/\D/g, '').slice(0, 6);
  const save = async () => {
    if (form.pin !== form.confirm) { setError('The two PINs do not match.'); return; }
    setBusy(true); setError('');
    try {
      await api.put('/doc-centre/pin', { password: form.password, pin: form.pin }, { _silent: true });
      toast.success('PIN saved.'); setOpen(false); setForm({ password: '', pin: '', confirm: '' }); onSet();
    } catch (e) { setError(errorText(e, 'Could not save the PIN.')); } finally { setBusy(false); }
  };
  return (
    <Card variant="outlined" sx={{ borderRadius: 3, mt: 2 }}>
      <CardContent>
        <Typography fontWeight={900}>Signing PIN</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {hasPin ? 'You have a PIN. It is the same PIN that shows your salary figures.' : 'A 4–6 digit PIN is quicker than typing your app password each time you sign.'}
        </Typography>
        {!open ? <Button size="small" onClick={() => setOpen(true)} sx={{ textTransform: 'none', px: 0 }}>{hasPin ? 'Change my PIN' : 'Set a PIN'}</Button> : (
          <Stack spacing={1.25}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField size="small" type="password" label="App password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
            <TextField size="small" type="password" label="New PIN (4–6 digits)" value={form.pin} inputProps={{ inputMode: 'numeric' }} onChange={(e) => setForm({ ...form, pin: digits(e.target.value) })} />
            <TextField size="small" type="password" label="Repeat the PIN" value={form.confirm} inputProps={{ inputMode: 'numeric' }} onChange={(e) => setForm({ ...form, confirm: digits(e.target.value) })} />
            <Stack direction="row" spacing={1}>
              <Button variant="contained" disableElevation size="small" disabled={busy || !form.password || form.pin.length < 4} onClick={save}>Save PIN</Button>
              <Button size="small" onClick={() => setOpen(false)}>Cancel</Button>
            </Stack>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

const day = (d) => new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const STATE = { ACTIVE: ['Now', 'success'], UPCOMING: ['Upcoming', 'info'], FINISHED: ['Finished', 'default'], ENDED: ['Ended early', 'default'] };

/** Someone signs for me while I am away; and whom I sign for. */
function DelegationCard() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState(null);
  const [form, setForm] = useState({ startsAt: new Date().toISOString().slice(0, 10), endsAt: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/doc-centre/delegations', { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData({ given: [], received: [] }));
  useEffect(() => { load(); }, []);
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/doc-centre/delegations', { delegateId: person.id, startsAt: new Date(`${form.startsAt}T00:00:00`).toISOString(), endsAt: new Date(`${form.endsAt}T23:59:59`).toISOString(), reason: form.reason }, { _silent: true });
      toast.success(`${person.name} can sign for you in those dates.`);
      setAdding(false); setPerson(null); setForm({ startsAt: new Date().toISOString().slice(0, 10), endsAt: '', reason: '' }); load();
    } catch (e) { toast.error(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const end = async (id) => {
    try { await api.post(`/doc-centre/delegations/${id}/end`, {}, { _silent: true }); load(); } catch (e) { toast.error(errorText(e, 'Could not end it.')); }
  };
  const row = (d, who) => (
    <Stack key={d.id} direction="row" spacing={1} alignItems="center">
      <Box sx={{ flex: 1 }}>
        <Typography variant="body2"><b>{who}</b> · {day(d.startsAt)} to {day(d.endsAt)}</Typography>
        {d.reason && <Typography variant="caption" color="text.secondary">{d.reason}</Typography>}
      </Box>
      <Chip size="small" color={STATE[d.state][1]} label={STATE[d.state][0]} />
      {['ACTIVE', 'UPCOMING'].includes(d.state) && <Button size="small" onClick={() => end(d.id)} sx={{ textTransform: 'none' }}>End</Button>}
    </Stack>
  );
  return (
    <Card variant="outlined" sx={{ borderRadius: 3, mt: 2 }}>
      <CardContent>
        <Typography fontWeight={900}>Someone signs for me</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>While you are away, a colleague can sign what is waiting for you, with their own signature marked “for” you.</Typography>
        {!data ? <CircularProgress size={18} /> : (
          <Stack spacing={1}>
            {data.given.map((d) => row(d, d.delegate))}
            {data.received.length > 0 && <Typography variant="body2" fontWeight={800} sx={{ pt: 1 }}>You sign for</Typography>}
            {data.received.map((d) => row(d, d.user))}
          </Stack>
        )}
        {!adding ? <Button size="small" onClick={() => setAdding(true)} sx={{ textTransform: 'none', px: 0, mt: 1 }}>Choose someone</Button> : (
          <Stack spacing={1.25} sx={{ mt: 1.5 }}>
            {person ? <Stack direction="row" spacing={1} alignItems="center"><Typography sx={{ flex: 1 }}>{person.name}</Typography><Button size="small" onClick={() => setPerson(null)}>Change</Button></Stack>
              : <PersonPicker label="Who signs for you" onPick={setPerson} />}
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
              <TextField size="small" type="date" label="Until" InputLabelProps={{ shrink: true }} value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
            </Stack>
            <TextField size="small" label="Reason (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} inputProps={{ maxLength: 300 }} />
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="contained" disableElevation disabled={busy || !person || !form.endsAt} onClick={save}>Save</Button>
              <Button size="small" onClick={() => setAdding(false)}>Cancel</Button>
            </Stack>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
