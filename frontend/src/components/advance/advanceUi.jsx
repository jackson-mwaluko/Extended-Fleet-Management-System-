/*
 * Shared look for the Salary Advance and Loan pages, and the salary privacy
 * lock: salary figures stay hidden ("TZS ••••••") until the employee enters
 * their PIN or app password. The server only sends the figures with a valid
 * reveal token, which lasts a few minutes and is kept in memory only.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Alert, Box, Button, DialogContent, IconButton, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import LockIcon from '@mui/icons-material/LockOutlined';
import VisibleIcon from '@mui/icons-material/VisibilityOutlined';
import HiddenIcon from '@mui/icons-material/VisibilityOffOutlined';
import { api } from '../../api/client.js';
import { TYPE } from '../../theme/typeScale.js';
import {
  Foot, HR, HrPageHeader, IconTile, Kpi, hrButtonSx, hrCard,
} from '../hr/hrUi.jsx';

/* ── Look ───────────────────────────────────────────────────────────────── */

export const card = hrCard;
export const btn = { ...hrButtonSx, height: 42 };
export const field = { '& .MuiOutlinedInput-root': { borderRadius: '10px' }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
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

/** A tinted status pill with an icon (or a dot), in a given colour. */
export function Pill({ label, color, icon: Icon, title }) {
  const body = (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: '7px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      {Icon ? <Icon sx={{ fontSize: TYPE.body }} /> : <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color }} />}{label}
    </Box>
  );
  return title ? <Tooltip title={title}>{body}</Tooltip> : body;
}

/** The page header (HR look): icon tile, title, lede, and actions on the right. */
export function Hero({ icon, title, lede, children }) {
  return <HrPageHeader icon={icon} title={title} subtitle={lede} actions={children} />;
}

/** A figure card (HR Kpi look). */
export function Figure({ icon, color = HR.primary, label, value, hint }) {
  return <Kpi icon={icon} color={color} label={label} value={value}>{hint ? <Foot>{hint}</Foot> : null}</Kpi>;
}

/** A small figure tile inside a card (Current Salary, Existing Balance …). */
export function Tile({ icon, label, value, hint, color = HR.primary }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: alpha(color, 0.16), bgcolor: alpha(color, 0.04), display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <IconTile icon={icon} color={color} size={38} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: TYPE.small, fontWeight: 700, color: 'text.secondary', lineHeight: 1.25 }}>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.section, fontWeight: 850, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>{value}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{hint}</Typography>}
      </Box>
    </Box>
  );
}

/** A card heading: icon tile and title, with controls on the right (wrapping under when narrow). */
export function SectionTitle({ icon, title, children }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 2, rowGap: 1.5 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
        <IconTile icon={icon} size={32} />
        <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850, lineHeight: 1.3 }}>{title}</Typography>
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
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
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
