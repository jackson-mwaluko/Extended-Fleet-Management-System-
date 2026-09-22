import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, Card, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { cleanSheqIssueDescription, sheqCategoryShort, truncateSheqText } from '../../utils/sheqCaseDisplay.js';
import {
  SheqShell, SheqMiniCard, SheqQueueTabs, SheqDeskCaseList, SheqDeskCaseCard, sheqDialogTitleSx,
} from './_ui.jsx';

function slaLabel(row) {
  if (!row.slaResolveBy) return 'No SLA';
  const ms = new Date(row.slaResolveBy) - new Date();
  const h = Math.round(Math.abs(ms) / 36e5);
  return ms < 0 ? `${h}h overdue` : `${h}h left`;
}

function isSlaOverdue(row) {
  return row.slaResolveBy && new Date(row.slaResolveBy) < new Date();
}

function issueHeadline(row) {
  const category = sheqCategoryShort(row) || pretty(row.categoryCode || row.serviceArea);
  const clean = cleanSheqIssueDescription(row.description);
  const firstLine = clean.split('\n')[0]?.trim() || '';
  if (firstLine && firstLine.toLowerCase() !== category.toLowerCase()) return firstLine;
  return category || 'SHEQ case';
}

export default function SheqDesk() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState('myCases');
  const [search, setSearch] = useState('');
  const [responding, setResponding] = useState(null);
  const [response, setResponse] = useState({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data: r } = await api.get('/sheq/desk'); setData(r.data); }
    catch { setData(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const queueRows = useMemo(() => data?.[queue] || [], [data, queue]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return queueRows;
    return queueRows.filter((row) => [
      row.reportNumber,
      row.description,
      issueHeadline(row),
      sheqCategoryShort(row),
      row.categoryCode,
      row.serviceArea,
      row.status,
      row.severity,
      row.relatedIncidentType,
      row.fleetContext?.vehicle?.registrationNumber,
      row.fleetContext?.trailer?.registrationNumber,
    ].filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [queueRows, search]);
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
  const openRespond = (row) => {
    setResponding(row);
    setResponse((x) => ({
      ...x,
      type: row.status === 'SUBMITTED' ? 'ACKNOWLEDGEMENT' : 'PUBLIC_RESPONSE',
      toStatus: row.status === 'SUBMITTED' ? 'ACKNOWLEDGED' : '',
    }));
  };
  const submitResponse = async () => {
    if (!responding || !response.body.trim()) return;
    try {
      await api.post(`/sheq/reports/${responding.id}/respond`, { ...response, toStatus: response.toStatus || undefined }, { _silent: true });
      toast.success('SHEQ response saved'); setResponding(null); setResponse({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' }); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Response failed'); }
  };

  const rowAccent = (row) => {
    if (row.severity === 'CRITICAL') return 'critical';
    if (isSlaOverdue(row)) return 'overdue';
    return null;
  };

  return (
    <SheqShell
      icon={FactCheckIcon}
      title="My SHEQ Desk"
      action={<Button variant="contained" onClick={() => navigate('/report')}>Report Issue</Button>}
    >
      <Grid container spacing={1.25} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="My Desk" value={counts.myCases || 0} icon={AssignmentIndIcon} color="primary" selected={queue === 'myCases'} onClick={() => setQueue('myCases')} /></Grid>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="Unassigned" value={counts.unassigned || 0} icon={InboxIcon} color={counts.unassigned ? 'warning' : 'info'} selected={queue === 'unassigned'} onClick={() => setQueue('unassigned')} /></Grid>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="High Priority" value={counts.critical || 0} icon={CrisisAlertIcon} color="error" selected={queue === 'critical'} onClick={() => setQueue('critical')} /></Grid>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="SLA Overdue" value={counts.overdue || 0} icon={AccessTimeIcon} color="warning" selected={queue === 'overdue'} onClick={() => setQueue('overdue')} /></Grid>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="My CAPA" value={counts.myActions || 0} icon={PlaylistAddCheckIcon} color="secondary" sub={`${counts.overdueActions || 0} overdue`} alert={!!counts.overdueActions} onClick={() => navigate('/sheq/actions')} /></Grid>
        <Grid item xs={6} sm={4} md={2}><SheqMiniCard label="Inspections Due" value={counts.inspectionsDue || 0} icon={FactCheckIcon} color="success" sub={`${counts.overdueInspections || 0} overdue`} alert={!!counts.overdueInspections} onClick={() => navigate('/sheq/inspections')} /></Grid>
      </Grid>

      <Card sx={{ overflow: 'hidden', borderRadius: '18px !important', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.9), boxShadow: (t) => `0 14px 38px -28px ${alpha(t.palette.common.black, 0.38)} !important` }}>
        <SheqQueueTabs
          tabs={queueTabs}
          value={queue}
          onChange={setQueue}
          action={(
            <Stack direction="row" spacing={0.75} alignItems="center">
              <TextField
                size="small"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search cases…"
                inputProps={{ 'aria-label': 'Search SHEQ cases' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
                sx={{ width: { xs: 180, sm: 245 }, '& .MuiOutlinedInput-root': { height: 36, borderRadius: '10px' } }}
              />
              <Tooltip title="Refresh queue">
                <IconButton aria-label="Refresh queue" size="small" onClick={load} sx={{ width: 36, height: 36, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
                  <RefreshIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            </Stack>
          )}
        />
        {!loading && !rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title={search.trim() ? 'No matching cases' : 'Desk is clear'} subtitle={search.trim() ? `No cases match “${search.trim()}” in this queue.` : 'No cases in this queue right now.'} /></Box>
        ) : (
          <SheqDeskCaseList
            rows={rows}
            emptyMessage="No cases currently match this queue."
            renderCard={(r) => {
              const category = sheqCategoryShort(r) || pretty(r.categoryCode || r.serviceArea);
              const headline = issueHeadline(r);
              const summaryRaw = truncateSheqText(cleanSheqIssueDescription(r.description), 100);
              const summary = summaryRaw && summaryRaw.toLowerCase() !== headline.toLowerCase() && summaryRaw.toLowerCase() !== category.toLowerCase()
                ? summaryRaw
                : '';
              return (
                <SheqDeskCaseCard
                  key={r.id}
                  reportNumber={r.reportNumber}
                  createdAt={new Date(r.createdAt).toLocaleDateString()}
                  source={r.relatedIncidentType ? pretty(r.relatedIncidentType) : pretty(r.serviceArea)}
                  headline={headline}
                  category={category}
                  truck={r.fleetContext?.vehicle?.registrationNumber}
                  trailer={r.fleetContext?.trailer?.registrationNumber}
                  summary={summary}
                  status={r.status}
                  severity={r.severity}
                  slaText={slaLabel(r)}
                  overdue={isSlaOverdue(r)}
                  showTake={!r.assignedToId}
                  accent={rowAccent(r)}
                  onOpen={() => navigate(`/sheq/cases/${r.id}`)}
                  onTake={() => take(r)}
                  onRespond={() => openRespond(r)}
                />
              );
            }}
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
