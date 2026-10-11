import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Dialog, DialogActions,
  DialogContent, DialogTitle, InputAdornment, MenuItem, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { cleanSheqIssueDescription, sheqCategoryShort, truncateSheqText } from '../../utils/sheqCaseDisplay.js';
import { SheqDeskCaseCard } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';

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

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

export default function SheqDesk() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const loaded = useRef(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [queue, setQueue] = useState('myCases');
  const [search, setSearch] = useState('');
  const [responding, setResponding] = useState(null);
  const [response, setResponse] = useState({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: r } = await api.get('/sheq/desk', { _silent: true });
      setData(r.data);
      setFailed(false);
      loaded.current = true;
    } catch (e) {
      if (loaded.current) toast.error(e.response?.data?.message || 'Could not refresh the desk');
      else setFailed(true);
    } finally { setLoading(false); }
  }, [toast]);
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
  const pressure = Number(counts.unassigned || 0) + Number(counts.critical || 0) + Number(counts.overdue || 0);
  const calm = Boolean(data) && pressure === 0;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');

  const queueTabs = [
    { key: 'myCases', label: 'My desk', count: counts.myCases },
    { key: 'unassigned', label: 'Unassigned', count: counts.unassigned },
    { key: 'critical', label: 'High priority', count: counts.critical },
    { key: 'overdue', label: 'SLA overdue', count: counts.overdue },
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
    <Deck label="SHEQ desk">
      <Hero
        kicker="SHEQ"
        title="My desk"
        lede={data
          ? (calm ? 'No unassigned, high-priority or overdue cases.' : 'Something on the desk needs a response.')
          : 'Cases assigned to you, and the ones still waiting.'}
        status={data && <StatusPill label={calm ? 'Desk is clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh SHEQ desk"
        links={[{ label: 'Report issue', onClick: () => navigate('/report'), onPointerEnter: () => prefetchRoute('/report') }]}
      />

      {failed && !data ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the SHEQ desk.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : !data ? (
        <Stack spacing={1.75}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(6, 1fr)' }, gap: 1.75 }}>
            {[0, 1, 2, 3, 4, 5].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
          </Box>
          <Skeleton variant="rounded" height={280} sx={{ borderRadius: '22px' }} />
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(6, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={AssignmentIndIcon} tone="info" selected={queue === 'myCases'} label="My desk" value={counts.myCases || 0} onClick={() => setQueue('myCases')} detail={<Hint>Assigned to you</Hint>} />
            <Stat icon={InboxIcon} tone={live(counts.unassigned, 'warning')} selected={queue === 'unassigned'} label="Unassigned" value={counts.unassigned || 0} onClick={() => setQueue('unassigned')} detail={<Hint>Waiting for an owner</Hint>} />
            <Stat icon={CrisisAlertIcon} tone={live(counts.critical, 'error')} selected={queue === 'critical'} label="High priority" value={counts.critical || 0} onClick={() => setQueue('critical')} detail={<Hint>Critical and serious</Hint>} />
            <Stat icon={AccessTimeIcon} tone={live(counts.overdue, 'warning')} selected={queue === 'overdue'} label="SLA overdue" value={counts.overdue || 0} onClick={() => setQueue('overdue')} detail={<Hint>Past the resolve time</Hint>} />
            <Stat icon={PlaylistAddCheckIcon} tone={live(counts.overdueActions, 'warning')} label="My CAPA" value={counts.myActions || 0} onClick={() => navigate('/sheq/actions')} detail={<Hint>{counts.overdueActions || 0} overdue</Hint>} />
            <Stat icon={FactCheckIcon} tone={live(counts.overdueInspections, 'warning')} label="Inspections due" value={counts.inspectionsDue || 0} onClick={() => navigate('/sheq/inspections')} detail={<Hint>{counts.overdueInspections || 0} overdue</Hint>} />
          </Box>

          <Glass>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25, gap: 1.25 }}>
              <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
                {queueTabs.map((tab) => {
                  const active = queue === tab.key;
                  const hot = Number(tab.count) > 0 && tab.key !== 'myCases';
                  return (
                    <ButtonBase
                      key={tab.key}
                      onClick={() => setQueue(tab.key)}
                      sx={{
                        flexShrink: 0, height: 34, px: 1.35, gap: 0.7, borderRadius: 999,
                        fontSize: 12.5, fontWeight: 700,
                        color: active ? 'primary.main' : 'text.secondary',
                        bgcolor: active ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.2 : 0.1) : 'transparent',
                        '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.08) },
                      }}
                    >
                      {tab.label}
                      <Box component="span" sx={{
                        minWidth: 18, height: 18, px: 0.6, borderRadius: 999, display: 'grid', placeItems: 'center',
                        fontSize: 11, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
                        color: hot && !active ? 'warning.main' : 'inherit',
                        bgcolor: alpha(theme.palette.text.primary, active ? 0.06 : 0.05),
                      }}
                      >
                        {tab.count || 0}
                      </Box>
                    </ButtonBase>
                  );
                })}
              </Stack>
              <TextField
                size="small"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search cases…"
                inputProps={{ 'aria-label': 'Search SHEQ cases' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
                sx={{ width: { xs: '100%', md: 260 }, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }}
              />
            </Stack>

            {!rows.length ? (
              <Box sx={{ px: 3, py: 7, textAlign: 'center' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{search.trim() ? 'No matching cases' : 'Desk is clear'}</Typography>
                <Typography sx={{ mt: 0.6, fontSize: 13.5, color: 'text.secondary' }}>
                  {search.trim() ? `No cases match “${search.trim()}” in this queue.` : 'No cases in this queue right now.'}
                </Typography>
              </Box>
            ) : (
              <Stack spacing={1.15} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5, maxHeight: 640, overflow: 'auto' }}>
                {rows.map((r) => {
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
                })}
              </Stack>
            )}
          </Glass>
        </Stack>
      )}

      <Dialog open={!!responding} onClose={() => setResponding(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Respond to {responding?.reportNumber}</DialogTitle>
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
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setResponding(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={!response.body.trim()} onClick={submitResponse} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Save response</Button>
        </DialogActions>
      </Dialog>
    </Deck>
  );
}
