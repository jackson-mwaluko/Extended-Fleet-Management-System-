/*
 * Exchange rates for fuel: Finance's rates (TZS per 1 unit), read through the
 * Fuel module so fuel officers can convert a station price into the currency
 * they pay in, and a fill into the currency of a station's credit.
 */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

const cache = { at: 0, data: null, pending: null };

/** The rates, fetched at most once a minute. */
export async function loadFuelRates() {
  if (cache.data && Date.now() - cache.at < 60000) return cache.data;
  if (!cache.pending) {
    cache.pending = Promise.resolve(api.get('/fleet/fuel-module/fx-rates', { _silent: true }))
      .then((r) => { const list = r?.data?.data?.rates; cache.data = Array.isArray(list) ? list : []; cache.at = Date.now(); return cache.data; })
      .catch(() => [])
      .finally(() => { cache.pending = null; });
  }
  return cache.pending;
}

export function clearFuelRates() { cache.at = 0; cache.data = null; }

export function useFuelRates(enabled = true) {
  const [rates, setRates] = useState(cache.data || []);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    loadFuelRates().then((r) => { if (live) setRates(r || []); });
    return () => { live = false; };
  }, [enabled]);
  return rates;
}

const up = (c) => String(c || 'TZS').toUpperCase();
const tzsPer = (ccy, rates) => (up(ccy) === 'TZS' ? 1 : Number((rates || []).find((r) => up(r.currency) === up(ccy))?.tzsPerUnit) || null);

/** `amount` in `from` as `to`, or null when a rate is missing. */
export function convertMoney(amount, from, to, rates) {
  if (amount == null || amount === '' || !Number.isFinite(Number(amount))) return null;
  if (up(from) === up(to)) return Number(amount);
  const a = tzsPer(from, rates);
  const b = tzsPer(to, rates);
  if (!a || !b) return null;
  return (Number(amount) * a) / b;
}

/** Round money for a form: whole units from 1,000 up, else 2 decimals. */
export const roundMoney = (n) => (n == null ? n : Math.abs(n) >= 1000 ? Math.round(n) : Math.round(n * 100) / 100);

/** "1 USD = 2,500 TZS", for the pair, or null without a rate. */
export function rateLine(from, to, rates) {
  const r = convertMoney(1, from, to, rates);
  if (r == null) return null;
  const big = r >= 1;
  const [a, b, v] = big ? [up(from), up(to), r] : [up(to), up(from), 1 / r];
  return `1 ${a} = ${v.toLocaleString(undefined, { maximumFractionDigits: v < 10 ? 4 : 2 })} ${b}`;
}

/** Currencies to offer: the usual ones and any with a rate on file. */
export function fuelCurrencies(rates, base = ['TZS', 'USD', 'ZMW', 'KES', 'CDF', 'MWK', 'UGX']) {
  return [...new Set([...base, ...(rates || []).map((r) => up(r.currency))])];
}

/**
 * Add up amounts in mixed currencies as `to`. Returns { total, missing }:
 * amounts with no rate are left out and their currencies listed.
 */
export function sumIn(items, to, rates) {
  let total = 0;
  const missing = new Set();
  for (const { amount, currency } of items) {
    if (!(Number(amount) > 0)) continue;
    const v = convertMoney(amount, currency || to, to, rates);
    if (v == null) missing.add(up(currency)); else total += v;
  }
  return { total, missing: [...missing] };
}
