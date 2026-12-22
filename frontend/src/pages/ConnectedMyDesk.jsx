import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, DialogContent, IconButton, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import BlockIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import DoneAllIcon from '@mui/icons-material/DoneAllRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import AddTaskIcon from '@mui/icons-material/AddTaskRounded';
import LightbulbIcon from '@mui/icons-material/LightbulbOutlined';
import AlarmIcon from '@mui/icons-material/AlarmRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import DnsIcon from '@mui/icons-material/DnsOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import OfficeIcon from '@mui/icons-material/HistoryEduOutlined';
import CelebrationIcon from '@mui/icons-material/CelebrationOutlined';
import { api } from '../api/client.js';
import { Deck } from '../components/dashboard/commandUi.jsx';
import { useApiData } from '../api/useApiData.js';
import { useToast } from '../context/ToastContext.jsx';
import { usePrompt } from '../context/ConfirmContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../i18n/fleetDriverCopy.js';
import { useBrand } from '../theme/brand.js';

const modules = ['FLEET', 'WORKSHOP', 'COMPLIANCE', 'SHEQ', 'ICT', 'HR', 'TREASURY'];
const fmtDateTime = (value, lang) => value ? new Date(value).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '';
const RED = '#e11d48';
const AMBER = '#f59e0b';
const TEAL = '#0891b2';
const VIOLET = '#8b5cf6';
const GREEN = '#16a34a';

/** Each module's icon and colour: what it is, whatever the brand colour. */
const MODULE_LOOK = {
  FLEET: [LocalShippingIcon, '#2563eb'], WORKSHOP: [BuildIcon, '#f97316'], COMPLIANCE: [VerifiedUserIcon, '#7c3aed'],
  SHEQ: [HealthAndSafetyIcon, '#059669'], ICT: [DnsIcon, '#0891b2'], HR: [GroupsIcon, '#db2777'], TREASURY: [PaymentsIcon, '#ca8a04'], OFFICE: [OfficeIcon, '#4f46e5'], MS: [InfoIcon, '#64748b'],
};
/** Severity colour for the card's stripe and pill. Exported for the tests. */
export const severityColor = (v) => (v === 'CRITICAL' ? RED : v === 'ACTION_REQUIRED' || v === 'HIGH' ? AMBER : v === 'INFO' ? '#64748b' : '#3b82f6');

/** How far off a due date is, in words: "Overdue 47d", "Due today", "Due in 5d". Exported for the tests. */
export function dueWords(dueAt, now = new Date()) {
  if (!dueAt) return null;
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((day(new Date(dueAt)) - day(now)) / 864e5);
  if (diff < 0) return { text: `Overdue ${-diff}d`, tone: 'late' };
  if (diff === 0) return { text: 'Due today', tone: 'soon' };
  if (diff <= 7) return { text: `Due in ${diff}d`, tone: 'soon' };
  return { text: `Due ${new Date(dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`, tone: 'later' };
}

function Pill({ children, color, solid = false }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, lineHeight: 1.5, whiteSpace: 'nowrap', color: solid ? '#fff' : color, bgcolor: solid ? color : alpha(color, 0.12) }}>
      {children}
    </Box>
  );
}

function ActionCard({ item, navigate, onTransition, L, C, lang, index }) {
  const B = useBrand();
  const stripe = severityColor(item.severity);
  const [Icon, moduleColor] = MODULE_LOOK[item.module] || MODULE_LOOK.MS;
  const due = dueWords(item.dueAt);
  const dueColor = due?.tone === 'late' ? RED : due?.tone === 'soon' ? AMBER : TEAL;
  const btn = { borderRadius: 99, textTransform: 'none', fontWeight: 800, height: 34, px: 1.6 };
  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', p: { xs: 1.75, sm: 2 }, pl: { xs: 2.25, sm: 2.5 }, borderRadius: '20px', bgcolor: 'background.paper',
      border: '1px solid', borderColor: alpha(stripe, 0.22), boxShadow: `0 14px 30px -26px ${stripe}`,
      animation: 'mwIn .35s ease both', animationDelay: `${Math.min(index, 8) * 35}ms`,
      transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
      '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(stripe, 0.5), boxShadow: `0 20px 36px -24px ${stripe}` },
      '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, background: `linear-gradient(${stripe}, ${alpha(stripe, 0.45)})` },
    }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2 }} alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 46, height: 46, borderRadius: '15px', display: 'grid', placeItems: 'center', flexShrink: 0, color: moduleColor, background: `linear-gradient(135deg, ${alpha(moduleColor, 0.18)}, ${alpha(moduleColor, 0.06)})` }}>
            <Icon />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography sx={{ fontSize: 15.5, fontWeight: 900, letterSpacing: '-0.01em', mr: 0.25 }}>{item.title}</Typography>
              {item.module && <Pill color={moduleColor}>{C(item.module)}</Pill>}
              {item.severity && item.severity !== 'INFO' && <Pill color={stripe} solid>{C(item.severity)}</Pill>}
              {item.status && <Pill color="#64748b">{C(item.status)}</Pill>}
            </Stack>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.4 }}>{item.detail || item.description || L('Action required')}</Typography>
            {item.suggestedAction && (
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1, px: 1.1, py: 0.6, borderRadius: '12px', width: 'fit-content', maxWidth: '100%', bgcolor: alpha(B.main, 0.06) }}>
                <LightbulbIcon sx={{ fontSize: 16, color: B.main }} />
                <Typography sx={{ fontSize: 12.5, color: B.main }} noWrap>
                  {L('Suggested next action:')} <b>{item.suggestedAction.label}</b>{item.suggestedAction.owner ? ` · ${L('Owner:')} ${item.suggestedAction.owner}` : ''}
                </Typography>
              </Stack>
            )}
            {!item.dueAt && item.at && <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 0.6 }}>{fmtDateTime(item.at, lang)}</Typography>}
          </Box>
        </Stack>
        <Stack alignItems={{ xs: 'flex-start', md: 'flex-end' }} spacing={1} sx={{ flexShrink: 0 }}>
          {due && (
            <Tooltip title={`${L('Due')} ${fmtDateTime(item.dueAt, lang)}`}>
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.4, borderRadius: 99, fontSize: 12, fontWeight: 850, color: dueColor, bgcolor: alpha(dueColor, 0.1), border: '1px solid', borderColor: alpha(dueColor, 0.25) }}>
                {due.tone === 'late' ? <AlarmIcon sx={{ fontSize: 15 }} /> : <EventIcon sx={{ fontSize: 15 }} />}{due.text}
              </Box>
            </Tooltip>
          )}
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap justifyContent={{ md: 'flex-end' }}>
            {item.requestId && ['OPEN', 'RETURNED'].includes(item.status) && <Button size="small" variant="outlined" startIcon={<CheckCircleIcon />} onClick={() => onTransition(item.requestId, 'ACKNOWLEDGE')} sx={{ ...btn, color: B.main, borderColor: alpha(B.main, 0.35) }}>{L('Acknowledge')}</Button>}
            {item.requestId && ['OPEN', 'ACKNOWLEDGED', 'RETURNED'].includes(item.status) && <Button size="small" startIcon={<PlayArrowIcon />} onClick={() => onTransition(item.requestId, 'START')} sx={{ ...btn, color: B.main, bgcolor: alpha(B.main, 0.1), '&:hover': { bgcolor: alpha(B.main, 0.18) } }}>{L('Start')}</Button>}
            {item.requestId && ['ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED'].includes(item.status) && <Button size="small" startIcon={<DoneAllIcon />} onClick={() => onTransition(item.requestId, 'COMPLETE', true)} sx={{ ...btn, color: GREEN, bgcolor: alpha(GREEN, 0.1), '&:hover': { bgcolor: alpha(GREEN, 0.18) } }}>{L('Complete')}</Button>}
            {item.requestId && item.status === 'COMPLETED' && <Button size="small" startIcon={<DoneAllIcon />} onClick={() => onTransition(item.requestId, 'VERIFY')} sx={{ ...btn, color: GREEN, bgcolor: alpha(GREEN, 0.1), '&:hover': { bgcolor: alpha(GREEN, 0.18) } }}>{L('Verify')}</Button>}
            {item.requestId && item.status === 'COMPLETED' && <Button size="small" startIcon={<UndoIcon />} onClick={() => onTransition(item.requestId, 'RETURN', true)} sx={{ ...btn, color: AMBER, bgcolor: alpha(AMBER, 0.1), '&:hover': { bgcolor: alpha(AMBER, 0.18) } }}>{L('Return')}</Button>}
            {item.link && <Button size="small" variant="contained" disableElevation endIcon={<ArrowForwardIcon />} onClick={() => navigate(item.link)} sx={{ ...btn, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>{L('Open')}</Button>}
          </Stack>
        </Stack>
      </Stack>
    </Box>
  );
}

/** A figure that is also a tab: tinted in its colour, glowing when chosen. */
function FocusTile({ icon: Icon, color, label, hint, value, active, onClick }) {
  return (
    <ButtonBase onClick={onClick} aria-pressed={active} aria-label={`${label} ${value}`}
      sx={{
        display: 'flex', justifyContent: 'flex-start', gap: 1.25, p: 1.5, borderRadius: '20px', textAlign: 'left', minWidth: 0,
        bgcolor: (t) => alpha(color, t.palette.mode === 'dark' ? 0.16 : active ? 0.12 : 0.06),
        border: '1.5px solid', borderColor: active ? color : alpha(color, 0.18),
        boxShadow: active ? `0 16px 30px -18px ${color}` : 'none',
        transition: 'all .18s ease', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.6) },
      }}>
      <Box sx={{ width: 44, height: 44, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: active ? '#fff' : color, background: active ? `linear-gradient(135deg, ${color}, ${alpha(color, 0.75)})` : alpha(color, 0.14), transition: 'all .18s ease' }}>
        <Icon />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1, color: Number(value) > 0 ? color : 'text.secondary' }}>{value}</Typography>
        <Typography sx={{ fontSize: 13, fontWeight: 800, mt: 0.3 }} noWrap title={label}>{label}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{hint}</Typography>
      </Box>
    </ButtonBase>
  );
}

export default function ConnectedMyDesk() {
  const B = useBrand();
  const navigate = useNavigate(); const { toast } = useToast(); const { lang } = useI18n(); const { user } = useAuth();
  const ask = usePrompt();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback); const C = (code, fallback) => fleetDriverCode(lang, code, fallback);
  const [tab, setTab] = useState(0), [requestOpen, setRequestOpen] = useState(false), [moduleFilter, setModuleFilter] = useState('');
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
  const transition = async (id, action, needsNote = false) => { let note = ''; if (needsNote) { note = await ask({ title: action === 'RETURN' ? L('Return this action') : L('Complete this action'), label: action === 'RETURN' ? L('Reason for return / what must be corrected') : L('Completion note / evidence summary'), required: true, confirmLabel: action === 'RETURN' ? L('Return') : L('Complete') }); if (!note) return; } try { await api.patch(`/operations/actions/${id}`, { action, note }, { _silent: true }); toast.success(action === 'COMPLETE' ? L('Action completed') : L('Action updated')); load() } catch (e) { toast.error(e.response?.data?.message || L('Could not update action')) } };
  const create = async () => { try { await api.post('/operations/actions', { ...form, sourceModule: 'USER', dueAt: form.dueAt || null }, { _silent: true }); toast.success(L('Action request sent')); setRequestOpen(false); setForm({ targetModule: 'FLEET', priority: 'MEDIUM', title: '', description: '', dueAt: '' }); load() } catch (e) { toast.error(e.response?.data?.message || L('Could not request action')) } };
  const tabs = useMemo(() => [
    { label: L('Requires My Action'), short: L('Requires my action'), hint: L('Waiting on you'), icon: InboxIcon, color: B.main, items: data?.needsAction || [], empty: L('Nothing requires your action right now.') },
    { label: L('Overdue'), short: L('Overdue'), hint: L('Past the due time'), icon: WarningIcon, color: RED, items: data?.overdue || [], empty: L('You have no overdue work.') },
    { label: L('Blocked by My Department'), short: L('Blocked by my department'), hint: L('Held in your area'), icon: BlockIcon, color: AMBER, items: data?.blockedByMyDepartment || [], empty: L('Your department is not holding up any current operational item.') },
    { label: L('Coming Next'), short: L('Coming next'), hint: L('Next 30 days'), icon: ScheduleIcon, color: TEAL, items: data?.comingNext || [], empty: L('No important deadlines or milestones are coming up in the current 30-day horizon.') },
    { label: L('Changed Since Yesterday'), short: L('Changed since yesterday'), hint: L('Last 24 hours'), icon: HistoryIcon, color: VIOLET, items: (data?.changedSinceYesterday || []).map(x => ({ ...x, module: 'MS', severity: 'INFO', detail: x.detail, at: x.at })), empty: L('No material operational changes were recorded in the last 24 hours.') },
  ], [data, lang, B.main]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data && !error) return (
    <Deck label="My work">
      <Box aria-label="Loading My Desk" aria-busy="true">
        <Skeleton variant="rounded" height={96} sx={{ borderRadius: '20px', mb: 1.5 }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(5, 1fr)' }, gap: 1.25, mb: 1.5 }}>
          {[0, 1, 2, 3, 4].map((key) => <Skeleton key={key} variant="rounded" height={84} sx={{ borderRadius: '20px' }} />)}
        </Box>
        {[0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={110} sx={{ borderRadius: '20px', mb: 1.25 }} />)}
      </Box>
    </Deck>
  );
  const s = data?.summary || {};
  const pressure = Number(s.needsAction || 0) + Number(s.overdue || 0) + Number(s.blockedByMyDepartment || 0);
  const calm = Boolean(data) && (s.quiet || pressure === 0);
  const counts = [s.needsAction, s.overdue, s.blockedByMyDepartment, s.comingNext, s.changedSinceYesterday].map((v) => Number(v || 0));
  const subtitles = [
    L('Assigned SHEQ cases, Workshop jobs, compliance decisions, loading/offloading work and cross-team requests in one queue.'),
    L('Past-due actions that need immediate attention.'),
    L('This answers: “What is blocked because of me or my department?”'),
    L('Important milestones, expiries and release points before they become emergencies.'),
    L('A concise 24-hour operational change log.'),
  ];
  const current = tabs[tab];
  const moduleCounts = [...current.items.reduce((m, x) => m.set(x.module || 'MS', (m.get(x.module || 'MS') || 0) + 1), new Map())];
  const shown = moduleFilter ? current.items.filter((x) => (x.module || 'MS') === moduleFilter) : current.items;
  const hour = new Date().getHours();
  const greeting = lang === 'sw' ? 'Habari' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = String(user?.firstName || '').split(' ')[0];
  const pick = (i) => { setTab(i); setModuleFilter(''); };

  return (
    <Deck label="My work">
      <Box sx={{ '@keyframes mwIn': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, '@keyframes mwPulse': { '0%,100%': { boxShadow: '0 0 0 0 rgba(255,255,255,.55)' }, '50%': { boxShadow: '0 0 0 6px rgba(255,255,255,0)' } } }}>
        {/* The greeting, on the brand colour */}
        <Box sx={{ position: 'relative', overflow: 'hidden', mb: 1.5, borderRadius: '20px', color: '#fff', background: B.banner, boxShadow: `0 26px 50px -32px ${B.deep}`, animation: 'mwIn .4s ease both' }}>
          <Box aria-hidden sx={{ position: 'absolute', top: -90, right: -40, width: 220, height: 220, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.25), transparent 65%)' }} />
          <Box aria-hidden sx={{ position: 'absolute', bottom: -120, left: '32%', width: 280, height: 280, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.12), transparent 65%)' }} />
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ position: 'relative', px: { xs: 2, md: 2.25 }, py: { xs: 1.75, md: 1.5 } }}>
            <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: { xs: 'none', sm: 'grid' }, placeItems: 'center', flexShrink: 0, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.3)' }}>
              <InboxIcon sx={{ fontSize: 24 }} />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 20, md: 22 }, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                {firstName ? `${greeting}, ${firstName}` : L('My Work')}
              </Typography>
              <Typography sx={{ fontSize: 13, opacity: 0.92, mt: 0.2 }}>
                {calm ? L('Nothing urgent is waiting on you.') : `${counts[0]} ${L('need you')} · ${counts[1]} ${L('overdue')} · ${counts[2]} ${L('held in your area')}`}
              </Typography>
              <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.9 }}>
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, bgcolor: 'rgba(255,255,255,.2)', border: '1px solid rgba(255,255,255,.3)' }}>
                  <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: calm ? '#86efac' : '#fde68a', animation: calm ? 'none' : 'mwPulse 2s ease infinite' }} />
                  {calm ? L('Everything is under control') : L('Your operational focus')}
                </Box>
                {[[L('Today'), s.today], [L('This week'), s.thisWeek], [L('Coming soon'), s.comingSoon]].map(([label, value]) => (
                  <Box key={label} component="span" sx={{ px: 1, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 700, bgcolor: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.2)' }}>{label} · <b>{value || 0}</b></Box>
                ))}
                <Box component="span" sx={{ px: 1, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 700, bgcolor: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.2)' }}>{L('Since last visit')} · <b>{s.changedSinceLastVisit || 0}</b></Box>
              </Stack>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
              <Tooltip title={L('Refresh')}>
                <IconButton onClick={load} aria-label="Refresh my work" disabled={primary.loading || legacy.loading}
                  sx={{ width: 38, height: 38, borderRadius: '12px', color: '#fff', bgcolor: 'rgba(255,255,255,.16)', '&:hover': { bgcolor: 'rgba(255,255,255,.28)' } }}>
                  <RefreshIcon />
                </IconButton>
              </Tooltip>
              <Button variant="contained" disableElevation startIcon={<AddTaskIcon />} onClick={() => setRequestOpen(true)}
                sx={{ height: 38, px: 1.75, borderRadius: '12px', textTransform: 'none', fontWeight: 850, color: B.main, bgcolor: '#fff', boxShadow: '0 10px 20px -12px rgba(0,0,0,.5)', '&:hover': { bgcolor: '#fff', transform: 'translateY(-1px)' } }}>
                {L('Request Action')}
              </Button>
            </Stack>
          </Stack>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '14px' }}>{error}</Alert>}

        {data && (
          <Stack spacing={1.75}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(5, minmax(0, 1fr))' }, gap: 1.25 }}>
              {tabs.map((t, i) => <FocusTile key={i} icon={t.icon} color={t.color} label={t.short} hint={t.hint} value={counts[i]} active={tab === i} onClick={() => pick(i)} />)}
            </Box>

            <Box sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: '24px', bgcolor: (t) => alpha(current.color, t.palette.mode === 'dark' ? 0.08 : 0.035), border: '1px solid', borderColor: alpha(current.color, 0.14) }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ mb: 1.75 }}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: '13px', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff', background: `linear-gradient(135deg, ${current.color}, ${alpha(current.color, 0.7)})` }}><current.icon fontSize="small" /></Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography sx={{ fontSize: 18, fontWeight: 900, letterSpacing: '-0.02em' }}>{current.label}</Typography>
                      <Pill color={current.color} solid>{current.items.length}</Pill>
                    </Stack>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{subtitles[tab]}</Typography>
                  </Box>
                </Stack>
                {moduleCounts.length > 1 && (
                  <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
                    {[['', current.items.length], ...moduleCounts].map(([key, n]) => {
                      const on = moduleFilter === key;
                      const color = key ? (MODULE_LOOK[key] || MODULE_LOOK.MS)[1] : current.color;
                      return (
                        <ButtonBase key={key || 'all'} onClick={() => setModuleFilter(key)} aria-pressed={on}
                          sx={{ px: 1.25, py: 0.5, borderRadius: 99, fontSize: 12.5, fontWeight: 800, color: on ? '#fff' : color, bgcolor: on ? color : alpha(color, 0.1), transition: 'all .15s ease' }}>
                          {key ? C(key) : L('All')} · {n}
                        </ButtonBase>
                      );
                    })}
                  </Stack>
                )}
              </Stack>

              {!shown.length ? (
                <Stack alignItems="center" spacing={1} sx={{ py: 5, textAlign: 'center' }}>
                  <Box sx={{ width: 76, height: 76, borderRadius: '50%', display: 'grid', placeItems: 'center', color: current.color, background: `radial-gradient(circle, ${alpha(current.color, 0.18)}, ${alpha(current.color, 0.05)})` }}>
                    <CelebrationIcon sx={{ fontSize: 36 }} />
                  </Box>
                  <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{L('All clear')}</Typography>
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 440 }}>{current.empty}</Typography>
                </Stack>
              ) : (
                <Stack spacing={1.25}>
                  {shown.map((item, i) => <ActionCard key={item.id || i} index={i} item={item} navigate={navigate} onTransition={transition} L={L} C={C} lang={lang} />)}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </Box>

      <Dialog open={requestOpen} onClose={() => setRequestOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
        <Box sx={{ px: 3, py: 2.25, color: '#fff', background: B.banner }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 44, height: 44, borderRadius: '14px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)' }}><AddTaskIcon /></Box>
            <Box>
              <DialogTitle sx={{ p: 0, fontSize: 19, fontWeight: 900, letterSpacing: '-0.02em' }}>{L('Request Action from Another Team')}</DialogTitle>
              <Typography sx={{ fontSize: 12.5, opacity: 0.85 }}>{L('This creates a linked operational action, not a duplicate Fleet/Workshop/SHEQ/ICT record. The responsible team works from the authoritative source.')}</Typography>
            </Box>
          </Stack>
        </Box>
        <DialogContent sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}><Stack spacing={2} sx={{ mt: 1 }}>
          <Box>
            <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>{L('Responsible team')}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              {modules.map((m) => {
                const [Icon, color] = MODULE_LOOK[m];
                const on = form.targetModule === m;
                return (
                  <ButtonBase key={m} onClick={() => setForm({ ...form, targetModule: m })} aria-pressed={on}
                    sx={{ gap: 0.6, px: 1.25, py: 0.75, borderRadius: '12px', fontSize: 13, fontWeight: 800, color: on ? '#fff' : color, bgcolor: on ? color : alpha(color, 0.08), border: '1px solid', borderColor: on ? color : alpha(color, 0.2) }}>
                    <Icon sx={{ fontSize: 17 }} />{C(m)}
                  </ButtonBase>
                );
              })}
            </Stack>
          </Box>
          <Box>
            <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>{L('Priority')}</Typography>
            <Stack direction="row" spacing={0.75}>
              {[['LOW', '#64748b'], ['MEDIUM', '#3b82f6'], ['HIGH', AMBER], ['CRITICAL', RED]].map(([x, color]) => {
                const on = form.priority === x;
                return <ButtonBase key={x} onClick={() => setForm({ ...form, priority: x })} aria-pressed={on} sx={{ flex: 1, py: 0.8, borderRadius: '12px', fontSize: 13, fontWeight: 800, color: on ? '#fff' : color, bgcolor: on ? color : alpha(color, 0.08), border: '1px solid', borderColor: on ? color : alpha(color, 0.2) }}>{C(x)}</ButtonBase>;
              })}
            </Stack>
          </Box>
          <TextField label={L('What needs to be done?')} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} required />
          <TextField label={L('Context / expected outcome')} multiline minRows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          <TextField label={L('Due date/time')} type="datetime-local" InputLabelProps={{ shrink: true }} value={form.dueAt} onChange={e => setForm({ ...form, dueAt: e.target.value })} />
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setRequestOpen(false)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 700 }}>{L('Cancel')}</Button>
          <Button variant="contained" disableElevation disabled={!form.title.trim()} onClick={create} sx={{ borderRadius: '12px', fontWeight: 850, textTransform: 'none', px: 2.5, height: 42, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>{L('Send Request')}</Button>
        </DialogActions>
      </Dialog>
    </Deck>
  );
}
