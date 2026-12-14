/*
 * Driver Chat, for a Transport Coordinator: their drivers, ready to chat.
 *
 * Drivers with a login: tap to open (or start) the conversation.
 * Drivers without one are greyed out with a "Create login" button; the
 * temporary username and password are shown once so the TC can pass them on.
 * Reads /fleet/drivers (already limited to the TC's own and team trucks).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, Divider, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';

const nameOf = (d) => d.displayName || d.operationalName || [d.employee?.firstName, d.employee?.lastName].filter(Boolean).join(' ') || d.externalName || 'Driver';
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const hasLogin = (d) => Boolean(d.employee?.user && d.employee.user.isActive !== false);

/**
 * @param L         translate
 * @param threads   the TC's threads, to show the latest one per driver
 * @param onOpen    (thread) => void, called once the conversation is ready
 */
export default function TcDriverList({ L, threads = [], activeThreadId, onOpen }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [drivers, setDrivers] = useState(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(null);
  const [credentials, setCredentials] = useState(null);

  const load = useCallback(async () => {
    try { const { data } = await api.get('/fleet/drivers', { _silent: true }); setDrivers((data.data || []).filter((d) => !d.inReservePool)); } // reserve pool drivers are for picking on the Drivers page, not chatting
    catch { setDrivers([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Latest thread per driver login, to show unread and pick the row out.
  const threadByUser = useMemo(() => {
    const map = new Map();
    for (const t of threads) for (const id of (Array.isArray(t.participants) ? t.participants : [])) {
      const cur = map.get(id);
      if (!cur || new Date(t.lastMessageAt || 0) > new Date(cur.lastMessageAt || 0)) map.set(id, t);
    }
    return map;
  }, [threads]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (drivers || [])
      .filter((d) => !q || [nameOf(d), d.assignedVehicle?.registrationNumber, d.phone, d.operationalPhone].filter(Boolean).join(' ').toLowerCase().includes(q))
      // People you can chat with first, then by name.
      .sort((a, b) => Number(hasLogin(b)) - Number(hasLogin(a)) || nameOf(a).localeCompare(nameOf(b)));
  }, [drivers, search]);
  const withLogin = (drivers || []).filter(hasLogin).length;

  const chat = async (d) => {
    if (!d.assignedVehicleId && !d.assignedVehicle) { toast.info(L('Assign this driver to a truck first, then you can chat.')); return; }
    setBusy(d.id);
    try { const { data } = await api.post(`/fleet/my-fleet/drivers/${d.id}/message-thread`, {}, { _silent: true }); onOpen?.(data.data); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not open the chat')); }
    finally { setBusy(null); }
  };

  const createLogin = async (d) => {
    const name = nameOf(d);
    if (!(await confirm({ title: L('Create a login?'), message: `${name} ${L('gets a FleetOps login for the driver app, so you can chat.')}`, confirmLabel: L('Create login'), icon: PersonAddIcon }))) return;
    setBusy(d.id);
    try {
      const { data } = await api.post(`/fleet/drivers/${d.id}/create-login`, {}, { _silent: true });
      setCredentials({ name, username: data.data.loginIdentifier, password: data.data.temporaryPassword });
      await load();
    } catch (e) { toast.error(e.response?.data?.message || L('Could not create a login for this driver')); }
    finally { setBusy(null); }
  };
  const copy = async (v) => { try { await navigator.clipboard.writeText(v || ''); toast.success(L('Copied')); } catch { /* clipboard blocked */ } };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <Box sx={{ px: 1.5, pb: 1 }}>
        <TextField fullWidth size="small" placeholder={L('Search drivers or trucks…')} value={search} onChange={(e) => setSearch(e.target.value)}
          inputProps={{ 'aria-label': 'Search drivers' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
        {drivers && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.75, px: 0.5 }}>{drivers.length} {L('drivers')} · {withLogin} {L('can chat')} · {drivers.length - withLogin} {L('without login')}</Typography>}
      </Box>
      <Box sx={{ flex: 1, overflow: 'auto', px: 1, pb: 1, borderTop: '1px solid', borderColor: 'divider', pt: 1 }}>
        {!drivers ? (
          <Stack spacing={0.75}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" animation="wave" height={58} sx={{ borderRadius: '12px' }} />)}</Stack>
        ) : !rows.length ? (
          <Typography sx={{ textAlign: 'center', color: 'text.secondary', fontSize: 13, py: 4 }}>{search ? L('No matches') : L('No drivers on your trucks yet.')}</Typography>
        ) : (
          <Stack spacing={0.5}>
            {rows.map((d) => {
              const name = nameOf(d);
              const login = hasLogin(d);
              const thread = login ? threadByUser.get(d.employee.user.id) : null;
              const unread = Number(thread?.unread || 0);
              const on = thread && thread.id === activeThreadId;
              const photo = d.profilePhotoUrl || d.employee?.profilePhotoUrl;
              const plate = d.assignedVehicle?.registrationNumber;
              const avatar = (
                <Box sx={{ position: 'relative', flexShrink: 0 }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: '50%', overflow: 'hidden', display: 'grid', placeItems: 'center', fontSize: 13.5, fontWeight: 900, color: login ? 'primary.main' : 'text.disabled', bgcolor: (t) => (login ? alpha(t.palette.primary.main, 0.12) : alpha(t.palette.text.primary, 0.07)), filter: login ? 'none' : 'grayscale(1)' }}>
                    {photo ? <Box component="img" src={photo} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials(name)}
                  </Box>
                  {login && <Box sx={{ position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: '50%', bgcolor: '#16a34a', border: '2px solid', borderColor: 'background.paper' }} />}
                </Box>
              );
              const text = (
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: unread ? 900 : 800, color: login ? 'text.primary' : 'text.disabled' }} noWrap>{name}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary', opacity: login ? 1 : 0.8 }} noWrap>
                    {plate || L('No truck')}{login ? (thread?.lastMessage?.body ? ` · ${thread.lastMessage.body}` : '') : ` · ${d.employee?.user ? L('Login switched off') : L('No login yet')}`}
                  </Typography>
                </Box>
              );
              return login ? (
                <ButtonBase key={d.id} onClick={() => chat(d)} disabled={busy === d.id} aria-label={`${L('Chat with')} ${name}`}
                  sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.1, p: 1, borderRadius: '12px', textAlign: 'left', border: '1px solid', borderColor: on ? (t) => alpha(t.palette.primary.main, 0.45) : 'transparent', bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.07) : 'transparent', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}>
                  {avatar}{text}
                  {unread > 0
                    ? <Box component="span" sx={{ minWidth: 20, height: 20, px: 0.5, borderRadius: 99, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 900, color: '#fff', bgcolor: 'primary.main' }}>{unread}</Box>
                    : <ChatIcon sx={{ fontSize: 18, color: 'primary.main', opacity: 0.7 }} />}
                </ButtonBase>
              ) : (
                <Stack key={d.id} direction="row" alignItems="center" spacing={1.1} sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025) }}>
                  {avatar}{text}
                  {!d.employee?.user && <Tooltip title={L('Create a login so this driver can use the app and chat')}>
                    <span>
                      <Button size="small" variant="outlined" startIcon={<PersonAddIcon sx={{ fontSize: 16 }} />} disabled={busy === d.id} onClick={() => createLogin(d)}
                        sx={{ flexShrink: 0, borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 30, px: 1.1 }}>
                        {L('Create login')}
                      </Button>
                    </span>
                  </Tooltip>}
                </Stack>
              );
            })}
          </Stack>
        )}
      </Box>

      <Dialog open={!!credentials} onClose={() => setCredentials(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{L('Login created')}: {credentials?.name}</DialogTitle>
        <DialogContent dividers>
          <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px' }}>{L('Give these to the driver now; they are shown only once. The driver changes the password at first sign-in.')}</Alert>
          {[[L('Username'), credentials?.username], [L('Temporary password'), credentials?.password]].map(([label, value], i) => (
            <Box key={label}>
              {i > 0 && <Divider sx={{ my: 1.5 }} />}
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Stack direction="row" alignItems="center" justifyContent="space-between">
                <Typography sx={{ fontSize: 18, fontWeight: 850, fontFamily: 'monospace' }}>{value}</Typography>
                <IconButton aria-label={`${L('Copy')} ${label}`} onClick={() => copy(value)}><ContentCopyIcon fontSize="small" /></IconButton>
              </Stack>
            </Box>
          ))}
        </DialogContent>
        <DialogActions><Button variant="contained" disableElevation onClick={() => setCredentials(null)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{L('Done')}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
