import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Grid, Card, CardContent, List, ListItemButton, ListItemText, Typography, TextField, Button, Stack, Chip, Divider, Dialog, DialogTitle, DialogContent, DialogActions, MenuItem, InputAdornment } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SendIcon from '@mui/icons-material/Send';
import AddIcon from '@mui/icons-material/Add';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, PageHero, softCard } from './_ui.jsx';

const chipSx = { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' };
const paneHeight = { xs: 480, md: 560 };

export default function FleetMessages() {
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const { user } = useAuth();
  const [params] = useSearchParams();
  const { can } = useFleetPermissions();
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [body, setBody] = useState('');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState({ subject: '', scope: 'GENERAL', body: '' });
  const endRef = useRef(null);

  const loadThreads = useCallback(async () => { try { const { data } = await api.get('/fleet/messages/threads'); setThreads(data.data || []); } catch { setThreads([]); } }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => {
      const hay = [t.subject, t.scope, C(t.scope)].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [threads, search, lang]);

  const openThread = async (t) => {
    setActive(t);
    try { const { data } = await api.get(`/fleet/messages/threads/${t.id}/messages`); setMessages(data.data.messages || []); setTimeout(() => endRef.current?.scrollIntoView(), 50); } catch { setMessages([]); }
  };

  useEffect(() => {
    const requested = params.get('thread');
    if (!requested || !threads.length || active?.id === requested) return;
    const target = threads.find((t) => t.id === requested);
    if (target) openThread(target);
  }, [threads, params, active?.id]);

  const send = async () => {
    if (!body.trim()) return;
    try { await api.post(`/fleet/messages/threads/${active.id}/messages`, { body }); setBody(''); openThread(active); loadThreads(); } catch (e) { toast.error(e.response?.data?.message || L('Could not send')); }
  };
  const createThread = async () => {
    try { const { data } = await api.post('/fleet/messages/threads', { ...form, participants: [] }); toast.success(L('Thread created')); setDialog(false); setForm({ subject: '', scope: 'GENERAL', body: '' }); await loadThreads(); openThread(data.data); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not create')); }
  };

  return (
    <Box sx={pageSx}>
      <PageHero
        title={user?.role === 'TRANSPORT_COORDINATOR' ? 'Driver Chat' : L('Fleet Messages')}
        icon={ForumIcon}
        action={can('fleet.message.send') && user?.role !== 'TRANSPORT_COORDINATOR' && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(true)} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none' }}>{L('New thread')}</Button>}
      />
      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <Card sx={{ ...softCard, height: paneHeight, display: 'flex', flexDirection: 'column' }}>
            <CardContent sx={{ py: 1.5, pb: 1.25, flexShrink: 0 }}>
              <TextField
                fullWidth
                size="small"
                placeholder={L('Search threads…')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              />
            </CardContent>
            <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
            <Box sx={{ flex: 1, overflow: 'auto' }}>
              {filteredThreads.length ? (
                <List dense sx={{ p: 1 }}>
                  {filteredThreads.map((t) => (
                    <ListItemButton key={t.id} selected={active?.id === t.id} onClick={() => openThread(t)}
                      sx={{ borderRadius: 3, mb: 0.5, alignItems: 'flex-start', '&.Mui-selected': { bgcolor: (th) => alpha(th.palette.primary.main, 0.1), '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.14) } } }}>
                      <ListItemText
                        disableTypography
                        primary={(
                          <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between" sx={{ width: '100%' }}>
                            <Typography variant="body2" fontWeight={700} sx={{ flex: 1, minWidth: 0, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.35 }}>{t.subject}</Typography>
                            <Chip size="small" label={C(t.scope)} sx={{ ...chipSx, flexShrink: 0 }} />
                          </Stack>
                        )}
                        secondary={(
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35 }}>
                            {`${t._count?.messages ?? 0} ${L('messages')} · ${new Date(t.lastMessageAt).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : undefined)}`}
                          </Typography>
                        )}
                      />
                    </ListItemButton>
                  ))}
                </List>
              ) : (
                <EmptyState title={search.trim() ? L('No matches') : L('No threads')} />
              )}
            </Box>
          </Card>
        </Grid>
        <Grid item xs={12} md={8}>
          <Card sx={{ ...softCard, height: paneHeight, display: 'flex', flexDirection: 'column' }}>
            {active ? (
              <>
                <CardContent sx={{ pb: 1.5 }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <Box sx={{ width: 36, height: 36, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), flexShrink: 0 }}><ForumIcon fontSize="small" /></Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="subtitle1" fontWeight={900} letterSpacing="-0.01em" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.3 }}>{active.subject}</Typography>
                      <Chip size="small" label={C(active.scope)} sx={{ ...chipSx, mt: 0.5 }} />
                    </Box>
                  </Stack>
                </CardContent>
                <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
                <Box sx={{ flex: 1, overflow: 'auto', p: 2, bgcolor: (t) => alpha(t.palette.text.primary, 0.015) }}>
                  {messages.map((m) => {
                    const mine = m.senderId === user?.id;
                    return (
                      <Box key={m.id} sx={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', mb: 1 }}>
                        <Box sx={{
                          maxWidth: '75%', px: 1.6, py: 1.1,
                          borderRadius: 3,
                          borderBottomRightRadius: mine ? 0.5 : 3,
                          borderBottomLeftRadius: mine ? 3 : 0.5,
                          bgcolor: mine ? 'primary.main' : 'background.paper',
                          color: mine ? 'primary.contrastText' : 'text.primary',
                          border: mine ? 'none' : '1px solid',
                          borderColor: (t) => alpha(t.palette.divider, 0.7),
                          boxShadow: (t) => `0 4px 14px -8px ${alpha(t.palette.common.black, 0.3)}`,
                        }}>
                          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</Typography>
                          <Typography variant="caption" sx={{ opacity: 0.7, display: 'block', mt: 0.25, textAlign: 'right' }}>{new Date(m.createdAt).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined)}</Typography>
                        </Box>
                      </Box>
                    );
                  })}
                  <div ref={endRef} />
                </Box>
                {can('fleet.message.send') && (
                  <>
                    <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.7) }} />
                    <Stack direction="row" spacing={1} sx={{ p: 1.5 }} alignItems="center">
                      <TextField fullWidth size="small" placeholder={L('Type a message…')} value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 3 } }} />
                      <Button variant="contained" disableElevation onClick={send} disabled={!body.trim()} sx={{ borderRadius: 3, minWidth: 48, px: 1.5 }}><SendIcon fontSize="small" /></Button>
                    </Stack>
                  </>
                )}
              </>
            ) : <EmptyState title={L('Select a thread')} />}
          </Card>
        </Grid>
      </Grid>

      <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{L('New thread')}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField size="small" label={L('Subject')} value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} />
            <TextField select size="small" label={L('Scope')} value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}>{['GENERAL', 'TRIP', 'INCIDENT', 'COMPLIANCE'].map((s) => <MenuItem key={s} value={s}>{C(s)}</MenuItem>)}</TextField>
            <TextField size="small" label={L('First message')} multiline minRows={2} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setDialog(false)} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>{L('Cancel')}</Button><Button variant="contained" disableElevation disabled={!form.subject} onClick={createThread} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{L('Create')}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
