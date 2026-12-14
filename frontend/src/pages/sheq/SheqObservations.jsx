import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, DialogContent, Grid, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';
import TaskAltIcon from '@mui/icons-material/TaskAltRounded';
import VisibilityIcon from '@mui/icons-material/VisibilityRounded';
import ReportProblemIcon from '@mui/icons-material/ReportProblemRounded';
import ThumbUpAltRoundedIcon from '@mui/icons-material/ThumbUpAltRounded';
import DoneAllIcon from '@mui/icons-material/DoneAllRounded';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell, SheqFormDialog } from './_ui.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, SEV_COLOR, ago, pillBtnSx } from './sheqDeck.jsx';

const TYPES = ['SAFE_ACT', 'POSITIVE_PRACTICE', 'UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const POSITIVE = ['SAFE_ACT', 'POSITIVE_PRACTICE'];
const UNSAFE = ['UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS'];
const STATUSES = ['OPEN', 'ASSIGNED', 'ACTION_IN_PROGRESS', 'AWAITING_VERIFICATION', 'CLOSED'];
const DONE = ['CLOSED', 'CANCELLED'];

const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function SheqObservations() {
  const d = useDeck();
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(false);
  const [closeTarget, setCloseTarget] = useState(null);
  const [closeComment, setCloseComment] = useState('');
  const [f, setF] = useState({ type: 'UNSAFE_CONDITION', severity: 'MINOR', title: '', description: '', location: '', immediateAction: '', actionRequired: true, dueDate: '' });

  const load = useCallback(() => api.get('/sheq/observations').then((r) => setRows(r.data.data || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const open = rows.filter((x) => !DONE.includes(x.status));
  const unsafe = open.filter((x) => UNSAFE.includes(x.type));
  const positive = rows.filter((x) => POSITIVE.includes(x.type));
  const closed = rows.filter((x) => x.status === 'CLOSED');
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((x) => (!filter || x.status === filter)
      && (kind !== 'unsafe' || (UNSAFE.includes(x.type) && !DONE.includes(x.status)))
      && (kind !== 'positive' || POSITIVE.includes(x.type))
      && (!q || [x.observationNumber, x.title, x.description, x.location, x.type, x.status].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [rows, filter, kind, search]);
  const filtered = Boolean(search.trim() || filter || kind);

  const save = async () => {
    try { await api.post('/sheq/observations', f, { _silent: true }); toast.success('Safety observation recorded'); setDialog(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const patch = async (id, data) => {
    try { await api.patch(`/sheq/observations/${id}`, data, { _silent: true }); toast.success('Observation updated'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update'); }
  };
  const verifyClose = async () => {
    if (!closeTarget || !closeComment.trim()) return;
    await patch(closeTarget.id, { status: 'CLOSED', closureComment: closeComment.trim() });
    setCloseTarget(null);
    setCloseComment('');
  };
  const escalate = async (id) => {
    try { const r = await api.post(`/sheq/observations/${id}/escalate`, {}, { _silent: true }); toast.success(r.data.data?.reused ? 'Existing SHEQ case opened' : 'Formal SHEQ case created'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not escalate'); }
  };

  const typeColor = (type) => (POSITIVE.includes(type) ? d.tone('success') : type === 'NEAR_MISS' ? d.tone('warning') : d.tone('error'));
  const statusColor = (st) => (st === 'CLOSED' ? d.tone('success') : st === 'AWAITING_VERIFICATION' ? d.tone('secondary') : st === 'OPEN' ? d.tone('warning') : d.tone('info'));
  const pickKind = (k) => { setFilter(''); setKind((v) => (v === k ? '' : k)); };

  return (
    <SheqShell
      title="Safety Observations"
      subtitle={rows.length
        ? `${rows.length} recorded · ${unsafe.length} unsafe still open · ${positive.length} positive`
        : 'Record safe and unsafe acts and conditions before they become incidents.'}
      status={<StatusPill label={unsafe.length ? `${unsafe.length} unsafe open` : 'All clear'} tone={unsafe.length ? 'warning' : 'success'} pulse={!!unsafe.length} />}
      action={(
        <Button variant="contained" size="small" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ ...pillBtnSx, px: 2 }}>
          New observation
        </Button>
      )}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={VisibilityIcon} tone="info" label="All observations" value={rows.length} hint="Everything recorded"
          selected={!kind && !filter} onClick={() => { setKind(''); setFilter(''); }} />
        <Kpi delay={45} icon={ReportProblemIcon} tone={unsafe.length ? 'warning' : 'success'} label="Unsafe still open" value={unsafe.length} hint="Unsafe acts, conditions, near misses"
          selected={kind === 'unsafe'} onClick={() => pickKind('unsafe')} />
        <Kpi delay={90} icon={ThumbUpAltRoundedIcon} tone="success" label="Positive" value={positive.length} hint="Safe acts worth recognising"
          selected={kind === 'positive'} onClick={() => pickKind('positive')} />
        <Kpi delay={135} icon={DoneAllIcon} tone="info" label="Closed" value={closed.length} hint="Verified and closed"
          selected={filter === 'CLOSED' && !kind} onClick={() => { setKind(''); setFilter((v) => (v === 'CLOSED' ? '' : 'CLOSED')); }} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs
            value={filter}
            onChange={(v) => { setKind(''); setFilter(v); }}
            tabs={[{ key: '', label: 'All', count: rows.length }, ...STATUSES.map((x) => ({ key: x, label: pretty(x), count: rows.filter((r) => r.status === x).length, hot: x === 'OPEN' }))]}
          />
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, place, number…"
            inputProps={{ 'aria-label': 'Search observations' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }} />
        </Stack>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {shown.length ? shown.map((x, i) => {
            const positiveObs = POSITIVE.includes(x.type);
            const overdue = x.dueDate && !DONE.includes(x.status) && new Date(x.dueDate) < new Date();
            return (
              <RecordCard
                key={x.id}
                index={i}
                accent={positiveObs ? d.tone('success') : SEV_COLOR[x.severity]}
                dim={x.status === 'CLOSED'}
                meta={(
                  <>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{x.observationNumber}</Typography>
                    <Pill color={typeColor(x.type)}>{pretty(x.type)}</Pill>
                    {!positiveObs && <Pill color={SEV_COLOR[x.severity] || d.navy}>{pretty(x.severity)}</Pill>}
                    <Pill color={statusColor(x.status)}>{pretty(x.status)}</Pill>
                    <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {ago(x.observedAt || x.createdAt)}</Typography>
                  </>
                )}
                title={x.title || 'Observation'}
                body={x.description}
                pills={(x.location || x.dueDate || x.relatedReportId) && (
                  <>
                    {x.location && <Pill color={d.t.palette.text.secondary} icon={PlaceRoundedIcon}>{x.location}</Pill>}
                    {x.dueDate && !DONE.includes(x.status) && <Pill color={overdue ? d.tone('error') : d.tone('info')} icon={EventRoundedIcon}>{overdue ? 'Overdue · ' : 'Due '}{new Date(x.dueDate).toLocaleDateString()}</Pill>}
                    {x.relatedReportId && <Pill color={d.navy} icon={LinkRoundedIcon}>Escalated to a case</Pill>}
                  </>
                )}
                actions={x.status !== 'CLOSED' && (
                  <>
                    {!x.relatedReportId && !positiveObs && (
                      <Button size="small" variant="outlined" color="warning" startIcon={<WarningAmberIcon />} onClick={() => escalate(x.id)} sx={pillBtnSx}>Escalate</Button>
                    )}
                    <Button size="small" variant="contained" disableElevation startIcon={<TaskAltIcon />} onClick={() => { setCloseTarget(x); setCloseComment(''); }} sx={pillBtnSx}>Verify & close</Button>
                  </>
                )}
              />
            );
          }) : (
            <EmptyQueue
              icon={filtered ? SearchRoundedIcon : VisibilityIcon}
              title={filtered ? 'No observations match' : 'No observations yet'}
              text={filtered ? 'Try another filter or search.' : 'Spotted something safe or unsafe? Record it with New observation.'}
            />
          )}
        </Stack>
      </Glass>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px', backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 800, py: 1.5 }}>New safety observation</DialogTitle>
        <DialogContent dividers sx={{ pt: 2 }}>
          <Stack spacing={1.75}>
            <Grid container spacing={1.25}>
              <Grid item xs={7}><TextField fullWidth size="small" select label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={5}><TextField fullWidth size="small" select label="Severity" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{SEV.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
            </Grid>
            <TextField size="small" label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <TextField size="small" multiline minRows={3} label="Observation" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
            <TextField size="small" label="Location" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
            <TextField size="small" multiline minRows={2} label="Immediate action" value={f.immediateAction} onChange={(e) => setF({ ...f, immediateAction: e.target.value })} />
            <TextField size="small" type="date" InputLabelProps={{ shrink: true }} label="Action due date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setDialog(false)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} sx={{ ...pillBtnSx, px: 2.25 }}>Save</Button>
        </DialogActions>
      </Dialog>

      <SheqFormDialog
        open={!!closeTarget}
        title="Verify & close observation"
        warning="Confirm the corrective action is complete. Your comment is saved on the observation record."
        onClose={() => { setCloseTarget(null); setCloseComment(''); }}
        onSubmit={verifyClose}
        submitLabel="Close observation"
        submitColor="success"
        disableSubmit={!closeComment.trim()}
      >
        <TextField multiline minRows={3} label="Closure / verification comment" value={closeComment} onChange={(e) => setCloseComment(e.target.value)} placeholder="What was verified before closing?" />
      </SheqFormDialog>
    </SheqShell>
  );
}
