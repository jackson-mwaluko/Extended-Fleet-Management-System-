import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog,
  DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack,
  Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import AddTaskIcon from '@mui/icons-material/AddTaskOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import DashboardIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import { api } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../i18n/fleetDriverCopy.js';

const sevColor = (v) => v === 'CRITICAL' ? 'error' : v === 'ACTION_REQUIRED' || v === 'HIGH' ? 'warning' : 'info';
const modules = ['FLEET', 'WORKSHOP', 'COMPLIANCE', 'SHEQ', 'ICT', 'HR', 'TREASURY'];
const fmtDateTime = (value, lang) => value ? new Date(value).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '';

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

function SummaryCard({ label, value, icon: Icon, color = 'primary' }) {
  return (
    <Card sx={{ ...softCard, height: '100%', position: 'relative', overflow: 'hidden', animation: 'fleetopsFadeUp .5s ease both' }}>
      <Box sx={{ position: 'absolute', top: -30, right: -30, width: 92, height: 92, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
      <CardContent sx={{ position: 'relative', p: 2.25 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
            <Typography variant="h4" fontWeight={950} letterSpacing="-0.03em" sx={{ mt: 0.5, lineHeight: 1 }}>{value || 0}</Typography>
          </Box>
          <Box sx={{ width: 44, height: 44, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}>
            <Icon fontSize="small" />
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

function ActionRow({ item, navigate, onTransition, L, C, lang }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.015), transition: '.18s ease', '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.3), boxShadow: (t) => `0 12px 26px -18px ${alpha(t.palette.common.black, 0.3)}` } }}>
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
    <Card sx={{ ...softCard }}><CardContent sx={{ p: 2.75 }}>
      <Typography variant="h6" fontWeight={900}>{title}</Typography>
      {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{subtitle}</Typography>}
      {!items?.length
        ? <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3), bgcolor: (t) => alpha(t.palette.success.main, 0.07) }}><CheckCircleIcon fontSize="small" sx={{ color: 'success.main' }} /><Typography variant="body2" color="text.secondary">{empty}</Typography></Stack>
        : <Stack spacing={1}>{items.map((item, i) => <ActionRow key={item.id || i} item={item} navigate={navigate} onTransition={onTransition} L={L} C={C} lang={lang} />)}</Stack>}
    </CardContent></Card>
  );
}

// Mirrors the final desk rather than showing a detached spinner. This keeps
// the page stable and gives users an immediate sense of the information that
// is loading: the desk header, summary, time filters, tabs, and action queue.
function MyDeskShimmer() {
  const pulse = {
    '@keyframes myDeskShimmer': { '0%': { backgroundPosition: '200% 0' }, '100%': { backgroundPosition: '-200% 0' } },
    background: (t) => `linear-gradient(90deg, ${alpha(t.palette.text.primary, 0.06)} 25%, ${alpha(t.palette.text.primary, 0.13)} 45%, ${alpha(t.palette.text.primary, 0.06)} 65%)`,
    backgroundSize: '200% 100%', animation: 'myDeskShimmer 1.4s ease-in-out infinite',
  };
  const Bar = ({ width = '100%', height = 12 }) => <Box sx={{ ...pulse, width, height, borderRadius: 1.5 }} />;
  return <Box aria-label="Loading My Desk" aria-busy="true">
    <Card sx={{ mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})` }}>
      <CardContent sx={{ px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}><Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5}><Stack direction="row" spacing={1.75} alignItems="center"><Box sx={{ width: 48, height: 48, borderRadius: 3, bgcolor: 'rgba(255,255,255,.18)' }} /><Stack spacing={0.8}><Box sx={{ width: 145, height: 22, borderRadius: 1, bgcolor: 'rgba(255,255,255,.26)' }} /><Box sx={{ width: 280, maxWidth: '70vw', height: 12, borderRadius: 1, bgcolor: 'rgba(255,255,255,.17)' }} /></Stack></Stack><Box sx={{ width: 138, height: 34, borderRadius: 2.75, bgcolor: 'rgba(255,255,255,.9)' }} /></Stack></CardContent>
    </Card>
    <Grid container spacing={2} sx={{ mb: 2.5 }}>{[0, 1, 2, 3].map((key) => <Grid key={key} item xs={6} md={3}><Card sx={{ ...softCard, minHeight: 106 }}><CardContent sx={{ p: 2.25 }}><Stack direction="row" justifyContent="space-between"><Stack spacing={1}><Bar width={92} height={10} /><Bar width={42} height={30} /></Stack><Box sx={{ ...pulse, width: 44, height: 44, borderRadius: 2.75 }} /></Stack></CardContent></Card></Grid>)}</Grid>
    <Stack direction="row" spacing={0.8} sx={{ mb: 2, overflow: 'hidden' }}><Bar width={80} height={25} /><Bar width={100} height={25} /><Bar width={110} height={25} /><Bar width={210} height={12} /></Stack>
    <Card sx={{ ...softCard, mb: 2 }}><Stack direction="row" spacing={2} sx={{ px: 2, py: 1.5, overflow: 'hidden' }}>{[130, 175, 120, 195].map((width, key) => <Bar key={key} width={width} height={22} />)}</Stack></Card>
    <Card sx={softCard}><CardContent sx={{ p: 2.75 }}><Bar width={180} height={22} /><Box sx={{ mt: 1 }}><Bar width="55%" height={12} /></Box><Stack spacing={1} sx={{ mt: 2 }}>{[0, 1, 2].map((key) => <Box key={key} sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, .7) }}><Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5}><Stack spacing={1} sx={{ flex: 1 }}><Stack direction="row" spacing={0.75}><Bar width={180} height={15} /><Bar width={55} height={20} /><Bar width={60} height={20} /></Stack><Bar width="78%" height={12} /><Bar width={125} height={10} /></Stack><Stack direction="row" spacing={0.75}><Bar width={82} height={30} /><Bar width={64} height={30} /></Stack></Stack></Box>)}</Stack></CardContent></Card>
  </Box>;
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
  if (!data && !error) return <MyDeskShimmer />;
  const s = data?.summary || {};

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 220, height: 220, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <Box sx={{ position: 'absolute', bottom: -80, left: '40%', width: 180, height: 180, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.08) }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5}>
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)' }}><DashboardIcon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{L('My Work')}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 640 }}>{lang === 'sw' ? L('Exception-first operational workspace.') : (data?.principle || L('Exception-first operational workspace.'))}</Typography>
              </Box>
            </Stack>
            <Button startIcon={<AddTaskIcon />} onClick={() => setRequestOpen(true)} sx={{
              py: 0.7, px: 1.8, borderRadius: 2.75, fontWeight: 800, textTransform: 'none', color: 'primary.main',
              bgcolor: (t) => t.palette.common.white, border: '1px solid', borderColor: (t) => alpha(t.palette.common.white, 0.9),
              transition: '.2s ease', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9), transform: 'translateY(-1px)' },
            }}>{L('Request Action')}</Button>
          </Stack>
        </CardContent>
      </Card>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{error}</Alert>}
      {s.quiet && (
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 2, p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3), bgcolor: (t) => alpha(t.palette.success.main, 0.07) }}>
          <CheckCircleIcon fontSize="small" sx={{ color: 'success.main' }} />
          <Typography variant="body2" color="text.secondary"><b>{L('All clear.')}</b> {L('MS is not showing noise because there is nothing urgent waiting on you.')}</Typography>
        </Stack>
      )}

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md><SummaryCard label={L('Requires my action')} value={s.needsAction} icon={InboxIcon} color={s.needsAction ? 'warning' : 'success'} /></Grid>
        <Grid item xs={6} md><SummaryCard label={L('Overdue')} value={s.overdue} icon={WarningIcon} color={s.overdue ? 'error' : 'success'} /></Grid>
        <Grid item xs={6} md><SummaryCard label={L('Blocked by my department')} value={s.blockedByMyDepartment} icon={WarningIcon} color={s.blockedByMyDepartment ? 'error' : 'success'} /></Grid>
        <Grid item xs={6} md><SummaryCard label={L('Coming next')} value={s.comingNext} icon={ScheduleIcon} color="info" /></Grid>
        <Grid item xs={6} md><SummaryCard label={L('Changed since yesterday')} value={s.changedSinceYesterday} icon={HistoryIcon} color="primary" /></Grid>
      </Grid>

      <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center" sx={{ mb: 2, gap: 0.7 }}>
        <Chip size="small" color="error" variant="outlined" label={`${L('Today')} ${s.today || 0}`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        <Chip size="small" color="warning" variant="outlined" label={`${L('This week')} ${s.thisWeek || 0}`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        <Chip size="small" color="info" variant="outlined" label={`${L('Coming soon')} ${s.comingSoon || 0}`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>{L('Changed since your last My Desk visit:')} {s.changedSinceLastVisit || 0}</Typography>
      </Stack>

      <Card sx={{ ...softCard, mb: 2 }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ px: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: 3 } }}>
          {tabs.map((t) => <Tab key={t.label} icon={<t.icon fontSize="small" />} iconPosition="start" label={`${t.label} (${t.items.length})`} />)}
        </Tabs>
      </Card>

      <ListSection title={tabs[tab].label} subtitle={tab === 0 ? L('Assigned SHEQ cases, Workshop jobs, compliance decisions, loading/offloading work and cross-team requests in one queue.') : tab === 1 ? L('Past-due actions that need immediate attention.') : tab === 2 ? L('This answers: “What is blocked because of me or my department?”') : tab === 3 ? L('Important milestones, expiries and release points before they become emergencies.') : L('A concise 24-hour operational change log.')} items={tabs[tab].items} empty={tabs[tab].empty} navigate={navigate} onTransition={transition} L={L} C={C} lang={lang} />

      <Dialog open={requestOpen} onClose={() => setRequestOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 4 } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{L('Request Action from Another Team')}</DialogTitle>
        <DialogContent><Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={L('Responsible team')} value={form.targetModule} onChange={e => setForm({ ...form, targetModule: e.target.value })}>{modules.map(m => <MenuItem key={m} value={m}>{C(m)}</MenuItem>)}</TextField>
          <TextField select label={L('Priority')} value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(x => <MenuItem key={x} value={x}>{C(x)}</MenuItem>)}</TextField>
          <TextField label={L('What needs to be done?')} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} required />
          <TextField label={L('Context / expected outcome')} multiline minRows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          <TextField label={L('Due date/time')} type="datetime-local" InputLabelProps={{ shrink: true }} value={form.dueAt} onChange={e => setForm({ ...form, dueAt: e.target.value })} />
          <Alert severity="info" sx={{ borderRadius: 2.5 }}>{L('This creates a linked operational action, not a duplicate Fleet/Workshop/SHEQ/ICT record. The responsible team works from the authoritative source.')}</Alert>
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}><Button onClick={() => setRequestOpen(false)} sx={{ borderRadius: 2, textTransform: 'none' }}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={!form.title.trim()} onClick={create} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', px: 2.5 }}>{L('Send Request')}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
