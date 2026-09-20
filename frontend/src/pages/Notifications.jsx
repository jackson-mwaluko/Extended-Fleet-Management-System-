import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, List, ListItem, ListItemText, ListItemAvatar, Avatar,
  Typography, Chip, Button, Stack, Tabs, Tab, CardContent,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import CardMembershipIcon from '@mui/icons-material/CardMembershipOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverDynamicText, fleetDriverText } from '../i18n/fleetDriverCopy.js';

const ICONS = {
  TICKET: ConfirmationNumberIcon, ASSET: DevicesIcon, MAINTENANCE: BuildIcon,
  SUBSCRIPTION_RENEWAL: CardMembershipIcon, LOW_STOCK: Inventory2Icon, LOW_TONER: Inventory2Icon,
  SLA_BREACH: WarningIcon, SYSTEM: NotificationsIcon, REMINDER: AlarmIcon,
};
const CATEGORIES = {
  CRITICAL:    { label: 'Critical', color: 'error', icon: ErrorIcon },
  APPROVAL:    { label: 'Approval', color: 'warning', icon: FactCheckIcon },
  INFORMATION: { label: 'Information', color: 'info', icon: InfoIcon },
  SUCCESS:     { label: 'Success', color: 'success', icon: CheckCircleIcon },
};
function categorize(n) {
  if (n.severity === 'CRITICAL') return 'CRITICAL';
  if (n.severity === 'ACTION_REQUIRED') return 'APPROVAL';
  const t = `${n.title || ''} ${n.message || ''}`.toLowerCase();
  const type = n.type || '';
  if (type === 'SLA_BREACH' || /\b(fail|failed|expired|critical|breach|overdue|error|down)\b/.test(t)) return 'CRITICAL';
  if (/\b(approved|completed|success|joined|paid|resolved|granted|done)\b/.test(t)) return 'SUCCESS';
  if (/\b(approv|awaiting|pending|review|request|sign-off|authoris|authoriz)\b/.test(t)) return 'APPROVAL';
  if (/\b(expir|renew|warranty|due|reminder|low stock|toner)\b/.test(t)) return 'CRITICAL';
  return 'INFORMATION';
}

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
  const navigate = useNavigate(); const { toast } = useToast(); const { lang } = useI18n();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback); const D = (text) => fleetDriverDynamicText(lang, text);
  const [items, setItems] = useState([]); const [tab, setTab] = useState('ALL');
  const load = useCallback(() => api.get('/notifications', { params: { limit: 100 } }).then(({ data }) => setItems(data.data)), []);
  useEffect(() => { load(); }, [load]);
  const markRead = async (id) => { setItems((p) => p.map((n) => (n.id === id ? { ...n, isRead: true } : n))); await api.patch(`/notifications/${id}`, { isRead: true }).catch(() => {}); };
  const markAll = async () => { const unread = items.filter((n) => !n.isRead); setItems((p) => p.map((n) => ({ ...n, isRead: true }))); await Promise.all(unread.map((n) => api.patch(`/notifications/${n.id}`, { isRead: true }).catch(() => {}))); toast.success(L('All caught up')); };
  const acknowledge = async (n) => { try { const { data } = await api.post(`/notifications/${n.id}/acknowledge`); setItems((p) => p.map((x) => x.id === n.id ? { ...x, ...(data?.data || {}), isRead: true } : x)); toast.success(L('Critical alert acknowledged')); } catch (e) { toast.error(e.response?.data?.message || L('Could not acknowledge notification')); } };
  const open = (n) => { if (!n.isRead) markRead(n.id); if (n.link) navigate(n.link); };
  const withCat = items.map((n) => ({ ...n, _cat: categorize(n) }));
  const counts = { CRITICAL: 0, APPROVAL: 0, INFORMATION: 0, SUCCESS: 0 }; for (const n of withCat) counts[n._cat]++;
  const unreadCount = withCat.filter((n) => !n.isRead).length;
  const shown = tab === 'UNREAD' ? withCat.filter((n) => !n.isRead) : tab === 'ALL' ? withCat : withCat.filter((n) => n._cat === tab);
  const locale = lang === 'sw' ? 'sw-TZ' : undefined;

  const miniChip = { height: 20, fontSize: 10, borderRadius: 1.25, fontWeight: 700 };

  return <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
    {/* Hero */}
    <Card sx={{
      mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
      background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
      boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
    }}>
      <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
      <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.75} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={1.75} alignItems="center">
            <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><NotificationsIcon /></Box>
            <Box>
              <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{L('Notifications')}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 560 }}>{L('Categorised alerts — critical issues, approvals, information and successes.')}</Typography>
            </Box>
          </Stack>
          {unreadCount > 0 && <Button variant="contained" disableElevation startIcon={<DoneAllIcon />} onClick={markAll} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none', whiteSpace: 'nowrap', bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9) } }}>{L('Mark all read')}</Button>}
        </Stack>
      </CardContent>
    </Card>

    <Card sx={{ ...softCard, mb: 2.5, overflow: 'hidden' }}>
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ px: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: 3 } }}>
        <Tab value="ALL" label={`${L('All')} (${items.length})`} /><Tab value="CRITICAL" label={`🔴 ${L('Critical')} (${counts.CRITICAL})`} /><Tab value="APPROVAL" label={`🟡 ${L('Approval')} (${counts.APPROVAL})`} /><Tab value="INFORMATION" label={`🔵 ${L('Information')} (${counts.INFORMATION})`} /><Tab value="SUCCESS" label={`🟢 ${L('Success')} (${counts.SUCCESS})`} /><Tab value="UNREAD" label={`${L('Unread')} (${unreadCount})`} />
      </Tabs>
    </Card>

    <Card sx={{ ...softCard, overflow: 'hidden' }}>{shown.length === 0 ? <CardContent><EmptyState icon={NotificationsIcon} title={L("You're all caught up.")} subtitle={L('New alerts will show up here in real time.')} /></CardContent> : <List disablePadding>
      {shown.map((n, i) => {
        const cat = CATEGORIES[n._cat];
        const Icon = ICONS[n.type] || cat.icon;
        return <ListItem key={n.id} divider={i < shown.length - 1} onClick={() => open(n)}
          sx={{
            cursor: 'pointer', position: 'relative', pl: 2.5, py: 1.4,
            borderLeft: '4px solid', borderLeftColor: (t) => t.palette[cat.color].main,
            '& .MuiDivider-root, &.MuiListItem-divider': { borderColor: (t) => alpha(t.palette.divider, 0.5) },
            bgcolor: (t) => n.isRead ? 'transparent' : alpha(t.palette[cat.color].main, 0.06),
            transition: '.18s ease',
            '&:hover': { bgcolor: (t) => alpha(t.palette[cat.color].main, n.isRead ? 0.05 : 0.1) },
          }}
          secondaryAction={n.requiresAcknowledgement && !n.acknowledgedAt
            ? <Button color="error" variant="contained" disableElevation size="small" onClick={(e) => { e.stopPropagation(); acknowledge(n); }} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 800 }}>{L('Acknowledge')}</Button>
            : (!n.isRead && <Button size="small" onClick={(e) => { e.stopPropagation(); markRead(n.id); }} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>{L('Mark read')}</Button>)}>
          <ListItemAvatar>
            <Avatar variant="rounded" sx={{ borderRadius: 2.5, color: n.isRead ? 'text.disabled' : `${cat.color}.main`, bgcolor: (t) => alpha(n.isRead ? t.palette.text.primary : t.palette[cat.color].main, n.isRead ? 0.08 : 0.16) }}><Icon fontSize="small" /></Avatar>
          </ListItemAvatar>
          <ListItemText
            primary={<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="subtitle2" fontWeight={n.isRead ? 600 : 800}>{D(n.title)}</Typography>
              <Chip size="small" label={L(cat.label)} sx={{ ...miniChip, ...chipSx(cat.color) }} />
              {!n.isRead && <Chip size="small" label={L('New')} sx={{ ...miniChip, ...chipSx('primary') }} />}
              {Number(n.occurrenceCount || 1) > 1 && <Chip size="small" label={`×${n.occurrenceCount} ${L('grouped')}`} sx={{ ...miniChip, ...chipSx('default') }} />}
              {n.requiresAcknowledgement && !n.acknowledgedAt && <Chip size="small" label={L('ACK REQUIRED')} sx={{ ...miniChip, ...chipSx('error', true), fontWeight: 800 }} />}
              {n.acknowledgedAt && <Chip size="small" label={L('Acknowledged')} sx={{ ...miniChip, ...chipSx('success') }} />}
            </Stack>}
            secondary={`${D(n.message)} · ${new Date(n.lastOccurredAt || n.createdAt).toLocaleString(locale)}${Number(n.occurrenceCount || 1) > 1 ? ` · ${L('similar alerts grouped automatically')}` : ''}`}
          />
        </ListItem>;
      })}
    </List>}</Card>
  </Box>;
}