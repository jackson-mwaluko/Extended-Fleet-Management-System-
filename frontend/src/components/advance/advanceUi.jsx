/*
 * Shared look for the Salary Advance and Loan pages, and the salary privacy
 * lock: salary figures stay hidden ("TZS ••••••") until the employee enters
 * their PIN or app password. The server only sends the figures with a valid
 * reveal token, which lasts a few minutes and is kept in memory only.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LockIcon from '@mui/icons-material/LockOutlined';
import VisibleIcon from '@mui/icons-material/VisibilityOutlined';
import HiddenIcon from '@mui/icons-material/VisibilityOffOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

export const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
export const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 44, px: 2.25, fontSize: TYPE.body };
export const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
export const labelSx = { fontSize: TYPE.body };
export const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
export const MASK = '••••••';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}, ${d.getFullYear()}`;
}
/** "2026-03" → "Mar 2026". */
export function monthText(code) {
  const m = String(code || '').match(/^(\d{4})-(\d{2})$/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : code || '—';
}

/** Requests made in a window: '' (all), 'MONTH', '3M', 'YEAR'. */
export function inWindow(date, win, now = new Date()) {
  if (!win) return true;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return false;
  if (win === 'MONTH') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  if (win === 'YEAR') return d.getFullYear() === now.getFullYear();
  if (win === '3M') { const from = new Date(now); from.setMonth(from.getMonth() - 3); return d >= from; }
  return true;
}
export const WINDOWS = [['', 'All periods'], ['MONTH', 'This month'], ['3M', 'Last 3 months'], ['YEAR', 'This year']];

export function Pill({ label, color, icon: Icon, title }) {
  const body = (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.1) }}>
      {Icon ? <Icon sx={{ fontSize: 15 }} /> : <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color }} />}{label}
    </Box>
  );
  return title ? <Tooltip title={title}>{body}</Tooltip> : body;
}

export function Hero({ icon: Icon, title, lede, children }) {
  return (
    <Card sx={{
      ...card, position: 'relative', overflow: 'hidden', p: { xs: 2.25, md: 2.75 }, mb: 2.5,
      background: (t) => `linear-gradient(100deg, ${alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.18 : 0.08)} 0%, ${alpha('#a855f7', 0.06)} 55%, transparent 100%)`,
    }}
    >
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
        <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
      </Box>
      <Stack aria-hidden direction="row" spacing={-1} sx={{ position: 'absolute', right: { md: 32 }, bottom: 6, display: { xs: 'none', md: 'flex' }, color: (t) => alpha(t.palette.primary.main, 0.55) }}>
        {[44, 52, 60, 70].map((s) => <TruckIcon key={s} sx={{ fontSize: s }} />)}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ position: 'relative' }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
            <Icon sx={{ fontSize: 34 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>{title}</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>{lede}</Typography>
          </Box>
        </Stack>
        {children && <Box sx={{ position: 'relative', mr: { md: 36 } }}>{children}</Box>}
      </Stack>
    </Card>
  );
}

export function Figure({ icon: Icon, color, label, value, hint }) {
  return (
    <Card sx={{ ...card, p: 2, display: 'flex', alignItems: 'center', gap: 1.75, minWidth: 0, background: (t) => `linear-gradient(135deg, ${alpha(color, t.palette.mode === 'dark' ? 0.14 : 0.07)}, transparent 70%)` }}>
      <Box sx={{ width: 52, height: 52, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.13) }}><Icon /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.15, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }} noWrap>{hint}</Typography>}
      </Box>
    </Card>
  );
}

/** A small figure tile inside a card (Current Salary, Existing Balance …). */
export function Tile({ icon: Icon, label, value, hint, color = '#4f46e5' }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08), display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
      <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.1) }}><Icon /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.section, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }} noWrap>{hint}</Typography>}
      </Box>
    </Box>
  );
}

export function SectionTitle({ icon: Icon, title, children }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon /></Box>
        <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{title}</Typography>
      </Stack>
      {children}
    </Stack>
  );
}

/* ── Salary privacy ─────────────────────────────────────────────────────── */

let revealState = { token: null, expiresAt: 0 };
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const snapshot = () => revealState;

export function setReveal(token, expiresAt) {
  revealState = { token, expiresAt: token ? new Date(expiresAt).getTime() : 0 };
  emit();
}
export const clearReveal = () => setReveal(null, 0);

/** Headers that unlock salary figures, while the reveal lasts. */
export function revealHeaders() {
  const { token, expiresAt } = revealState;
  return token && expiresAt > Date.now() ? { 'X-Salary-Reveal': token } : {};
}

/** { revealed, hide, ask, dialog } — render `dialog` once on the page. */
export function useSalaryReveal({ onChange } = {}) {
  const state = useSyncExternalStore(subscribe, snapshot);
  const [open, setOpen] = useState(false);
  const revealed = !!state.token && state.expiresAt > Date.now();

  // Hide again when the reveal runs out.
  useEffect(() => {
    if (!state.token) return undefined;
    const t = setTimeout(clearReveal, Math.max(0, state.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [state.token, state.expiresAt]);
  useEffect(() => { onChange?.(revealed); }, [revealed]); // eslint-disable-line react-hooks/exhaustive-deps

  const dialog = <RevealDialog open={open} onClose={() => setOpen(false)} />;
  return { revealed, hide: clearReveal, ask: () => setOpen(true), dialog };
}

/** Button that toggles the salary lock. */
export function RevealButton({ revealed, ask, hide }) {
  return revealed
    ? <Button variant="outlined" startIcon={<HiddenIcon />} sx={{ ...btn, bgcolor: 'background.paper' }} onClick={hide}>Hide salary</Button>
    : <Button variant="outlined" startIcon={<LockIcon />} sx={{ ...btn, bgcolor: 'background.paper' }} onClick={ask}>Show salary</Button>;
}

/** A salary figure: hidden with a lock until revealed. */
export function Secret({ revealed, value, currency = 'TZS', ask }) {
  if (revealed) return <>{value == null ? '—' : `${currency} ${money(value)}`}</>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      {currency} {MASK}
      {ask && <Tooltip title="Show with your PIN or app password"><IconButton size="small" aria-label="Show salary figure" onClick={ask} sx={{ ml: 0.25 }}><VisibleIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>}
    </Box>
  );
}

function RevealDialog({ open, onClose }) {
  const [hasPin, setHasPin] = useState(null);
  const [mode, setMode] = useState('PIN'); // PIN | PASSWORD | SET_PIN
  const [form, setForm] = useState({ pin: '', password: '', newPin: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(() => {
    api.get('/advances/privacy', { _silent: true }).then((r) => {
      const has = !!r.data?.data?.hasPin;
      setHasPin(has); setMode(has ? 'PIN' : 'PASSWORD');
    }).catch(() => { setHasPin(false); setMode('PASSWORD'); });
  }, []);
  useEffect(() => {
    if (!open) return;
    setForm({ pin: '', password: '', newPin: '', confirm: '' }); setError(''); loadStatus();
  }, [open, loadStatus]);

  const why = (e, fallback) => e.response?.data?.message || fallback;

  const unlock = async () => {
    setBusy(true); setError('');
    try {
      const body = mode === 'PIN' ? { pin: form.pin } : { password: form.password };
      const r = await api.post('/advances/privacy/reveal', body, { _silent: true });
      setReveal(r.data.data.token, r.data.data.expiresAt);
      onClose();
    } catch (e) { setError(why(e, 'Could not check that.')); } finally { setBusy(false); }
  };

  const savePin = async () => {
    if (form.newPin !== form.confirm) { setError('The two PINs do not match.'); return; }
    setBusy(true); setError('');
    try {
      await api.put('/advances/privacy/pin', { password: form.password, pin: form.newPin }, { _silent: true });
      const r = await api.post('/advances/privacy/reveal', { pin: form.newPin }, { _silent: true });
      setReveal(r.data.data.token, r.data.data.expiresAt);
      setHasPin(true);
      onClose();
    } catch (e) { setError(why(e, 'Could not save the PIN.')); } finally { setBusy(false); }
  };

  const digits = (v) => v.replace(/\D/g, '').slice(0, 6);
  const ready = mode === 'PIN' ? form.pin.length >= 4 : mode === 'PASSWORD' ? !!form.password : form.password && form.newPin.length >= 4 && form.confirm.length >= 4;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900, display: 'flex', alignItems: 'center', gap: 1 }}><LockIcon color="primary" />Show salary figures</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mb: 1.5 }}>
          Your salary stays hidden so people near your screen cannot see it. It shows for 10 minutes, then hides again.
        </Typography>
        {hasPin !== null && mode !== 'SET_PIN' && (
          <Tabs value={mode} onChange={(_e, v) => { setMode(v); setError(''); }} sx={{ mb: 2, minHeight: 40 }}>
            <Tab value="PIN" label="PIN" disabled={!hasPin} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, minHeight: 40 }} />
            <Tab value="PASSWORD" label="App password" sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, minHeight: 40 }} />
          </Tabs>
        )}
        {error && <Alert severity="error" sx={{ mb: 2, fontSize: TYPE.small }}>{error}</Alert>}
        {mode === 'PIN' && (
          <TextField autoFocus fullWidth label="PIN" type="password" value={form.pin} sx={field} InputLabelProps={{ sx: labelSx }}
            inputProps={{ inputMode: 'numeric', autoComplete: 'off', maxLength: 6 }}
            onChange={(e) => setForm({ ...form, pin: digits(e.target.value) })} onKeyDown={(e) => { if (e.key === 'Enter' && ready) unlock(); }} />
        )}
        {mode === 'PASSWORD' && (
          <TextField autoFocus fullWidth label="App password" type="password" value={form.password} sx={field} InputLabelProps={{ sx: labelSx }}
            inputProps={{ autoComplete: 'current-password' }}
            onChange={(e) => setForm({ ...form, password: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && ready) unlock(); }} />
        )}
        {mode === 'SET_PIN' && (
          <Stack spacing={1.75}>
            <TextField autoFocus fullWidth label="App password" type="password" value={form.password} sx={field} InputLabelProps={{ sx: labelSx }} inputProps={{ autoComplete: 'current-password' }} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <TextField fullWidth label="New PIN (4–6 digits)" type="password" value={form.newPin} sx={field} InputLabelProps={{ sx: labelSx }} inputProps={{ inputMode: 'numeric', autoComplete: 'off', maxLength: 6 }} onChange={(e) => setForm({ ...form, newPin: digits(e.target.value) })} />
            <TextField fullWidth label="Repeat the PIN" type="password" value={form.confirm} sx={field} InputLabelProps={{ sx: labelSx }} inputProps={{ inputMode: 'numeric', autoComplete: 'off', maxLength: 6 }} onChange={(e) => setForm({ ...form, confirm: digits(e.target.value) })} />
          </Stack>
        )}
        {hasPin !== null && (
          <Button size="small" sx={{ mt: 1.5, textTransform: 'none', fontWeight: 750, fontSize: TYPE.small }}
            onClick={() => { setError(''); setMode(mode === 'SET_PIN' ? (hasPin ? 'PIN' : 'PASSWORD') : 'SET_PIN'); }}>
            {mode === 'SET_PIN' ? 'Back' : hasPin ? 'Change my PIN' : 'Set a PIN for next time'}
          </Button>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ ...btn, height: 40 }}>Cancel</Button>
        <Button variant="contained" disabled={!ready || busy} sx={{ ...btn, height: 40 }} onClick={mode === 'SET_PIN' ? savePin : unlock}>
          {busy ? 'Checking…' : mode === 'SET_PIN' ? 'Save PIN and show' : 'Show'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
