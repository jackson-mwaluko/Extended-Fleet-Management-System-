/*
 * My signature: draw it or upload a photo/scan, confirmed with the PIN or app
 * password. The page only ever shows a SPECIMEN copy. Also: set the PIN used
 * to confirm signing (the same PIN as salary privacy).
 */
import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Link, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import PeopleIcon from '@mui/icons-material/PeopleOutlineRounded';
import ShieldIcon from '@mui/icons-material/VerifiedUserOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { AuthImage, IdentityFields, PersonPicker, SignaturePad, errorText, identityReady } from '../../components/docCentre/docUi.jsx';

const panelSx = (theme) => ({
  minWidth: 0, borderRadius: '20px', borderColor: alpha(theme.palette.primary.main, 0.15),
  boxShadow: `0 10px 28px ${alpha(theme.palette.primary.main, 0.07)}`,
});
const outlineSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 750 };
const tabsSx = (theme) => ({
  maxWidth: '100%', width: 'fit-content', minHeight: 42, mb: 2,
  bgcolor: alpha(theme.palette.primary.main, 0.055), borderRadius: '12px 12px 0 0',
  '& .MuiTab-root': { px: { xs: 1.25, sm: 2.5 }, minWidth: 0, minHeight: 42, textTransform: 'none', fontWeight: 750 },
  '& .MuiTab-root.Mui-selected': { bgcolor: alpha(theme.palette.primary.main, 0.1) },
  '& .MuiTabs-indicator': { height: 3 },
});

function SettingsCard({ icon: Icon, title, children }) {
  return (
    <Card variant="outlined" sx={panelSx}>
      <CardContent sx={{ p: { xs: 1.75, sm: 2.25 }, '&:last-child': { pb: { xs: 1.75, sm: 2.25 } } }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <Box sx={{ width: 43, height: 43, flexShrink: 0, borderRadius: '13px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
            <Icon />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography component="h2" fontSize={17} fontWeight={850} sx={{ mb: 0.75 }}>{title}</Typography>
            {children}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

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
  const [padVersion, setPadVersion] = useState(0);

  const load = () => api.get('/doc-centre/signature', { _silent: true }).then((r) => setState(r.data.data)).catch((e) => setError(errorText(e, 'Could not load your signature.')));
  useEffect(() => { load(); }, []);

  const resetEditor = () => {
    setMode('DRAW');
    setDrawn(null);
    setFile(null);
    setWho({});
    setPadVersion((v) => v + 1);
  };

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
      resetEditor();
      setVersion((v) => v + 1);
      load();
    } catch (e) { setError(errorText(e, 'Could not save your signature.')); } finally { setBusy(false); }
  };

  if (!state && !error) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  const ready = (mode === 'DRAW' ? !!drawn : !!file) && identityReady(who);

  return (
    <Stack spacing={2.1}>
      <Stack direction="row" alignItems="center" spacing={{ xs: 1.35, md: 2 }} sx={(t) => ({
        position: 'relative', isolation: 'isolate', overflow: 'hidden', borderRadius: '20px',
        p: { xs: 1.6, sm: 2.2 }, pr: { xs: 1.6, sm: 2.2, md: 20, lg: 26 }, minHeight: { md: 116 },
        background: `linear-gradient(105deg, ${alpha(t.palette.primary.main, 0.06)} 28%, ${alpha(t.palette.primary.main, 0.25)})`,
      })}>
        <Box sx={{ width: { xs: 48, md: 68 }, height: { xs: 48, md: 68 }, borderRadius: '17px', display: 'grid', placeItems: 'center', flexShrink: 0,
          color: 'primary.contrastText', background: (t) => `linear-gradient(155deg, ${t.palette.primary.light}, ${t.palette.primary.dark})`, boxShadow: (t) => `0 8px 15px ${alpha(t.palette.primary.main, 0.24)}` }}>
          <DrawIcon sx={{ fontSize: { xs: 28, md: 40 } }} />
        </Box>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', px: 0.5, ml: -0.5, mb: 0.35 }}>E-Office</Button>
          <Typography component="h1" sx={{ fontSize: { xs: 26, md: 34 }, lineHeight: 1.12, fontWeight: 900, letterSpacing: '-0.035em' }}>My signature</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.6 }}>Your signature is encrypted. Confirm with your PIN or app password to use it on a document.</Typography>
        </Box>
        <Box component="img" src="/images/document-signing.webp" alt="" sx={{ position: 'absolute', zIndex: -1, pointerEvents: 'none', display: { xs: 'none', md: 'block' },
          width: { md: 145, lg: 185 }, right: { md: 16, lg: 28 }, bottom: { md: -18, lg: -35 }, transform: 'rotate(-8deg)' }} />
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Box sx={{
        display: 'grid', alignItems: 'start', gap: 2.05, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 0.68fr) minmax(0, 1.25fr)' },
        gridTemplateAreas: { xs: '"editor" "settings"', lg: '"settings editor"' },
      }}>
          <Card variant="outlined" sx={[panelSx, { gridArea: 'editor' }]}>
            <CardContent sx={{ p: { xs: 1.75, sm: 2.75 }, '&:last-child': { pb: { xs: 1.75, sm: 2.75 } } }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.4 }}>
                <DrawIcon color="primary" />
                <Typography component="h2" fontSize={21} fontWeight={900}>{state?.signature ? 'Change my signature' : 'Set up my signature'}</Typography>
              </Stack>
              <Tabs aria-label="Signature method" value={mode} onChange={(_e, v) => setMode(v)} variant="scrollable" sx={tabsSx}>
                <Tab disabled={busy} value="DRAW" label="Draw" icon={<DrawIcon fontSize="small" />} iconPosition="start" />
                <Tab disabled={busy} value="UPLOAD" label="Upload a photo or scan" icon={<UploadIcon fontSize="small" />} iconPosition="start" />
              </Tabs>
              <Box role="tabpanel" aria-label="Draw" hidden={mode !== 'DRAW'}>
                <SignaturePad key={padVersion} height={232} prominent onChange={setDrawn} />
              </Box>
              {mode === 'UPLOAD' && (
                <Stack spacing={1}>
                  <Button component="label" variant="outlined" startIcon={<UploadIcon />} disabled={busy} sx={{ ...outlineSx, py: 3, borderStyle: 'dashed' }}>
                    {file ? file.name : 'Choose an image (PNG, JPG or WEBP, 4 MB at most)'}
                    <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                  </Button>
                  <Typography variant="caption" color="text.secondary">Sign in dark ink on plain white paper and photograph it straight on. The white background is removed for you.</Typography>
                </Stack>
              )}
              <Box sx={{ mt: 2.25, pt: 1.75, borderTop: 1, borderColor: 'divider' }}>
                <Stack direction="row" spacing={0.85} alignItems="center" sx={{ mb: 1 }}>
                  <ShieldIcon color="primary" fontSize="small" />
                  <Typography variant="body2" fontWeight={850}>Confirm it is you</Typography>
                </Stack>
                <Box sx={(t) => ({ '& .MuiTabs-root': tabsSx(t), '& .MuiOutlinedInput-root': { borderRadius: '11px' } })}>
                  <IdentityFields hasPin={!!state?.hasPin} value={who} onChange={setWho} onEnter={() => { if (ready && !busy) save(); }} />
                </Box>
              </Box>
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} justifyContent="flex-end" sx={{ mt: 2.5 }}>
                <Button variant="outlined" sx={outlineSx} disabled={busy || (!drawn && !file && !Object.keys(who).length)}
                  onClick={() => { resetEditor(); setError(''); }}>Cancel</Button>
                <Button variant="contained" disableElevation sx={{ ...outlineSx, fontWeight: 800 }} disabled={!ready || busy} onClick={save}
                  startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <CheckIcon />}>Save signature</Button>
              </Stack>
            </CardContent>
          </Card>
          <Stack spacing={1.75} sx={{ gridArea: 'settings' }}>
            <SettingsCard icon={DrawIcon} title="Current signature">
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
              ) : <Alert severity="info" sx={{ borderRadius: '11px', bgcolor: (t) => alpha(t.palette.info.main, 0.08) }}>You have not set up a signature yet.</Alert>}
            </SettingsCard>
            <PinCard hasPin={!!state?.hasPin} onSet={load} />
            <DelegationCard />
          </Stack>
      </Box>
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
    <SettingsCard icon={LockIcon} title="Signing PIN">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {hasPin ? 'You have a PIN. It is the same PIN that shows your salary figures.' : 'A 4–6 digit PIN is quicker than typing your app password each time you sign.'}
        </Typography>
        {!open ? <Button size="small" variant="outlined" onClick={() => setOpen(true)} sx={outlineSx}>{hasPin ? 'Change my PIN' : 'Set a PIN'}</Button> : (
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
    </SettingsCard>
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
    <SettingsCard icon={PeopleIcon} title="Someone signs for me">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>While you are away, a colleague can sign what is waiting for you, with their own signature marked “for” you. To hand over tasks, approvals, reviews and visitors too, use <Link component={RouterLink} to="/doc-centre/out-of-office">Out of Office</Link>.</Typography>
        {!data ? <CircularProgress size={18} /> : (
          <Stack spacing={1}>
            {data.given.map((d) => row(d, d.delegate))}
            {data.received.length > 0 && <Typography variant="body2" fontWeight={800} sx={{ pt: 1 }}>You sign for</Typography>}
            {data.received.map((d) => row(d, d.user))}
          </Stack>
        )}
        {!adding ? <Button size="small" variant="outlined" onClick={() => setAdding(true)} sx={{ ...outlineSx, mt: 1 }}>Choose someone</Button> : (
          <Stack spacing={1.25} sx={{ mt: 1.5 }}>
            {person ? <Stack direction="row" spacing={1} alignItems="center"><Typography sx={{ flex: 1 }}>{person.name}</Typography><Button size="small" onClick={() => setPerson(null)}>Change</Button></Stack>
              : <PersonPicker label="Who signs for you" onPick={setPerson} />}
            <Stack direction={{ xs: 'column', sm: 'row', lg: 'column', xl: 'row' }} spacing={1}>
              <TextField fullWidth size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
              <TextField fullWidth size="small" type="date" label="Until" InputLabelProps={{ shrink: true }} value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
            </Stack>
            <TextField size="small" label="Reason (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} inputProps={{ maxLength: 300 }} />
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="contained" disableElevation disabled={busy || !person || !form.endsAt} onClick={save}>Save</Button>
              <Button size="small" onClick={() => setAdding(false)}>Cancel</Button>
            </Stack>
          </Stack>
        )}
    </SettingsCard>
  );
}
