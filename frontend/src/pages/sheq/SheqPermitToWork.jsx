import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, DialogContent, FormControlLabel, Grid, InputAdornment, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/AddOutlined';
import ApprovalIcon from '@mui/icons-material/ApprovalOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import PauseCircleIcon from '@mui/icons-material/PauseCircleOutline';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import AirRoundedIcon from '@mui/icons-material/AirRounded';
import DrawRoundedIcon from '@mui/icons-material/DrawRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqFormDialog } from './_ui.jsx';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';

const TYPES = ['HOT_WORK', 'CONFINED_SPACE', 'WORK_AT_HEIGHT', 'ELECTRICAL', 'EXCAVATION', 'LIFTING', 'LINE_BREAKING', 'GENERAL'];
const STATUS_COLOR = { ACTIVE: 'success', APPROVED: 'info', SHEQ_REVIEW: 'warning', REQUESTED: 'warning', SUSPENDED: 'warning', EXPIRED: 'error', REJECTED: 'error', CLOSED: 'default', CANCELLED: 'default' };
const FLOW = ['DRAFT', 'REQUESTED', 'SHEQ_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CLOSED'];
const DONE = ['CLOSED', 'CANCELLED', 'REJECTED'];
const SIGN_LABEL = { AREA_OWNER: 'Area owner', SHEQ: 'SHEQ', ISSUER: 'Issuer', RECEIVER: 'Receiver', GAS_TEST: 'Gas test' };
const day = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—');
const empty = { type: 'GENERAL', title: '', jobDescription: '', location: '', validFrom: '', validTo: '', isolationRequired: false, isolationDetails: '', gasTestRequired: false, gasTestResult: '', ppeRequirements: '', specialPrecautions: '', emergencyArrangements: '' };

export default function SheqPermitToWork() {
  const d = useDeck();
  const { toast } = useToast();
  const [view, setView] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [signTarget, setSignTarget] = useState(null);
  const [signComment, setSignComment] = useState('');
  const [closeTarget, setCloseTarget] = useState(null);
  const [handback, setHandback] = useState('');

  // Load all permits once and filter here so the tiles keep their real counts.
  const load = useCallback(() => api.get('/sheq/permits').then((r) => setRows(r.data.data || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const k = useMemo(() => ({
    active: rows.filter((x) => x.status === 'ACTIVE').length,
    review: rows.filter((x) => ['REQUESTED', 'SHEQ_REVIEW'].includes(x.status)).length,
    expiring: rows.filter((x) => x.validTo && new Date(x.validTo) >= new Date() && new Date(x.validTo) <= new Date(Date.now() + 7 * 864e5) && !['CLOSED', 'CANCELLED', 'REJECTED'].includes(x.status)).length,
    closed: rows.filter((x) => x.status === 'CLOSED').length,
  }), [rows]);

  const expiringSoon = (x) => x.validTo && new Date(x.validTo) >= new Date() && new Date(x.validTo) <= new Date(Date.now() + 7 * 864e5) && !DONE.includes(x.status);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((x) => (!filter || x.status === filter)
      && (view !== 'review' || ['REQUESTED', 'SHEQ_REVIEW'].includes(x.status))
      && (view !== 'expiring' || expiringSoon(x))
      && (!q || [x.permitNumber, x.title, x.location, x.type, x.jobDescription].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [rows, filter, view, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickView = (v) => { setFilter(''); setView((x) => (x === v ? '' : v)); };
  const pickStatus = (st) => { setView(''); setFilter((x) => (x === st ? '' : st)); };
  const statusTone = (st) => d.tone(STATUS_COLOR[st] === 'default' || !STATUS_COLOR[st] ? 'info' : STATUS_COLOR[st]);

  const save = async () => {
    if (!form.title.trim() || !form.jobDescription.trim()) { toast.error('Title and job description are required'); return; }
    setBusy(true);
    try {
      await api.post('/sheq/permits', { ...form, ppeRequirements: form.ppeRequirements.split(',').map((x) => x.trim()).filter(Boolean) }, { _silent: true });
      toast.success('Permit created'); setDialog(false); setForm(empty); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create permit'); }
    finally { setBusy(false); }
  };

  const transition = async (row, status, extra = {}) => {
    try { await api.patch(`/sheq/permits/${row.id}/transition`, { status, ...extra }, { _silent: true }); toast.success(`Permit moved to ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update permit'); }
  };

  const submitSign = async () => {
    if (!signTarget) return;
    try {
      await api.post(`/sheq/permits/${signTarget.row.id}/signoffs`, { type: signTarget.type, decision: 'APPROVED', comment: signComment.trim() || null }, { _silent: true });
      toast.success(`${pretty(signTarget.type)} sign-off recorded`);
      setSignTarget(null); setSignComment(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not sign permit'); }
  };

  const submitClose = async () => {
    if (!closeTarget || !handback.trim()) return;
    await transition(closeTarget, 'CLOSED', { handbackCondition: handback.trim() });
    setCloseTarget(null); setHandback('');
  };

  const buttons = (r) => {
    const signed = new Set((r.signoffs || []).filter((x) => x.decision === 'APPROVED').map((x) => x.type));
    const btn = (label, onClick, opts = {}) => (
      <Button key={label} size="small" variant={opts.contained ? 'contained' : opts.outlined ? 'outlined' : 'text'} color={opts.color || 'primary'} disableElevation={opts.contained} startIcon={opts.sign ? <DrawRoundedIcon /> : null} onClick={onClick} sx={pillBtnSx}>{label}</Button>
    );
    return (
      <>
        {r.status === 'DRAFT' && btn('Submit for approval', () => transition(r, 'REQUESTED'), { contained: true })}
        {r.status === 'REQUESTED' && btn('Start SHEQ review', () => transition(r, 'SHEQ_REVIEW'), { outlined: true })}
        {['REQUESTED', 'SHEQ_REVIEW'].includes(r.status) && !signed.has('AREA_OWNER') && btn('Area owner sign-off', () => { setSignTarget({ row: r, type: 'AREA_OWNER' }); setSignComment(''); }, { outlined: true, sign: true })}
        {['REQUESTED', 'SHEQ_REVIEW'].includes(r.status) && !signed.has('SHEQ') && btn('SHEQ sign-off', () => { setSignTarget({ row: r, type: 'SHEQ' }); setSignComment(''); }, { outlined: true, sign: true })}
        {r.status === 'SHEQ_REVIEW' && signed.has('AREA_OWNER') && signed.has('SHEQ') && btn('Approve', () => transition(r, 'APPROVED'), { contained: true })}
        {r.status === 'APPROVED' && !signed.has('ISSUER') && btn('Issuer sign-off', () => { setSignTarget({ row: r, type: 'ISSUER' }); setSignComment(''); }, { outlined: true, sign: true })}
        {r.status === 'APPROVED' && !signed.has('RECEIVER') && btn('Receiver sign-off', () => { setSignTarget({ row: r, type: 'RECEIVER' }); setSignComment(''); }, { outlined: true, sign: true })}
        {r.status === 'APPROVED' && r.gasTestRequired && !signed.has('GAS_TEST') && btn('Gas test sign-off', () => { setSignTarget({ row: r, type: 'GAS_TEST' }); setSignComment(''); }, { outlined: true, color: 'warning', sign: true })}
        {r.status === 'APPROVED' && signed.has('ISSUER') && signed.has('RECEIVER') && (!r.gasTestRequired || signed.has('GAS_TEST')) && btn('Activate', () => transition(r, 'ACTIVE'), { contained: true, color: 'success' })}
        {r.status === 'ACTIVE' && btn('Suspend', () => transition(r, 'SUSPENDED'), { outlined: true, color: 'warning' })}
        {r.status === 'SUSPENDED' && btn('Resume', () => transition(r, 'ACTIVE'), { outlined: true, color: 'success' })}
        {['ACTIVE', 'SUSPENDED', 'EXPIRED'].includes(r.status) && btn('Close & hand back', () => { setCloseTarget(r); setHandback(''); }, { contained: true })}
      </>
    );
  };

  const signoffs = (r) => {
    const signed = new Set((r.signoffs || []).filter((x) => x.decision === 'APPROVED').map((x) => x.type));
    const needed = ['AREA_OWNER', 'SHEQ', 'ISSUER', 'RECEIVER', ...(r.gasTestRequired ? ['GAS_TEST'] : [])];
    return { signed, needed, done: needed.filter((x) => signed.has(x)).length };
  };

  return (
    <SheqShell
      title="Permit to Work"
      subtitle={rows.length
        ? `${k.active} active · ${k.review} waiting for review · ${k.expiring} expiring within 7 days`
        : 'Control high-risk work (hot work, confined space, heights, electrical) with sign-offs before it starts.'}
      status={<StatusPill label={k.review ? `${k.review} to review` : k.expiring ? `${k.expiring} expiring` : 'All clear'} tone={k.review || k.expiring ? 'warning' : 'success'} pulse={!!(k.review || k.expiring)} />}
      action={<Button variant="contained" size="small" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ ...pillBtnSx, px: 2 }}>New permit</Button>}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={PlayArrowIcon} tone="success" label="Active" value={k.active} hint="Work in progress now" selected={filter === 'ACTIVE'} onClick={() => pickStatus('ACTIVE')} />
        <Kpi delay={45} icon={ApprovalIcon} tone={k.review ? 'warning' : 'success'} label="Waiting for review" value={k.review} hint="Requested or in SHEQ review" selected={view === 'review'} onClick={() => pickView('review')} />
        <Kpi delay={90} icon={AccessTimeIcon} tone={k.expiring ? 'warning' : 'success'} label="Expiring ≤ 7 days" value={k.expiring} hint="Extend or close in time" selected={view === 'expiring'} onClick={() => pickView('expiring')} />
        <Kpi delay={135} icon={TaskAltIcon} tone="info" label="Closed" value={k.closed} hint="Handed back safely" selected={filter === 'CLOSED'} onClick={() => pickStatus('CLOSED')} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={filter} onChange={(v) => { setView(''); setFilter(v); }}
            tabs={[{ key: '', label: 'All', count: rows.length }, ...FLOW.map((x) => ({ key: x, label: pretty(x), count: rows.filter((r) => r.status === x).length, hot: x === 'REQUESTED' || x === 'SHEQ_REVIEW' }))]} />
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, title, place…"
            inputProps={{ 'aria-label': 'Search permits' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }} />
        </Stack>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {shown.length ? shown.map((r, i) => {
            const so = signoffs(r);
            const soon = expiringSoon(r);
            return (
              <RecordCard
                key={r.id}
                index={i}
                accent={soon ? d.tone('warning') : statusTone(r.status)}
                dim={DONE.includes(r.status)}
                meta={(
                  <>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{r.permitNumber}</Typography>
                    <Pill color={d.tone('secondary')}>{pretty(r.type)}</Pill>
                    <Pill color={statusTone(r.status)}>{pretty(r.status)}</Pill>
                    {soon && <Pill color={d.tone('warning')} icon={AccessTimeIcon}>Expires soon</Pill>}
                  </>
                )}
                title={r.title}
                body={r.jobDescription}
                pills={(
                  <>
                    {r.location && <Pill color={d.t.palette.text.secondary} icon={PlaceRoundedIcon}>{r.location}</Pill>}
                    <Pill color={d.t.palette.text.secondary} icon={EventRoundedIcon}>{day(r.validFrom)} – {day(r.validTo)}</Pill>
                    {r.isolationRequired && <Pill color={d.tone('info')} icon={LockRoundedIcon}>Isolation / LOTO</Pill>}
                    {r.gasTestRequired && <Pill color={d.tone('warning')} icon={AirRoundedIcon}>Gas test</Pill>}
                    {!DONE.includes(r.status) && (
                      <Pill color={so.done === so.needed.length ? d.tone('success') : d.navy} icon={DrawRoundedIcon}>
                        Signed {so.done}/{so.needed.length}{so.done < so.needed.length ? ` · waiting: ${so.needed.filter((x) => !so.signed.has(x)).map((x) => SIGN_LABEL[x]).join(', ')}` : ''}
                      </Pill>
                    )}
                  </>
                )}
                actions={buttons(r)}
              />
            );
          }) : (
            <EmptyQueue icon={search.trim() || filter || view ? SearchRoundedIcon : AssignmentIcon}
              title={search.trim() || filter || view ? 'No permits match' : 'No permits yet'}
              text={search.trim() || filter || view ? 'Try another filter or search.' : 'Raise a permit before any hot work, confined space, heights or electrical job.'} />
          )}
        </Stack>
      </Glass>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '22px' } }}><DialogTitle sx={{ fontWeight: 800 }}>New permit to work</DialogTitle><DialogContent dividers><Grid container spacing={2}><Grid item xs={12} sm={4}><TextField fullWidth select label="Permit type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid><Grid item xs={12} sm={8}><TextField fullWidth label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Grid><Grid item xs={12}><TextField fullWidth multiline minRows={3} label="Job description" value={form.jobDescription} onChange={(e) => setForm({ ...form, jobDescription: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth type="datetime-local" InputLabelProps={{ shrink: true }} label="Valid from" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></Grid><Grid item xs={12} sm={4}><TextField fullWidth type="datetime-local" InputLabelProps={{ shrink: true }} label="Valid to" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></Grid><Grid item xs={12} sm={6}><FormControlLabel control={<Switch checked={form.isolationRequired} onChange={(e) => setForm({ ...form, isolationRequired: e.target.checked })} />} label="Isolation / LOTO required" /></Grid><Grid item xs={12} sm={6}><FormControlLabel control={<Switch checked={form.gasTestRequired} onChange={(e) => setForm({ ...form, gasTestRequired: e.target.checked })} />} label="Gas test required" /></Grid>{form.isolationRequired && <Grid item xs={12}><TextField fullWidth label="Isolation details" value={form.isolationDetails} onChange={(e) => setForm({ ...form, isolationDetails: e.target.value })} /></Grid>}<Grid item xs={12}><TextField fullWidth label="Required PPE (comma-separated)" value={form.ppeRequirements} onChange={(e) => setForm({ ...form, ppeRequirements: e.target.value })} /></Grid><Grid item xs={12} md={6}><TextField fullWidth multiline minRows={2} label="Special precautions" value={form.specialPrecautions} onChange={(e) => setForm({ ...form, specialPrecautions: e.target.value })} /></Grid><Grid item xs={12} md={6}><TextField fullWidth multiline minRows={2} label="Emergency arrangements" value={form.emergencyArrangements} onChange={(e) => setForm({ ...form, emergencyArrangements: e.target.value })} /></Grid></Grid></DialogContent><DialogActions><Button onClick={() => setDialog(false)}>Cancel</Button><Button disabled={busy} variant="contained" onClick={save}>{busy ? 'Saving…' : 'Create Permit'}</Button></DialogActions></Dialog>

      <SheqFormDialog
        open={!!signTarget}
        title={`${pretty(signTarget?.type || '')} sign-off`}
        warning="Your sign-off is recorded on the permit audit trail."
        onClose={() => { setSignTarget(null); setSignComment(''); }}
        onSubmit={submitSign}
        submitLabel="Sign off"
        disableSubmit={false}
      >
        <TextField multiline minRows={3} label="Comment (optional)" value={signComment} onChange={(e) => setSignComment(e.target.value)} placeholder="Add any conditions or notes…" />
      </SheqFormDialog>

      <SheqFormDialog
        open={!!closeTarget}
        title="Close permit"
        warning="Document site handback and condition before closing. Required for audit."
        onClose={() => { setCloseTarget(null); setHandback(''); }}
        onSubmit={submitClose}
        submitLabel="Close permit"
        submitColor="success"
        disableSubmit={!handback.trim()}
      >
        <TextField multiline minRows={4} label="Handback / site condition" value={handback} onChange={(e) => setHandback(e.target.value)} placeholder="Describe the site condition and any remaining hazards…" />
      </SheqFormDialog>
    </SheqShell>
  );
}
