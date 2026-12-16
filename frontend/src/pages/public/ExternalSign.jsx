/*
 * Signing by someone outside the company, from the link emailed to them:
 * read the document, draw a signature, get a one-time code by email, sign —
 * or decline with a reason. No FleetOps account needed.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Divider, Stack, TextField, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../../api/client.js';
import { PdfPages, SignaturePad } from '../../components/docCentre/docUi.jsx';

const why = (e, f) => e?.response?.data?.message || f;
const when = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'long', year: 'numeric' }) : '');

export default function ExternalSign() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [drawn, setDrawn] = useState(null);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState(null);
  const base = `/public/sign/${token}`;

  useEffect(() => {
    api.get(base, { _silent: true }).then((r) => { setInfo(r.data.data); setCodeSent(r.data.data.codeSent); }).catch((e) => setError(why(e, 'This signing link is not valid.')));
  }, [base]);

  const sendCode = async () => {
    setBusy(true); setMsg('');
    try { const r = await api.post(`${base}/code`, {}, { _silent: true }); setCodeSent(true); setMsg(`A code was sent to ${r.data.data.email}.`); }
    catch (e) { setMsg(why(e, 'Could not send the code.')); } finally { setBusy(false); }
  };
  const act = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await api.post(base, declining ? { code, decline: true, comment: reason } : { code, dataUrl: drawn }, { _silent: true, timeout: 120000 });
      setDone(r.data.data.status);
    } catch (e) { setMsg(why(e, 'That did not work.')); } finally { setBusy(false); }
  };

  const page = (children) => (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f4f6fb', py: { xs: 2, sm: 4 }, px: { xs: 1, sm: 2 } }}>
      <Box sx={{ maxWidth: 1100, mx: 'auto' }}>{children}</Box>
    </Box>
  );
  if (error) return page(<Alert severity="warning">{error}</Alert>);
  if (!info) return page(<Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>);
  if (done) {
    return page(
      <Card sx={{ maxWidth: 560, mx: 'auto', borderRadius: 4 }}><CardContent sx={{ p: 4, textAlign: 'center' }}>
        <CheckIcon color={done === 'SIGNED' ? 'success' : 'action'} sx={{ fontSize: 56 }} />
        <Typography sx={{ fontSize: 22, fontWeight: 900, mt: 1 }}>{done === 'SIGNED' ? 'Thank you, it is signed' : 'You declined to sign'}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>{done === 'SIGNED' ? `${info.company} has been told. You can close this page.` : `${info.from} at ${info.company} has your reason.`}</Typography>
      </CardContent></Card>,
    );
  }

  const ready = code.length === 6 && (declining ? reason.trim() : drawn);
  return page(
    <Stack spacing={2}>
      <Box>
        <Typography variant="overline" color="text.secondary" fontWeight={800}>{info.company} · {info.number}</Typography>
        <Typography sx={{ fontSize: 24, fontWeight: 900 }}>{info.title}</Typography>
        <Typography color="text.secondary">{info.from} asks {info.signer} to sign this document{info.deadline ? ` by ${when(info.deadline)}` : ''}.</Typography>
      </Box>
      {info.instructions && <Alert severity="info">{info.instructions}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="flex-start">
        <Card variant="outlined" sx={{ flex: 1, borderRadius: 3, bgcolor: '#eef1f7', p: 1, width: '100%' }}>
          <PdfPages path={`${base}/file`} overlay={(n) => info.boxes.filter((b) => b.page === n).map((b, i) => (
            <Box key={i} sx={{ position: 'absolute', left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%`, border: '2px solid #2563eb', bgcolor: '#2563eb22', borderRadius: 1, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
              <Typography sx={{ fontSize: 11, fontWeight: 800, color: '#2563eb' }}>You sign here</Typography>
            </Box>
          ))} />
        </Card>
        <Card variant="outlined" sx={{ width: { xs: '100%', md: 380 }, borderRadius: 3, position: { md: 'sticky' }, top: { md: 16 } }}>
          <CardContent>
            <Stack spacing={2}>
              {!declining ? (
                <>
                  <Typography fontWeight={900}>1. Draw your signature</Typography>
                  <SignaturePad onChange={setDrawn} height={150} />
                </>
              ) : (
                <>
                  <Typography fontWeight={900}>Why are you not signing?</Typography>
                  <TextField multiline minRows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. the price on page 2 is wrong" inputProps={{ maxLength: 1000 }} />
                </>
              )}
              <Divider />
              <Typography fontWeight={900}>{declining ? 'Confirm it is you' : '2. Confirm it is you'}</Typography>
              <Typography variant="body2" color="text.secondary">We email a 6-digit code to {info.email}.</Typography>
              <Button variant="outlined" onClick={sendCode} disabled={busy}>{codeSent ? 'Send a new code' : 'Email me a code'}</Button>
              <TextField label="Code from the email" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }} />
              {msg && <Alert severity={msg.startsWith('A code was sent') ? 'success' : 'error'}>{msg}</Alert>}
              <Button variant="contained" disableElevation size="large" color={declining ? 'error' : 'primary'} disabled={!ready || busy} onClick={act}
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>{declining ? 'Decline' : 'Sign the document'}</Button>
              <Button size="small" color="inherit" onClick={() => { setDeclining(!declining); setMsg(''); }} sx={{ textTransform: 'none' }}>
                {declining ? 'Back to signing' : 'I do not want to sign this'}
              </Button>
              {!declining && <Typography variant="caption" color="text.secondary">By signing you agree your drawn signature, the date and time, and your internet address are recorded with the document.</Typography>}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Stack>,
  );
}
