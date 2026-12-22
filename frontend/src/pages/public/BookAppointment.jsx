/*
 * Public: an outside visitor books time with someone from their booking link
 * or QR code. No account needed: pick a free time, give your name and email,
 * send. The person confirms or suggests another time by email.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Divider, MenuItem, Stack, TextField, Typography } from '@mui/material';
import EventIcon from '@mui/icons-material/EventAvailableOutlined';
import { api } from '../../api/client.js';
import { MODE_LABEL, SlotPicker, when } from '../../components/docCentre/officeAppointments.jsx';

const why = (e, f) => e?.response?.data?.message || f;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function PublicShell({ children }) {
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f4f6fb', py: { xs: 2, sm: 5 }, px: { xs: 1.5, sm: 2 } }}>
      <Box sx={{ maxWidth: 720, mx: 'auto' }}>{children}</Box>
    </Box>
  );
}

export default function BookAppointment() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [days, setDays] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ start: '', name: '', organisation: '', email: '', phone: '', subject: '', purpose: '', mode: 'IN_PERSON', website: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const base = `/public/book/${code}`;

  const loadSlots = () => api.get(`${base}/slots`, { params: { days: 21 }, _silent: true }).then((r) => setDays(r.data.data.days)).catch(() => setDays([]));
  useEffect(() => {
    api.get(base, { _silent: true }).then((r) => { setInfo(r.data.data); loadSlots(); }).catch((e) => setError(why(e, 'This booking link is not valid.')));
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await api.post(base, form, { _silent: true });
      navigate(`/appointment/${r.data.data.manageToken}`, { replace: true, state: { justBooked: true } });
    } catch (e) {
      setMsg(why(e, 'Could not book. Please try again.'));
      if (e?.response?.status === 409) { setForm({ ...form, start: '' }); loadSlots(); }
    } finally { setBusy(false); }
  };
  const ready = form.start && form.name.trim() && EMAIL.test(form.email.trim()) && form.subject.trim();

  if (error) return <PublicShell><Alert severity="warning">{error}</Alert></PublicShell>;
  if (!info) return <PublicShell><Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box></PublicShell>;
  return (
    <PublicShell>
      <Card sx={{ borderRadius: 4 }}>
        <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ width: 56, height: 56, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: '#fff', flexShrink: 0 }}><EventIcon sx={{ fontSize: 30 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="overline" color="text.secondary" fontWeight={800}>{info.company || 'Book an appointment'}</Typography>
              <Typography sx={{ fontSize: { xs: 22, sm: 26 }, fontWeight: 900, lineHeight: 1.2 }}>Book a time with {info.host.name}</Typography>
              {info.host.jobTitle && <Typography color="text.secondary">{info.host.jobTitle}</Typography>}
            </Box>
          </Stack>
          {(info.location || info.note) && (
            <Box sx={{ mt: 2 }}>
              {info.location && <Typography variant="body2"><b>Where:</b> {info.location}</Typography>}
              {info.note && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>{info.note}</Typography>}
            </Box>
          )}
          <Divider sx={{ my: 2.5 }} />
          <Typography fontWeight={900} sx={{ mb: 1 }}>1. Choose a time <Typography component="span" color="text.secondary" fontWeight={600}>({info.slotMinutes} minutes, {info.timezone.replace(/_/g, ' ')} time)</Typography></Typography>
          <SlotPicker days={days} loading={!days} value={form.start} onChange={(start) => setForm({ ...form, start })} emptyText="There are no free times in the next three weeks. Please contact the office directly." />
          {form.start && <Alert severity="info" sx={{ mt: 1.5 }}>Chosen: {when(form.start)}</Alert>}
          <Divider sx={{ my: 2.5 }} />
          <Typography fontWeight={900} sx={{ mb: 1.5 }}>2. Your details</Typography>
          <Stack spacing={1.75}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.75}>
              <TextField fullWidth label="Your name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} inputProps={{ maxLength: 120 }} />
              <TextField fullWidth label="Organisation (optional)" value={form.organisation} onChange={(e) => setForm({ ...form, organisation: e.target.value })} inputProps={{ maxLength: 160 }} />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.75}>
              <TextField fullWidth type="email" label="Email" required helperText="Your confirmation is sent here" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <TextField fullWidth label="Phone (optional)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputProps={{ maxLength: 40 }} />
            </Stack>
            <TextField label="What is the visit about?" required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} inputProps={{ maxLength: 200 }} />
            <TextField label="Anything else they should know (optional)" multiline minRows={2} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />
            <TextField select label="How" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              {Object.entries(MODE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
            {/* Left empty by people; bots fill it. */}
            <Box sx={{ position: 'absolute', left: -10000, width: 1, height: 1, overflow: 'hidden' }} aria-hidden>
              <input tabIndex={-1} autoComplete="off" name="website" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
            </Box>
            {msg && <Alert severity="error">{msg}</Alert>}
            <Button size="large" variant="contained" disabled={busy || !ready} onClick={send} sx={{ fontWeight: 800, borderRadius: '12px', py: 1.25 }}>{busy ? 'Sending…' : 'Request appointment'}</Button>
            <Typography variant="caption" color="text.secondary">{info.host.name} will confirm or suggest another time. Your details are used only for this appointment.</Typography>
          </Stack>
        </CardContent>
      </Card>
    </PublicShell>
  );
}
