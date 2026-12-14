/*
 * Operations & Safety → Messages: conversations with drivers and the team,
 * one thread per subject — general, a trip, an incident, compliance.
 *
 * Left, the threads, newest first, narrowed by kind or a search. Right, the
 * conversation, grouped by day, with the box to reply under it.
 */
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, ButtonBase, Typography, TextField, Button, Stack, DialogContent, IconButton, InputAdornment, Skeleton, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import AddIcon from '@mui/icons-material/Add';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import TcDriverList from '../../components/fleet/TcDriverList.jsx';

/** Each kind of thread: its colour and icon. */
export const SCOPE_LOOK = {
  GENERAL: ['#4f46e5', ChatBubbleOutlineIcon],
  TRIP: ['#0891b2', RouteIcon],
  INCIDENT: ['#dc2626', ReportProblemIcon],
  COMPLIANCE: ['#d97706', FactCheckIcon],
};
const SCOPES = Object.keys(SCOPE_LOOK);
const paneHeight = { xs: 520, md: 'max(520px, calc(100vh - 250px))' };

/** "Just now", "12 min", "3 h", "Yesterday", "12 Nov". */
export function shortAgo(v, now = Date.now()) {
  if (!v) return '';
  const mins = Math.floor((now - new Date(v).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} h`;
  if (mins < 48 * 60) return 'Yesterday';
  return new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const dayLabel = (v) => {
  const d = new Date(v); const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
};

function ScopeBadge({ scope, size = 36 }) {
  const [hex, Icon] = SCOPE_LOOK[scope] || SCOPE_LOOK.GENERAL;
  return <Box sx={{ width: size, height: size, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color: hex, bgcolor: alpha(hex, 0.12) }}><Icon sx={{ fontSize: size * 0.52 }} /></Box>;
}

function Empty({ icon: Icon, title, text, action }) {
  return (
    <Stack alignItems="center" justifyContent="center" spacing={0.75} sx={{ height: '100%', px: 3, textAlign: 'center', color: 'text.secondary' }}>
      <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#4f46e5', bgcolor: alpha('#4f46e5', 0.1), mb: 0.5 }}><Icon sx={{ fontSize: 30 }} /></Box>
      <Typography sx={{ fontWeight: 850, fontSize: 15, color: 'text.primary' }}>{title}</Typography>
      {text && <Typography sx={{ fontSize: 13, maxWidth: 340 }}>{text}</Typography>}
      {action}
    </Stack>
  );
}

export default function FleetMessages() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const { user } = useAuth();
  const [params] = useSearchParams();
  const { can } = useFleetPermissions();
  const [threads, setThreads] = useState([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('');
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState({ subject: '', scope: 'GENERAL', body: '' });
  const endRef = useRef(null);
  const isTc = user?.role === 'TRANSPORT_COORDINATOR';
  const canStart = can('fleet.message.send') && !isTc;
  // A TC starts from their drivers; everyone else from the threads.
  const [pane, setPane] = useState(isTc ? 'drivers' : 'threads');

  const loadThreads = useCallback(async () => {
    setLoadingThreads(true);
    try { const { data } = await api.get('/fleet/messages/threads'); setThreads(data.data || []); } catch { setThreads([]); }
    finally { setLoadingThreads(false); }
  }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads
      .filter((t) => !scope || t.scope === scope)
      .filter((t) => !q || [t.subject, t.scope, C(t.scope)].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));
  }, [threads, search, scope, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const openThread = async (t) => {
    setActive(t);
    setLoadingMessages(true);
    try { const { data } = await api.get(`/fleet/messages/threads/${t.id}/messages`); setMessages(data.data.messages || []); setTimeout(() => endRef.current?.scrollIntoView?.({ block: 'end' }), 50); }
    catch { setMessages([]); }
    finally { setLoadingMessages(false); }
  };

  useEffect(() => {
    const requested = params.get('thread');
    if (!requested || !threads.length || active?.id === requested) return;
    const target = threads.find((t) => t.id === requested);
    if (target) openThread(target);
  }, [threads, params, active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!body.trim() || sending) return;
    setSending(true);
    try { await api.post(`/fleet/messages/threads/${active.id}/messages`, { body }); setBody(''); await openThread(active); loadThreads(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not send')); }
    finally { setSending(false); }
  };
  const createThread = async () => {
    try { const { data } = await api.post('/fleet/messages/threads', { ...form, participants: [] }); toast.success(L('Thread created')); setDialog(false); setForm({ subject: '', scope: 'GENERAL', body: '' }); await loadThreads(); openThread(data.data); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not create')); }
  };

  // Messages grouped by the day they were sent.
  const days = useMemo(() => {
    const groups = [];
    for (const m of messages) {
      const label = dayLabel(m.createdAt);
      if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
      groups[groups.length - 1].items.push(m);
    }
    return groups;
  }, [messages]);

  const counts = useMemo(() => Object.fromEntries(SCOPES.map((s) => [s, threads.filter((t) => t.scope === s).length])), [threads]);
  const newButton = canStart && (
    <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>{L('New thread')}</Button>
  );

  return (
    <Box sx={pageSx}>
      <Deck label="Messages">
        <PageTitle icon={ForumIcon} title={isTc ? L('Driver Chat') : L('Fleet Messages')} lede={L('Talk to drivers and the team — about a trip, an incident, compliance, or anything else.')}>
          <Tooltip title="Refresh"><span><IconButton aria-label="Refresh messages" onClick={loadThreads} disabled={loadingThreads} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshRoundedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
          {newButton}
        </PageTitle>

        <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(280px, 360px) minmax(0,1fr)' } }}>
          {/* ── Threads ── */}
          <Glass sx={{ height: paneHeight, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {isTc && (
              <Box sx={{ p: 1.5, pb: pane === 'drivers' ? 1 : 0 }}>
                <Box role="tablist" aria-label={L('Show')} sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', p: 0.5, gap: 0.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }}>
                  {[['drivers', L('My drivers')], ['threads', L('Chats')]].map(([key, label]) => (
                    <ButtonBase key={key} role="tab" aria-selected={pane === key} onClick={() => setPane(key)}
                      sx={{ py: 0.8, borderRadius: '9px', fontSize: 13, fontWeight: 800, color: pane === key ? 'primary.main' : 'text.secondary', bgcolor: pane === key ? 'background.paper' : 'transparent', boxShadow: pane === key ? '0 4px 12px -8px rgba(15,23,42,.5)' : 'none' }}>
                      {label}{key === 'threads' && threads.length ? ` · ${threads.length}` : ''}
                    </ButtonBase>
                  ))}
                </Box>
              </Box>
            )}
            {isTc && pane === 'drivers' ? (
              <TcDriverList L={L} threads={threads} activeThreadId={active?.id} onOpen={async (t) => { await loadThreads(); openThread(t); }} />
            ) : <>
            <Box sx={{ p: 1.5, pb: 1.1 }}>
              <TextField fullWidth size="small" placeholder={L('Search threads…')} value={search} onChange={(e) => setSearch(e.target.value)}
                inputProps={{ 'aria-label': 'Search threads' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
              <Stack direction="row" spacing={0.5} sx={{ mt: 1, overflowX: 'auto' }} role="group" aria-label="Kind of thread">
                {[['', L('All'), '#4f46e5', threads.length], ...SCOPES.map((s) => [s, C(s), SCOPE_LOOK[s][0], counts[s]])].map(([key, label, hex, n]) => {
                  const on = scope === key;
                  return (
                    <ButtonBase key={key || 'all'} onClick={() => setScope(key)} aria-pressed={on}
                      sx={{ flexShrink: 0, gap: 0.5, px: 1.1, py: 0.55, borderRadius: '10px', fontSize: 12, fontWeight: 750, border: '1px solid', borderColor: on ? hex : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? hex : 'background.paper' }}>
                      {label}<Box component="span" sx={{ opacity: 0.75 }}>{n}</Box>
                    </ButtonBase>
                  );
                })}
              </Stack>
            </Box>
            <Box sx={{ flex: 1, overflow: 'auto', px: 1, pb: 1, borderTop: '1px solid', borderColor: 'divider', pt: 1 }}>
              {loadingThreads && !threads.length ? (
                <Stack spacing={0.75}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" animation="wave" height={58} sx={{ borderRadius: '12px' }} />)}</Stack>
              ) : filteredThreads.length ? (
                <Stack spacing={0.5}>
                  {filteredThreads.map((t) => {
                    const on = active?.id === t.id;
                    const [hex] = SCOPE_LOOK[t.scope] || SCOPE_LOOK.GENERAL;
                    const unread = Number(t.unreadCount || t.unread || 0);
                    return (
                      <ButtonBase key={t.id} onClick={() => openThread(t)} aria-current={on ? 'true' : undefined}
                        sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.1, p: 1, borderRadius: '12px', textAlign: 'left', border: '1px solid', borderColor: on ? alpha(hex, 0.45) : 'transparent', bgcolor: on ? alpha(hex, 0.07) : 'transparent', '&:hover': { bgcolor: on ? alpha(hex, 0.1) : alpha('#4f46e5', 0.04) } }}>
                        <ScopeBadge scope={t.scope} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="baseline">
                            <Typography sx={{ fontSize: 13.5, fontWeight: unread ? 900 : 800 }} noWrap title={t.subject}>{t.subject}</Typography>
                            <Typography sx={{ fontSize: 11, color: unread ? hex : 'text.secondary', fontWeight: unread ? 800 : 600, flexShrink: 0 }}>{shortAgo(t.lastMessageAt)}</Typography>
                          </Stack>
                          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                            <Typography sx={{ fontSize: 11.5, color: hex, fontWeight: 750 }}>{C(t.scope)}</Typography>
                            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>· {t._count?.messages ?? 0} {L('messages')}</Typography>
                            {unread > 0 && <Box component="span" sx={{ ml: 'auto', minWidth: 18, height: 18, px: 0.5, borderRadius: 99, display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 900, color: '#fff', bgcolor: hex }}>{unread}</Box>}
                          </Stack>
                        </Box>
                      </ButtonBase>
                    );
                  })}
                </Stack>
              ) : (
                <Empty icon={search.trim() || scope ? SearchIcon : ForumIcon}
                  title={search.trim() || scope ? L('No matches') : L('No threads yet')}
                  text={search.trim() || scope ? 'Try another kind or clear the search.' : 'Start one to talk about a trip, an incident or compliance.'}
                  action={!search.trim() && !scope && canStart ? <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ mt: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{L('New thread')}</Button>
                    : isTc && !search.trim() && !scope ? <Button size="small" onClick={() => setPane('drivers')} sx={{ mt: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{L('Pick a driver to chat')}</Button> : null} />
              )}
            </Box>
            </>}
          </Glass>

          {/* ── The conversation ── */}
          <Glass sx={{ height: paneHeight, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {active ? (
              <>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <ScopeBadge scope={active.scope} size={40} />
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontSize: 15.5, fontWeight: 900, letterSpacing: '-0.01em', lineHeight: 1.3, wordBreak: 'break-word' }}>{active.subject}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                      <Box component="span" sx={{ color: (SCOPE_LOOK[active.scope] || SCOPE_LOOK.GENERAL)[0], fontWeight: 800 }}>{C(active.scope)}</Box> · {messages.length} {L('messages')}
                    </Typography>
                  </Box>
                </Stack>
                <Box sx={{ flex: 1, overflow: 'auto', px: { xs: 1.5, md: 2.5 }, py: 2, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : alpha(t.palette.text.primary, 0.02)) }}>
                  {loadingMessages && !messages.length ? (
                    <Stack spacing={1.25}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" animation="wave" height={48} width={k % 2 ? '55%' : '40%'} sx={{ borderRadius: '16px', alignSelf: k % 2 ? 'flex-end' : 'flex-start' }} />)}</Stack>
                  ) : !messages.length ? (
                    <Empty icon={ChatBubbleOutlineIcon} title="No messages yet" text="Write the first one below." />
                  ) : days.map((g) => (
                    <Box key={g.label}>
                      <Stack direction="row" alignItems="center" spacing={1} sx={{ my: 1.5 }}>
                        <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
                        <Typography sx={{ fontSize: 11, fontWeight: 800, color: 'text.secondary', px: 1, py: 0.25, borderRadius: 99, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>{g.label}</Typography>
                        <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
                      </Stack>
                      {g.items.map((m) => {
                        const mine = m.senderId === user?.id;
                        return (
                          <Box key={m.id} sx={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', mb: 0.9 }}>
                            <Box sx={{
                              maxWidth: { xs: '86%', md: '70%' }, px: 1.6, py: 1, borderRadius: '18px',
                              borderBottomRightRadius: mine ? '6px' : '18px', borderBottomLeftRadius: mine ? '18px' : '6px',
                              background: mine ? 'linear-gradient(135deg, #6366f1, #4f46e5)' : undefined,
                              bgcolor: mine ? undefined : 'background.paper', color: mine ? '#fff' : 'text.primary',
                              border: mine ? 'none' : '1px solid', borderColor: 'divider',
                              boxShadow: mine ? `0 8px 18px -12px ${alpha('#4f46e5', 0.9)}` : `0 6px 14px -12px ${alpha('#000', 0.4)}`,
                            }}>
                              <Typography sx={{ fontSize: 13.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</Typography>
                              <Typography sx={{ fontSize: 10.5, opacity: 0.7, mt: 0.3, textAlign: 'right' }}>{new Date(m.createdAt).toLocaleTimeString(lang === 'sw' ? 'sw-TZ' : undefined, { hour: '2-digit', minute: '2-digit' })}</Typography>
                            </Box>
                          </Box>
                        );
                      })}
                    </Box>
                  ))}
                  <div ref={endRef} />
                </Box>
                {can('fleet.message.send') && (
                  <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ p: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
                    <TextField fullWidth size="small" multiline maxRows={5} placeholder={L('Type a message…')} value={body} onChange={(e) => setBody(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                      inputProps={{ 'aria-label': 'Message' }} helperText="Enter to send · Shift+Enter for a new line"
                      FormHelperTextProps={{ sx: { mx: 1, fontSize: 10.5 } }}
                      InputProps={{ sx: { borderRadius: '14px', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : 'transparent') } }} />
                    <IconButton aria-label="Send" onClick={send} disabled={!body.trim() || sending}
                      sx={{ mb: 2.6, width: 42, height: 42, borderRadius: '12px', color: '#fff', bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, '&.Mui-disabled': { bgcolor: alpha('#4f46e5', 0.25), color: '#fff' } }}>
                      <SendRoundedIcon sx={{ fontSize: 20 }} />
                    </IconButton>
                  </Stack>
                )}
              </>
            ) : (
              <Empty icon={ForumIcon} title={L('Select a thread')}
                text={isTc ? L('Pick a driver on the left to chat. Greyed drivers need a login first.') : threads.length ? L('Pick a conversation on the left to read it and reply.') : L('There are no conversations yet.')}
                action={!threads.length && newButton ? <Box sx={{ mt: 1 }}>{newButton}</Box> : null} />
            )}
          </Glass>
        </Box>
      </Deck>

      <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px', backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{L('New thread')}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField size="small" label={L('Subject')} value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} InputProps={{ sx: { borderRadius: '12px' } }} />
            <Box>
              <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary', mb: 0.75 }}>{L('Scope')}</Typography>
              <Box sx={{ display: 'grid', gap: 0.75, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }} role="radiogroup" aria-label="Scope">
                {SCOPES.map((s) => {
                  const [hex, Icon] = SCOPE_LOOK[s];
                  const on = form.scope === s;
                  return (
                    <ButtonBase key={s} role="radio" aria-checked={on} onClick={() => setForm((f) => ({ ...f, scope: s }))}
                      sx={{ justifyContent: 'flex-start', gap: 1, p: 1, borderRadius: '12px', border: '1.5px solid', borderColor: on ? hex : 'divider', bgcolor: on ? alpha(hex, 0.07) : 'background.paper' }}>
                      <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color: hex, bgcolor: alpha(hex, 0.12) }}><Icon sx={{ fontSize: 17 }} /></Box>
                      <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{C(s)}</Typography>
                    </ButtonBase>
                  );
                })}
              </Box>
            </Box>
            <TextField size="small" label={L('First message')} multiline minRows={3} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} InputProps={{ sx: { borderRadius: '12px' } }} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setDialog(false)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700 }}>{L('Cancel')}</Button>
          <Button variant="contained" disableElevation disabled={!form.subject} onClick={createThread} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{L('Create')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
