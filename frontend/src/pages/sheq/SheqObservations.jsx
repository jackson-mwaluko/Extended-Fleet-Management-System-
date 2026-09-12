import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { softCard } from '../fleet/_ui.jsx';
import { SheqShell, SheqFormDialog, SheqQueueTabs, SheqStatStrip, SheqDeskTable, sheqChipSx } from './_ui.jsx';

const TYPES = ['SAFE_ACT', 'POSITIVE_PRACTICE', 'UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS'];
const SEV = ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'];
const sevColor = (x) => ({ MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' }[x] || 'default');

const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function SheqObservations() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState(false);
  const [closeTarget, setCloseTarget] = useState(null);
  const [closeComment, setCloseComment] = useState('');
  const [f, setF] = useState({ type: 'UNSAFE_CONDITION', severity: 'MINOR', title: '', description: '', location: '', immediateAction: '', actionRequired: true, dueDate: '' });

  const load = useCallback(() => api.get('/sheq/observations').then((r) => setRows(r.data.data || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (filter ? rows.filter((x) => x.status === filter) : rows), [rows, filter]);
  const open = rows.filter((x) => !['CLOSED', 'CANCELLED'].includes(x.status));
  const unsafe = open.filter((x) => ['UNSAFE_ACT', 'UNSAFE_CONDITION', 'NEAR_MISS'].includes(x.type));
  const positive = rows.filter((x) => ['SAFE_ACT', 'POSITIVE_PRACTICE'].includes(x.type));
  const closed = rows.filter((x) => x.status === 'CLOSED');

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

  const typeChipColor = (type) => (['SAFE_ACT', 'POSITIVE_PRACTICE'].includes(type) ? 'success' : 'default');

  return (
    <SheqShell
      icon={VisibilityIcon}
      title="Safety Observations"
      action={(
        <Button variant="contained" size="small" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ ...btnSx, px: 1.75, minHeight: 34 }}>
          New Observation
        </Button>
      )}
    >
      <SheqStatStrip
        items={[
          { label: 'All observations', value: rows.length, icon: VisibilityIcon, color: 'primary' },
          { label: 'Unsafe open', value: unsafe.length, icon: ReportProblemIcon, color: unsafe.length ? 'warning' : 'success', status: unsafe.length ? 'warning' : undefined },
          { label: 'Positive', value: positive.length, icon: CheckCircleIcon, color: 'success' },
          { label: 'Closed', value: closed.length, icon: DoneAllIcon, color: 'info' },
        ]}
      />

      <Box sx={{ ...softCard, overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs
          tabs={[
            { key: '', label: 'All', count: rows.length },
            ...['OPEN', 'ASSIGNED', 'ACTION_IN_PROGRESS', 'AWAITING_VERIFICATION', 'CLOSED'].map((x) => ({
              key: x,
              label: pretty(x),
              count: rows.filter((r) => r.status === x).length,
            })),
          ]}
          value={filter}
          onChange={setFilter}
        />
        <SheqDeskTable
          headers={['Observation', 'Type', 'Severity', 'Location', 'Status', 'Actions']}
          columnWidths={['34%', '13%', '11%', '16%', '16%', '10%']}
          rows={shown}
          wrapCells
          emptyMessage="No observations in this view."
          renderRow={(x) => [
            <Box key="obs" sx={{ minWidth: 0 }}>
              <Typography variant="body2" fontWeight={800} sx={{ fontSize: 12.5, lineHeight: 1.35 }}>{x.observationNumber}</Typography>
              <Typography variant="body2" sx={{ fontSize: 13, lineHeight: 1.4, mt: 0.15 }}>{x.title}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                {new Date(x.observedAt || x.createdAt).toLocaleString()}
              </Typography>
            </Box>,
            <Chip key="type" size="small" label={pretty(x.type)} sx={sheqChipSx(typeChipColor(x.type))} />,
            <Chip key="sev" size="small" label={pretty(x.severity)} sx={sheqChipSx(sevColor(x.severity))} />,
            <Typography key="loc" variant="body2" sx={{ fontSize: 12.5 }}>{x.location || '—'}</Typography>,
            <Chip key="status" size="small" label={pretty(x.status)} sx={sheqChipSx(x.status === 'CLOSED' ? 'success' : 'default')} />,
            <Stack key="actions" direction="row" spacing={0.15} justifyContent="flex-end" alignItems="center" flexWrap="nowrap">
              {!x.relatedReportId && !['SAFE_ACT', 'POSITIVE_PRACTICE'].includes(x.type) && (
                <Tooltip title="Escalate to a formal SHEQ case">
                  <IconButton size="small" color="warning" onClick={(e) => { e.stopPropagation(); escalate(x.id); }}>
                    <WarningAmberIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}
              {x.status !== 'CLOSED' && (
                <Tooltip title="Verify & close observation">
                  <IconButton size="small" color="primary" onClick={(e) => { e.stopPropagation(); setCloseTarget(x); setCloseComment(''); }}>
                    <TaskAltIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>,
          ]}
        />
      </Box>

      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 3, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900, py: 1.5 }}>New safety observation</DialogTitle>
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
          <Button variant="contained" disableElevation onClick={save} sx={{ ...btnSx, px: 2 }}>Save</Button>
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
