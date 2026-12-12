/*
 * Pick a petrol station the company works with, anywhere in Fleet (fuel
 * requests, issuing, prep). Each option shows how the station is paid, the
 * price per litre and the credit left; picking one hands back everything so
 * the form can fill itself. Typing a name that is not on the list still works.
 */
import { useEffect, useState } from 'react';
import { Autocomplete, Box, Stack, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { priceBlocked, priceStatusText } from '../../pages/fuel/stationPricing.js';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const TERM = { CREDIT: 'Credit', CASH: 'Cash', CARD: 'Card', VOUCHER: 'Voucher' };
// How a station is usually paid → how the fill is recorded.
export const PAID_BY_TERM = { CREDIT: 'ACCOUNT', CASH: 'CASH', CARD: 'FUEL_CARD', VOUCHER: 'VOUCHER' };

let cache = null;
let pending = null;
/** Active stations for the current company (fetched once, shared by every picker). */
export function loadStationOptions({ fresh = false } = {}) {
  if (fresh) { cache = null; pending = null; }
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = api.get('/fleet/fuel-module/stations/options', { _silent: true })
      .then((r) => { if (!Array.isArray(r.data?.data)) throw new Error('no list'); cache = r.data.data; return cache; })
      // Older servers / narrower access: fall back to the plain station list.
      .catch(() => api.get('/fleet/fuel-module/stations', { _silent: true })
        .then((r) => { cache = (Array.isArray(r.data?.data) ? r.data.data : []).map((s) => ({ ...s, prices: s.currentPrice ? { DIESEL: { pricePerLitre: Number(s.currentPrice.pricePerLitre), currency: s.currentPrice.currency } } : {} })); return cache; })
        .catch(() => { pending = null; return []; }));
  }
  return pending;
}
export function clearStationOptions() { cache = null; pending = null; }

/** The price to use at a station for a fuel type (falls back to diesel, then any). */
export function stationPrice(station, fuelType = 'DIESEL') {
  const p = station?.prices || {};
  return p[fuelType] || p.DIESEL || Object.values(p)[0] || null;
}

/** One line about a station: brand, place, how it is paid, price. */
export function stationSummary(s) {
  if (!s) return '';
  const price = stationPrice(s);
  if (s.fromRoute) return [s.town || s.region, `on ${s.routes?.length ? s.routes.join(', ') : 'a route'}`, price ? `${price.currency} ${fmt(price.pricePerLitre)}/L` : null, 'not in the station list yet'].filter(Boolean).join(' · ');
  return [s.brand, s.town || s.region, (s.paymentTerms || []).map((t) => TERM[t] || t).join('/'), price ? `${price.currency} ${fmt(price.pricePerLitre)}/L` : null, creditText(s)].filter(Boolean).join(' · ');
}

/** "TZS 250,000 credit left of 1,000,000" or null. */
export function creditText(s) {
  if (!s || s.creditLimit == null) return null;
  return `${s.currency} ${fmt(Math.max(0, s.creditAvailable))} credit left of ${fmt(s.creditLimit)}`;
}

function Option({ s }) {
  const price = stationPrice(s);
  const low = s.creditLimit > 0 && s.creditAvailable / s.creditLimit < 0.3;
  const ps = s.priceStatus && s.priceStatus.state !== 'OK' ? priceStatusText(s.priceStatus) : null;
  return (
    <Stack sx={{ minWidth: 0, py: 0.25 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 14 }}>{s.name}</Typography>
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
        {s.fromRoute
          ? [s.town || s.region, s.routes?.length ? `on ${s.routes.join(', ')}` : null, price ? `${price.currency} ${fmt(price.pricePerLitre)}/L` : null].filter(Boolean).join(' · ')
          : [s.brand, s.town || s.region, (s.paymentTerms || []).map((t) => TERM[t] || t).join('/'), price ? `${price.currency} ${fmt(price.pricePerLitre)}/L` : null].filter(Boolean).join(' · ')}
      </Typography>
      {(s.creditLimit != null || s.contractExpired || ps) && (
        <Stack direction="row" spacing={1} sx={{ mt: 0.25 }}>
          {s.creditLimit != null && (
            <Box component="span" sx={{ fontSize: 11.5, fontWeight: 800, px: 0.75, borderRadius: '6px', color: low ? 'error.dark' : 'success.dark', bgcolor: (t) => alpha(low ? t.palette.error.main : t.palette.success.main, 0.12) }}>
              {creditText(s)}
            </Box>
          )}
          {ps && <Box component="span" sx={{ fontSize: 11.5, fontWeight: 800, px: 0.75, borderRadius: '6px', color: `${ps.tone}.dark`, bgcolor: (t) => alpha(t.palette[ps.tone].main, 0.14) }}>{ps.label}</Box>}
          {s.contractExpired && <Box component="span" sx={{ fontSize: 11.5, fontWeight: 800, px: 0.75, borderRadius: '6px', color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.14) }}>contract ended</Box>}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * @param value     the station name shown in the box
 * @param stationId the picked station's id, if any
 * @param onChange  (station | null, typedName) => void
 */
export default function StationPicker({ value, stationId = null, onChange, label = 'Station', size = 'small', helperText, placeholder = 'Pick a station or type a name', fullWidth = true, disabled }) {
  const [options, setOptions] = useState(cache || []);
  useEffect(() => { let live = true; loadStationOptions().then((l) => { if (live) setOptions(Array.isArray(l) ? l : []); }); return () => { live = false; }; }, []);
  const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const picked = (stationId && options.find((s) => s.id === stationId)) || (value ? options.find((s) => sameName(s.name, value)) : null) || null;
  const typedNew = !!String(value || '').trim() && !picked;
  const help = helperText ?? (picked ? stationSummary(picked) : typedNew ? 'New station, not in the list: it is kept as typed. Enter its price.' : undefined);
  return (
    <Autocomplete
      freeSolo
      disabled={disabled}
      fullWidth={fullWidth}
      options={options}
      groupBy={(o) => (o.fromRoute ? 'Typed on routes, not in the list yet' : 'Station list')}
      noOptionsText="No stations yet: type the station name"
      openOnFocus
      value={picked || value || null}
      inputValue={value || ''}
      onInputChange={(_, text, reason) => { if (reason === 'input' || reason === 'clear') onChange(null, text); }}
      onChange={(_, v) => { if (v && typeof v === 'object') onChange(v, v.name); else onChange(null, v || ''); }}
      getOptionDisabled={(o) => priceBlocked(o)}
      getOptionLabel={(o) => (typeof o === 'string' ? o : o?.name || '')}
      isOptionEqualToValue={(o, v) => (typeof v === 'string' ? sameName(o.name, v) : (o.id && o.id === v?.id) || (!o.id && sameName(o.name, v?.name)))}
      filterOptions={(opts, { inputValue }) => { const q = inputValue.trim().toLowerCase(); return q ? opts.filter((s) => [s.name, s.brand, s.town, s.region].filter(Boolean).join(' ').toLowerCase().includes(q)) : opts; }}
      renderOption={(props, s) => { const { key, ...rest } = props; return <li key={s.id || `route:${s.name}`} {...rest}><Option s={s} /></li>; }}
      renderInput={(params) => <TextField {...params} size={size} label={label} placeholder={placeholder} helperText={help} />}
    />
  );
}
