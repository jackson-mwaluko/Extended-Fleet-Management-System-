/*
 * Visitor management. Reception and security: the day's desk (expected,
 * on site, appointments to register), check in with a pass, check out,
 * walk-ins and reference checks. Everyone: pre-register my own visitors and
 * see when they arrive ("I'm coming"). Administrators: how long visitors'
 * details are kept and who works reception.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import AddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import LoginIcon from '@mui/icons-material/LoginRounded';
import LogoutIcon from '@mui/icons-material/LogoutRounded';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, Facts, PageHero, PillTabs, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { PeoplePicker, dayTime, localInput, stamp } from '../../components/docCentre/officeShared.jsx';

const VISIT_STATUS = {
  EXPECTED: { label: 'Expected', color: 'info' }, ARRIVED: { label: 'Arrived', color: 'warning' }, WAITING: { label: 'Waiting', color: 'warning' },
  CHECKED_IN: { label: 'Checked in', color: 'success' }, CHECKED_OUT: { label: 'Checked out', color: 'secondary' },
  CANCELLED: { label: 'Cancelled', color: 'secondary' }, NO_SHOW: { label: 'No show', color: 'error' },
};
const VisitPill = ({ status }) => <TonePill style={VISIT_STATUS[status] || VISIT_STATUS.EXPECTED} />;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const time = (d) => (d ? new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '—');

export default function Visitors() {
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const [reception, setReception] = useState(null);
  const view = params.get('view') || (reception ? 'desk' : 'mine');
  const [registering, setRegistering] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { api.get('/doc-centre/visitors', { params: { box: 'upcoming' }, _silent: true }).then((r) => setReception(!!r.data.data.reception)).catch(() => setReception(false)); }, []);
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const tabs = [...(reception ? [{ key: 'desk', label: 'Reception desk' }] : []), { key: 'mine', label: 'My visitors' }, { key: 'past', label: 'Past visits' }, ...(reception ? [{ key: 'settings', label: 'Settings' }] : [])];
  const changed = () => setTick((t) => t + 1);
  if (reception === null) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  return (
    <Stack spacing={2.5}>
      <PageHero icon={BadgeIcon} title="Visitor management" subtitle={reception ? 'Who is expected today, who is in the building, check-in with a pass and check-out.' : 'Pre-register your visitors so reception is ready, and know when they arrive.'} art="calendar"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => setRegistering({ walkIn: false })}>Pre-register a visitor</ActionButton>} />
      <PillTabs value={view} onChange={(v) => setParams({ view: v }, { replace: true })} tabs={tabs} />
      {view === 'desk' && reception && <Desk key={tick} onOpen={setOpen} onWalkIn={() => setRegistering({ walkIn: true })} onChanged={changed} />}
      {(view === 'mine' || view === 'past') && <Mine key={`${view}${tick}`} box={view === 'past' ? 'past' : 'upcoming'} onOpen={setOpen} />}
      {view === 'settings' && reception && <Settings />}
      <VisitPanel id={openId} onClose={() => setOpen(null)} onChanged={changed} />
      <RegisterDialog open={!!registering} walkIn={!!registering?.walkIn} reception={reception} onClose={() => setRegistering(null)} onDone={(v) => { changed(); setOpen(v.id); }} />
    </Stack>
  );
}

function Desk({ onOpen, onWalkIn, onChanged }) {
  const { toast } = useToast();
  const [date, setDate] = useState(today());
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [ref, setRef] = useState('');
  const [found, setFound] = useState(null);
  const load = useCallback(() => {
    api.get('/doc-centre/visitors/desk', { params: { date, q: q || undefined }, _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData({ visits: [], appointments: [], totals: {} }); setError(errorText(e, 'Could not load the desk.')); });
  }, [date, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const register = async (a, arrived) => {
    try { const r = await api.post(`/doc-centre/visitors/from-appointment/${a.id}`, { arrived }, { _silent: true }); toast.success(arrived ? `${a.visitorName} is here — ${a.host?.name || 'the host'} was told` : 'Registered'); load(); onChanged?.(); onOpen(r.data.data.id); }
    catch (e) { setError(errorText(e, 'Could not register the visit.')); }
  };
  const verify = async () => {
    setFound(null); setError('');
    try { const r = await api.get('/doc-centre/visitors/verify', { params: { reference: ref }, _silent: true }); setFound(r.data.data); }
    catch (e) { setError(errorText(e, 'Nothing has that reference.')); }
  };
  const t = data?.totals || {};
  return (
    <Stack spacing={2}>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={6} md={3}><StatCard icon={EventIcon} label="Expected" value={t.expected ?? '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={PeopleIcon} tone="success" label="In the building" value={t.onSite ?? '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={LogoutIcon} tone="secondary" label="Checked out" value={t.out ?? '—'} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={BadgeIcon} tone="error" label="No show" value={t.noShow ?? '—'} /></Grid>
      </Grid>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <TextField size="small" type="date" label="Day" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
        <SearchField value={q} onChange={setQ} placeholder="Name, organization, number or pass" sx={{ flex: 1 }} />
        <Stack direction="row" spacing={1}>
          <TextField size="small" label="Check a reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="APT, VIS or pass number" onKeyDown={(e) => e.key === 'Enter' && ref.trim() && verify()} />
          <Button variant="outlined" disabled={!ref.trim()} onClick={verify}>Check</Button>
        </Stack>
        <Button variant="contained" disableElevation startIcon={<LoginIcon />} onClick={onWalkIn}>Walk-in</Button>
      </Stack>
      {found?.visit && <Alert severity="success" action={<Button onClick={() => onOpen(found.visit.id)}>Open</Button>}>{found.visit.number}: {found.visit.name} for {found.visit.host?.name} — {VISIT_STATUS[found.visit.status]?.label}.</Alert>}
      {found?.appointment && (
        <Alert severity={found.appointment.valid ? 'success' : 'warning'} action={found.appointment.valid ? <Button onClick={() => register(found.appointment, true)}>Check them in</Button> : null}>
          Appointment {found.appointment.number}: {found.appointment.visitorName || 'Visitor'} with {found.appointment.host?.name}, {dayTime(found.appointment.start)} — {found.appointment.valid ? 'accepted' : String(found.appointment.status).toLowerCase()}.
        </Alert>
      )}
      {!!data?.appointments?.length && (
        <TableCard>
          <Box sx={{ px: 2, pt: 2 }}><Typography fontWeight={900}>Appointments today, not registered yet</Typography></Box>
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Visitor</TableCell><TableCell>Host</TableCell><TableCell>Time</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {data.appointments.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell><Typography fontWeight={800}>{a.visitorName}</Typography><Typography variant="caption" color="text.secondary">{a.visitorOrg || (a.external ? 'Outside visitor' : 'Staff')} · {a.subject} · {a.number}</Typography></TableCell>
                    <TableCell>{a.host?.name}</TableCell>
                    <TableCell>{time(a.start)}</TableCell>
                    <TableCell align="right"><Stack direction="row" spacing={1} justifyContent="flex-end"><Button size="small" onClick={() => register(a, false)}>Register</Button><Button size="small" variant="contained" disableElevation onClick={() => register(a, true)}>Arrived</Button></Stack></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        </TableCard>
      )}
      <VisitTable rows={data?.visits} onOpen={onOpen} empty="No visitors expected that day." />
    </Stack>
  );
}

function VisitTable({ rows, onOpen, empty }) {
  return (
    <TableCard>
      {!rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !rows.length ? <DocumentEmpty icon={BadgeIcon} title="No visits">{empty}</DocumentEmpty> : (
        <TableScroll>
          <Table size="small">
            <TableHead><TableRow><TableCell>Visitor</TableCell><TableCell>Visiting</TableCell><TableCell>Expected</TableCell><TableCell>In / out</TableCell><TableCell>Pass</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((v) => (
                <TableRow key={v.id} hover onClick={() => onOpen(v.id)} sx={{ cursor: 'pointer' }}>
                  <TableCell sx={{ maxWidth: 280 }}><Typography noWrap fontWeight={800}>{v.name}</Typography><Typography variant="caption" color="text.secondary" noWrap component="div">{v.organization || '—'} · {v.purpose}</Typography></TableCell>
                  <TableCell>{v.host?.name}</TableCell>
                  <TableCell>{stamp(v.expectedAt)}</TableCell>
                  <TableCell>{time(v.checkedInAt || v.arrivedAt)} / {time(v.checkedOutAt)}</TableCell>
                  <TableCell>{v.passNumber || '—'}</TableCell>
                  <TableCell><VisitPill status={v.status} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      )}
    </TableCard>
  );
}

function Mine({ box, onOpen }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/doc-centre/visitors', { params: { box }, _silent: true }).then((r) => setRows(r.data.data.rows)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load your visitors.')); }); }, [box]);
  return (
    <Stack spacing={2}>
      {error && <Alert severity="error">{error}</Alert>}
      <VisitTable rows={rows} onOpen={onOpen} empty={box === 'past' ? 'Visits that ended appear here.' : 'Pre-register a visitor so reception is ready for them. You are told when they arrive.'} />
    </Stack>
  );
}

function Settings() {
  const { toast } = useToast();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/doc-centre/visitors/settings', { _silent: true }).then((r) => setS(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the settings.'))); }, []);
  const save = async () => {
    setBusy(true); setError('');
    try { const r = await api.put('/doc-centre/visitors/settings', { companyId: s.companyId, retentionDays: Number(s.retentionDays), receptionIds: s.reception.map((p) => p.id) }, { _silent: true }); setS(r.data.data); toast.success('Saved'); }
    catch (e) { setError(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  if (!s) return error ? <Alert severity="error">{error}</Alert> : <CircularProgress />;
  return (
    <TableCard>
      <Stack spacing={2} sx={{ p: 2.5, maxWidth: 640 }}>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField type="number" label="Keep visitors' personal details for (days)" value={s.retentionDays} disabled={!s.canEdit} onChange={(e) => setS((x) => ({ ...x, retentionDays: e.target.value }))} inputProps={{ min: 7, max: 3650 }}
          helperText="After this, names, phone numbers, emails and ID numbers of finished visits are removed. Visit numbers and times stay for the record." />
        {s.canEdit ? <PeoplePicker multiple label="Reception and security staff" value={s.reception} onChange={(reception) => setS((x) => ({ ...x, reception }))} helperText="Besides HR and SHEQ, who works the reception desk" />
          : <Typography variant="body2">Reception staff: {s.reception.map((p) => p.name).join(', ') || 'HR and SHEQ'}</Typography>}
        {s.canEdit && <Button variant="contained" disableElevation sx={{ alignSelf: 'flex-start' }} onClick={save} disabled={busy}>Save</Button>}
      </Stack>
    </TableCard>
  );
}

function RegisterDialog({ open, walkIn, reception, onClose, onDone }) {
  const { toast } = useToast();
  const [form, setForm] = useState({});
  const [host, setHost] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setForm({ name: '', organization: '', phone: '', email: '', idNumber: '', purpose: '', notes: '', expectedAt: localInput(new Date(Date.now() + 3600000)) }); setHost(null); setError(''); } }, [open]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/doc-centre/visitors', { ...form, hostId: host?.id, walkIn, expectedAt: walkIn ? undefined : new Date(form.expectedAt).toISOString() }, { _silent: true });
      toast.success(walkIn ? `${form.name} registered — ${host?.name || 'the host'} was told` : 'Pre-registered — reception will be ready'); onDone?.(r.data.data); onClose();
    } catch (e) { setError(errorText(e, 'Could not register the visitor.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{walkIn ? 'Walk-in visitor' : 'Pre-register a visitor'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Visitor's name" required value={form.name || ''} onChange={set('name')} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Organization" value={form.organization || ''} onChange={set('organization')} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={form.phone || ''} onChange={set('phone')} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Email" value={form.email || ''} onChange={set('email')} /></Grid>
          </Grid>
          {reception && <PeoplePicker label="Visiting (host)" value={host} onChange={setHost} helperText="Leave empty if they are visiting you" />}
          <TextField label="Purpose" required value={form.purpose || ''} onChange={set('purpose')} inputProps={{ maxLength: 300 }} />
          {!walkIn && <TextField type="datetime-local" label="Expected" value={form.expectedAt || ''} onChange={set('expectedAt')} InputLabelProps={{ shrink: true }} />}
          {reception && <TextField label="ID shown (optional)" value={form.idNumber || ''} onChange={set('idNumber')} helperText="Only reception sees this" />}
          <TextField label="Notes (optional)" value={form.notes || ''} onChange={set('notes')} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !form.name?.trim() || !form.purpose?.trim()}>{walkIn ? 'Register — tell the host' : 'Pre-register'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function VisitPanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [v, setV] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pass, setPass] = useState('');
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    setV(null); setError(''); setPass('');
    if (!id) return;
    api.get(`/doc-centre/visitors/${id}`, { _silent: true }).then((r) => setV(r.data.data)).catch((e) => setError(errorText(e, 'Could not open the visit.')));
  }, [id]);
  const move = async (status, done) => {
    setBusy(true); setError('');
    try { const r = await api.post(`/doc-centre/visitors/${id}/status`, { status, passNumber: pass || undefined }, { _silent: true }); setV(r.data.data); onChanged?.(); toast.success(done); if (status === 'CHECKED_IN') setPrinting(true); }
    catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  const coming = async () => {
    setBusy(true);
    try { await api.post(`/doc-centre/visitors/${id}/coming`, {}, { _silent: true }); toast.success('Reception was told you are coming'); onChanged?.(); }
    catch (e) { setError(errorText(e, 'Could not tell reception.')); } finally { setBusy(false); }
  };
  const can = v?.can || {};
  return (
    <SidePanel open={!!id} onClose={onClose} title={v ? v.number : 'Visit'} width={520}
      actions={v && Object.values(can).some(Boolean) ? (
        <Stack spacing={1} sx={{ width: '100%' }}>
          {can.checkIn && <TextField size="small" label="Pass number (empty: the next number)" value={pass} onChange={(e) => setPass(e.target.value)} />}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {can.coming && <Button variant="contained" disableElevation disabled={busy} onClick={coming}>I am coming</Button>}
            {can.arrive && <Button variant="contained" disableElevation disabled={busy} onClick={() => move('ARRIVED', 'Arrived — the host was told')}>Arrived</Button>}
            {can.checkIn && <Button variant="contained" color="success" disableElevation disabled={busy} onClick={() => move('CHECKED_IN', 'Checked in')}>Check in and give a pass</Button>}
            {can.wait && <Button disabled={busy} onClick={() => move('WAITING', 'Waiting for the host')}>Waiting</Button>}
            {can.checkOut && <Button variant="outlined" disabled={busy} onClick={() => move('CHECKED_OUT', 'Checked out')}>Check out</Button>}
            {can.noShow && <Button color="error" disabled={busy} onClick={() => move('NO_SHOW', 'Marked as no show')}>No show</Button>}
            {can.cancel && <Button color="error" disabled={busy} onClick={() => move('CANCELLED', 'Cancelled')}>Cancel visit</Button>}
            {v.passNumber && <Button startIcon={<PrintIcon />} onClick={() => setPrinting(true)}>Pass</Button>}
          </Stack>
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!v && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {v && (
        <Stack spacing={2}>
          <Box>
            <Typography sx={{ fontWeight: 900, fontSize: 19 }}>{v.name}</Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 1 }}><VisitPill status={v.status} />{v.anonymized && <TonePill style={{ label: 'Details removed', color: 'secondary' }} />}</Stack>
          </Box>
          {['ARRIVED', 'WAITING'].includes(v.status) && can.coming && <Alert severity="warning">Your visitor is waiting at reception.</Alert>}
          <Facts rows={[
            ['Organization', v.organization || '—'], ['Visiting', v.host?.name], ['Purpose', v.purpose], ['Expected', dayTime(v.expectedAt)],
            v.arrivedAt && ['Arrived', stamp(v.arrivedAt)], v.checkedInAt && ['Checked in', stamp(v.checkedInAt)], v.checkedOutAt && ['Checked out', stamp(v.checkedOutAt)],
            v.passNumber && ['Pass', v.passNumber], v.phone !== undefined && ['Phone', v.phone || '—'], v.email !== undefined && ['Email', v.email || '—'],
            v.idNumber !== undefined && ['ID shown', v.idNumber || '—'], v.notes && ['Notes', v.notes], v.appointmentId && ['Appointment', 'Booked appointment'],
            ['Registered by', v.registeredBy?.name || '—'],
          ]} />
        </Stack>
      )}
      <Dialog open={printing && !!v} onClose={() => setPrinting(false)} maxWidth="xs" fullWidth>
        <DialogContent>
          <Box id="visitor-pass" sx={{ border: 2, borderColor: 'primary.main', borderRadius: 3, p: 3, textAlign: 'center' }}>
            <Typography variant="overline" color="primary">Visitor</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 24 }}>{v?.name}</Typography>
            {v?.organization && <Typography color="text.secondary">{v.organization}</Typography>}
            <Typography sx={{ fontWeight: 900, fontSize: 34, letterSpacing: 2, my: 1.5 }}>{v?.passNumber}</Typography>
            <Typography variant="body2">Visiting {v?.host?.name}</Typography>
            <Typography variant="caption" color="text.secondary">{stamp(v?.checkedInAt)} · {v?.number}</Typography>
          </Box>
        </DialogContent>
        <DialogActions><Button onClick={() => setPrinting(false)}>Close</Button><Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print</Button></DialogActions>
      </Dialog>
    </SidePanel>
  );
}
