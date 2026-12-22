/*
 * My Availability: the hours colleagues and visitors may book me, how long a
 * meeting is, notice needed, days off — and my public booking link with its
 * QR code (print it at reception, put it in an email signature). A new link
 * stops the old link and QR working.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CircularProgress, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import QRCode from 'qrcode';
import ClockIcon from '@mui/icons-material/ScheduleRounded';
import CopyIcon from '@mui/icons-material/ContentCopyRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import RemoveIcon from '@mui/icons-material/RemoveCircleOutline';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, PageHero, Panel } from '../../components/design/index.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';

const DAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
const LENGTHS = [15, 20, 30, 45, 60, 90, 120];

export default function MyAvailability() {
  const { toast } = useToast();
  const [s, setS] = useState(null);
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const take = (data) => setS({ ...data, weekly: data.weekly || {}, blocked: data.blocked || [] });
  useEffect(() => { api.get('/doc-centre/availability', { _silent: true }).then((r) => take(r.data.data)).catch((e) => setError(errorText(e, 'Could not load your availability.'))); }, []);
  useEffect(() => {
    if (!s?.bookingUrl) { setQr(''); return; }
    QRCode.toDataURL(s.bookingUrl, { width: 600, margin: 2, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [s?.bookingUrl]);

  const save = async (extra = {}) => {
    setBusy(true); setError('');
    try {
      const body = { enabled: s.enabled, allowExternal: s.allowExternal, slotMinutes: s.slotMinutes, bufferMinutes: s.bufferMinutes, minNoticeHours: s.minNoticeHours, maxDaysAhead: s.maxDaysAhead, weekly: s.weekly, blocked: s.blocked, location: s.location || '', note: s.note || '', ...extra };
      const r = await api.put('/doc-centre/availability', body, { _silent: true });
      take(r.data.data); toast.success(extra.newLink ? 'New link made. The old link and QR code no longer work.' : 'Saved');
    } catch (e) { setError(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const setDay = (d, list) => setS({ ...s, weekly: { ...s.weekly, [d]: list } });
  const copy = () => navigator.clipboard?.writeText(s.bookingUrl).then(() => toast.success('Link copied')).catch(() => null);

  if (!s) return error ? <Alert severity="error">{error}</Alert> : <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  return (
    <Stack spacing={2.5}>
      <PageHero icon={ClockIcon} title="My Availability" subtitle="When people can book time with you, and your booking link for visitors." art="calendar"
        actions={<ActionButton onClick={() => save()} disabled={busy || !s.saved}>{busy ? 'Saving…' : 'Save'}</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {!s.saved && <Alert severity="warning">Your account has no company, so you cannot be booked.</Alert>}
      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={7}>
          <Stack spacing={2.5}>
            <Panel title="Weekly hours" subtitle="Times people can choose from. Booked times disappear for others.">
              <Stack spacing={1.25}>
                {DAYS.map(([d, label]) => {
                  const list = s.weekly[d] || [];
                  return (
                    <Stack key={d} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                      <FormControlLabel sx={{ width: 160 }} control={<Switch checked={list.length > 0} onChange={(e) => setDay(d, e.target.checked ? [{ from: '09:00', to: '16:00' }] : [])} />} label={<Typography fontWeight={700}>{label}</Typography>} />
                      <Stack spacing={1} sx={{ flex: 1 }}>
                        {list.length ? list.map((w, i) => (
                          <Stack key={i} direction="row" spacing={1} alignItems="center">
                            <TextField size="small" type="time" value={w.from} onChange={(e) => setDay(d, list.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} inputProps={{ 'aria-label': `${label} from` }} />
                            <Typography color="text.secondary">to</Typography>
                            <TextField size="small" type="time" value={w.to} onChange={(e) => setDay(d, list.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} inputProps={{ 'aria-label': `${label} to` }} />
                            <IconButton aria-label="Remove time range" onClick={() => setDay(d, list.filter((_x, j) => j !== i))}><RemoveIcon fontSize="small" /></IconButton>
                            {i === list.length - 1 && list.length < 6 && <IconButton aria-label="Add time range" onClick={() => setDay(d, [...list, { from: list[i].to, to: list[i].to < '17:00' ? '17:00' : '23:59' }])}><AddIcon fontSize="small" /></IconButton>}
                          </Stack>
                        )) : <Typography variant="body2" color="text.secondary">Not available</Typography>}
                      </Stack>
                    </Stack>
                  );
                })}
              </Stack>
            </Panel>
            <Panel title="Rules">
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Meeting length" value={s.slotMinutes} onChange={(e) => setS({ ...s, slotMinutes: e.target.value })}>{LENGTHS.map((m) => <MenuItem key={m} value={m}>{m} minutes</MenuItem>)}</TextField></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Gap between meetings" value={s.bufferMinutes} onChange={(e) => setS({ ...s, bufferMinutes: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">min</InputAdornment> }} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Notice needed" value={s.minNoticeHours} onChange={(e) => setS({ ...s, minNoticeHours: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">hours</InputAdornment> }} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Book up to" value={s.maxDaysAhead} onChange={(e) => setS({ ...s, maxDaysAhead: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">days ahead</InputAdornment> }} /></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Where you usually meet" placeholder="e.g. Head office, 2nd floor, room 4" value={s.location || ''} onChange={(e) => setS({ ...s, location: e.target.value })} /></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Note for people booking" value={s.note || ''} onChange={(e) => setS({ ...s, note: e.target.value })} multiline minRows={2} /></Grid>
              </Grid>
            </Panel>
            <Panel title="Days off" subtitle="Leave, travel or other days nobody can book.">
              <Stack spacing={1}>
                {s.blocked.map((b, i) => (
                  <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" type="date" label="From" value={b.from} onChange={(e) => setS({ ...s, blocked: s.blocked.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} InputLabelProps={{ shrink: true }} />
                    <TextField size="small" type="date" label="To" value={b.to} onChange={(e) => setS({ ...s, blocked: s.blocked.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} InputLabelProps={{ shrink: true }} />
                    <TextField size="small" label="Reason" value={b.reason || ''} onChange={(e) => setS({ ...s, blocked: s.blocked.map((x, j) => (j === i ? { ...x, reason: e.target.value } : x)) })} sx={{ flex: 1 }} />
                    <IconButton aria-label="Remove days off" onClick={() => setS({ ...s, blocked: s.blocked.filter((_x, j) => j !== i) })}><RemoveIcon fontSize="small" /></IconButton>
                  </Stack>
                ))}
                <Box><Button startIcon={<AddIcon />} onClick={() => { const d = new Date().toISOString().slice(0, 10); setS({ ...s, blocked: [...s.blocked, { from: d, to: d, reason: '' }] }); }}>Add days off</Button></Box>
              </Stack>
            </Panel>
          </Stack>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Stack spacing={2.5}>
            <Panel title="Who can book">
              <Stack>
                <FormControlLabel control={<Switch checked={!!s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />} label="Take appointments" />
                <FormControlLabel control={<Switch checked={!!s.allowExternal} disabled={!s.enabled} onChange={(e) => setS({ ...s, allowExternal: e.target.checked })} />} label="Visitors from outside can book by my link or QR code" />
                <Typography variant="caption" color="text.secondary">Changes take effect when you save.</Typography>
              </Stack>
            </Panel>
            {s.bookingUrl && (
              <Panel title="My booking link" subtitle="Share it, print the QR code for reception, or put it in your email signature.">
                <Stack spacing={1.5} alignItems="center">
                  {qr && <Card variant="outlined" sx={{ p: 1, borderRadius: '16px', bgcolor: '#fff', opacity: s.enabled && s.allowExternal ? 1 : 0.4 }}><Box component="img" src={qr} alt="Booking QR code" sx={{ width: 220, height: 220, display: 'block' }} /></Card>}
                  {!(s.enabled && s.allowExternal) && <Alert severity="info" sx={{ width: '100%' }}>Visitors cannot book while outside booking is off.</Alert>}
                  <TextField fullWidth size="small" value={s.bookingUrl} InputProps={{ readOnly: true, endAdornment: <InputAdornment position="end"><IconButton aria-label="Copy link" onClick={copy}><CopyIcon fontSize="small" /></IconButton></InputAdornment> }} />
                  <Stack direction="row" spacing={1}>
                    {qr && <Button startIcon={<DownloadIcon />} component="a" href={qr} download="booking-qr.png">Download QR</Button>}
                    <Button color="warning" disabled={busy} onClick={() => { if (window.confirm('Make a new link? The old link and QR code will stop working.')) save({ newLink: true }); }}>New link</Button>
                  </Stack>
                </Stack>
              </Panel>
            )}
          </Stack>
        </Grid>
      </Grid>
    </Stack>
  );
}
