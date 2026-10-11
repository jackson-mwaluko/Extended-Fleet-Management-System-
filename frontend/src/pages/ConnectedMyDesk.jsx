import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Chip, Dialog,
  DialogActions, DialogContent, DialogTitle, MenuItem, Skeleton, Stack,
  TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import { api } from '../api/client.js';
import { Deck, Glass, Hero, Stat, StatusPill } from '../components/dashboard/commandUi.jsx';
import { useApiData } from '../api/useApiData.js';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../i18n/fleetDriverCopy.js';

const sevColor = (v) => v === 'CRITICAL' ? 'error' : v === 'ACTION_REQUIRED' || v === 'HIGH' ? 'warning' : 'info';
const modules = ['FLEET', 'WORKSHOP', 'COMPLIANCE', 'SHEQ', 'ICT', 'HR', 'TREASURY'];
const fmtDateTime = (value, lang) => value ? new Date(value).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '';

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

function ActionRow({ item, navigate, onTransition, L, C, lang }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: '16px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), transition: '.18s ease', '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.3) } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={850}>{item.title}</Typography>
            {item.module && <Chip size="small" variant="outlined" label={C(item.module)} sx={{ borderRadius: 1.5 }} />}
            {item.severity && <Chip size="small" color={sevColor(item.severity)} label={C(item.severity)} sx={{ borderRadius: 1.5, fontWeight: 700 }} />}
            {item.status && <Chip size="small" label={C(item.status)} sx={{ borderRadius: 1.5 }} />}
            {item.timeBucket && <Chip size="small" color={item.timeBucket === 'TODAY' ? 'error' : item.timeBucket === 'THIS_WEEK' ? 'warning' : 'info'} variant="outlined" label={C(item.timeBucket)} sx={{ borderRadius: 1.5 }} />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.35 }}>{item.detail || item.description || L('Action required')}</Typography>
          {item.suggestedAction && <Typography variant="caption" color="primary.main" display="block" sx={{ mt: 0.4 }}>{L('Suggested next action:')} <b>{item.suggestedAction.label}</b>{item.suggestedAction.owner ? ` · ${L('Owner:')} ${item.suggestedAction.owner}` : ''}</Typography>}
          {(item.dueAt || item.at) && <Typography variant="caption" color="text.disabled">{item.dueAt ? `${L('Due')} ${fmtDateTime(item.dueAt, lang)}` : fmtDateTime(item.at, lang)}</Typography>}
        </Box>
        <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
          {item.requestId && ['OPEN', 'RETURNED'].includes(item.status) && <Button size="small" startIcon={<CheckCircleIcon />} onClick={() => onTransition(item.requestId, 'ACKNOWLEDGE')} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Acknowledge')}</Button>}
          {item.requestId && ['OPEN', 'ACKNOWLEDGED', 'RETURNED'].includes(item.status) && <Button size="small" startIcon={<PlayArrowIcon />} onClick={() => onTransition(item.requestId, 'START')} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Start')}</Button>}
          {item.requestId && ['ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED'].includes(item.status) && <Button size="small" color="success" startIcon={<DoneAllIcon />} onClick={() => onTransition(item.requestId, 'COMPLETE', true)} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Complete')}</Button>}
          {item.requestId && item.status === 'COMPLETED' && <Button size="small" color="success" startIcon={<DoneAllIcon />} onClick={() => onTransition(item.requestId, 'VERIFY')} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Verify')}</Button>}
          {item.requestId && item.status === 'COMPLETED' && <Button size="small" color="warning" onClick={() => onTransition(item.requestId, 'RETURN', true)} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Return')}</Button>}
          {item.link && <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => navigate(item.link)} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Open')}</Button>}
        </Stack>
      </Stack>
    </Box>
  );
}

function ListSection({ title, subtitle, items, empty, navigate, onTransition, L, C, lang }) {
  return (
    <Box sx={{ px: { xs: 1.5, sm: 2 }, pb: 2 }}>
      <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{title}</Typography>
      {subtitle && <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1.5 }}>{subtitle}</Typography>}
      {!items?.length
        ? <Typography sx={{ py: 4, textAlign: 'center', fontWeight: 600, color: 'text.secondary' }}>{empty}</Typography>
        : <Stack spacing={1}>{items.map((item, i) => <ActionRow key={item.id || i} item={item} navigate={navigate} onTransition={onTransition} L={L} C={C} lang={lang} />)}</Stack>}
    </Box>
  );
}

export default function ConnectedMyDesk() {
  const navigate = useNavigate(); const { toast } = useToast(); const { lang } = useI18n();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback); const C = (code, fallback) => fleetDriverCode(lang, code, fallback);
  const [tab, setTab] = useState(0), [requestOpen, setRequestOpen] = useState(false);
  const [form, setForm] = useState({ targetModule: 'FLEET', priority: 'MEDIUM', title: '', description: '', dueAt: '' });
  // Read-through cache, so coming back to My Desk paints the last known queue
  // immediately and re-fetches behind it. The legacy /dashboard/my-desk payload
  // remains the fallback, held in a second hook that stays disabled until the
  // primary call actually fails — so the hook order never changes per render.
  const primary = useApiData('/operations/desk');
  const legacy = useApiData('/dashboard/my-desk', { enabled: !!primary.error });
  const payload = primary.error ? legacy.data : primary.data;
  // `undefined` means nothing has come back yet (shimmer); an empty payload is
  // a real, quiet desk and must render as one.
  const data = payload === undefined ? null : (payload || {});
  // Both routes have to fail before this is an error worth showing, and it is
  // shown in the reader's own language rather than the fetch layer's default.
  const error = primary.error && legacy.error ? L('Could not load My Desk.') : '';
  const load = () => { primary.refresh({ fresh: 1 }); if (primary.error) legacy.refresh({ fresh: 1 }); };
  const transition = async (id, action, needsNote = false) => { let note = ''; if (needsNote) { note = window.prompt(action === 'RETURN' ? L('Reason for return / what must be corrected') : L('Completion note / evidence summary')); if (!note) return; } try { await api.patch(`/operations/actions/${id}`, { action, note }, { _silent: true }); toast.success(action === 'COMPLETE' ? L('Action completed') : L('Action updated')); load() } catch (e) { toast.error(e.response?.data?.message || L('Could not update action')) } };
  const create = async () => { try { await api.post('/operations/actions', { ...form, sourceModule: 'USER', dueAt: form.dueAt || null }, { _silent: true }); toast.success(L('Action request sent')); setRequestOpen(false); setForm({ targetModule: 'FLEET', priority: 'MEDIUM', title: '', description: '', dueAt: '' }); load() } catch (e) { toast.error(e.response?.data?.message || L('Could not request action')) } };
  const tabs = useMemo(() => [
    { label: L('Requires My Action'), icon: InboxIcon, items: data?.needsAction || [], empty: L('Nothing requires your action right now.') },
    { label: L('Overdue'), icon: WarningIcon, items: data?.overdue || [], empty: L('You have no overdue work.') },
    { label: L('Blocked by My Department'), icon: WarningIcon, items: data?.blockedByMyDepartment || [], empty: L('Your department is not holding up any current operational item.') },
    { label: L('Coming Next'), icon: ScheduleIcon, items: data?.comingNext || [], empty: L('No important deadlines or milestones are coming up in the current 30-day horizon.') },
    { label: L('Changed Since Yesterday'), icon: HistoryIcon, items: (data?.changedSinceYesterday || []).map(x => ({ ...x, module: 'MS', severity: 'INFO', detail: x.detail, at: x.at })), empty: L('No material operational changes were recorded in the last 24 hours.') },
  ], [data, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data && !error) return (
    <Deck label="My work">
      <Box aria-label="Loading My Desk" aria-busy="true">
        <Skeleton variant="rounded" height={168} sx={{ borderRadius: '22px', mb: 2 }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(5, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3, 4].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      </Box>
    </Deck>
  );
  const s = data?.summary || {};
  const pressure = Number(s.needsAction || 0) + Number(s.overdue || 0) + Number(s.blockedByMyDepartment || 0);
  const calm = Boolean(data) && (s.quiet || pressure === 0);
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');
  const subtitles = [
    L('Assigned SHEQ cases, Workshop jobs, compliance decisions, loading/offloading work and cross-team requests in one queue.'),
    L('Past-due actions that need immediate attention.'),
    L('This answers: “What is blocked because of me or my department?”'),
    L('Important milestones, expiries and release points before they become emergencies.'),
    L('A concise 24-hour operational change log.'),
  ];

  return (
    <Deck label="My work">
      <Hero
        kicker={L('My Desk')}
        title={L('My Work')}
        lede={calm
          ? L('MS is not showing noise because there is nothing urgent waiting on you.')
          : (lang === 'sw' ? L('Exception-first operational workspace.') : (data?.principle || L('Exception-first operational workspace.')))}
        status={data && <StatusPill label={calm ? L('Everything is under control') : L('Your operational focus')} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={primary.loading || legacy.loading}
        onRefresh={load}
        refreshLabel="Refresh my work"
        links={[{ label: L('Request Action'), onClick: () => setRequestOpen(true) }]}
      />

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{error}</Alert>}

      {data && (
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={InboxIcon} tone={live(s.needsAction, 'warning')} selected={tab === 0} label={L('Requires my action')} value={s.needsAction || 0} onClick={() => setTab(0)} detail={<Hint>{L('Waiting on you')}</Hint>} />
            <Stat icon={WarningIcon} tone={live(s.overdue, 'error')} selected={tab === 1} label={L('Overdue')} value={s.overdue || 0} onClick={() => setTab(1)} detail={<Hint>{L('Past the due time')}</Hint>} />
            <Stat icon={WarningIcon} tone={live(s.blockedByMyDepartment, 'warning')} selected={tab === 2} label={L('Blocked by my department')} value={s.blockedByMyDepartment || 0} onClick={() => setTab(2)} detail={<Hint>{L('Held in your area')}</Hint>} />
            <Stat icon={ScheduleIcon} tone="info" selected={tab === 3} label={L('Coming next')} value={s.comingNext || 0} onClick={() => setTab(3)} detail={<Hint>{L('Next 30 days')}</Hint>} />
            <Stat icon={HistoryIcon} tone="info" selected={tab === 4} label={L('Changed since yesterday')} value={s.changedSinceYesterday || 0} onClick={() => setTab(4)} detail={<Hint>{L('Last 24 hours')}</Hint>} />
          </Box>

          <Glass>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
              <Stack direction="row" spacing={0.6} sx={{ overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
                {tabs.map((item, index) => {
                  const active = tab === index;
                  const hot = item.items.length > 0 && index < 3;
                  return (
                    <ButtonBase key={item.label} onClick={() => setTab(index)} sx={{ flexShrink: 0, height: 34, px: 1.3, gap: 0.7, borderRadius: 999, fontSize: 12.5, fontWeight: 700, color: active ? 'primary.main' : 'text.secondary', bgcolor: (t) => (active ? alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.2 : 0.1) : 'transparent') }}>
                      {item.label}
                      <Box component="span" sx={{ minWidth: 18, height: 18, px: 0.55, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, color: hot && !active ? 'warning.main' : 'inherit', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>{item.items.length}</Box>
                    </ButtonBase>
                  );
                })}
              </Stack>
              <Stack direction="row" spacing={0.7} useFlexGap flexWrap="wrap">
                <Chip size="small" variant="outlined" label={`${L('Today')} ${s.today || 0}`} sx={{ borderRadius: 999, fontWeight: 700 }} />
                <Chip size="small" variant="outlined" label={`${L('This week')} ${s.thisWeek || 0}`} sx={{ borderRadius: 999, fontWeight: 700 }} />
                <Chip size="small" variant="outlined" label={`${L('Coming soon')} ${s.comingSoon || 0}`} sx={{ borderRadius: 999, fontWeight: 700 }} />
              </Stack>
            </Stack>
            <Typography sx={{ px: { xs: 1.5, sm: 2 }, pb: 1.25, fontSize: 12.5, color: 'text.secondary' }}>{L('Changed since your last My Desk visit:')} {s.changedSinceLastVisit || 0}</Typography>
            <ListSection title={tabs[tab].label} subtitle={subtitles[tab]} items={tabs[tab].items} empty={tabs[tab].empty} navigate={navigate} onTransition={transition} L={L} C={C} lang={lang} />
          </Glass>
        </Stack>
      )}

      <Dialog open={requestOpen} onClose={() => setRequestOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{L('Request Action from Another Team')}</DialogTitle>
        <DialogContent><Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={L('Responsible team')} value={form.targetModule} onChange={e => setForm({ ...form, targetModule: e.target.value })}>{modules.map(m => <MenuItem key={m} value={m}>{C(m)}</MenuItem>)}</TextField>
          <TextField select label={L('Priority')} value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(x => <MenuItem key={x} value={x}>{C(x)}</MenuItem>)}</TextField>
          <TextField label={L('What needs to be done?')} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} required />
          <TextField label={L('Context / expected outcome')} multiline minRows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          <TextField label={L('Due date/time')} type="datetime-local" InputLabelProps={{ shrink: true }} value={form.dueAt} onChange={e => setForm({ ...form, dueAt: e.target.value })} />
          <Alert severity="info" sx={{ borderRadius: 2.5 }}>{L('This creates a linked operational action, not a duplicate Fleet/Workshop/SHEQ/ICT record. The responsible team works from the authoritative source.')}</Alert>
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}><Button onClick={() => setRequestOpen(false)} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={!form.title.trim()} onClick={create} sx={{ borderRadius: 999, fontWeight: 700, textTransform: 'none', px: 2.5 }}>{L('Send Request')}</Button></DialogActions>
      </Dialog>
    </Deck>
  );
}
