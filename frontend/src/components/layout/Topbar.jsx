import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import NotificationDetail from '../common/NotificationDetail.jsx';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AppBar, Toolbar, IconButton, Box, Badge, Avatar, Menu,
  MenuItem, Tooltip, Divider, Typography, useTheme, ListItemIcon,
  List, ListItemButton, ListItemAvatar, ListItemText, Button, Stack, Chip, Breadcrumbs,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import MenuIcon from '@mui/icons-material/Menu';
import MenuOpenIcon from '@mui/icons-material/MenuOpen';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import { useColorMode } from '../../context/ColorModeContext.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import { CurrencySwitcher } from '../common/CurrencyPreference.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api, baseURL, getAccessToken } from '../../api/client.js';
import { DRAWER_WIDTH } from './Sidebar.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import CompanySwitcher from './CompanySwitcher.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverDynamicText, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { dynamicLabel } from './navConfig.js';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_ICONS,
  categorizeNotification,
  formatNotificationTime,
} from '../../utils/notificationUi.js';

const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin', GCEO: 'Group CEO', GCFO: 'Group CFO', GENERAL_MANAGER: 'General Manager',
  ICT_ADMIN: 'ICT Administrator', ICT_TECHNICIAN: 'ICT Technician', DEPARTMENT_MANAGER: 'Department Manager', WORKSHOP_MANAGER: 'Workshop Manager',
  HR_MANAGER: 'HR Manager', FINANCE_MANAGER: 'Finance Manager', FINANCE_OFFICER: 'Finance Officer', FINANCE_ASSISTANT: 'Finance Assistant', TREASURY: 'Treasury',
  SHEQ_MANAGER: 'SHEQ Manager', SHEQ_OFFICER: 'SHEQ Officer',
  TRANSPORT_MANAGER: 'Transport Manager', OPERATIONS_MANAGER: 'Operations Manager', TRANSPORT_COORDINATOR: 'Transport Coordinator',
  DRIVER: 'Driver', EMPLOYEE: 'Employee',
};
const API_BASE = baseURL;

export default function Topbar({ onMenuClick, onToggleCollapse, collapsed, drawerWidth = DRAWER_WIDTH, allowSidebarCollapse = true, moduleCount = 0 }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const { filteredNav, isStaff } = useNavigationExperience();
  const { mode, toggle } = useColorMode();
  const { user, logout } = useAuth();
  const { lang } = useI18n();
  const { toast } = useToast();
  const [anchor, setAnchor] = useState(null);
  const [notifAnchor, setNotifAnchor] = useState(null);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const esRef = useRef(null);
  const [chatUnread, setChatUnread] = useState(0);
  const locationRef = useRef(location);
  locationRef.current = location;

  // Unread chat messages across all my conversations, for the chat icon.
  const loadChatUnread = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/threads');
      setChatUnread((data.data || []).reduce((sum, t) => sum + (t.unread || 0), 0));
    } catch { /* non-blocking */ }
  }, []);
  useEffect(() => { if (user) loadChatUnread(); }, [user, loadChatUnread]);

  const pageContext = useMemo(() => {
    const candidates = [];
    filteredNav.forEach((entry) => {
      const sections = entry.group ? entry.children : [entry];
      sections.forEach((section) => section.items.forEach((item) => {
        [item, ...(item.inside || [])].forEach((page) => {
          const path = page.path.split('?')[0];
          const matches = page.exact || path === '/' ? location.pathname === path : location.pathname.startsWith(path);
          if (matches) candidates.push({ item: page, path, group: entry.group || section.section, section: section.section });
        });
      }));
    });
    candidates.sort((a, b) => b.path.length - a.path.length);
    const current = candidates[0];
    if (!current) return { group: 'Workspace', title: 'Dashboard' };
    return {
      group: current.group,
      section: current.section,
      title: dynamicLabel(current.item.path, isStaff) || current.item.label,
    };
  }, [filteredNav, isStaff, location.pathname]);

  const initials = user ? `${user.firstName?.[0] ?? ''}${user.lastName?.[0] ?? ''}` : '';

  const loadNotifications = useCallback(async () => {
    try {
      const { data } = await api.get('/notifications', { params: { limit: 10 } });
      setItems(data.data);
      setUnread(data.data.filter((n) => !n.isRead).length);
    } catch { /* non-blocking */ }
  }, []);

  // Initial load + refresh when the full Notifications page clears or updates the inbox.
  useEffect(() => {
    if (!user) return undefined;
    loadNotifications();
    const onChanged = () => { loadNotifications(); };
    window.addEventListener('fleetops:notifications-changed', onChanged);
    return () => window.removeEventListener('fleetops:notifications-changed', onChanged);
  }, [user, loadNotifications]);

  // Live updates via Server-Sent Events. Reconnects with a fresh token on error.
  useEffect(() => {
    if (!user) return undefined;
    let closed = false;
    let retry;

    const connect = () => {
      const token = getAccessToken();
      if (!token) { retry = setTimeout(connect, 2000); return; }
      const es = new EventSource(`${API_BASE}/notifications/stream?token=${encodeURIComponent(token)}`);
      esRef.current = es;
      es.addEventListener('notification', (e) => {
        try {
          const n = JSON.parse(e.data);
          setItems((prev) => [n, ...prev].slice(0, 10));
          setUnread((c) => c + 1);
          // No pop-up for a message in the chat that is already open.
          const here = `${locationRef.current.pathname}${locationRef.current.search}`;
          if (!(n.link && n.link.startsWith('/chat') && here === n.link)) toast.info(fleetDriverDynamicText(lang, n.title));
        } catch { /* ignore */ }
      });
      // Chat activity: the Chats page listens for this window event.
      es.addEventListener('chat', (e) => {
        try {
          window.dispatchEvent(new CustomEvent('fleetops:chat', { detail: JSON.parse(e.data) }));
          loadChatUnread();
        } catch { /* ignore */ }
      });
      es.onerror = () => {
        es.close();
        if (!closed) retry = setTimeout(connect, 5000); // back off then reconnect
      };
    };
    connect();

    return () => { closed = true; clearTimeout(retry); esRef.current?.close(); };
  }, [user, toast, lang, loadChatUnread]);

  const openNotif = (e) => { setNotifAnchor(e.currentTarget); };
  // Clicking a notification shows it in full first; "Open" goes to its page.
  const [detail, setDetail] = useState(null);
  const openItem = async (n) => {
    setNotifAnchor(null);
    if (!n.isRead) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      setUnread((c) => Math.max(0, c - 1));
      api.patch(`/notifications/${n.id}`, { isRead: true }).catch(() => {});
    }
    setDetail(n);
  };
  const markAllRead = async () => {
    const unreadItems = items.filter((n) => !n.isRead);
    if (!unreadItems.length) return;
    setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
    setUnread(0);
    await Promise.all(unreadItems.map((n) => api.patch(`/notifications/${n.id}`, { isRead: true }).catch(() => {})));
  };

  const locale = lang === 'sw' ? 'sw-TZ' : undefined;

  return (
    <AppBar
      position="fixed" color="inherit" elevation={0}
      sx={{
        width: { md: `calc(100% - ${drawerWidth}px)` }, ml: { md: `${drawerWidth}px` },
        borderBottom: `1px solid ${theme.palette.divider}`, bgcolor: 'background.paper',
        backdropFilter: 'saturate(180%) blur(6px)',
        transition: theme.transitions.create(['width', 'margin']),
      }}
    >
      <Toolbar sx={{ gap: 1 }}>
        <IconButton edge="start" onClick={onMenuClick} sx={{ display: { md: 'none' } }}>
          <MenuIcon />
        </IconButton>
        {allowSidebarCollapse && (
          <Tooltip title={`${fleetDriverText(lang, collapsed ? 'Expand sidebar' : 'Collapse sidebar')} · ${moduleCount} ${fleetDriverText(lang, moduleCount === 1 ? 'operational module' : 'operational modules')}`}>
            <IconButton edge="start" onClick={onToggleCollapse} sx={{ display: { xs: 'none', md: 'inline-flex' } }}>
              {collapsed ? <MenuIcon /> : <MenuOpenIcon />}
            </IconButton>
          </Tooltip>
        )}

        <Box sx={{ display: { xs: 'none', lg: 'block' }, minWidth: 0, width: { lg: 170, xl: 220 }, mr: 0.5 }}>
          <Breadcrumbs separator="/" aria-label="Page breadcrumb" sx={{ '& .MuiBreadcrumbs-separator': { mx: 0.5, fontSize: 11, color: 'text.disabled' } }}>
            <Typography noWrap sx={{ maxWidth: 92, fontSize: 10.5, color: 'text.secondary' }}>{fleetDriverText(lang, pageContext.group)}</Typography>
            {pageContext.section && pageContext.section !== pageContext.group && <Typography noWrap sx={{ maxWidth: 92, fontSize: 10.5, color: 'text.secondary' }}>{fleetDriverText(lang, pageContext.section)}</Typography>}
          </Breadcrumbs>
          <Typography noWrap sx={{ fontSize: 13, lineHeight: 1.15, fontWeight: 850 }}>{fleetDriverText(lang, pageContext.title)}</Typography>
        </Box>

        <GlobalSearch />

        <Box sx={{ flexGrow: 1 }} />
        <Box sx={{ display: { xs: 'none', md: 'block' }, mr: 1 }}><CompanySwitcher /></Box>

        <CurrencySwitcher />
        <LanguageSwitcher />
        <Tooltip title={fleetDriverText(lang, mode === 'light' ? 'Dark mode' : 'Light mode')}>
          <IconButton onClick={toggle}>{mode === 'light' ? <DarkModeIcon /> : <LightModeIcon />}</IconButton>
        </Tooltip>

        <Tooltip title={fleetDriverText(lang, 'Chats')}>
          <IconButton onClick={() => navigate('/chat')}>
            <Badge color="primary" badgeContent={chatUnread} max={99}><ChatIcon /></Badge>
          </IconButton>
        </Tooltip>

        <Tooltip title={fleetDriverText(lang, 'Notifications')}>
          <IconButton onClick={openNotif}>
            <Badge color="error" badgeContent={unread} max={9}><NotificationsIcon /></Badge>
          </IconButton>
        </Tooltip>

        <Menu
          anchorEl={notifAnchor} open={!!notifAnchor} onClose={() => setNotifAnchor(null)}
          transformOrigin={{ horizontal: 'right', vertical: 'top' }} anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
          PaperProps={{ sx: { width: 380, maxWidth: 'calc(100vw - 24px)', maxHeight: 480, borderRadius: 3, overflow: 'hidden', mt: 0.75, boxShadow: (t) => `0 24px 48px -20px ${alpha(t.palette.common.black, 0.35)}` } }}
        >
          <Box sx={{ px: 2, py: 1.5, bgcolor: (t) => alpha(t.palette.primary.main, 0.06), borderBottom: 1, borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
              <Box>
                <Typography variant="subtitle1" fontWeight={900}>{fleetDriverText(lang, 'Notifications')}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {unread > 0 ? `${unread} ${fleetDriverText(lang, 'unread')}` : fleetDriverText(lang, "You're all caught up.")}
                </Typography>
              </Box>
              {unread > 0 && <Chip size="small" color="error" label={unread} sx={{ fontWeight: 800, minWidth: 28 }} />}
            </Stack>
            {unread > 0 && items.length > 0 && (
              <Button size="small" startIcon={<DoneAllIcon fontSize="small" />} onClick={markAllRead} sx={{ mt: 1.25, borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>
                {fleetDriverText(lang, 'Mark all read')}
              </Button>
            )}
          </Box>
          {items.length === 0 ? (
            <Box sx={{ px: 2, py: 4, textAlign: 'center' }}>
              <NotificationsIcon sx={{ fontSize: 36, color: 'text.disabled', mb: 1 }} />
              <Typography variant="body2" color="text.secondary">{fleetDriverText(lang, "You're all caught up.")}</Typography>
            </Box>
          ) : (
            <List dense disablePadding sx={{ maxHeight: 300, overflow: 'auto' }}>
              {items.map((n) => {
                const cat = NOTIFICATION_CATEGORIES[categorizeNotification(n)];
                const Icon = NOTIFICATION_ICONS[n.type] || cat.icon;
                return (
                  <ListItemButton
                    key={n.id}
                    onClick={() => openItem(n)}
                    sx={{
                      alignItems: 'flex-start', py: 1.25, px: 1.5,
                      borderLeft: '3px solid',
                      borderLeftColor: (t) => t.palette[cat.color].main,
                      bgcolor: (t) => (n.isRead ? 'transparent' : alpha(t.palette[cat.color].main, 0.06)),
                    }}
                  >
                    <ListItemAvatar sx={{ minWidth: 44, mt: 0.2 }}>
                      <Avatar variant="rounded" sx={{
                        width: 34, height: 34, borderRadius: 1.75,
                        bgcolor: (t) => alpha(t.palette[cat.color].main, n.isRead ? 0.1 : 0.16),
                        color: `${cat.color}.main`,
                      }}>
                        <Icon sx={{ fontSize: 18 }} />
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText
                      primary={(
                        <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography variant="body2" fontWeight={n.isRead ? 500 : 800} sx={{ lineHeight: 1.3 }}>
                            {fleetDriverDynamicText(lang, n.title)}
                          </Typography>
                          {!n.isRead && <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />}
                        </Stack>
                      )}
                      secondary={(
                        <>
                          <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                            {fleetDriverDynamicText(lang, n.message)}
                          </Typography>
                          <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.35 }}>
                            {formatNotificationTime(n.lastOccurredAt || n.createdAt, locale)}
                          </Typography>
                        </>
                      )}
                    />
                    {n.link && <OpenInNewIcon sx={{ fontSize: 16, color: 'text.disabled', mt: 0.5 }} />}
                  </ListItemButton>
                );
              })}
            </List>
          )}
          <Divider />
          <MenuItem onClick={() => { setNotifAnchor(null); navigate('/notifications'); }} sx={{ justifyContent: 'center', py: 1.25, fontWeight: 700 }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography variant="body2" color="primary" fontWeight={700}>{fleetDriverText(lang, 'View all notifications')}</Typography>
              <Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Clear notifications on the full page')}</Typography>
            </Box>
          </MenuItem>
        </Menu>
      <NotificationDetail notification={detail} onClose={() => setDetail(null)} onOpen={(n) => { setDetail(null); navigate(n.link); }} translate={(t) => fleetDriverDynamicText(lang, t)} when={detail ? formatNotificationTime(detail.lastOccurredAt || detail.createdAt, locale) : ''} />

        <Tooltip title={fleetDriverText(lang, 'Account')}>
          <IconButton onClick={(e) => setAnchor(e.currentTarget)} sx={{ ml: 0.5 }}>
            <Avatar src={user?.avatarUrl || undefined} sx={{ width: 34, height: 34, bgcolor: 'primary.main', fontSize: 14, fontWeight: 700 }}>{initials}</Avatar>
          </IconButton>
        </Tooltip>

        <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} transformOrigin={{ horizontal: 'right', vertical: 'top' }} anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}>
          <Box sx={{ px: 2, py: 1.25 }}>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Avatar src={user?.avatarUrl || undefined} sx={{ width: 38, height: 38, bgcolor: 'primary.main', fontSize: 14, fontWeight: 700 }}>{initials}</Avatar>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle2" noWrap>{user?.firstName} {user?.lastName}</Typography>
                <Typography variant="caption" color="text.secondary">{fleetDriverText(lang, user?.roleLabel || ROLE_LABELS[user?.role] || String(user?.role || 'User').replace(/_/g, ' '))}</Typography>
              </Box>
            </Stack>
          </Box>
          <Divider />
          <MenuItem onClick={() => { setAnchor(null); navigate('/profile'); }}>
            <ListItemIcon><PersonOutlineIcon fontSize="small" /></ListItemIcon>
            {fleetDriverText(lang, 'My Profile')}
          </MenuItem>
          <MenuItem onClick={async () => { setAnchor(null); await logout(); navigate('/login'); }}>
            <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
            {fleetDriverText(lang, 'Sign out')}
          </MenuItem>
        </Menu>
      </Toolbar>
    </AppBar>
  );
}
