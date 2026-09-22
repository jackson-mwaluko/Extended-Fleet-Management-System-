import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, List, ListItem, ListItemText, ListItemAvatar, Avatar,
  Typography, Chip, Button, Stack, Tabs, Tab, CardContent, IconButton, Tooltip, TextField, InputAdornment,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import ClearIcon from '@mui/icons-material/ClearOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweepOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverDynamicText, fleetDriverText } from '../i18n/fleetDriverCopy.js';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_ICONS,
  categorizeNotification,
  formatNotificationTime,
} from '../utils/notificationUi.js';

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

function chipSx(color, filled = false) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, filled ? 0.22 : 0.15), color: `${color}.main` };
}

export default function Notifications() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback);
  const D = (text) => fleetDriverDynamicText(lang, text);
  const [items, setItems] = useState([]);
  const [tab, setTab] = useState('ALL');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(() => api.get('/notifications', { params: { limit: 100 } }).then(({ data }) => setItems(data.data)), []);
  useEffect(() => { load(); }, [load]);

  const markRead = async (id) => {
    setItems((p) => p.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    await api.patch(`/notifications/${id}`, { isRead: true }).catch(() => {});
  };

  const notifyInboxChanged = () => {
    try { window.dispatchEvent(new Event('fleetops:notifications-changed')); } catch { /* ignore */ }
  };

  const markAll = async () => {
    const unread = items.filter((n) => !n.isRead);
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
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not clear notifications'));
    } finally {
      setBusy(false);
    }
  };

  const acknowledge = async (n) => {
    try {
      const { data } = await api.post(`/notifications/${n.id}/acknowledge`);
      setItems((p) => p.map((x) => x.id === n.id ? { ...x, ...(data?.data || {}), isRead: true } : x));
      toast.success(L('Critical alert acknowledged'));
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not acknowledge notification'));
    }
  };

  const open = (n) => { if (!n.isRead) markRead(n.id); if (n.link) navigate(n.link); };

  const withCat = items.map((n) => ({ ...n, _cat: categorizeNotification(n) }));
  const counts = { CRITICAL: 0, APPROVAL: 0, INFORMATION: 0, SUCCESS: 0 };
  for (const n of withCat) counts[n._cat] += 1;
  const unreadCount = withCat.filter((n) => !n.isRead).length;
  const byTab = tab === 'UNREAD' ? withCat.filter((n) => !n.isRead) : tab === 'ALL' ? withCat : withCat.filter((n) => n._cat === tab);
  const q = search.trim().toLowerCase();
  const shown = q ? byTab.filter((n) => `${n.title || ''} ${n.message || ''}`.toLowerCase().includes(q)) : byTab;
  const locale = lang === 'sw' ? 'sw-TZ' : undefined;
  const miniChip = { height: 20, fontSize: 10, borderRadius: 1.25, fontWeight: 700 };

  const tabLabel = (label, count, color) => (
    <Stack direction="row" spacing={0.75} alignItems="center">
      {color && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: `${color}.main` }} />}
      <span>{L(label)}</span>
      <Chip size="small" label={count} sx={{ height: 18, minWidth: 22, fontSize: 10, fontWeight: 800 }} />
    </Stack>
  );

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 4, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <CardContent sx={{ px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2) }}>
                <NotificationsIcon />
              </Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1}>{L('Notifications')}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25 }}>
                  {unreadCount ? `${unreadCount} ${L('unread')}` : L("You're all caught up.")}
                </Typography>
              </Box>
            </Stack>
            {unreadCount > 0 && (
              <Button variant="contained" disableElevation startIcon={<DoneAllIcon />} disabled={busy} onClick={markAll}
                sx={{ borderRadius: 2.5, fontWeight: 800, bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9) } }}>
                {L('Mark all read')}
              </Button>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Card sx={{ ...softCard, mb: 2, overflow: 'hidden' }}>
        <Box sx={{ px: { xs: 1, md: 1.5 }, pt: 1.25 }}>
          <TextField
            fullWidth size="small" placeholder={L('Search notifications…')} value={search}
            onChange={(e) => setSearch(e.target.value)}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" color="action" /></InputAdornment>,
              endAdornment: search && (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ),
            }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2.5 } }}
          />
        </Box>
        <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" spacing={1} sx={{ px: { xs: 1, md: 1.5 }, py: { xs: 1, md: 0 } }}>
          <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto"
            sx={{ minHeight: 48, flex: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 48, py: 1 } }}>
            <Tab value="ALL" label={tabLabel('All', items.length)} />
            <Tab value="UNREAD" label={tabLabel('Unread', unreadCount, 'primary')} />
            <Tab value="CRITICAL" label={tabLabel('Critical', counts.CRITICAL, 'error')} />
            <Tab value="APPROVAL" label={tabLabel('Approval', counts.APPROVAL, 'warning')} />
            <Tab value="INFORMATION" label={tabLabel('Information', counts.INFORMATION, 'info')} />
            <Tab value="SUCCESS" label={tabLabel('Success', counts.SUCCESS, 'success')} />
          </Tabs>
          {items.length > 0 && (
            <Stack direction="row" spacing={1} sx={{ px: { xs: 1, md: 0 }, pb: { xs: 0.5, md: 0 }, flexShrink: 0 }}>
              <Button size="small" variant="outlined" color="inherit" startIcon={<DeleteSweepIcon />} disabled={busy} onClick={() => clearNotifications('read')} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>
                {L('Clear read')}
              </Button>
              <Button size="small" variant="contained" color="error" startIcon={<DeleteSweepIcon />} disabled={busy} onClick={() => clearNotifications('all')} sx={{ borderRadius: 2, fontWeight: 800, textTransform: 'none' }}>
                {L('Clear all')}
              </Button>
            </Stack>
          )}
        </Stack>
      </Card>

      <Card sx={{ ...softCard, overflow: 'hidden' }}>
        {shown.length === 0 ? (
          <CardContent><EmptyState icon={NotificationsIcon} title={q ? L('No notifications match your search.') : L("You're all caught up.")} subtitle={q ? L('Try a different word.') : L('New alerts will show up here in real time.')} /></CardContent>
        ) : (
          <List disablePadding>
            {shown.map((n, i) => {
              const cat = NOTIFICATION_CATEGORIES[n._cat];
              const Icon = NOTIFICATION_ICONS[n.type] || cat.icon;
              return (
                <ListItem
                  key={n.id}
                  divider={i < shown.length - 1}
                  onClick={() => open(n)}
                  sx={{
                    cursor: 'pointer', alignItems: 'flex-start', py: 1.5, px: 2,
                    bgcolor: (t) => (n.isRead ? 'transparent' : alpha(t.palette[cat.color].main, 0.05)),
                    borderLeft: '4px solid',
                    borderLeftColor: (t) => t.palette[cat.color].main,
                    transition: 'background .15s ease',
                    '&:hover': { bgcolor: (t) => alpha(t.palette[cat.color].main, 0.08) },
                  }}
                  secondaryAction={
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.5 }}>
                      {n.link && (
                        <Tooltip title={L('Open')}>
                          <IconButton size="small" onClick={(e) => { e.stopPropagation(); open(n); }}><OpenInNewIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      )}
                      {n.requiresAcknowledgement && !n.acknowledgedAt ? (
                        <Button color="error" variant="contained" size="small" onClick={(e) => { e.stopPropagation(); acknowledge(n); }} sx={{ borderRadius: 2, fontWeight: 800, textTransform: 'none' }}>
                          {L('Acknowledge')}
                        </Button>
                      ) : !n.isRead && (
                        <Button size="small" onClick={(e) => { e.stopPropagation(); markRead(n.id); }} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>
                          {L('Mark read')}
                        </Button>
                      )}
                    </Stack>
                  }
                >
                  <ListItemAvatar sx={{ minWidth: 52, mt: 0.25 }}>
                    <Avatar variant="rounded" sx={{
                      width: 40, height: 40, borderRadius: 2,
                      color: n.isRead ? 'text.secondary' : `${cat.color}.main`,
                      bgcolor: (t) => alpha(n.isRead ? t.palette.text.primary : t.palette[cat.color].main, n.isRead ? 0.08 : 0.14),
                    }}>
                      <Icon fontSize="small" />
                    </Avatar>
                  </ListItemAvatar>
                  <ListItemText
                    primary={(
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pr: { xs: 0, sm: 10 } }}>
                        <Typography variant="subtitle2" fontWeight={n.isRead ? 600 : 800}>{D(n.title)}</Typography>
                        {!n.isRead && <Chip size="small" label={L('New')} sx={{ ...miniChip, ...chipSx('primary') }} />}
                        {Number(n.occurrenceCount || 1) > 1 && <Chip size="small" label={`×${n.occurrenceCount}`} sx={{ ...miniChip, ...chipSx('default') }} />}
                      </Stack>
                    )}
                    secondary={(
                      <Box sx={{ mt: 0.35, pr: { xs: 0, sm: 10 } }}>
                        <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {D(n.message)}
                        </Typography>
                        <Typography variant="caption" color="text.disabled" sx={{ mt: 0.5, display: 'block' }}>
                          {formatNotificationTime(n.lastOccurredAt || n.createdAt, locale)}
                          {' · '}{L(cat.label)}
                        </Typography>
                      </Box>
                    )}
                  />
                </ListItem>
              );
            })}
          </List>
        )}
      </Card>
    </Box>
  );
}
