/*
 * Users & Roles → Reserve drivers, for administrators: every reserve driver,
 * with or without a login. Drivers the Driver Pool Officer adds usually have
 * no account yet, so they are listed here too, greyed, with a Create login
 * button. Reads /users/reserve-pool; creates logins with
 * /users/reserve-pool/:driverId/login.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, DialogContent, Divider, IconButton, Skeleton, Stack, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { AssetPicture, DriverAvatar } from '../fleet/AssetVisuals.jsx';

const TEAL = '#0d9488';
const VIOLET = '#7c3aed';
const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const FILTERS = [['ALL', 'All'], ['NO_LOGIN', 'No login yet'], ['LOGIN', 'Has a login'], ['POOL', 'In the pool'], ['TRUCK', 'On a truck']];

/** Rows a filter keeps. Exported for the tests. */
export function filterReserve(rows, filter) {
  if (filter === 'NO_LOGIN') return rows.filter((r) => !r.login);
  if (filter === 'LOGIN') return rows.filter((r) => r.login);
  if (filter === 'POOL') return rows.filter((r) => r.inPool);
  if (filter === 'TRUCK') return rows.filter((r) => !r.inPool);
  return rows;
}

const chip = (label, colour) => (
  <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11, fontWeight: 850, whiteSpace: 'nowrap', color: colour, bgcolor: alpha(colour, 0.12) }}>{label}</Box>
);
const loginChip = (r) => (r.login ? chip('Has login', '#15803d') : chip('No login', VIOLET));
const placeChip = (r) => (r.inPool ? chip('In pool', TEAL) : chip(`On ${r.truck}`, '#2563eb'));
const ids = (r) => [r.licenceNumber && `Licence ${r.licenceNumber}`, r.passportNumber && `Passport ${r.passportNumber}`].filter(Boolean).join(' · ') || 'No licence or passport on file';

export default function ReservePoolAdmin({ search = '', view = 'cards', onCount }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [busy, setBusy] = useState(null);
  const [credentials, setCredentials] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/users/reserve-pool', { params: { search: search || undefined }, _silent: true });
      setRows(data.data || []);
      if (!search) onCount?.(data.data?.length || 0);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the reserve drivers');
      setRows([]);
    }
  }, [search, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const createLogin = async (r) => {
    if (!(await confirm({ title: `Create a login for ${r.name}?`, message: 'They get a FleetOps login for the driver app. You see the username and a temporary password once.', confirmLabel: 'Create login', icon: PersonAddIcon }))) return;
    setBusy(r.id);
    try {
      const { data } = await api.post(`/users/reserve-pool/${r.id}/login`, {}, { _silent: true });
      setCredentials({ name: r.name, username: data.data.loginIdentifier, password: data.data.temporaryPassword });
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create the login'); }
    finally { setBusy(null); }
  };
  const copy = (v) => { navigator.clipboard?.writeText(v || '').then(() => toast.success('Copied')).catch(() => {}); };

  const all = rows || [];
  const shown = filterReserve(all, filter);
  const counts = { ALL: all.length, NO_LOGIN: all.filter((r) => !r.login).length, LOGIN: all.filter((r) => r.login).length, POOL: all.filter((r) => r.inPool).length, TRUCK: all.filter((r) => !r.inPool).length };
  const loginButton = (r, sx) => (r.login ? null : (
    <Button size="small" variant="outlined" startIcon={<PersonAddIcon sx={{ fontSize: 15 }} />} disabled={busy === r.id} onClick={() => createLogin(r)}
      sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 30, color: VIOLET, borderColor: alpha(VIOLET, 0.4), whiteSpace: 'nowrap', ...sx }}>Create login</Button>
  ));

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 1.5, borderRadius: 2 }}>
        Every reserve driver, including the ones the Driver Pool Officer added without a login. Drivers <b>in the pool</b> have no truck and any Transport Coordinator can pick them.
      </Alert>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        {FILTERS.map(([v, l]) => {
          const on = filter === v;
          return (
            <Button key={v} size="small" onClick={() => setFilter(v)} aria-pressed={on} variant={on ? 'contained' : 'outlined'} disableElevation
              sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800, fontSize: 12.5, height: 32, ...(on ? {} : { borderColor: 'divider', color: 'text.primary', bgcolor: 'background.paper' }) }}>
              {l}<Box component="span" sx={{ ml: 0.75, px: 0.7, borderRadius: 99, fontSize: 11, bgcolor: on ? 'rgba(255,255,255,.22)' : (t) => alpha(t.palette.text.primary, 0.07) }}>{rows ? counts[v] : '…'}</Box>
            </Button>
          );
        })}
      </Stack>

      {!rows ? (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={190} sx={{ borderRadius: '18px' }} />)}
        </Box>
      ) : !shown.length ? (
        <Typography sx={{ color: 'text.secondary', textAlign: 'center', py: 5 }}>{all.length ? 'No reserve driver matches this filter.' : 'There are no reserve drivers yet.'}</Typography>
      ) : view === 'table' ? (
        <Box sx={{ borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', overflow: 'hidden' }}>
          <Box sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: '40px minmax(170px,1.4fr) 140px minmax(170px,1.2fr) 120px 110px 100px 120px', gap: 1.25, px: 1.5, py: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.03), '& > *': { fontSize: 11.5, fontWeight: 850, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.04em' } }}>
            <span /><span>Driver</span><span>Phone</span><span>Licence / passport</span><span>Where</span><span>Login</span><span>Added</span><span />
          </Box>
          {shown.map((r) => (
            <Box key={r.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '40px minmax(0,1fr) auto', md: '40px minmax(170px,1.4fr) 140px minmax(170px,1.2fr) 120px 110px 100px 120px' }, gap: 1.25, alignItems: 'center', px: 1.5, py: 0.9, borderTop: '1px solid', borderColor: 'divider', opacity: r.login ? 1 : 0.85 }}>
              <DriverAvatar photoUrl={r.photoUrl} size={38} ring={r.login ? alpha('#16a34a', 0.55) : '#cbd5e1'} sx={r.login ? undefined : { filter: 'grayscale(1)' }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 900 }} noWrap>{r.name}</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.company?.shortName || r.company?.name || ''}{r.login?.email ? ` · ${r.login.email}` : ''}</Typography>
              </Box>
              <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12.5 }} noWrap>{r.phone || '—'}</Typography>
              <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12, color: 'text.secondary' }} noWrap title={ids(r)}>{ids(r)}</Typography>
              <Box sx={{ display: { xs: 'none', md: 'block' } }}>{placeChip(r)}</Box>
              <Box sx={{ display: { xs: 'none', md: 'block' } }}>{loginChip(r)}</Box>
              <Typography sx={{ display: { xs: 'none', md: 'block' }, fontSize: 12, color: 'text.secondary' }}>{date(r.createdAt)}</Typography>
              <Box sx={{ justifySelf: 'end' }}>{loginButton(r) || <Box sx={{ display: { md: 'none' } }}>{loginChip(r)}</Box>}</Box>
            </Box>
          ))}
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {shown.map((r) => (
            <Box key={r.id} sx={{ p: 1.5, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', gap: 1.1, boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' }}>
              <Stack direction="row" spacing={1.25} alignItems="center">
                <DriverAvatar photoUrl={r.photoUrl} size={52} ring={r.login ? alpha('#16a34a', 0.55) : '#cbd5e1'} sx={r.login ? undefined : { filter: 'grayscale(1)' }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 900 }} noWrap>{r.name}</Typography>
                  {r.phone ? <Stack direction="row" spacing={0.4} alignItems="center"><PhoneIcon sx={{ fontSize: 13, color: 'text.secondary' }} /><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{r.phone}</Typography></Stack>
                    : <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>No phone</Typography>}
                </Box>
              </Stack>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>{placeChip(r)}{loginChip(r)}</Stack>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                <AssetPicture kind="TRUCK" height={34} sx={{ width: 54, borderRadius: '9px', opacity: r.inPool ? 0.45 : 1 }} />
                <Box sx={{ minWidth: 0 }}>
                  <Tooltip title={ids(r)}><Typography sx={{ fontSize: 12, fontWeight: 750 }} noWrap>{ids(r)}</Typography></Tooltip>
                  <Typography sx={{ fontSize: 11, color: 'text.secondary' }} noWrap>{r.company?.shortName || r.company?.name || ''} · added {date(r.createdAt)}</Typography>
                </Box>
              </Stack>
              {r.login ? <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.login.email}{r.login.lastLoginAt ? ` · last in ${date(r.login.lastLoginAt)}` : ' · never signed in'}</Typography>
                : loginButton(r, { alignSelf: 'stretch', height: 32 })}
            </Box>
          ))}
        </Box>
      )}

      <Dialog open={!!credentials} onClose={() => setCredentials(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Login for {credentials?.name}</DialogTitle>
        <DialogContent dividers>
          <Alert severity="warning" sx={{ mb: 2 }}>Give these to the driver now; they are shown only once. They change the password when they first sign in.</Alert>
          <Typography variant="caption" color="text.secondary">Username</Typography>
          <Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.username}</Typography><IconButton aria-label="Copy username" onClick={() => copy(credentials?.username)}><ContentCopyIcon /></IconButton></Stack>
          <Divider sx={{ my: 1.5 }} />
          <Typography variant="caption" color="text.secondary">Temporary password</Typography>
          <Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.password}</Typography><IconButton aria-label="Copy password" onClick={() => copy(credentials?.password)}><ContentCopyIcon /></IconButton></Stack>
        </DialogContent>
        <DialogActions><Button variant="contained" onClick={() => setCredentials(null)}>Done</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
