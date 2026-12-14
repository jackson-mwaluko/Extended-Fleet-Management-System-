import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, FormControlLabel, IconButton, InputAdornment, LinearProgress, List, ListItem, ListItemButton, ListItemIcon, ListItemText, Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import SearchIcon from '@mui/icons-material/Search';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOffOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const nameOf = (d) => d.displayName || d.operationalName || d.externalName || 'Driver';
const hasLogin = (d) => !!d.employee?.user;
// Drivers may use simple passwords (e.g. 12345678 or a trailer number); the server enforces the same rule.
const MIN_PASSWORD = 4;
const validPassword = (p) => p.trim().length >= MIN_PASSWORD;
// Logins are created in batches so a large fleet never hits a request timeout.
const BATCH = 25;

/**
 * Create logins for many drivers at once with one shared starting password.
 * Every driver must change it at first sign-in. Pass `drivers` (already
 * loaded) or leave it out to load the viewer's drivers (TCs get their own).
 */
export default function DriverLoginsDialog({ open, onClose, drivers = null, preselected = [], onDone }) {
  const { toast } = useToast();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [mode, setMode] = useState('SHARED');
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    if (!open) return;
    setResult(null); setPassword(''); setConfirm(''); setSearch(''); setMode('SHARED'); setProgress(null);
    setSelected(new Set(preselected));
    if (drivers) { setList(drivers.filter((d) => !hasLogin(d))); return; }
    setLoading(true);
    api.get('/fleet/drivers')
      .then((r) => setList((r.data.data || []).filter((d) => !hasLogin(d))))
      .catch((e) => toast.error(e.response?.data?.message || 'Could not load drivers'))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/\s+/g, '');
    if (!q) return list;
    return list.filter((d) => [nameOf(d), d.assignedVehicle?.registrationNumber, d.hookedTrailer?.registrationNumber, d.licenceNumber]
      .some((v) => String(v || '').toLowerCase().replace(/\s+/g, '').includes(q)));
  }, [list, search]);
  const allVisibleSelected = visible.length > 0 && visible.every((d) => selected.has(d.id));
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSelected((s) => {
    const n = new Set(s);
    if (allVisibleSelected) visible.forEach((d) => n.delete(d.id)); else visible.forEach((d) => n.add(d.id));
    return n;
  });

  const ids = [...selected].filter((id) => list.some((d) => d.id === id));
  const passwordOk = validPassword(password);
  const canSave = ids.length > 0 && passwordOk && password === confirm && !saving;

  const save = async () => {
    setSaving(true);
    const all = { created: [], skipped: [] };
    setProgress({ done: 0, total: ids.length });
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH);
        const { data } = await api.post('/fleet/drivers/bulk-create-login', { driverIds: chunk, password, passwordMode: mode }, { _silent: true, timeout: 300000 });
        all.created.push(...(data.data.created || []));
        all.skipped.push(...(data.data.skipped || []));
        setProgress({ done: Math.min(i + chunk.length, ids.length), total: ids.length });
      }
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not create logins');
    } finally {
      setSaving(false);
      setProgress(null);
      if (all.created.length || all.skipped.length) {
        setResult(all);
        if (all.created.length) toast.success(`${all.created.length} login${all.created.length === 1 ? '' : 's'} created`);
        onDone?.();
      }
    }
  };

  const copyList = async () => {
    const text = [
      `Starting password (change at first login): ${mode === 'TRAILER' ? 'trailer number, otherwise ' : ''}${password}`, '',
      ...result.created.map((c) => `${c.name}: ${c.loginIdentifier} | password ${c.startingPassword || password}`),
    ].join('\n');
    try { await navigator.clipboard.writeText(text); toast.success('Copied'); } catch { toast.error('Copy failed'); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 800 }}>{result ? 'Driver logins created' : 'Create driver logins'}</DialogTitle>
      <DialogContent dividers>
        {result ? (
          <Stack spacing={2}>
            <Alert severity="success">
              {result.created.length} created. {mode === 'TRAILER'
                ? <>Drivers with a trailer sign in with their <b>trailer number</b> as the password; the rest use <b>{password}</b>.</>
                : <>Each driver signs in with their username and the starting password <b>{password}</b>.</>} They must then set their own password.
            </Alert>
            {!!result.created.length && (
              <Box sx={{ maxHeight: 260, overflow: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                <List dense disablePadding>
                  {result.created.map((c) => (
                    <ListItem key={c.driverId} divider><ListItemText primary={c.name} secondary={<>Username: <b>{c.loginIdentifier}</b> · Password: <b>{c.startingPassword || password}</b></>} /></ListItem>
                  ))}
                </List>
              </Box>
            )}
            {!!result.skipped.length && (
              <Alert severity="warning">
                <b>{result.skipped.length} skipped:</b>
                {result.skipped.slice(0, 8).map((s) => <Typography key={s.driverId} variant="body2">{s.name} — {s.reason}</Typography>)}
                {result.skipped.length > 8 && <Typography variant="body2">…and {result.skipped.length - 8} more</Typography>}
              </Alert>
            )}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Alert severity="info">Choose drivers without a login. They all get the same starting password and must change it the first time they sign in. Usernames come from the truck number.</Alert>
            <TextField size="small" type="search" name="driver-login-search" placeholder="Search driver, truck or trailer…" value={search} onChange={(e) => setSearch(e.target.value)}
              autoComplete="off" inputProps={{ autoComplete: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true' }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }} />
            {loading ? <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={28} /></Box> : (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                <ListItemButton dense onClick={toggleAll} disabled={!visible.length} sx={{ borderBottom: '1px solid', borderColor: 'divider' }}>
                  <ListItemIcon sx={{ minWidth: 36 }}><Checkbox edge="start" size="small" checked={allVisibleSelected} indeterminate={!allVisibleSelected && visible.some((d) => selected.has(d.id))} tabIndex={-1} disableRipple /></ListItemIcon>
                  <ListItemText primary={<b>Select all{search ? ' shown' : ''}</b>} secondary={`${visible.length} driver${visible.length === 1 ? '' : 's'} without a login`} />
                  <Chip size="small" color={ids.length ? 'primary' : 'default'} label={`${ids.length} selected`} />
                </ListItemButton>
                <List dense disablePadding sx={{ maxHeight: 300, overflow: 'auto' }}>
                  {visible.map((d) => (
                    <ListItemButton key={d.id} dense onClick={() => toggle(d.id)}>
                      <ListItemIcon sx={{ minWidth: 36 }}><Checkbox edge="start" size="small" checked={selected.has(d.id)} tabIndex={-1} disableRipple /></ListItemIcon>
                      <ListItemText primary={nameOf(d)} secondary={[d.assignedVehicle?.registrationNumber ? `Truck ${d.assignedVehicle.registrationNumber}` : 'No truck', d.hookedTrailer?.registrationNumber ? `Trailer ${d.hookedTrailer.registrationNumber}` : null].filter(Boolean).join(' · ')} />
                    </ListItemButton>
                  ))}
                  {!visible.length && <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>{list.length ? 'No driver matches the search' : 'Every driver already has a login'}</Typography>}
                </List>
              </Box>
            )}
            <RadioGroup value={mode} onChange={(e) => setMode(e.target.value)} sx={{ px: 0.5 }}>
              <FormControlLabel value="SHARED" control={<Radio size="small" />} label={<Typography variant="body2"><b>Same password for everyone</b>, e.g. 12345678</Typography>} />
              <FormControlLabel value="TRAILER" control={<Radio size="small" />} label={<Typography variant="body2"><b>Each driver's trailer number</b>, e.g. T465EQE. Drivers without a trailer get the password below.</Typography>} />
            </RadioGroup>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField fullWidth size="small" type={show ? 'text' : 'password'} label={mode === 'TRAILER' ? 'Password if no trailer' : 'Starting password'} value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password" name="driver-starting-password"
                error={!!password && !passwordOk} helperText={password && !passwordOk ? `At least ${MIN_PASSWORD} characters` : 'Simple is fine: 12345678 or a trailer number'}
                InputProps={{ endAdornment: <InputAdornment position="end"><IconButton size="small" onClick={() => setShow((v) => !v)}>{show ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}</IconButton></InputAdornment> }} />
              <TextField fullWidth size="small" type={show ? 'text' : 'password'} label="Confirm password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" name="driver-starting-password-confirm"
                error={!!confirm && confirm !== password} helperText={confirm && confirm !== password ? 'Does not match' : ' '} />
            </Stack>
            {progress && (
              <Box>
                <Typography variant="body2" sx={{ mb: 0.5 }}>Creating logins… {progress.done} of {progress.total}</Typography>
                <LinearProgress variant="determinate" value={(progress.done / progress.total) * 100} sx={{ height: 8, borderRadius: 4 }} />
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (<>
          {!!result.created.length && <Button startIcon={<ContentCopyIcon />} onClick={copyList}>Copy usernames &amp; password</Button>}
          <Button variant="contained" disableElevation onClick={onClose}>Done</Button>
        </>) : (<>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={!canSave} onClick={save} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
            Create {ids.length || ''} login{ids.length === 1 ? '' : 's'}
          </Button>
        </>)}
      </DialogActions>
    </Dialog>
  );
}
