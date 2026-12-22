/*
 * Public: a visitor follows their appointment from the link in their email —
 * see whether it is confirmed, accept or decline a suggested new time, or
 * cancel. Each email carries a fresh link; older links stop working.
 */
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../../api/client.js';
import { APPT_STATUS, MODE_LABEL, when } from '../../components/docCentre/officeAppointments.jsx';
import { PublicShell } from './BookAppointment.jsx';

const why = (e, f) => e?.response?.data?.message || f;
const COLOR = { warning: 'warning', success: 'success', info: 'info', error: 'error', secondary: 'default' };

export default function ManageAppointment() {
  const { token } = useParams();
  const { state } = useLocation();
  const [a, setA] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const base = `/public/appointment/${token}`;

  useEffect(() => { api.get(base, { _silent: true }).then((r) => setA(r.data.data)).catch((e) => setError(why(e, 'This link is not valid.'))); }, [base]);
  const post = async (path, body) => {
    setBusy(true); setMsg('');
    try { const r = await api.post(`${base}/${path}`, body, { _silent: true }); setA(r.data.data); setCancelling(false); }
    catch (e) { setMsg(why(e, 'That did not work.')); } finally { setBusy(false); }
  };

  if (error) return <PublicShell><Alert severity="warning">{error}</Alert></PublicShell>;
  if (!a) return <PublicShell><Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box></PublicShell>;
  const st = APPT_STATUS[a.status] || { label: a.status, color: 'info' };
  return (
    <PublicShell>
      {state?.justBooked && (
        <Alert icon={<CheckIcon />} severity="success" sx={{ mb: 2, borderRadius: 3 }}>
          Your request was sent. We emailed you a copy. Keep that email: its link brings you back here.
        </Alert>
      )}
      <Card sx={{ borderRadius: 4 }}>
        <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
          <Typography variant="overline" color="text.secondary" fontWeight={800}>{a.company || 'Appointment'} · {a.number}</Typography>
          <Typography sx={{ fontSize: { xs: 22, sm: 26 }, fontWeight: 900, lineHeight: 1.2 }}>{a.subject}</Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}><Chip label={st.label} color={COLOR[st.color] || 'default'} sx={{ fontWeight: 800 }} /></Stack>
          <Stack spacing={0.75} sx={{ mt: 2.5 }}>
            <Typography><b>With:</b> {a.host.name}{a.host.jobTitle ? `, ${a.host.jobTitle}` : ''}</Typography>
            <Typography><b>When:</b> {when(a.start)}</Typography>
            <Typography><b>How:</b> {MODE_LABEL[a.mode]}</Typography>
            {a.location && <Typography><b>Where:</b> {a.location}</Typography>}
            {a.meetingLink && <Typography><b>Link:</b> <a href={a.meetingLink} target="_blank" rel="noreferrer">{a.meetingLink}</a></Typography>}
            {a.responseNote && <Typography><b>Note:</b> {a.responseNote}</Typography>}
          </Stack>
          {a.status === 'PENDING' && <Alert severity="info" sx={{ mt: 2.5 }}>{a.host.name} has not answered yet. You will get an email when they do.</Alert>}
          {a.can.answerProposal && (
            <Alert severity="warning" sx={{ mt: 2.5 }}>
              <Typography fontWeight={800}>{a.host.name} suggested another time: {when(a.proposedStart)}</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                <Button variant="contained" color="success" disabled={busy} onClick={() => post('answer', { accept: true })}>Accept new time</Button>
                <Button color="error" disabled={busy} onClick={() => post('answer', { accept: false })}>Decline</Button>
              </Stack>
            </Alert>
          )}
          {msg && <Alert severity="error" sx={{ mt: 2 }}>{msg}</Alert>}
          {a.can.cancel && (cancelling ? (
            <Stack spacing={1.25} sx={{ mt: 3 }}>
              <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} />
              <Stack direction="row" spacing={1}>
                <Button variant="contained" color="error" disabled={busy} onClick={() => post('cancel', { reason })}>Cancel appointment</Button>
                <Button onClick={() => setCancelling(false)}>Back</Button>
              </Stack>
            </Stack>
          ) : <Button color="error" sx={{ mt: 3 }} onClick={() => setCancelling(true)}>Cancel this appointment</Button>)}
        </CardContent>
      </Card>
    </PublicShell>
  );
}
