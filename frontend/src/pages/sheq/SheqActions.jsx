import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, InputAdornment, LinearProgress, Stack, TextField, Typography, alpha } from '@mui/material';
import PlaylistAddCheckRoundedIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import HourglassTopRoundedIcon from '@mui/icons-material/HourglassTopRounded';
import AlarmRoundedIcon from '@mui/icons-material/AlarmRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { SheqShell } from './_ui.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';
import SendToWorkshopDialog, { WorkshopJobChip } from '../workshop/SendToWorkshop.jsx';

const NEXT = {
  PROPOSED: ['APPROVED', 'REJECTED'], APPROVED: ['ASSIGNED', 'IN_PROGRESS'], ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'COMPLETED'], AWAITING_EVIDENCE: ['PENDING_VERIFICATION', 'COMPLETED'],
  COMPLETED: ['PENDING_VERIFICATION', 'CLOSED'], PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'], VERIFIED: ['CLOSED'],
  REJECTED: ['IN_PROGRESS', 'CLOSED'], OVERDUE: ['IN_PROGRESS', 'PENDING_VERIFICATION', 'COMPLETED'],
};
const DONE = ['VERIFIED', 'CLOSED'];
const PRIORITY_TONE = { CRITICAL: 'error', HIGH: 'warning', MEDIUM: 'info', LOW: 'success' };
const STATUS_TONE = { VERIFIED: 'success', CLOSED: 'success', REJECTED: 'error', OVERDUE: 'error', PENDING_VERIFICATION: 'secondary', AWAITING_EVIDENCE: 'warning', IN_PROGRESS: 'info', PROPOSED: 'warning' };

export default function SheqActions() {
  const d = useDeck();
  const { toast } = useToast();
  const [scope, setScope] = useState('mine');
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState('all');
  const [search, setSearch] = useState('');
  const [toWorkshop, setToWorkshop] = useState(null);
  const [jobs, setJobs] = useState({});
  const load = useCallback(() => api.get('/sheq/actions', { params: { scope } })
    .then((r) => {
      const list = r.data.data || [];
      setRows(list);
      // Which actions already have a workshop job card.
      if (list.length) api.get('/workshop/sheq-requests/links', { params: { kind: 'CORRECTIVE_ACTION', refs: list.map((x) => x.actionNumber).join(',') }, _silent: true }).then((l) => setJobs(l.data.data || {})).catch(() => setJobs({}));
    }).catch(() => setRows([])).finally(() => setLoaded(true)), [scope]);
  useEffect(() => { load(); }, [load]);

  const advance = async (a, status) => {
    try { await api.patch(`/sheq/actions/${a.id}`, { status }, { _silent: true }); toast.success(`${a.actionNumber} → ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Update failed'); }
  };

  const isOverdue = (a) => !DONE.includes(a.status) && (a.status === 'OVERDUE' || (a.dueDate && new Date(a.dueDate) < new Date()));
  const stats = useMemo(() => ({
    all: rows.length,
    open: rows.filter((a) => !DONE.includes(a.status)).length,
    overdue: rows.filter(isOverdue).length,
    done: rows.filter((a) => DONE.includes(a.status)).length,
  }), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((a) => (view === 'all'
      || (view === 'open' && !DONE.includes(a.status))
      || (view === 'overdue' && isOverdue(a))
      || (view === 'done' && DONE.includes(a.status)))
      && (!q || [a.actionNumber, a.description, a.type, a.status, a.priority].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [rows, view, search]);
  const pick = (v) => setView((x) => (x === v ? 'all' : v));
  const filtered = view !== 'all' || Boolean(search.trim());

  return (
    <SheqShell
      title="Corrective Actions"
      subtitle={rows.length
        ? `${stats.open} open · ${stats.overdue} overdue · ${stats.done} verified or closed`
        : 'Actions raised to fix the cause of a case so it does not happen again (CAPA).'}
      status={loaded && <StatusPill label={stats.overdue ? `${stats.overdue} overdue` : 'On time'} tone={stats.overdue ? 'error' : 'success'} pulse={!!stats.overdue} />}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={PlaylistAddCheckRoundedIcon} tone="info" label={scope === 'mine' ? 'My actions' : 'All actions'} value={stats.all} hint={scope === 'mine' ? 'Assigned to you' : 'Across the company'} selected={view === 'all'} onClick={() => setView('all')} />
        <Kpi delay={45} icon={HourglassTopRoundedIcon} tone={stats.open ? 'warning' : 'success'} label="Still open" value={stats.open} hint="Not verified yet" selected={view === 'open'} onClick={() => pick('open')} />
        <Kpi delay={90} icon={AlarmRoundedIcon} tone={stats.overdue ? 'error' : 'success'} label="Overdue" value={stats.overdue} hint="Past the due date" selected={view === 'overdue'} onClick={() => pick('overdue')} />
        <Kpi delay={135} icon={VerifiedRoundedIcon} tone="success" label="Verified / closed" value={stats.done} hint="Loop closed" selected={view === 'done'} onClick={() => pick('done')} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={scope} onChange={(v) => { setScope(v); setView('all'); }} tabs={[{ key: 'mine', label: 'My actions' }, { key: 'team', label: 'Company' }]} />
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number or description…"
            inputProps={{ 'aria-label': 'Search corrective actions' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }} />
        </Stack>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {shown.length ? shown.map((a, i) => {
            const late = isOverdue(a);
            const pct = Math.max(0, Math.min(100, Number(a.completionPct || 0)));
            const priColor = d.tone(PRIORITY_TONE[a.priority] || 'info');
            const stColor = d.tone(late ? 'error' : STATUS_TONE[a.status] || 'info');
            return (
              <RecordCard
                key={a.id}
                index={i}
                accent={late ? d.tone('error') : priColor}
                dim={DONE.includes(a.status)}
                meta={(
                  <>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{a.actionNumber}</Typography>
                    <Pill color={priColor}>{pretty(a.priority || 'MEDIUM')} priority</Pill>
                    <Pill color={stColor}>{pretty(a.status)}</Pill>
                    {a.type && <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {pretty(a.type)}</Typography>}
                  </>
                )}
                title={a.description}
                pills={(
                  <>
                    <Pill color={late ? d.tone('error') : d.t.palette.text.secondary} icon={EventRoundedIcon}>
                      {a.dueDate ? `${late ? 'Overdue · ' : 'Due '}${new Date(a.dueDate).toLocaleDateString()}` : 'No due date'}
                    </Pill>
                    <Stack direction="row" spacing={0.8} alignItems="center" sx={{ minWidth: 150 }}>
                      <LinearProgress variant="determinate" value={pct}
                        sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: d.track, '& .MuiLinearProgress-bar': { borderRadius: 99, bgcolor: pct >= 100 ? d.tone('success') : d.navy, transition: 'transform .9s cubic-bezier(.2,.8,.2,1)' } }} />
                      <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{pct}%</Typography>
                    </Stack>
                  </>
                )}
                actions={((list) => (list.length ? list : null))([...(jobs[a.actionNumber] ? [<WorkshopJobChip key="ws" job={jobs[a.actionNumber]} />] : !['COMPLETED', 'VERIFIED', 'CLOSED', 'REJECTED', 'CANCELLED'].includes(a.status) ? [
                  <Button key="ws" size="small" variant="outlined" onClick={() => setToWorkshop(a)} sx={{ ...pillBtnSx, bgcolor: alpha(d.navy, 0.02) }}>Send to workshop</Button>,
                ] : []), ...(NEXT[a.status] || []).map((s, k) => (
                  <Button key={s} size="small" disableElevation variant={k === 0 ? 'contained' : 'outlined'} color={s === 'REJECTED' ? 'error' : 'primary'} onClick={() => advance(a, s)}
                    sx={{ ...pillBtnSx, ...(k === 0 ? {} : { bgcolor: alpha(d.navy, 0.02) }) }}>
                    {pretty(s)}
                  </Button>
                ))])}
              />
            );
          }) : (
            <EmptyQueue
              icon={filtered ? SearchRoundedIcon : VerifiedRoundedIcon}
              title={filtered ? 'No actions match' : scope === 'mine' ? 'No corrective actions on you' : 'No corrective actions yet'}
              text={filtered ? 'Try another filter or search.' : 'Actions appear here when a case needs a fix to stop it happening again.'}
            />
          )}
        </Stack>
      </Glass>
      {toWorkshop && (
        <SendToWorkshopDialog kind="CORRECTIVE_ACTION" recordId={toWorkshop.id} label={`${toWorkshop.actionNumber}: ${toWorkshop.description}`}
          onClose={() => setToWorkshop(null)} onDone={() => { setToWorkshop(null); load(); }} />
      )}
    </SheqShell>
  );
}
