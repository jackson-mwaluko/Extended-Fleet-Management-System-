import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Grid, Card, CardContent, List, ListItemButton, ListItemAvatar, ListItemText, Avatar, Badge, Typography, TextField,
  Button, IconButton, Stack, Divider, Dialog, DialogTitle, DialogContent, InputAdornment, CircularProgress, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import SendIcon from '@mui/icons-material/Send';
import AddIcon from '@mui/icons-material/Add';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverText } from '../i18n/fleetDriverCopy.js';
import { pageSx, PageHero, softCard } from './fleet/_ui.jsx';

// One-to-one chats for every signed-in user — the web side of the mobile
// Chats tab (same /chat API). Live updates arrive as `fleetops:chat` window
// events, re-dispatched by the Topbar from the notifications SSE stream.

const paneHeight = { xs: 'calc(100vh - 210px)', md: 600 };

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
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [body, setBody] = useState('');
  const [search, setSearch] = useState('');
  const [picker, setPicker] = useState(false);
  const endRef = useRef(null);
  const activeRef = useRef(null);
  activeRef.current = active;

  const loadThreads = useCallback(async () => {
    try { const { data } = await api.get('/chat/threads'); setThreads(data.data || []); } catch { setThreads((t) => t || []); }
  }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);

  const scrollToEnd = () => setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 50);

  const openThread = useCallback(async (t) => {
    setActive(t);
    setMessages([]);
    setParams((p) => { const n = new URLSearchParams(p); n.set('thread', t.id); return n; }, { replace: true });
    try {
      // Loading the first page marks the chat read on the server.
      const { data } = await api.get(`/chat/threads/${t.id}/messages`);
      setActive(data.data.thread || t);
      setMessages(data.data.messages || []);
      setHasMore(!!data.data.hasMore);
      setThreads((prev) => prev?.map((x) => (x.id === t.id ? { ...x, unread: 0 } : x)));
      scrollToEnd();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not open chat')); }
  }, [setParams, toast, lang]);

  const loadOlder = async () => {
    if (!active || !messages.length) return;
    setLoadingOlder(true);
    try {
      const { data } = await api.get(`/chat/threads/${active.id}/messages`, { params: { before: messages[0].createdAt } });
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
      if (ev.type === 'message' && ev.message) {
        if (current?.id === ev.threadId) {
          setMessages((prev) => (prev.some((m) => m.id === ev.message.id) ? prev : [...prev.filter((m) => !ev.clientId || m.clientId !== ev.clientId), ev.message]));
          if (ev.message.senderId !== me) api.post(`/chat/threads/${ev.threadId}/read`).catch(() => {});
          scrollToEnd();
        }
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
    setMessages((prev) => [...prev, { id: clientId, clientId, senderId: me, body: text, createdAt: new Date().toISOString(), pending: true }]);
    setBody('');
    scrollToEnd();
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

  const other = otherPerson(active, me);
  const group = (active?.people || []).length > 2;
  const nameOf = (id) => (active?.people || []).find((p) => p.id === id)?.name;
  const showList = !narrow || !active;
  const showThread = !narrow || !!active;

  return (
    <Box sx={pageSx}>
      <PageHero
        title={L('Chats')}
        icon={ChatIcon}
        action={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setPicker(true)} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none' }}>{L('New chat')}</Button>}
      />
      <Grid container spacing={2}>
        {showList && (
          <Grid item xs={12} md={4}>
            <Card sx={{ ...softCard, height: paneHeight, display: 'flex', flexDirection: 'column' }}>
              <CardContent sx={{ py: 1.5, pb: 1.25, flexShrink: 0 }}>
                <TextField
                  fullWidth size="small" placeholder={L('Search chats…')} value={search} onChange={(e) => setSearch(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                />
              </CardContent>
              <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
              <Box sx={{ flex: 1, overflow: 'auto' }}>
                {isDriver && !search.trim() && (
                  <Box sx={{ p: 1, pb: 0 }}>
                    <ListItemButton onClick={openCoordinator}
                      sx={{ borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.25), bgcolor: (t) => alpha(t.palette.primary.main, 0.06), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.1) } }}>
                      <ListItemAvatar sx={{ minWidth: 52 }}>
                        <Avatar sx={{ bgcolor: 'primary.main', color: 'primary.contrastText' }}><SupportAgentIcon fontSize="small" /></Avatar>
                      </ListItemAvatar>
                      <ListItemText
                        primary={<Typography variant="body2" fontWeight={900}>{L('My coordinator')}</Typography>}
                        secondary={<Typography variant="caption" color="text.secondary">{L('Whoever runs your truck right now')}</Typography>}
                      />
                    </ListItemButton>
                  </Box>
                )}
                {threads === null ? (
                  <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={28} /></Box>
                ) : filtered.length ? (
                  <List dense sx={{ p: 1 }}>
                    {filtered.map((t) => {
                      const name = titleOf(t, me);
                      const person = otherPerson(t, me);
                      const last = t.lastMessage;
                      return (
                        <ListItemButton key={t.id} selected={active?.id === t.id} onClick={() => openThread(t)}
                          sx={{ borderRadius: 3, mb: 0.5, '&.Mui-selected': { bgcolor: (th) => alpha(th.palette.primary.main, 0.1), '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.14) } } }}>
                          <ListItemAvatar sx={{ minWidth: 52 }}>
                            <Avatar src={person?.avatarUrl || undefined} sx={{ bgcolor: (th) => alpha(th.palette.primary.main, 0.14), color: 'primary.main', fontWeight: 800, fontSize: 15 }}>{initials(name)}</Avatar>
                          </ListItemAvatar>
                          <ListItemText
                            disableTypography
                            primary={(
                              <Stack direction="row" spacing={1} alignItems="baseline" justifyContent="space-between">
                                <Typography variant="body2" fontWeight={t.unread ? 900 : 700} noWrap sx={{ flex: 1, minWidth: 0 }}>{name}</Typography>
                                <Typography variant="caption" color={t.unread ? 'primary.main' : 'text.secondary'} sx={{ flexShrink: 0 }}>
                                  {t.lastMessageAt ? new Date(t.lastMessageAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : ''}
                                </Typography>
                              </Stack>
                            )}
                            secondary={(
                              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                                <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1, minWidth: 0, fontWeight: t.unread ? 700 : 400 }}>
                                  {last ? `${last.senderId === me ? `${L('You')}: ` : ''}${last.body}` : (person?.role ? pretty(person.role) : L('No messages yet'))}
                                </Typography>
                                {t.unread > 0 && <Badge color="primary" badgeContent={t.unread} max={99} sx={{ mr: 1.25, '& .MuiBadge-badge': { position: 'static', transform: 'none' } }} />}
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
            </Card>
          </Grid>
        )}
        {showThread && (
          <Grid item xs={12} md={8}>
            <Card sx={{ ...softCard, height: paneHeight, display: 'flex', flexDirection: 'column' }}>
              {active ? (
                <>
                  <CardContent sx={{ py: 1.5 }}>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      {narrow && <IconButton size="small" onClick={closeThread} aria-label={L('Back')}><ArrowBackIcon fontSize="small" /></IconButton>}
                      <Avatar src={other?.avatarUrl || undefined} sx={{ width: 38, height: 38, bgcolor: (t) => alpha(t.palette.primary.main, 0.14), color: 'primary.main', fontWeight: 800, fontSize: 14 }}>{initials(titleOf(active, me))}</Avatar>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="subtitle1" fontWeight={900} noWrap letterSpacing="-0.01em">{titleOf(active, me)}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                          {other ? [pretty(other.role), other.phone].filter(Boolean).join(' · ') : `${(active.people || []).length} ${L('people')}`}
                        </Typography>
                      </Box>
                      {other?.phone && <IconButton component="a" href={`tel:${other.phone}`} aria-label={L('Call')}><PhoneIcon fontSize="small" /></IconButton>}
                    </Stack>
                  </CardContent>
                  <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
                  <Box sx={{ flex: 1, overflow: 'auto', p: 2, bgcolor: (t) => alpha(t.palette.text.primary, 0.015) }}>
                    {hasMore && (
                      <Box sx={{ textAlign: 'center', mb: 1.5 }}>
                        <Button size="small" onClick={loadOlder} disabled={loadingOlder} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>{L('Load earlier messages')}</Button>
                      </Box>
                    )}
                    {!messages.length && <EmptyState icon={ChatIcon} title={L('No messages yet')} subtitle={L('Say hello 👋')} />}
                    {messages.map((m) => {
                      const mine = m.senderId === me;
                      return (
                        <Box key={m.id} sx={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', mb: 1 }}>
                          <Box sx={{
                            maxWidth: '75%', px: 1.6, py: 1.1, borderRadius: 3,
                            borderBottomRightRadius: mine ? 0.5 : 3, borderBottomLeftRadius: mine ? 3 : 0.5,
                            bgcolor: mine ? 'primary.main' : 'background.paper', color: mine ? 'primary.contrastText' : 'text.primary',
                            border: mine ? 'none' : '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
                            boxShadow: (t) => `0 4px 14px -8px ${alpha(t.palette.common.black, 0.3)}`,
                            opacity: m.pending ? 0.65 : 1,
                          }}>
                            {group && !mine && <Typography variant="caption" fontWeight={800} color="primary.main" sx={{ display: 'block' }}>{nameOf(m.senderId) || ''}</Typography>}
                            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</Typography>
                            <Typography variant="caption" sx={{ opacity: 0.7, display: 'block', mt: 0.25, textAlign: 'right' }}>
                              {m.pending ? L('Sending…') : new Date(m.createdAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                            </Typography>
                          </Box>
                        </Box>
                      );
                    })}
                    <div ref={endRef} />
                  </Box>
                  <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
                  <Stack direction="row" spacing={1} sx={{ p: 1.5 }} alignItems="flex-end">
                    <TextField
                      fullWidth size="small" multiline maxRows={4} placeholder={L('Type a message…')} value={body}
                      onChange={(e) => setBody(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                      sx={{ '& .MuiOutlinedInput-root': { borderRadius: 3 } }}
                    />
                    <Button variant="contained" disableElevation onClick={send} disabled={!body.trim()} aria-label={L('Send')} sx={{ borderRadius: 3, minWidth: 48, px: 1.5, height: 40 }}><SendIcon fontSize="small" /></Button>
                  </Stack>
                </>
              ) : <EmptyState icon={ChatIcon} title={L('Select a chat')} subtitle={L('Choose a conversation on the left.')} />}
            </Card>
          </Grid>
        )}
      </Grid>

      <PeoplePicker open={picker} onClose={() => setPicker(false)} onPick={startChat} L={L} />
    </Box>
  );
}

function PeoplePicker({ open, onClose, onPick, L }) {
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
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900, pb: 1 }}>{L('New chat')}</DialogTitle>
      <DialogContent sx={{ px: 2 }}>
        <TextField
          autoFocus fullWidth size="small" placeholder={L('Search by name or job title')} value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ mb: 1 }}
        />
        <Box sx={{ height: 360, overflow: 'auto' }}>
          {people === null ? (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress size={26} /></Box>
          ) : people.length ? (
            <List dense>
              {people.map((p) => (
                <ListItemButton key={p.id} onClick={() => onPick(p)} sx={{ borderRadius: 2.5 }}>
                  <ListItemAvatar sx={{ minWidth: 50 }}>
                    <Avatar src={p.avatarUrl || undefined} sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.14), color: 'primary.main', fontWeight: 800, fontSize: 14 }}>{initials(p.name)}</Avatar>
                  </ListItemAvatar>
                  <ListItemText
                    primary={<Typography variant="body2" fontWeight={700} noWrap>{p.name}</Typography>}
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
