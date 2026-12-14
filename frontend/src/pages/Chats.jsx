import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, List, ListItemButton, ListItemAvatar, ListItemText, Avatar, Typography, TextField, Button, IconButton, Stack, Divider, DialogContent, InputAdornment, CircularProgress, Tooltip, useMediaQuery,
} from '@mui/material';
import { Dialog, DialogTitle } from '../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import EditSquareIcon from '@mui/icons-material/EditNoteRounded';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import DoneIcon from '@mui/icons-material/DoneRounded';
import ScheduleIcon from '@mui/icons-material/ScheduleRounded';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverText } from '../i18n/fleetDriverCopy.js';
import { pageSx, softCard } from './fleet/_ui.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';

// One-to-one chats for every signed-in user — the web side of the mobile
// Chats tab (same /chat API). Live updates arrive as `fleetops:chat` window
// events, re-dispatched by the Topbar from the notifications SSE stream.

// The window fills the screen below the top bar (64px, 56px on phones) and
// the page padding, so the composer is always visible without scrolling.
const windowHeight = { xs: 'calc(100dvh - 56px - 32px - 118px)', md: 'calc(100dvh - 64px - 48px - 118px)' };
// Messages from one person less than this far apart share one group.
const GROUP_GAP_MS = 5 * 60 * 1000;

const otherPerson = (thread, me) => {
  const others = (thread?.people || []).filter((p) => p.id !== me);
  return others.length === 1 ? others[0] : null;
};
const titleOf = (thread, me) => otherPerson(thread, me)?.name || thread?.subject || 'Chat';
const initials = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length ? (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() : '?';
};
const pretty = (code) => String(code || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// A steady colour per person, so the same name always gets the same avatar.
const AVATAR_HUES = [228, 262, 292, 330, 12, 32, 152, 178, 198];
const avatarSx = (name = '') => {
  const hue = AVATAR_HUES[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_HUES.length];
  return { bgcolor: `hsl(${hue} 70% 92%)`, color: `hsl(${hue} 55% 34%)`, fontWeight: 800 };
};

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export default function Chats() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const locale = lang === 'sw' ? 'sw-TZ' : undefined;
  const { user } = useAuth();
  const me = user?.id;
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const [params, setParams] = useSearchParams();
  const [threads, setThreads] = useState(null);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [opening, setOpening] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [body, setBody] = useState('');
  const [search, setSearch] = useState('');
  const [picker, setPicker] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const activeRef = useRef(null);
  activeRef.current = active;
  // Scroll intent for the next render: 'bottom', or keep the reader's place
  // after older messages are added above.
  const scrollIntent = useRef(null);

  const time = (d) => new Date(d).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const dayLabel = (d) => {
    const date = new Date(d);
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    if (sameDay(date, today)) return L('Today');
    if (sameDay(date, yesterday)) return L('Yesterday');
    return date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };
  const listTime = (d) => {
    if (!d) return '';
    const date = new Date(d);
    return sameDay(date, new Date()) ? time(date) : date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  };

  const loadThreads = useCallback(async () => {
    try { const { data } = await api.get('/chat/threads'); setThreads(data.data || []); } catch { setThreads((t) => t || []); }
  }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);

  const isNearBottom = () => {
    const el = scrollRef.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const intent = scrollIntent.current;
    if (!el || !intent) return;
    if (intent === 'bottom') el.scrollTop = el.scrollHeight;
    else if (intent.keepFrom != null) el.scrollTop = el.scrollHeight - intent.keepFrom;
    scrollIntent.current = null;
  }, [messages]);

  const openThread = useCallback(async (t) => {
    setActive(t);
    setMessages([]);
    setOpening(true);
    setParams((p) => { const n = new URLSearchParams(p); n.set('thread', t.id); return n; }, { replace: true });
    try {
      // Loading the first page marks the chat read on the server.
      const { data } = await api.get(`/chat/threads/${t.id}/messages`);
      setActive(data.data.thread || t);
      scrollIntent.current = 'bottom';
      setMessages(data.data.messages || []);
      setHasMore(!!data.data.hasMore);
      setThreads((prev) => prev?.map((x) => (x.id === t.id ? { ...x, unread: 0 } : x)));
      setTimeout(() => inputRef.current?.focus(), 60);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not open chat')); }
    setOpening(false);
  }, [setParams, toast, lang]);

  const loadOlder = async () => {
    if (!active || !messages.length) return;
    setLoadingOlder(true);
    try {
      const { data } = await api.get(`/chat/threads/${active.id}/messages`, { params: { before: messages[0].createdAt } });
      const el = scrollRef.current;
      scrollIntent.current = { keepFrom: el ? el.scrollHeight - el.scrollTop : null };
      setMessages((prev) => [...(data.data.messages || []), ...prev]);
      setHasMore(!!data.data.hasMore);
    } catch { /* keep what we have */ }
    setLoadingOlder(false);
  };

  // Deep link from a notification: /chat?thread=<id>
  useEffect(() => {
    const requested = params.get('thread');
    if (!requested || !threads || active?.id === requested) return;
    const target = threads.find((t) => t.id === requested);
    if (target) openThread(target);
  }, [threads, params, active?.id, openThread]);

  // Live: new messages and read receipts from any of my chats.
  useEffect(() => {
    const onChat = (e) => {
      const ev = e.detail || {};
      const current = activeRef.current;
      if (ev.type === 'message' && ev.message && current?.id === ev.threadId) {
        if (ev.message.senderId === me || isNearBottom()) scrollIntent.current = 'bottom';
        setMessages((prev) => (prev.some((m) => m.id === ev.message.id) ? prev : [...prev.filter((m) => !ev.clientId || m.clientId !== ev.clientId), ev.message]));
        if (ev.message.senderId !== me) api.post(`/chat/threads/${ev.threadId}/read`).catch(() => {});
      }
      loadThreads();
    };
    window.addEventListener('fleetops:chat', onChat);
    return () => window.removeEventListener('fleetops:chat', onChat);
  }, [me, loadThreads]);

  const send = async () => {
    const text = body.trim();
    if (!text || !active) return;
    const clientId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // Show the bubble straight away; the server's copy replaces it.
    scrollIntent.current = 'bottom';
    setMessages((prev) => [...prev, { id: clientId, clientId, senderId: me, body: text, createdAt: new Date().toISOString(), pending: true }]);
    setBody('');
    try {
      const { data } = await api.post(`/chat/threads/${active.id}/messages`, { body: text, clientId });
      setMessages((prev) => {
        const without = prev.filter((m) => m.clientId !== clientId);
        return without.some((m) => m.id === data.data.id) ? without : [...without, data.data];
      });
      loadThreads();
    } catch (e) {
      setMessages((prev) => prev.filter((m) => m.clientId !== clientId));
      setBody(text);
      toast.error(e.response?.data?.message || L('Could not send'));
    }
  };

  // Drivers: the coordinator running their truck right now (handovers
  // included), the same conversation the mobile app opens.
  const isDriver = user?.role === 'DRIVER';
  const openCoordinator = useCallback(async () => {
    try {
      const { data } = await api.post('/fleet/me/coordinator-thread');
      await loadThreads();
      openThread(data.data);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not start chat')); }
  }, [loadThreads, openThread, toast, lang]);

  // /chat?with=coordinator, from the driver dashboard's "Message coordinator".
  const askedCoordinator = useRef(false);
  useEffect(() => {
    if (params.get('with') !== 'coordinator' || askedCoordinator.current) return;
    askedCoordinator.current = true;
    setParams((p) => { const n = new URLSearchParams(p); n.delete('with'); return n; }, { replace: true });
    openCoordinator();
  }, [params, setParams, openCoordinator]);

  const startChat = async (person) => {
    try {
      const { data } = await api.post('/chat/direct', { userId: person.id });
      setPicker(false);
      await loadThreads();
      openThread(data.data);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not start chat')); }
  };

  const closeThread = () => {
    setActive(null);
    setParams((p) => { const n = new URLSearchParams(p); n.delete('thread'); return n; }, { replace: true });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!threads || !q) return threads || [];
    return threads.filter((t) => [titleOf(t, me), t.subject, t.lastMessage?.body, ...(t.people || []).map((p) => p.name)]
      .filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [threads, search, me]);

  // Day separators and sender groups, computed once per message list.
  const rows = useMemo(() => messages.map((m, i) => {
    const prev = messages[i - 1];
    const at = new Date(m.createdAt);
    const newDay = !prev || !sameDay(new Date(prev.createdAt), at);
    const joinsPrev = !newDay && prev && prev.senderId === m.senderId && at - new Date(prev.createdAt) < GROUP_GAP_MS;
    return { m, newDay, first: !joinsPrev };
  }), [messages]);

  const totalUnread = (threads || []).reduce((s, t) => s + (t.unread || 0), 0);
  const other = otherPerson(active, me);
  const group = (active?.people || []).length > 2;
  const nameOf = (id) => (active?.people || []).find((p) => p.id === id)?.name;
  const showList = !narrow || !active;
  const showThread = !narrow || !!active;
  const mineBg = `linear-gradient(135deg, ${theme.palette.primary.main}, ${theme.palette.primary.dark})`;

  const quiet = threads !== null && totalUnread === 0;

  return (
    <Box sx={{ ...pageSx, '& .MuiOutlinedInput-root': undefined }}>
      <Deck label={L('Chats')}>
      <Hero
        compact
        kicker="Workspace"
        title={L('Chats')}
        lede={L('Start a chat with a colleague.')}
        status={threads !== null && <StatusPill label={quiet ? L('All clear') : `${totalUnread} ${L('unread')}`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        actions={(
          <Button size="small" variant="contained" disableElevation startIcon={<EditSquareIcon />} onClick={() => setPicker(true)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>
            {L('New chat')}
          </Button>
        )}
      />
      <Card sx={{ ...softCard, height: windowHeight, minHeight: 420, display: 'flex', overflow: 'hidden' }}>
        {/* ----------------------------------------------------- list */}
        {showList && (
          <Box sx={{ width: { xs: '100%', md: 340 }, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: { md: '1px solid' }, borderColor: { md: (t) => alpha(t.palette.divider, 0.7) } }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1.5, pb: 1.25 }}>
              <TextField
                fullWidth size="small" placeholder={L('Search chats…')} value={search} onChange={(e) => setSearch(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                sx={{ '& .MuiOutlinedInput-root': { borderRadius: '999px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04), '& fieldset': { border: 'none' } } }}
              />
              <Tooltip title={L('New chat')}>
                <IconButton onClick={() => setPicker(true)} aria-label={L('New chat')}
                  sx={{ width: 40, height: 40, flexShrink: 0, color: 'primary.contrastText', background: mineBg, boxShadow: (t) => `0 8px 18px -10px ${alpha(t.palette.primary.main, 0.9)}`, '&:hover': { background: mineBg, transform: 'translateY(-1px)' }, transition: 'transform .15s ease' }}>
                  <EditSquareIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
            <Box sx={{ flex: 1, overflow: 'auto', px: 1, pb: 1 }}>
              {isDriver && !search.trim() && (
                <ListItemButton onClick={openCoordinator}
                  sx={{ borderRadius: '16px', mb: 0.75, py: 1.1, border: '1px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, 0.05), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.1) } }}>
                  <ListItemAvatar sx={{ minWidth: 56 }}>
                    <Avatar sx={{ width: 44, height: 44, color: 'primary.contrastText', background: mineBg }}><SupportAgentIcon fontSize="small" /></Avatar>
                  </ListItemAvatar>
                  <ListItemText
                    primary={<Typography variant="body2" fontWeight={900}>{L('My coordinator')}</Typography>}
                    secondary={<Typography variant="caption" color="text.secondary">{L('Whoever runs your truck right now')}</Typography>}
                  />
                </ListItemButton>
              )}
              {threads === null ? (
                <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={28} /></Box>
              ) : filtered.length ? (
                <List disablePadding>
                  {filtered.map((t) => {
                    const name = titleOf(t, me);
                    const person = otherPerson(t, me);
                    const last = t.lastMessage;
                    const selected = active?.id === t.id;
                    return (
                      <ListItemButton key={t.id} selected={selected} onClick={() => openThread(t)}
                        sx={{ borderRadius: '16px', mb: 0.5, py: 1.1, transition: 'background-color .15s ease', '&.Mui-selected': { bgcolor: (th) => alpha(th.palette.primary.main, 0.1), '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.14) } } }}>
                        <ListItemAvatar sx={{ minWidth: 56 }}>
                          <Avatar src={person?.avatarUrl || undefined} sx={{ width: 44, height: 44, fontSize: 15, ...avatarSx(name) }}>{initials(name)}</Avatar>
                        </ListItemAvatar>
                        <ListItemText
                          disableTypography
                          primary={(
                            <Stack direction="row" spacing={1} alignItems="baseline">
                              <Typography variant="body2" fontWeight={t.unread ? 900 : 750} noWrap sx={{ flex: 1, minWidth: 0 }}>{name}</Typography>
                              <Typography variant="caption" sx={{ flexShrink: 0, fontWeight: t.unread ? 800 : 500, color: t.unread ? 'primary.main' : 'text.secondary' }}>{listTime(t.lastMessageAt)}</Typography>
                            </Stack>
                          )}
                          secondary={(
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.3 }}>
                              <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0, color: t.unread ? 'text.primary' : 'text.secondary', fontWeight: t.unread ? 700 : 400 }}>
                                {last ? `${last.senderId === me ? `${L('You')}: ` : ''}${last.body}` : (person?.role ? pretty(person.role) : L('No messages yet'))}
                              </Typography>
                              {t.unread > 0 && (
                                <Box sx={{ minWidth: 20, height: 20, px: 0.6, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800, color: 'primary.contrastText', background: mineBg }}>{t.unread > 99 ? '99+' : t.unread}</Box>
                              )}
                            </Stack>
                          )}
                        />
                      </ListItemButton>
                    );
                  })}
                </List>
              ) : (
                <EmptyState icon={ChatIcon} title={search.trim() ? L('No matches') : L('No chats yet')} subtitle={search.trim() ? undefined : L('Start a chat with a colleague.')} />
              )}
            </Box>
          </Box>
        )}

        {/* ----------------------------------------------- conversation */}
        {showThread && (
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', bgcolor: (t) => (t.palette.mode === 'light' ? '#F5F6FA' : alpha(t.palette.common.white, 0.02)) }}>
            {active ? (
              <>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: { xs: 1.25, md: 2.25 }, py: 1.25, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                  {narrow && <IconButton size="small" onClick={closeThread} aria-label={L('Back')}><ArrowBackIcon fontSize="small" /></IconButton>}
                  <Avatar src={other?.avatarUrl || undefined} sx={{ width: 42, height: 42, fontSize: 14, ...avatarSx(titleOf(active, me)) }}>{initials(titleOf(active, me))}</Avatar>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="subtitle1" fontWeight={900} noWrap letterSpacing="-0.01em" lineHeight={1.25}>{titleOf(active, me)}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                      {other ? [pretty(other.role), other.phone].filter(Boolean).join(' · ') : `${(active.people || []).length} ${L('people')}`}
                    </Typography>
                  </Box>
                  {other?.phone && (
                    <Tooltip title={L('Call')}>
                      <IconButton component="a" href={`tel:${other.phone}`} aria-label={L('Call')} sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }}><PhoneIcon fontSize="small" /></IconButton>
                    </Tooltip>
                  )}
                </Stack>

                <Box ref={scrollRef} sx={{ flex: 1, overflow: 'auto', px: { xs: 1.5, md: 3 }, py: 2 }}>
                  <Box sx={{ maxWidth: 780, mx: 'auto' }}>
                    {hasMore && (
                      <Box sx={{ textAlign: 'center', mb: 2 }}>
                        <Button size="small" onClick={loadOlder} disabled={loadingOlder} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999, px: 2, bgcolor: 'background.paper' }}>
                          {loadingOlder ? <CircularProgress size={16} /> : L('Load earlier messages')}
                        </Button>
                      </Box>
                    )}
                    {opening && !messages.length && <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}><CircularProgress size={26} /></Box>}
                    {!opening && !messages.length && (
                      <Box sx={{ textAlign: 'center', py: 8, color: 'text.secondary' }}>
                        <Avatar sx={{ width: 64, height: 64, mx: 'auto', mb: 1.5, fontSize: 22, ...avatarSx(titleOf(active, me)) }}>{initials(titleOf(active, me))}</Avatar>
                        <Typography fontWeight={800} color="text.primary">{L('No messages yet')}</Typography>
                        <Typography variant="body2">{L('Say hello 👋')}</Typography>
                      </Box>
                    )}
                    {rows.map(({ m, newDay, first }) => {
                      const mine = m.senderId === me;
                      // Bubbles in a group stack on their sender's side: that side's
                      // corners are tight except the very top one, and the bottom
                      // corner stays tight as the tail.
                      const r = '18px';
                      const tight = '5px';
                      const radius = mine ? `${r} ${first ? r : tight} ${tight} ${r}` : `${first ? r : tight} ${r} ${r} ${tight}`;
                      return (
                        <Box key={m.id}>
                          {newDay && (
                            <Box sx={{ display: 'flex', justifyContent: 'center', my: 2 }}>
                              <Box sx={{ px: 1.5, py: 0.4, borderRadius: 999, fontSize: 12, fontWeight: 700, color: 'text.secondary', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8) }}>{dayLabel(m.createdAt)}</Box>
                            </Box>
                          )}
                          <Box sx={{
                            display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', mt: first ? 1.25 : 0.4,
                            '@keyframes chatPop': { from: { opacity: 0, transform: 'translateY(6px) scale(.97)' }, to: { opacity: 1, transform: 'none' } },
                            animation: 'chatPop .22s ease-out both',
                          }}>
                            <Box sx={{
                              maxWidth: { xs: '82%', md: '68%' }, px: 1.6, pt: 0.9, pb: 0.6, borderRadius: radius,
                              background: mine ? mineBg : undefined,
                              bgcolor: mine ? undefined : 'background.paper',
                              color: mine ? 'primary.contrastText' : 'text.primary',
                              boxShadow: mine ? (t) => `0 6px 16px -10px ${alpha(t.palette.primary.main, 0.9)}` : (t) => `0 1px 2px ${alpha(t.palette.common.black, 0.06)}`,
                              border: mine ? 'none' : '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.55),
                              opacity: m.pending ? 0.7 : 1,
                            }}>
                              {group && !mine && first && <Typography variant="caption" fontWeight={800} sx={{ display: 'block', mb: 0.25, color: avatarSx(nameOf(m.senderId) || '').color }}>{nameOf(m.senderId) || ''}</Typography>}
                              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.45, fontSize: 14.5 }}>{m.body}</Typography>
                              <Stack direction="row" spacing={0.4} alignItems="center" justifyContent="flex-end" sx={{ mt: 0.2, opacity: mine ? 0.8 : 0.6 }}>
                                <Typography variant="caption" sx={{ fontSize: 11, lineHeight: 1 }}>{m.pending ? L('Sending…') : time(m.createdAt)}</Typography>
                                {mine && (m.pending ? <ScheduleIcon sx={{ fontSize: 13 }} /> : <DoneIcon sx={{ fontSize: 14 }} />)}
                              </Stack>
                            </Box>
                          </Box>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>

                <Box sx={{ px: { xs: 1.25, md: 2.25 }, py: 1.25, bgcolor: 'background.paper', borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                  <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ maxWidth: 820, mx: 'auto' }}>
                    <TextField
                      inputRef={inputRef}
                      fullWidth multiline maxRows={5} placeholder={L('Type a message…')} value={body}
                      onChange={(e) => setBody(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                      sx={{ '& .MuiOutlinedInput-root': { borderRadius: '22px', py: 1.1, px: 2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), '& fieldset': { borderColor: 'transparent' }, '&.Mui-focused fieldset': { borderColor: (t) => alpha(t.palette.primary.main, 0.5) } } }}
                    />
                    <IconButton onClick={send} disabled={!body.trim()} aria-label={L('Send')}
                      sx={{
                        width: 46, height: 46, flexShrink: 0, color: 'primary.contrastText', background: mineBg,
                        boxShadow: (t) => `0 8px 18px -10px ${alpha(t.palette.primary.main, 0.95)}`,
                        transition: 'transform .15s ease, opacity .15s ease',
                        '&:hover': { background: mineBg, transform: 'scale(1.05)' },
                        '&.Mui-disabled': { background: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.disabled', boxShadow: 'none' },
                      }}>
                      <SendRoundedIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                  <Typography variant="caption" color="text.disabled" sx={{ display: { xs: 'none', md: 'block' }, textAlign: 'center', mt: 0.5, fontSize: 11 }}>
                    {L('Enter to send · Shift+Enter for a new line')}
                  </Typography>
                </Box>
              </>
            ) : (
              <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', p: 3 }}>
                <Box sx={{ textAlign: 'center', maxWidth: 320 }}>
                  <Box sx={{ width: 76, height: 76, mx: 'auto', mb: 2, borderRadius: '24px', display: 'grid', placeItems: 'center', color: 'primary.contrastText', background: mineBg, boxShadow: (t) => `0 16px 30px -16px ${alpha(t.palette.primary.main, 0.9)}` }}>
                    <ChatIcon sx={{ fontSize: 34 }} />
                  </Box>
                  <Typography variant="h6" fontWeight={900}>{L('Select a chat')}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>{L('Choose a conversation on the left.')}</Typography>
                  <Button variant="contained" disableElevation startIcon={<EditSquareIcon />} onClick={() => setPicker(true)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800, px: 2.5 }}>{L('New chat')}</Button>
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Card>
      </Deck>

      <PeoplePicker open={picker} onClose={() => setPicker(false)} onPick={startChat} L={L} isDriver={user?.role === 'DRIVER'} />
    </Box>
  );
}

function PeoplePicker({ open, onClose, onPick, L, isDriver }) {
  const [q, setQ] = useState('');
  const [people, setPeople] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/chat/people', { params: { q: q.trim() || undefined } });
        if (!cancelled) setPeople(data.data || []);
      } catch { if (!cancelled) setPeople([]); }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, q]);

  useEffect(() => { if (!open) { setQ(''); setPeople(null); } }, [open]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '24px', backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900, pb: 1 }}>{L('New chat')}</DialogTitle>
      <DialogContent sx={{ px: 2 }}>
        {isDriver && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>{L('You can chat with your assigned Transport Coordinator and your company Transport/Operations Managers.')}</Typography>}
        <TextField
          autoFocus fullWidth size="small" placeholder={L('Search by name or job title')} value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ mb: 1, '& .MuiOutlinedInput-root': { borderRadius: '999px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04), '& fieldset': { border: 'none' } } }}
        />
        <Divider sx={{ mb: 0.5, opacity: 0 }} />
        <Box sx={{ height: 380, overflow: 'auto' }}>
          {people === null ? (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={26} /></Box>
          ) : people.length ? (
            <List dense disablePadding>
              {people.map((p) => (
                <ListItemButton key={p.id} onClick={() => onPick(p)} sx={{ borderRadius: '14px', py: 1 }}>
                  <ListItemAvatar sx={{ minWidth: 54 }}>
                    <Avatar src={p.avatarUrl || undefined} sx={{ width: 40, height: 40, fontSize: 14, ...avatarSx(p.name) }}>{initials(p.name)}</Avatar>
                  </ListItemAvatar>
                  <ListItemText
                    primary={<Typography variant="body2" fontWeight={750} noWrap>{p.name}</Typography>}
                    secondary={<Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[p.jobTitle || pretty(p.role), p.companyName].filter(Boolean).join(' · ')}</Typography>}
                  />
                </ListItemButton>
              ))}
            </List>
          ) : <EmptyState title={L('No one found')} />}
        </Box>
      </DialogContent>
    </Dialog>
  );
}
