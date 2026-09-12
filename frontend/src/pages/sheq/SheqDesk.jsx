import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, Card, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import {
  SheqShell, SheqMiniCard, SheqQueueTabs, SheqDeskTable, SheqDeskActions, sheqDialogTitleSx, sheqChipSx,
} from './_ui.jsx';

const SEV = { MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };
const STATUS = { SUBMITTED: 'info', ACKNOWLEDGED: 'info', ASSIGNED: 'primary', IN_PROGRESS: 'primary', WAITING_REPORTER: 'warning', WAITING_EXTERNAL: 'warning', CONTAINED: 'info', UNDER_INVESTIGATION: 'secondary', CORRECTIVE_ACTION_REQUIRED: 'warning', PENDING_VERIFICATION: 'secondary', RESOLVED: 'success', REOPENED: 'warning' };

function slaLabel(row) {
  if (!row.slaResolveBy) return 'No SLA';
  const ms = new Date(row.slaResolveBy) - new Date();
  const h = Math.round(Math.abs(ms) / 36e5);
  return ms < 0 ? `${h}h overdue` : `${h}h left`;
}

export default function SheqDesk() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState('myCases');
  const [responding, setResponding] = useState(null);
  const [response, setResponse] = useState({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data: r } = await api.get('/sheq/desk'); setData(r.data); }
    catch { setData(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => data?.[queue] || [], [data, queue]);
  const counts = data?.counts || {};

  const queueTabs = [
    { key: 'myCases', label: 'My Desk', count: counts.myCases },
    { key: 'unassigned', label: 'Unassigned', count: counts.unassigned },
    { key: 'critical', label: 'High Priority', count: counts.critical },
    { key: 'overdue', label: 'SLA Overdue', count: counts.overdue },
  ];

  const take = async (row) => {
    try { await api.post(`/sheq/reports/${row.id}/take`, {}, { _silent: true }); toast.success(`${row.reportNumber} is now on your desk`); await load(); setQueue('myCases'); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not take this case'); }
  };
  const submitResponse = async () => {
    if (!responding || !response.body.trim()) return;
    try {
      await api.post(`/sheq/reports/${responding.id}/respond`, { ...response, toStatus: response.toStatus || undefined }, { _silent: true });
      toast.success('SHEQ response saved'); setResponding(null); setResponse({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' }); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Response failed'); }
  };

  return (
    <SheqShell
      icon={FactCheckIcon}
      title="My SHEQ Desk"
      action={<Button onClick={() => navigate('/report')}>Report Issue</Button>}
    >

      <Grid container spacing={1.25} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="My Desk" value={counts.myCases || 0} icon={AssignmentIndIcon} color="primary" onClick={() => setQueue('myCases')} /></Grid>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="Unassigned" value={counts.unassigned || 0} icon={InboxIcon} color={counts.unassigned ? 'warning' : 'info'} onClick={() => setQueue('unassigned')} /></Grid>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="High Priority" value={counts.critical || 0} icon={CrisisAlertIcon} color="error" onClick={() => setQueue('critical')} /></Grid>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="SLA Overdue" value={counts.overdue || 0} icon={AccessTimeIcon} color="warning" onClick={() => setQueue('overdue')} /></Grid>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="My CAPA" value={counts.myActions || 0} icon={PlaylistAddCheckIcon} color="secondary" sub={`${counts.overdueActions || 0} overdue`} alert={!!counts.overdueActions} onClick={() => navigate('/sheq/actions')} /></Grid>
        <Grid item xs={6} sm={4} md={3}><SheqMiniCard label="Inspections Due" value={counts.inspectionsDue || 0} icon={FactCheckIcon} color="success" sub={`${counts.overdueInspections || 0} overdue`} alert={!!counts.overdueInspections} onClick={() => navigate('/sheq/inspections')} /></Grid>
      </Grid>

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs
          tabs={queueTabs}
          value={queue}
          onChange={setQueue}
          action={(
            <Tooltip title="Refresh queue">
              <IconButton size="small" onClick={load} sx={{ borderRadius: 1, border: '1px solid', borderColor: 'divider' }}>
                <RefreshIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          )}
        />
        {!loading && !rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="Desk is clear" subtitle="" /></Box>
        ) : (
          <SheqDeskTable
            headers={['Case', 'Issue', 'Severity', 'Status', 'SLA', 'Source', 'Actions']}
            columnWidths={['11%', '26%', '9%', '11%', '9%', '10%', '24%']}
            rows={rows}
            maxHeight={560}
            emptyMessage="No cases currently match this queue."
            renderRow={(r) => [
              <Box key="case" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.reportNumber}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2 }}>{new Date(r.createdAt).toLocaleDateString()}</Typography>
              </Box>,
              <Box key="issue" sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700} sx={{ fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{r.categoryLabel || pretty(r.categoryCode || r.serviceArea)}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, lineHeight: 1.4, wordBreak: 'break-word', display: 'block', mt: 0.2, opacity: 0.85 }}>{r.description}</Typography>
                {r.fleetContext?.vehicle && <Typography variant="caption" color="primary.main" sx={{ fontSize: 11, lineHeight: 1.4, display: 'block', mt: 0.35, fontWeight: 800 }}>{r.fleetContext.vehicle.registrationNumber}{r.fleetContext?.trailer?.registrationNumber ? ` · Trailer ${r.fleetContext.trailer.registrationNumber}` : ''}{r.fleetContext?.trip?.number ? ` · ${r.fleetContext.trip.number}` : ''}</Typography>}
              </Box>,
              <Chip key="sev" size="small" label={r.severity} sx={sheqChipSx(SEV[r.severity])} />,
              <Chip key="status" size="small" label={pretty(r.status)} sx={sheqChipSx(STATUS[r.status])} />,
              <Typography key="sla" variant="body2" color={r.slaResolveBy && new Date(r.slaResolveBy) < new Date() ? 'error.main' : 'text.secondary'} fontWeight={700} sx={{ fontSize: 12.5, lineHeight: 1.4, wordBreak: 'break-word' }}>{slaLabel(r)}</Typography>,
              <Typography key="source" variant="body2" color="text.secondary" sx={{ fontSize: 12.5, lineHeight: 1.4, wordBreak: 'break-word' }}>{r.relatedIncidentType ? pretty(r.relatedIncidentType) : pretty(r.serviceArea)}</Typography>,
              <SheqDeskActions
                showTake={!r.assignedToId}
                onTake={() => take(r)}
                onRespond={() => { setResponding(r); setResponse((x) => ({ ...x, type: r.status === 'SUBMITTED' ? 'ACKNOWLEDGEMENT' : 'PUBLIC_RESPONSE', toStatus: r.status === 'SUBMITTED' ? 'ACKNOWLEDGED' : '' })); }}
                onOpen={() => navigate(`/sheq/cases/${r.id}`)}
              />,
            ]}
          />
        )}
      </Card>

      <Dialog open={!!responding} onClose={() => setResponding(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Respond to {responding?.reportNumber}</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: 0.5 }}>
          <TextField select label="Response type" size="small" value={response.type} onChange={(e) => setResponse({ ...response, type: e.target.value })}>
            {['ACKNOWLEDGEMENT', 'PUBLIC_RESPONSE', 'IMMEDIATE_ACTION', 'REQUEST_INFORMATION', 'FIELD_UPDATE', 'INTERNAL_NOTE', 'MANAGEMENT_DIRECTION', 'RESOLUTION_NOTE'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}
          </TextField>
          <TextField select label="Audience" size="small" value={response.audience} onChange={(e) => setResponse({ ...response, audience: e.target.value })}>
            <MenuItem value="REPORTER">Reporter / visible response</MenuItem><MenuItem value="INTERNAL">Internal SHEQ note</MenuItem><MenuItem value="MANAGEMENT">Management only</MenuItem>
          </TextField>
          <TextField select label="Move case to" size="small" value={response.toStatus} onChange={(e) => setResponse({ ...response, toStatus: e.target.value })}>
            <MenuItem value="">Keep current status</MenuItem>{['ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_REPORTER', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}
          </TextField>
          <TextField multiline minRows={4} label="Response / action taken" value={response.body} onChange={(e) => setResponse({ ...response, body: e.target.value })} />
        </Stack></DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}><Button onClick={() => setResponding(null)}>Cancel</Button><Button variant="contained" disabled={!response.body.trim()} onClick={submitResponse}>Save Response</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
