import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, InputAdornment, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const CURRENCIES = [
  { code: 'USD', label: 'US Dollar' },
  { code: 'TZS', label: 'Tanzanian Shilling' },
];
// Rates are good for the Tanzanian calendar day they were entered on (EAT, UTC+3).
const eatDay = (d) => new Date(new Date(d).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
export const currencyRateExpired = (user) => !!user?.displayCurrency
  && (!!user.currencyRateExpired || !user.usdTzsRateUpdatedAt || eatDay(user.usdTzsRateUpdatedAt) !== eatDay(Date.now()));
const fmtRate = (n) => (n ? Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 }) : '');

/**
 * Revenue display currency. Switching only saves once an exchange rate
 * (TZS for 1 USD) is entered; every revenue figure is then converted with it.
 */
export function CurrencyDialog({ open, onClose }) {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [currency, setCurrency] = useState('USD');
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const expired = currencyRateExpired(user);
  useEffect(() => {
    if (!open) return;
    setCurrency(user?.displayCurrency || 'USD');
    // Rates are daily: yesterday's rate has to be re-entered, not carried over.
    setRate(user?.usdTzsRate && !expired ? String(user.usdTzsRate) : '');
    setError('');
  }, [open, user?.displayCurrency, user?.usdTzsRate, expired]);

  const value = Number(rate);
  const validRate = Number.isFinite(value) && value > 0;
  const save = async () => {
    if (!validRate) { setError('Enter the exchange rate before switching currency.'); return; }
    setSaving(true); setError('');
    try {
      await api.put('/preferences/currency', { currency, rate: value }, { _silent: true });
      await refreshUser?.();
      toast.success(`Revenue now shown in ${currency}`);
      onClose?.();
      // Every open dashboard re-reads its figures in the new currency.
      window.location.reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save the currency');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Revenue currency</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {expired ? (
            <Alert severity="warning" sx={{ borderRadius: 2 }}>
              Exchange rates change daily. Enter today&apos;s rate to keep viewing figures in {user.displayCurrency}
              {user.usdTzsRate ? ` (last rate: 1 USD = ${fmtRate(user.usdTzsRate)} TZS${user.usdTzsRateUpdatedAt ? ` on ${new Date(user.usdTzsRateUpdatedAt).toLocaleDateString('en-GB')}` : ''})` : ''}.
              Until then figures show in their recorded currency.
            </Alert>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Choose the currency for revenue, costs and profit. Figures recorded in the other currency are converted with your exchange rate, which you confirm each day.
            </Typography>
          )}
          <ToggleButtonGroup exclusive fullWidth color="primary" value={currency} onChange={(_e, v) => v && setCurrency(v)}>
            {CURRENCIES.map((c) => (
              <ToggleButton key={c.code} value={c.code} sx={{ textTransform: 'none', py: 1.1 }}>
                <Box sx={{ textAlign: 'left', width: '100%' }}>
                  <Typography fontWeight={800}>{c.code}</Typography>
                  <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                </Box>
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField
            label="Exchange rate"
            required
            autoFocus={!user?.usdTzsRate || expired}
            value={rate}
            onChange={(e) => { setRate(e.target.value.replace(/[^0-9.]/g, '')); setError(''); }}
            inputProps={{ inputMode: 'decimal' }}
            InputProps={{
              startAdornment: <InputAdornment position="start">1 USD =</InputAdornment>,
              endAdornment: <InputAdornment position="end">TZS</InputAdornment>,
            }}
            helperText={validRate
              ? `1 TZS = ${(1 / value).toFixed(6)} USD`
              : "Required — today's rate: how many Tanzanian shillings make one US dollar"}
            error={!!error}
          />
          {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button color="inherit" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving || !validRate} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          Convert to {currency}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Top-bar shortcut, shown only to people allowed to see revenue. */
export function CurrencySwitcher() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const expired = !!user?.canChooseCurrency && currencyRateExpired(user);
  // A new day means a new rate: ask once per browser session.
  useEffect(() => {
    if (!expired) return;
    const key = `fleetops:fx-prompt:${user.id}:${new Date().toDateString()}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked: still prompt */ }
    setOpen(true);
  }, [expired, user?.id]);
  if (!user?.canChooseCurrency) return null;
  const current = user.displayCurrency;
  return (
    <>
      <Tooltip title={expired ? "Enter today's exchange rate" : current ? `Revenue in ${current} · 1 USD = ${fmtRate(user.usdTzsRate)} TZS` : 'Choose revenue currency'}>
        <IconButton color="inherit" size="small" onClick={() => setOpen(true)}>
          <PaymentsIcon fontSize="small" />
          <Chip size="small" color={expired ? 'warning' : 'default'} label={current || 'FX'} sx={{ ml: 0.5, height: 20, fontSize: 11, fontWeight: 700 }} />
        </IconButton>
      </Tooltip>
      <CurrencyDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Body for a settings section: current choice, rate and a change button. */
export function CurrencySettingsBody() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const current = user?.displayCurrency;
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip color={current ? 'primary' : 'default'} label={current ? `Showing ${current}` : 'Recorded currency (not converted)'} sx={{ fontWeight: 700 }} />
        {user?.usdTzsRate && <Chip variant="outlined" label={`1 USD = ${fmtRate(user.usdTzsRate)} TZS`} sx={{ fontWeight: 700 }} />}
        {currencyRateExpired(user) && <Chip color="warning" label="Rate expired — enter today's rate" sx={{ fontWeight: 700 }} />}
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Applies to Executive and Finance dashboards, Cargo Analytics, the cargo registers and trip profitability. Only you see this choice.
      </Typography>
      <Box><Button variant="contained" disableElevation onClick={() => setOpen(true)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Change currency</Button></Box>
      <CurrencyDialog open={open} onClose={() => setOpen(false)} />
    </Stack>
  );
}
