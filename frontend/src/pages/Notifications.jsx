/*
 * Notifications: what needs a look, grouped by day.
 *
 * Tiles count each kind and filter the list; All / Unread narrows it further.
 * Each alert says what happened, when, and what you can do with it, without
 * its buttons sitting on top of the text.
 */
import NotificationDetail from '../components/common/NotificationDetail.jsx';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Button, Stack, IconButton, Tooltip, TextField, InputAdornment, Skeleton, DialogContent, useTheme,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import ClearIcon from '@mui/icons-material/ClearOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import DoneIcon from '@mui/icons-material/Done';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweepOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import MarkEmailUnreadIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverDynamicText, fleetDriverText } from '../i18n/fleetDriverCopy.js';
import { Deck } from '../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../components/dashboard/FigureTile.jsx';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_ICONS,
  categorizeNotification,
  formatNotificationTime,
} from '../utils/notificationUi.js';

const DAY = 86400000;

/** Which day heading an alert falls under. Exported for the tests. */
export function dayGroup(when, now = new Date()) {
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return 'Older';
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startToday) return 'Today';
  if (t >= startToday - DAY) return 'Yesterday';
  if (t >= startToday - 6 * DAY) return 'This week';
  return 'Older';
}
const GROUP_ORDER = ['Today', 'Yesterday', 'This week', 'Older'];

function Segmented({ value, onChange, options }) {
  return (
    <Stack direction="row" role="group" sx={{ p: 0.4, borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.025), flexShrink: 0 }}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Box key={o.value} component="button" type="button" aria-pressed={on} onClick={() => onChange(o.value)}
            sx={{ all: 'unset', cursor: 'pointer', px: 1.25, height: 32, display: 'inline-flex', alignItems: 'center', gap: 0.6, borderRadius: '9px', fontSize: 13, fontWeight: on ? 800 : 650,
              color: on ? 'primary.main' : 'text.secondary', bgcolor: on ? 'background.paper' : 'transparent', boxShadow: on ? (t) => `0 1px 3px ${alpha(t.palette.common.black, 0.12)}` : 'none',
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
            {o.label}
            <Box component="span" sx={{ px: 0.7, borderRadius: 99, fontSize: 11, fontWeight: 800, bgcolor: (t) => alpha(t.palette.text.primary, 0.07) }}>{o.count}</Box>
          </Box>
        );
      })}
    </Stack>
  );
}

function NotificationRow({ n, L, D, locale, onOpen, onMarkRead, onAcknowledge }) {
  const theme = useTheme();
  const cat = NOTIFICATION_CATEGORIES[n._cat];
  const c = theme.palette[cat.color].main;
  const Icon = NOTIFICATION_ICONS[n.type] || cat.icon;
  const unread = !n.isRead;
  const mustAck = n.requiresAcknowledgement && !n.acknowledgedAt;
  return (
    <Box
      role="article" aria-label={D(n.title)} onClick={() => onOpen(n)}
      sx={{
        display: 'grid', gridTemplateColumns: { xs: 'auto 1fr', sm: 'auto 1fr auto' }, columnGap: 1.5, rowGap: 1, alignItems: 'start',
        p: 1.5, borderRadius: '16px', cursor: 'pointer', position: 'relative', overflow: 'hidden',
        border: '1px solid', borderColor: unread ? alpha(c, 0.28) : 'divider',
        bgcolor: unread ? alpha(c, theme.palette.mode === 'dark' ? 0.1 : 0.045) : 'background.paper',
        transition: 'border-color .15s, box-shadow .15s, transform .15s',
        '&:hover': { borderColor: alpha(c, 0.5), boxShadow: `0 12px 26px -20px ${c}`, transform: 'translateY(-1px)' },
        '&::before': unread ? { content: '""', position: 'absolute', left: 0, top: 12, bottom: 12, width: 4, borderRadius: '0 4px 4px 0', bgcolor: c } : {},
      }}
    >
      <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', color: unread ? c : 'text.secondary', bgcolor: unread ? alpha(c, 0.14) : alpha(theme.palette.text.primary, 0.06) }}>
        <Icon fontSize="small" />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          {unread && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} aria-label={L('New')} />}
          <Typography sx={{ fontSize: 14.5, fontWeight: unread ? 850 : 650, lineHeight: 1.3 }}>{D(n.title)}</Typography>
          {Number(n.occurrenceCount || 1) > 1 && (
            <Box component="span" sx={{ px: 0.75, borderRadius: 99, fontSize: 11, fontWeight: 800, color: 'text.secondary', bgcolor: alpha(theme.palette.text.primary, 0.07) }}>×{n.occurrenceCount}</Box>
          )}
        </Stack>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.35, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {D(n.message)}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
          <SoftPill label={L(cat.label)} color={c} />
          <Typography sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 600 }}>{formatNotificationTime(n.lastOccurredAt || n.createdAt, locale)}</Typography>
          {n.acknowledgedAt && <Typography sx={{ fontSize: 12, color: 'success.main', fontWeight: 700 }}>· {L('Acknowledged')}</Typography>}
        </Stack>
      </Box>
      {/* Actions sit in their own column, never over the message. */}
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ gridColumn: { xs: '2', sm: 'auto' }, justifySelf: { sm: 'end' } }} onClick={(e) => e.stopPropagation()}>
        {mustAck ? (
          <Button color="error" variant="contained" size="small" disableElevation onClick={() => onAcknowledge(n)} sx={{ borderRadius: '10px', fontWeight: 800, textTransform: 'none' }}>
            {L('Acknowledge')}
          </Button>
        ) : unread && (
          <Button size="small" startIcon={<DoneIcon />} onClick={() => onMarkRead(n.id)} sx={{ borderRadius: '10px', fontWeight: 750, textTransform: 'none' }}>
            {L('Mark read')}
          </Button>
        )}
        {n.link && (
          <Tooltip title={L('Open')}>
            <IconButton size="small" aria-label={`${L('Open')} ${D(n.title)}`} onClick={() => onOpen(n)} sx={{ borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}><OpenInNewIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      </Stack>
    </Box>
  );
}

export default function Notifications() {
  const navigate = useNavigate();
  const theme = useTheme();
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback);
  const D = (text) => fleetDriverDynamicText(lang, text);
  const [items, setItems] = useState(null);
  const [cat, setCat] = useState(null);
  const [readFilter, setReadFilter] = useState('ALL');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(() => api.get('/notifications', { params: { limit: 100 } })
    .then(({ data }) => setItems(data.data || []))
    .catch(() => setItems((p) => p || [])), []);
  useEffect(() => { load(); }, [load]);

  const notifyInboxChanged = () => {
    try { window.dispatchEvent(new Event('fleetops:notifications-changed')); } catch { /* ignore */ }
  };

  const markRead = async (id) => {
    setItems((p) => p.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    await api.patch(`/notifications/${id}`, { isRead: true }).catch(() => {});
    notifyInboxChanged();
  };

  const list = items || [];
  const markAll = async () => {
    const unread = list.filter((n) => !n.isRead);
    if (!unread.length) return;
    setBusy(true);
    setItems((p) => p.map((n) => ({ ...n, isRead: true })));
    await Promise.all(unread.map((n) => api.patch(`/notifications/${n.id}`, { isRead: true }).catch(() => {})));
    setBusy(false);
    notifyInboxChanged();
    toast.success(L('All caught up'));
  };

  const clearNotifications = async (mode = 'all') => {
    setBusy(true);
    try {
      const { data } = await api.post('/notifications/clear', { mode });
      setItems(data.data || []);
      notifyInboxChanged();
      toast.success(L('Notifications cleared'));
      setConfirmClear(false);
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not clear notifications'));
    } finally {
      setBusy(false);
    }
  };

  const acknowledge = async (n) => {
    try {
      const { data } = await api.post(`/notifications/${n.id}/acknowledge`);
      setItems((p) => p.map((x) => (x.id === n.id ? { ...x, ...(data?.data || {}), isRead: true } : x)));
      toast.success(L('Critical alert acknowledged'));
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not acknowledge notification'));
    }
  };

  const [detail, setDetail] = useState(null);
  // Show the notification in full first; "Open" goes to its page.
  const open = (n) => { if (!n.isRead) markRead(n.id); setDetail(n); };

  const withCat = useMemo(() => list.map((n) => ({ ...n, _cat: categorizeNotification(n) })), [list]);
  const counts = { CRITICAL: 0, APPROVAL: 0, INFORMATION: 0, SUCCESS: 0 };
  for (const n of withCat) counts[n._cat] += 1;
  const unreadCount = withCat.filter((n) => !n.isRead).length;
  const readCount = withCat.length - unreadCount;
  const q = search.trim().toLowerCase();
  const shown = withCat
    .filter((n) => !cat || n._cat === cat)
    .filter((n) => readFilter === 'ALL' || !n.isRead)
    .filter((n) => !q || `${n.title || ''} ${n.message || ''}`.toLowerCase().includes(q));
  const groups = GROUP_ORDER.map((g) => ({ g, rows: shown.filter((n) => dayGroup(n.lastOccurredAt || n.createdAt) === g) })).filter((x) => x.rows.length);
  const locale = lang === 'sw' ? 'sw-TZ' : undefined;
  const quiet = unreadCount === 0;
  const lede = items === null ? L('Loading…') : quiet ? L("You're all caught up.") : `${unreadCount} ${L('unread')} · ${withCat.length} ${L('in all')}`;

  return (
    <Box>
      <Deck label={L('Notifications')}>
        <PageTitle icon={NotificationsIcon} title={L('Notifications')} lede={lede}>
          <SoftPill label={quiet ? L('All clear') : L('Needs a look')} color={quiet ? theme.palette.success.main : theme.palette.warning.main} />
          <Tooltip title={L('Refresh notifications')}>
            <IconButton aria-label={L('Refresh notifications')} onClick={load} sx={{ borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
          {readCount > 0 && (
            <Button variant="outlined" color="inherit" startIcon={<DeleteSweepIcon />} disabled={busy} onClick={() => clearNotifications('read')}
              sx={{ borderRadius: '12px', fontWeight: 750, textTransform: 'none', height: 40, borderColor: 'divider', bgcolor: 'background.paper' }}>
              {L('Clear read')}
            </Button>
          )}
          {withCat.length > 0 && (
            <Button color="error" startIcon={<DeleteSweepIcon />} disabled={busy} onClick={() => setConfirmClear(true)} sx={{ borderRadius: '12px', fontWeight: 750, textTransform: 'none', height: 40 }}>
              {L('Clear all')}
            </Button>
          )}
          {unreadCount > 0 && (
            <Button variant="contained" disableElevation startIcon={<DoneAllIcon />} disabled={busy} onClick={markAll} sx={{ borderRadius: '12px', fontWeight: 800, textTransform: 'none', height: 40 }}>
              {L('Mark all read')}
            </Button>
          )}
        </PageTitle>

        {/* Each kind of alert: how many, and a click to see only those. */}
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, minmax(0,1fr))' }, mb: 1.75 }}>
          <FigureTile icon={MarkEmailUnreadIcon} color={theme.palette.primary.main} value={items === null ? null : unreadCount} label={L('Unread')}
            active={readFilter === 'UNREAD' && !cat} onClick={() => { setCat(null); setReadFilter((v) => (v === 'UNREAD' && !cat ? 'ALL' : 'UNREAD')); }} />
          {Object.entries(NOTIFICATION_CATEGORIES).map(([key, meta]) => (
            <FigureTile key={key} icon={meta.icon} color={theme.palette[meta.color].main} value={items === null ? null : counts[key]} label={L(meta.label)}
              active={cat === key} onClick={() => setCat((v) => (v === key ? null : key))} />
          ))}
        </Box>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
          <TextField
            fullWidth size="small" placeholder={L('Search notifications…')} value={search}
            onChange={(e) => setSearch(e.target.value)}
            inputProps={{ 'aria-label': L('Search notifications…') }}
            InputProps={{
              sx: { borderRadius: '12px', bgcolor: 'background.paper', height: 42 },
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" color="action" /></InputAdornment>,
              endAdornment: search && (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={L('Clear search')} onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ),
            }}
          />
          <Segmented value={readFilter} onChange={setReadFilter} options={[
            { value: 'ALL', label: L('All'), count: withCat.length },
            { value: 'UNREAD', label: L('Unread'), count: unreadCount },
          ]} />
        </Stack>

        {cat && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{L('Showing')} <b>{L(NOTIFICATION_CATEGORIES[cat].label)}</b> {L('only')}</Typography>
            <Button size="small" onClick={() => setCat(null)} sx={{ textTransform: 'none', fontWeight: 750 }}>{L('Show all')}</Button>
          </Stack>
        )}

        {items === null ? (
          <Stack spacing={1}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={92} animation="wave" sx={{ borderRadius: '16px' }} />)}</Stack>
        ) : !shown.length ? (
          <Stack alignItems="center" spacing={1} sx={{ py: 7, borderRadius: '20px', border: '1px dashed', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Box sx={{ width: 56, height: 56, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: alpha(theme.palette.success.main, 0.1) }}><DoneAllIcon /></Box>
            <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{q ? L('No notifications match your search.') : L("You're all caught up.")}</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{q ? L('Try a different word.') : L('New alerts will show up here in real time.')}</Typography>
          </Stack>
        ) : (
          <Stack spacing={2}>
            {groups.map(({ g, rows }) => (
              <Box key={g}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.85, px: 0.5 }}>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 850, letterSpacing: '.07em', textTransform: 'uppercase', color: 'text.secondary' }}>{L(g)}</Typography>
                  <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
                  <Typography sx={{ fontSize: 11.5, fontWeight: 750, color: 'text.disabled' }}>{rows.length}</Typography>
                </Stack>
                <Stack spacing={1}>
                  {rows.map((n) => (
                    <NotificationRow key={n.id} n={n} L={L} D={D} locale={locale} onOpen={open} onMarkRead={markRead} onAcknowledge={acknowledge} />
                  ))}
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

        <Dialog open={confirmClear} onClose={() => !busy && setConfirmClear(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
          <DialogTitle sx={{ fontWeight: 900 }}>{L('Clear all notifications?')}</DialogTitle>
          <DialogContent>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
              {L('Every notification here is removed, read or not.')}{unreadCount ? ` ${unreadCount} ${L('of them are still unread.')}` : ''}
            </Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setConfirmClear(false)} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>{L('Cancel')}</Button>
            <Button variant="contained" color="error" disableElevation disabled={busy} onClick={() => clearNotifications('all')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{L('Clear all')}</Button>
          </DialogActions>
        </Dialog>
        <NotificationDetail notification={detail} onClose={() => setDetail(null)} onOpen={(n) => { setDetail(null); navigate(n.link); }} translate={(t) => fleetDriverDynamicText(lang, t)} when={detail ? formatNotificationTime(detail.lastOccurredAt || detail.createdAt, locale) : ''} />
      </Deck>
    </Box>
  );
}
