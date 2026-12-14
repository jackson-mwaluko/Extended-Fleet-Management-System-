import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, ButtonBase, DialogContent, InputAdornment, MenuItem, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndRounded';
import InboxIcon from '@mui/icons-material/MoveToInboxRounded';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertRounded';
import AccessTimeIcon from '@mui/icons-material/AccessTimeRounded';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import FactCheckIcon from '@mui/icons-material/FactCheckRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RvHookupRoundedIcon from '@mui/icons-material/RvHookupRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import PanToolAltRoundedIcon from '@mui/icons-material/PanToolAltRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { cleanSheqIssueDescription, sheqCategoryShort, truncateSheqText } from '../../utils/sheqCaseDisplay.js';
import { Deck, Glass, Hero, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { Kpi, SEV_COLOR } from './sheqDeck.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';

function slaDeadline(row) {
  return row.status === 'SUBMITTED' ? (row.slaAckBy || row.slaResolveBy) : row.slaResolveBy;
}

function slaLabel(row) {
  const deadline = slaDeadline(row);
  if (!deadline) return 'No SLA';
  const ms = new Date(deadline) - new Date();
  const h = Math.round(Math.abs(ms) / 36e5);
  const stage = row.status === 'SUBMITTED' ? 'acknowledgement' : 'resolution';
  return ms < 0 ? `${h}h overdue · ${stage}` : `${h}h left · ${stage}`;
}

function isSlaOverdue(row) {
  const deadline = slaDeadline(row);
  return deadline && new Date(deadline) < new Date();
}

function issueHeadline(row) {
  const category = sheqCategoryShort(row) || pretty(row.categoryCode || row.serviceArea);
  const clean = cleanSheqIssueDescription(row.description);
  const firstLine = clean.split('\n')[0]?.trim() || '';
  if (firstLine && firstLine.toLowerCase() !== category.toLowerCase()) return firstLine;
  return category || 'SHEQ case';
}

const STATUS_TONE = {
  SUBMITTED: 'info', ACKNOWLEDGED: 'info', IN_PROGRESS: 'primary', WAITING_REPORTER: 'warning', CONTAINED: 'primary',
  UNDER_INVESTIGATION: 'warning', CORRECTIVE_ACTION_REQUIRED: 'warning', PENDING_VERIFICATION: 'secondary', RESOLVED: 'success',
};
const ago = (v) => {
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

function Pill({ color, children, icon: Icon }) {
  const d = useDeck();
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.45, height: 24, px: 1, borderRadius: 999, fontSize: d.fs(11.5), fontWeight: 700, whiteSpace: 'nowrap', color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
      {Icon && <Icon sx={{ fontSize: 14 }} />}{children}
    </Box>
  );
}

/** One case on the desk: severity strip, headline, truck/trailer, SLA, quick actions. */
function DeskCase({ row, headline, category, summary, index, onOpen, onTake, onRespond }) {
  const d = useDeck();
  const sev = SEV_COLOR[row.severity] || d.navy;
  const overdue = isSlaOverdue(row);
  const statusColor = d.tone(STATUS_TONE[row.status] || 'info');
  const truck = row.fleetContext?.vehicle?.registrationNumber;
  const trailer = row.fleetContext?.trailer?.registrationNumber;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const btn = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.5 };
  return (
    <ButtonBase component="div" role="button" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      sx={{
        ...d.focus, display: 'block', width: '100%', textAlign: 'left', position: 'relative', overflow: 'hidden',
        borderRadius: '18px', border: `1px solid ${d.border}`, bgcolor: 'background.paper', pl: 2.5, pr: { xs: 1.5, sm: 2 }, py: 1.6,
        animation: 'deckFade .4s ease both', animationDelay: `${Math.min(index, 10) * 45}ms`,
        transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
        '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, background: `linear-gradient(180deg, ${sev}, ${alpha(sev, 0.5)})` },
        '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(sev, 0.4), boxShadow: d.t.fleetops?.shadow?.medium, '& .chev': { transform: 'translateX(3px)', color: sev } },
      }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.25, md: 2 }} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{row.reportNumber}</Typography>
            <Pill color={sev}>{pretty(row.severity)}</Pill>
            <Pill color={statusColor}>{pretty(row.status)}</Pill>
            <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {ago(row.createdAt)}{row.relatedIncidentType ? ` · ${pretty(row.relatedIncidentType)}` : ''}</Typography>
          </Stack>
          <Typography sx={{ mt: 0.7, fontSize: d.fs(15), fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.3, wordBreak: 'break-word' }}>{headline}</Typography>
          {summary && <Typography sx={{ mt: 0.35, fontSize: d.fs(12.5), color: 'text.secondary', lineHeight: 1.45 }}>{summary}</Typography>}
          <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.9 }}>
            {truck && <Pill color={d.navy} icon={LocalShippingRoundedIcon}>{truck}</Pill>}
            {trailer && <Pill color={d.tone('secondary')} icon={RvHookupRoundedIcon}>{trailer}</Pill>}
            {category && category.toLowerCase() !== headline.toLowerCase() && <Pill color={d.t.palette.text.secondary}>{category}</Pill>}
            <Pill color={overdue ? d.tone('error') : slaDeadline(row) ? d.tone('success') : d.t.palette.text.secondary} icon={AccessTimeIcon}>{slaLabel(row)}</Pill>
          </Stack>
        </Box>
        <Stack direction="row" spacing={0.8} alignItems="center" sx={{ flexShrink: 0 }}>
          {!row.assignedToId && <Button size="small" variant="contained" disableElevation startIcon={<PanToolAltRoundedIcon />} onClick={stop(onTake)} sx={btn}>Take</Button>}
          <Button size="small" variant="outlined" startIcon={<ChatBubbleOutlineRoundedIcon />} onClick={stop(onRespond)} sx={btn}>Respond</Button>
          <ChevronRightRoundedIcon className="chev" sx={{ color: 'text.disabled', transition: 'transform .18s ease, color .18s ease', display: { xs: 'none', md: 'block' } }} />
        </Stack>
      </Stack>
    </ButtonBase>
  );
}

export default function SheqDesk() {
  const d = useDeck();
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
  const pressure = Number(counts.unassigned || 0) + Number(counts.critical || 0) + Number(counts.overdue || 0) + Number(counts.ackOverdue || 0);
  const calm = Boolean(data) && pressure === 0;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'success');
  const n = (v) => Number(v || 0);

  const queueTabs = [
    { key: 'myCases', label: 'My desk', count: counts.myCases },
    { key: 'unassigned', label: 'Unassigned', count: counts.unassigned },
    { key: 'critical', label: 'High priority', count: counts.critical },
    { key: 'overdue', label: 'SLA overdue', count: counts.overdue },
    { key: 'ackOverdue', label: 'Acknowledgement overdue', count: counts.ackOverdue },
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

  return (
    <Deck label="SHEQ desk">
      <Hero
        kicker="SHEQ"
        title="My desk"
        lede={data
          ? (calm
            ? `No unassigned, high-priority or overdue cases · ${n(counts.myCases)} on your desk.`
            : [n(counts.myCases) && `${counts.myCases} on your desk`, n(counts.unassigned) && `${counts.unassigned} waiting for an owner`, n(counts.critical) && `${counts.critical} high priority`, n(counts.ackOverdue) && `${counts.ackOverdue} past acknowledgement time`, n(counts.overdue) && `${counts.overdue} past resolve time`].filter(Boolean).join(' · '))
          : 'Cases assigned to you, and the ones still waiting.'}
        status={data && <StatusPill label={calm ? 'Desk is clear' : `${pressure} need a look`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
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
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(7, minmax(0, 1fr))' }, gap: 1.5 }}>
            <Kpi delay={0} icon={AssignmentIndIcon} tone="info" selected={queue === 'myCases'} label="On my desk" value={n(counts.myCases)} onClick={() => setQueue('myCases')} hint="Cases assigned to you" />
            <Kpi delay={45} icon={InboxIcon} tone={live(counts.unassigned, 'warning')} selected={queue === 'unassigned'} label="Without an owner" value={n(counts.unassigned)} onClick={() => setQueue('unassigned')} hint="Take one to start" />
            <Kpi delay={90} icon={CrisisAlertIcon} tone={live(counts.critical, 'error')} selected={queue === 'critical'} label="High priority" value={n(counts.critical)} onClick={() => setQueue('critical')} hint="Critical and serious" />
            <Kpi delay={135} icon={AccessTimeIcon} tone={live(counts.overdue, 'error')} selected={queue === 'overdue'} label="Past resolve time" value={n(counts.overdue)} onClick={() => setQueue('overdue')} hint="SLA breached" />
            <Kpi delay={160} icon={AccessTimeIcon} tone={live(counts.ackOverdue, 'error')} selected={queue === 'ackOverdue'} label="Past acknowledgement time" value={n(counts.ackOverdue)} onClick={() => setQueue('ackOverdue')} hint="Still submitted" />
            <Kpi delay={180} icon={PlaylistAddCheckIcon} tone={n(counts.overdueActions) ? 'error' : 'info'} label="My corrective actions" value={n(counts.myActions)} onClick={() => navigate('/sheq/actions')} hint={`${n(counts.overdueActions)} overdue`} />
            <Kpi delay={225} icon={FactCheckIcon} tone={n(counts.overdueInspections) ? 'error' : 'info'} label="Inspections due" value={n(counts.inspectionsDue)} onClick={() => navigate('/sheq/inspections')} hint={`${n(counts.overdueInspections)} overdue`} />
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
                        ...d.focus, flexShrink: 0, height: 36, px: 1.5, gap: 0.75, borderRadius: 999,
                        fontSize: d.fs(13), fontWeight: 700,
                        color: active ? '#fff' : 'text.secondary',
                        bgcolor: active ? d.navy : 'transparent',
                        boxShadow: active ? `0 8px 18px -10px ${alpha(d.navy, 0.9)}` : 'none',
                        transition: 'background-color .2s ease, color .2s ease, box-shadow .2s ease',
                        '&:hover': { bgcolor: active ? d.navy : d.subtle },
                      }}
                    >
                      {tab.label}
                      <Box component="span" sx={{
                        minWidth: 18, height: 18, px: 0.6, borderRadius: 999, display: 'grid', placeItems: 'center',
                        fontSize: 11, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
                        color: active ? '#fff' : hot ? 'warning.main' : 'inherit',
                        bgcolor: active ? alpha('#fff', 0.22) : d.subtle,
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
                {!search.trim() && <TaskAltRoundedIcon sx={{ fontSize: 44, color: 'success.main', mb: 1 }} />}
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{search.trim() ? 'No matching cases' : 'Nothing in this queue'}</Typography>
                <Typography sx={{ mt: 0.6, fontSize: 13.5, color: 'text.secondary' }}>
                  {search.trim() ? `No cases match “${search.trim()}” in this queue.` : 'No cases in this queue right now.'}
                </Typography>
              </Box>
            ) : (
              <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
                {rows.map((r, i) => {
                  const category = sheqCategoryShort(r) || pretty(r.categoryCode || r.serviceArea);
                  const headline = issueHeadline(r);
                  const summaryRaw = truncateSheqText(cleanSheqIssueDescription(r.description), 100);
                  const summary = summaryRaw && summaryRaw.toLowerCase() !== headline.toLowerCase() && summaryRaw.toLowerCase() !== category.toLowerCase()
                    ? summaryRaw
                    : '';
                  return (
                    <DeskCase key={r.id} row={r} index={i} headline={headline} category={category} summary={summary}
                      onOpen={() => navigate(`/sheq/cases/${r.id}`)} onTake={() => take(r)} onRespond={() => openRespond(r)} />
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
