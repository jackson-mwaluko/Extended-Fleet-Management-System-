/*
 * Exchange-rate status shared by the Finance pages: which currencies are in
 * use, the rates on file, and the currencies figures can be shown in.
 */
import { useEffect, useState } from 'react';
import { MenuItem, TextField } from '@mui/material';
import { api } from '../../api/client.js';

// One fetch per minute is plenty: rates change rarely.
const fxCache = { at: 0, data: null, pending: null };
export async function loadFxStatus() {
  if (fxCache.data && Date.now() - fxCache.at < 60000) return fxCache.data;
  if (!fxCache.pending) {
    fxCache.pending = Promise.resolve(api.get('/finance/fx-status', { _silent: true }))
      .then((r) => { fxCache.data = r?.data?.data || null; fxCache.at = Date.now(); return fxCache.data; })
      .catch(() => null)
      .finally(() => { fxCache.pending = null; });
  }
  return fxCache.pending;
}

/** After Finance saves a rate, the next page reads the new status. */
export function invalidateFxStatus() { fxCache.at = 0; fxCache.data = null; }

export function useFxStatus() {
  const [s, setS] = useState(fxCache.data);
  useEffect(() => { let live = true; loadFxStatus().then((d) => { if (live) setS(d); }); return () => { live = false; }; }, []);
  return s;
}

/** TZS, USD and every other currency Finance has a rate for. */
export function viewCurrencies(status) {
  const withRate = (status?.rates || []).map((r) => r.currency).filter((c) => c && c !== 'TZS' && c !== 'USD').sort();
  return ['TZS', 'USD', ...withRate];
}

/**
 * "Show figures in": any currency with a rate on file, not only TZS and USD,
 * so a Zambian operation can read its costs and revenue in ZMW.
 */
export function ViewCurrencySelect({ emptyLabel = 'Company', value, ...props }) {
  const status = useFxStatus();
  const list = viewCurrencies(status);
  if (value && !list.includes(value)) list.push(value);
  return (
    <TextField select size="small" value={value} {...props}>
      <MenuItem value="">{emptyLabel}</MenuItem>
      {list.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
    </TextField>
  );
}
