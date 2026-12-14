import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, Divider, FormControlLabel, IconButton, InputAdornment, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from './ModernDialog.jsx';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { invalidateFxStatus } from '../../pages/finance/fxRates.jsx';

const CURRENCIES = [
  { code: 'USD', label: 'US Dollar' },
  { code: 'TZS', label: 'Tanzanian Shilling' },
];
// Currencies Finance can set a company rate for (TZS per 1 unit).
const FX_CURRENCIES = ['USD', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'ZMW', 'MWK', 'MZN', 'ZAR', 'EUR', 'GBP'];
// Rates are good for the Tanzanian calendar day they were entered on (EAT, UTC+3).
const eatDay = (d) => new Date(new Date(d).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
export const currencyRateExpired = (user) => !!user?.displayCurrency
  && (!!user.currencyRateExpired || !user.usdTzsRateUpdatedAt || eatDay(user.usdTzsRateUpdatedAt) !== eatDay(Date.now()));
const fmtRate = (n) => (n ? Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 }) : '');

const todayIso = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
const fmtCross = (n) => (n >= 100 ? Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }) : Number(n).toLocaleString('en-US', { maximumSignificantDigits: 4 }));

/**
 * Finance only: company exchange rates everyone's figures convert with.
 * Every currency is stored as TZS per 1 unit; a rate can be entered against
 * USD (or any currency already on file) and is converted on save. Each
 * amount converts at the rate in force on its own date, so past rates can be
 * entered with the day they applied from.
 */
export function CompanyRates({ onSaved }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [inUse, setInUse] = useState(null);
  const [ccy, setCcy] = useState('USD');
  const [quote, setQuote] = useState('TZS');
  const [rate, setRate] = useState('');
  const [from, setFrom] = useState(todayIso());
  const [groupWide, setGroupWide] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () => Promise.all([
    api.get('/preferences/fx-rates', { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData({ current: [], history: [] })),
    api.get('/finance/fx-status', { _silent: true }).then((r) => setInUse(r.data.data)).catch(() => setInUse(null)),
  ]);
  useEffect(() => { load(); }, []);

  const current = data?.current || [];
  const tzsPer = Object.fromEntries([['TZS', 1], ...current.map((r) => [r.currency, Number(r.tzsPerUnit)])]);
  const missing = (inUse?.inUse || []).filter((u) => u.currency !== 'TZS' && !tzsPer[u.currency]);
  const quoteOptions = ['TZS', ...Object.keys(tzsPer).filter((c) => c !== 'TZS' && c !== ccy)];
  const pickList = [...new Set([...FX_CURRENCIES, ...missing.map((u) => u.currency), ...current.map((r) => r.currency)])].filter((c) => c !== 'TZS');
  const value = Number(rate);
  const inTzs = value > 0 && tzsPer[quote] ? value * tzsPer[quote] : null;
  const choose = (c) => { setCcy(c); setRate(''); setError(''); if (quote === c) setQuote('TZS'); };

  const save = async () => {
    if (!(value > 0)) { setError(`Enter how many ${quote} make 1 ${ccy}`); return; }
    setSaving(true); setError('');
    try {
      await api.post('/preferences/fx-rates', { currency: ccy, quoteCurrency: quote, rate: value, effectiveFrom: from, groupWide, note }, { _silent: true });
      toast.success(`Company rate saved: 1 ${ccy} = ${fmtRate(value)} ${quote}${quote !== 'TZS' && inTzs ? ` (${fmtRate(inTzs)} TZS)` : ''}`);
      setRate(''); setNote('');
      invalidateFxStatus();
      await load();
      onSaved?.();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save the rate');
    } finally { setSaving(false); }
  };

  return (
    <Stack spacing={1.5}>
      <Typography fontWeight={800}>Company exchange rates</Typography>
      <Typography variant="body2" color="text.secondary">
        Set by Finance for every currency money is paid or earned in: USD, ZMW, KES, CDF and so on. Finance converts each expense, fuel fill and invoice at the rate in force on its date, so costs and revenue add up in one currency.
      </Typography>
      {missing.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: 2 }}>
          No rate yet for <b>{missing.map((u) => u.currency).join(', ')}</b>: those amounts are left out of the totals.
          <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
            {missing.map((u) => <Chip key={u.currency} size="small" color="warning" label={`Set ${u.currency} rate`} onClick={() => choose(u.currency)} sx={{ fontWeight: 700 }} />)}
          </Stack>
        </Alert>
      )}
      {!data ? <CircularProgress size={18} /> : !current.length ? <Chip color="warning" label="No company rate yet" sx={{ fontWeight: 700, alignSelf: 'flex-start' }} /> : (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, overflow: 'hidden' }}>
          {current.map((r, i) => (
            <Stack key={r.currency} direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 0.9, borderTop: i ? '1px solid' : 0, borderColor: 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800}>1 {r.currency} = {fmtRate(r.tzsPerUnit)} TZS</Typography>
                <Typography variant="caption" color="text.secondary">
                  {r.currency !== 'USD' && tzsPer.USD ? `= ${fmtCross(r.tzsPerUnit / tzsPer.USD)} USD · ` : ''}
                  {r.currency === 'USD' ? `1 TZS = ${fmtCross(1 / r.tzsPerUnit)} USD · ` : ''}
                  since {r.effectiveFrom ? new Date(r.effectiveFrom).toLocaleDateString('en-GB') : '—'}{r.groupWide ? ' · group-wide' : ''}
                </Typography>
              </Box>
              <Button size="small" onClick={() => choose(r.currency)} sx={{ textTransform: 'none', fontWeight: 700 }}>Change</Button>
            </Stack>
          ))}
        </Box>
      )}
      <Stack direction="row" spacing={1}>
        <TextField select size="small" label="Currency" value={ccy} onChange={(e) => choose(e.target.value)} sx={{ width: 110 }}>
          {pickList.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
        <TextField
          size="small" fullWidth label="Rate" value={rate}
          onChange={(e) => { setRate(e.target.value.replace(/[^0-9.]/g, '')); setError(''); }}
          inputProps={{ inputMode: 'decimal' }}
          InputProps={{ startAdornment: <InputAdornment position="start">1 {ccy} =</InputAdornment> }}
        />
        <TextField select size="small" label="In" value={quote} onChange={(e) => setQuote(e.target.value)} sx={{ width: 96 }}>
          {quoteOptions.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
      </Stack>
      {quote !== 'TZS' && inTzs && (
        <Typography variant="caption" color="text.secondary">Saved as 1 {ccy} = {fmtRate(inTzs)} TZS, through 1 {quote} = {fmtRate(tzsPer[quote])} TZS.</Typography>
      )}
      <Stack direction="row" spacing={1}>
        <TextField size="small" type="date" label="Applies from" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: todayIso() }} sx={{ width: 170 }} helperText="Back-date to re-value older amounts" />
        <TextField size="small" fullWidth label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. BoZ mid-rate 17 Oct" />
      </Stack>
      {['SUPER_ADMIN', 'GCFO'].includes(user?.role) && (
        <FormControlLabel control={<Checkbox checked={groupWide} onChange={(e) => setGroupWide(e.target.checked)} />} label="Group-wide (all companies)" />
      )}
      {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
      <Box><Button variant="outlined" onClick={save} disabled={saving || !(value > 0)} sx={{ borderRadius: 999, fontWeight: 700 }}>
        {saving ? <CircularProgress size={16} /> : `Save ${ccy} rate`}
      </Button></Box>
      {data?.history?.length > 0 && (
        <Box>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>Recent changes</Typography>
          {data.history.slice(0, 8).map((h) => (
            <Typography key={h.id} variant="caption" display="block" color="text.secondary">
              {new Date(h.effectiveFrom).toLocaleDateString('en-GB')} · 1 {h.baseCurrency} = {fmtRate(h.rate)} {h.quoteCurrency}{h.groupWide ? ' · group' : ''}{h.setBy ? ` · ${h.setBy}` : ''}{h.note ? ` · ${h.note}` : ''}
            </Typography>
          ))}
        </Box>
      )}
    </Stack>
  );
}

/**
 * Revenue display currency. With a company rate set by Finance, figures
 * convert automatically and a personal rate is optional; without one, the
 * user's own rate for today is required.
 */
export function CurrencyDialog({ open, onClose, hideCompanyRates = false }) {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [currency, setCurrency] = useState('USD');
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pref, setPref] = useState(null);

  const expired = currencyRateExpired(user);
  useEffect(() => {
    if (!open) return;
    setCurrency(user?.displayCurrency || 'USD');
    // Personal rates are daily: yesterday's rate has to be re-entered, not carried over.
    setRate(user?.usdTzsRate && !expired ? String(user.usdTzsRate) : '');
    setError('');
    api.get('/preferences/currency', { _silent: true }).then((r) => setPref(r.data.data)).catch(() => setPref(null));
  }, [open, user?.displayCurrency, user?.usdTzsRate, expired]);

  const companyRate = pref?.companyUsdRate || null;
  const value = Number(rate);
  const hasRate = rate !== '' && Number.isFinite(value) && value > 0;
  const canSave = hasRate || (!!companyRate && rate === '');
  const save = async () => {
    if (!canSave) { setError('Enter the exchange rate before switching currency.'); return; }
    setSaving(true); setError('');
    try {
      await api.put('/preferences/currency', { currency, rate: hasRate ? value : null }, { _silent: true });
      await refreshUser?.();
      toast.success(`Figures now shown in ${currency}`);
      onClose?.();
      // Every open dashboard re-reads its figures in the new currency.
      window.location.reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save the currency');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>Currency & exchange rates</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {companyRate ? (
            <Alert severity="info" sx={{ borderRadius: 2 }}>
              Company rate set by Finance: <b>1 USD = {fmtRate(companyRate)} TZS</b>. Figures convert with it automatically; enter your own rate only to use a different one today.
            </Alert>
          ) : expired ? (
            <Alert severity="warning" sx={{ borderRadius: 2 }}>
              Exchange rates change daily and Finance has not set a company rate. Enter today&apos;s rate to keep viewing figures in {user.displayCurrency}
              {user.usdTzsRate ? ` (last rate: 1 USD = ${fmtRate(user.usdTzsRate)} TZS)` : ''}.
            </Alert>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Choose the currency for revenue, costs and profit. Finance has not set a company rate yet, so enter today&apos;s rate.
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
            label={companyRate ? 'My rate for today (optional)' : 'Exchange rate'}
            required={!companyRate}
            value={rate}
            onChange={(e) => { setRate(e.target.value.replace(/[^0-9.]/g, '')); setError(''); }}
            inputProps={{ inputMode: 'decimal' }}
            InputProps={{
              startAdornment: <InputAdornment position="start">1 USD =</InputAdornment>,
              endAdornment: <InputAdornment position="end">TZS</InputAdornment>,
            }}
            helperText={hasRate ? `1 TZS = ${(1 / value).toFixed(6)} USD` : companyRate ? 'Leave empty to use the company rate' : "Required — today's rate: how many Tanzanian shillings make one US dollar"}
            error={!!error}
          />
          {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
          {pref?.canManageFx && !hideCompanyRates && (<><Divider /><CompanyRates onSaved={() => api.get('/preferences/currency', { _silent: true }).then((r) => setPref(r.data.data)).catch(() => {})} /></>)}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button color="inherit" onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving || !canSave} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          Show in {currency}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Top-bar shortcut, shown only to people allowed to see revenue. */
export function CurrencySwitcher() {
  const { user, moduleVisibility } = useAuth();
  const [open, setOpen] = useState(false);
  // The Exchange Rates module can be switched off in Settings.
  const canChoose = !!user?.canChooseCurrency && moduleVisibility?.fx !== false;
  const expired = canChoose && currencyRateExpired(user);
  // A new day means a new personal rate — but only ask when Finance has not
  // set a company rate, since figures convert with that automatically.
  useEffect(() => {
    if (!expired) return;
    const key = `fleetops:fx-prompt:${user.id}:${new Date().toDateString()}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage blocked: still check */ }
    api.get('/preferences/currency', { _silent: true })
      .then((r) => { if (!r.data?.data?.companyUsdRate) setOpen(true); })
      .catch(() => {});
  }, [expired, user?.id]);
  if (!canChoose) return null;
  const current = user.displayCurrency;
  return (
    <>
      <Tooltip title={current ? `Figures in ${current}${user.usdTzsRate && !expired ? ` · 1 USD = ${fmtRate(user.usdTzsRate)} TZS` : ''}` : 'Currency & exchange rates'}>
        <IconButton color="inherit" size="small" onClick={() => setOpen(true)}>
          <PaymentsIcon fontSize="small" />
          <Chip size="small" label={current || 'FX'} sx={{ ml: 0.5, height: 20, fontSize: 11, fontWeight: 700 }} />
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
  const [canManage, setCanManage] = useState(false);
  useEffect(() => { api.get('/preferences/currency', { _silent: true }).then((r) => setCanManage(!!r.data?.data?.canManageFx)).catch(() => {}); }, []);
  const current = user?.displayCurrency;
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip color={current ? 'primary' : 'default'} label={current ? `Showing ${current}` : 'TZS (company rate) or recorded currency'} sx={{ fontWeight: 700 }} />
        {user?.usdTzsRate && !currencyRateExpired(user) && <Chip variant="outlined" label={`My rate: 1 USD = ${fmtRate(user.usdTzsRate)} TZS`} sx={{ fontWeight: 700 }} />}
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Applies to Executive and Finance dashboards, Cargo Analytics, the cargo registers and trip profitability. Finance sets the company exchange rates here too.
      </Typography>
      <Box><Button variant="contained" disableElevation onClick={() => setOpen(true)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>My display currency</Button></Box>
      {canManage && <><Divider /><CompanyRates /></>}
      <CurrencyDialog open={open} onClose={() => setOpen(false)} hideCompanyRates={canManage} />
    </Stack>
  );
}
