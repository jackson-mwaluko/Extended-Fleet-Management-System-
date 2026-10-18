import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Skeleton, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import ReplayIcon from '@mui/icons-material/ReplayOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Glass, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { pretty } from '../fleet/_shared.js';

const DECIDERS = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'];
const ago = (d) => {
  if (!d) return '—';
  const h = Math.round((Date.now() - new Date(d).getTime()) / 3600000);
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

function JobRow({ job, canDecide, onDecide, onOpen }) {
  const awaiting = ['COMPLETED', 'TESTING'].includes(job.status);
  const released = job.status === 'RELEASED';
  return (
    <Box sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 1.75, alignItems: { md: 'center' } }}>
      <Stack direction="row" spacing={1.4} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 44, height: 44, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff',
          bgcolor: awaiting ? 'primary.main' : released ? 'success.main' : 'warning.main' }}>
          <LocalShippingIcon />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={900}>{job.vehicle?.registrationNumber || 'Truck'}</Typography>
            <Typography variant="body2" color="text.secondary">{job.jobNumber}</Typography>
            {job.safetyCritical && <Chip size="small" color="error" variant="outlined" label="Safety-critical" />}
            {!!job.reworkCount && <Chip size="small" color="warning" variant="outlined" label={`Rework ${job.reworkCount}`} />}
            {job.sourceReport && <Chip size="small" variant="outlined" label={`Case ${job.sourceReport.reportNumber}`} />}
          </Stack>
          <Typography variant="body2" noWrap title={job.defect || job.description || ''}>{job.defect || job.description || 'No defect recorded'}</Typography>
          <Typography variant="caption" color="text.secondary">
            {awaiting && `Repair done ${ago(job.sentToSheqAt || job.updatedAt)}${job.diagnosis ? ` · ${job.diagnosis}` : ''}`}
            {released && `Released to Fleet ${ago(job.releasedAt)}${job.releaseNotes ? ` · ${job.releaseNotes}` : ''}`}
            {!awaiting && !released && `Sent back ${ago(job.sheqReturnedAt)} · ${job.sheqReturnReason || ''}`}
          </Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
        {awaiting && canDecide && <>
          <Button variant="contained" color="success" disableElevation startIcon={<CheckCircleIcon />} onClick={() => onDecide(job, 'RELEASE')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>Pass &amp; release</Button>
          <Button variant="outlined" color="error" startIcon={<ReplayIcon />} onClick={() => onDecide(job, 'SEND_BACK')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>Send back</Button>
        </>}
        {!awaiting && <Chip color={released ? 'success' : 'warning'} label={released ? 'Released to Fleet' : `Back in Workshop · ${pretty(job.status)}`} />}
        <Button size="small" color="inherit" endIcon={<OpenInNewIcon fontSize="small" />} onClick={() => onOpen(job)} sx={{ textTransform: 'none', fontWeight: 700 }}>Job card</Button>
      </Stack>
    </Box>
  );
}

/** SHEQ's queue of repaired trucks: test each one, then release it to Fleet or send it back to Workshop. */
export default function SheqWorkshopReleases() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canDecide = DECIDERS.includes(user?.role);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(0);
  const [dialog, setDialog] = useState(null); // { job, decision }
  const [note, setNote] = useState('');
  const [liftHold, setLiftHold] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data: r } = await api.get('/sheq/workshop-releases'); setData(r.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load workshop releases'); setData({ waiting: [], recent: [] }); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const openDecision = (job, decision) => { setDialog({ job, decision }); setNote(''); setLiftHold(true); };
  const save = async () => {
    const { job, decision } = dialog;
    if (decision === 'SEND_BACK' && !note.trim()) return;
    setSaving(true);
    try {
      const { data: r } = await api.post(`/workshop/jobs/${job.id}/sheq-decision`, { decision, comment: note.trim(), releaseCaseHold: liftHold }, { _silent: true });
      if (decision === 'SEND_BACK') toast.success(`${job.vehicle?.registrationNumber || job.jobNumber} sent back to Workshop`);
      else if (r.data?.stillHeldBy?.length) toast.warning(`Released — but ${r.data.stillHeldBy[0]} still holds the truck`);
      else toast.success(`${job.vehicle?.registrationNumber || job.jobNumber} released to Fleet`);
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the decision'); }
    finally { setSaving(false); }
  };

  const waiting = data?.waiting || [];
  const recent = data?.recent || [];
  const rows = tab === 0 ? waiting : recent;
  const sending = dialog?.decision === 'SEND_BACK';

  return (
    <Deck label="Workshop releases">
      <Hero
        compact kicker="SHEQ" title="Workshop releases"
        lede="Trucks Workshop has repaired. Test each one, then release it to Fleet for trips or send it back to Workshop on the same job card."
        status={!loading && <StatusPill label={waiting.length ? `${waiting.length} waiting` : 'All clear'} tone={waiting.length ? 'warning' : 'success'} pulse={waiting.length > 0} />}
        refreshing={loading} onRefresh={load} refreshLabel="Refresh workshop releases"
      />
      <Glass sx={{ p: { xs: 1.5, md: 2 } }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 1.5 }}>
          <Tab label={`Waiting for SHEQ (${waiting.length})`} sx={{ textTransform: 'none', fontWeight: 800 }} />
          <Tab label={`Last 30 days (${recent.length})`} sx={{ textTransform: 'none', fontWeight: 800 }} />
        </Tabs>
        {loading && !data ? (
          <Stack spacing={1.2}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={84} sx={{ borderRadius: 3 }} />)}</Stack>
        ) : rows.length ? (
          <Stack spacing={1.2}>
            {rows.map((j) => <JobRow key={j.id} job={j} canDecide={canDecide} onDecide={openDecision} onOpen={(job) => navigate(`/workshop/issues?job=${job.id}`)} />)}
          </Stack>
        ) : (
          <Box sx={{ py: 6, textAlign: 'center', borderRadius: 3, bgcolor: (t) => alpha(t.palette.success.main, 0.05) }}>
            <CheckCircleIcon color="success" sx={{ fontSize: 40 }} />
            <Typography fontWeight={800} sx={{ mt: 1 }}>{tab === 0 ? 'No trucks waiting for SHEQ testing' : 'No SHEQ decisions in the last 30 days'}</Typography>
            <Typography variant="body2" color="text.secondary">Trucks appear here as soon as Workshop marks a repair done.</Typography>
          </Box>
        )}
      </Glass>

      <Dialog open={!!dialog} onClose={() => !saving && setDialog(null)} fullWidth maxWidth="sm">
        {dialog && (<>
          <DialogTitle sx={{ fontWeight: 800 }}>
            {sending ? 'Send back to Workshop' : 'Pass & release to Fleet'} · {dialog.job.vehicle?.registrationNumber || dialog.job.jobNumber}
          </DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Alert severity={sending ? 'warning' : 'success'}>
                {sending
                  ? `${dialog.job.jobNumber} goes back to Workshop as Under repair on the same job card. Workshop sees your reason.`
                  : `${dialog.job.jobNumber} closes and the truck becomes available to Fleet for trip allocation.`}
              </Alert>
              <TextField autoFocus multiline minRows={3} required={sending}
                label={sending ? 'What did SHEQ find? (required)' : 'Test findings (optional)'}
                value={note} onChange={(e) => setNote(e.target.value)} />
              {!sending && dialog.job.sourceReport?.dispatchHold && (
                <FormControlLabel control={<Checkbox checked={liftHold} onChange={(e) => setLiftHold(e.target.checked)} />}
                  label={`Also lift the truck hold from SHEQ case ${dialog.job.sourceReport.reportNumber}`} />
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDialog(null)} disabled={saving}>Cancel</Button>
            <Button variant="contained" color={sending ? 'error' : 'success'} disableElevation onClick={save} disabled={saving || (sending && !note.trim())}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
              {sending ? 'Send back' : 'Release to Fleet'}
            </Button>
          </DialogActions>
        </>)}
      </Dialog>
    </Deck>
  );
}
