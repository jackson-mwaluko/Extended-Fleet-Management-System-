/*
 * Shared pieces for the accounting pages (ledgers, bank reconciliation,
 * financial statements, business overview): the period bar, Excel
 * downloads and amount formatting.
 */
import { Stack, Typography } from '@mui/material';
import { api } from '../../api/client.js';
import { errorText, fmt, isoDay } from './_ui.jsx';
import { DateField, PresetPills, ViewCurrencySelect, pageFieldSx } from './modernUi.jsx';

/** Accounting amounts: two decimals, negatives in brackets. */
export const amt = (n) => {
  if (n == null || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${s})` : s;
};
/** Whole units for headline figures. */
export const whole = (n) => (n == null ? '—' : fmt(Math.round(Number(n))));

/** Download an .xlsx from a Finance endpoint. */
export async function downloadXlsx(url, params, filename, toast) {
  try {
    const res = await api.get(url, { params: { ...params, format: 'xlsx' }, responseType: 'blob', _silent: true });
    const href = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename || `export-${isoDay()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  } catch (e) {
    toast?.error(errorText(e, 'Export failed'));
  }
}

/** Download a report from a Finance endpoint as Excel (`xlsx`) or PDF (`pdf`). */
export async function downloadReport(url, params, filename, toast, format = 'xlsx') {
  try {
    const res = await api.get(url, { params: { ...params, format }, responseType: 'blob', _silent: true });
    const href = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename || `export-${isoDay()}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
    return true;
  } catch (e) {
    toast?.error(errorText(e, 'Export failed'));
    return false;
  }
}

/** Presets, from and to dates, and (optionally) the reporting currency. */
export function PeriodToolbar({ period, setPeriod, currency = false, currencyLabel = 'Company', asAt = false, children }) {
  return (
    <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
      {!asAt && <PresetPills period={period} setPeriod={setPeriod} />}
      {!asAt && <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />}
      <DateField label={asAt ? 'As at' : 'To'} value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
      {currency && (
        <ViewCurrencySelect
          emptyLabel={currencyLabel} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))}
          SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 140 }}
        />
      )}
      <Stack direction="row" spacing={1} sx={{ flex: 1, justifyContent: { lg: 'flex-end' } }}>{children}</Stack>
    </Stack>
  );
}

/** Documents left out for want of an exchange rate. */
export function UnconvertedNote({ unconverted, skipped }) {
  const list = Object.entries(unconverted || {});
  if (!list.length) return null;
  return (
    <Typography variant="caption" color="warning.main" display="block" sx={{ mb: 1.5, fontWeight: 700 }}>
      {skipped} document{skipped === 1 ? '' : 's'} in {list.map(([c]) => c).join(', ')} left out: there is no exchange rate for {list.length === 1 ? 'that currency' : 'those currencies'}. Finance sets rates under Settings.
    </Typography>
  );
}

/*
 * Where an account in the statements opens: customers' and suppliers'
 * balances open their ledgers, a bank or cash account its reconciliation.
 */
export function accountLink(key) {
  const k = String(key || '');
  if (k === 'AR' || k === 'REVENUE') return '/finance/ledgers/customers';
  if (k === 'AP' || k === 'FUEL_PAYABLE') return '/finance/ledgers/vendors';
  if (k.startsWith('CASH:')) return `/finance/bank-reconciliation?account=${encodeURIComponent(k.slice(5))}`;
  return null;
}
export const FLOW_LINK = {
  'Received from customers': '/finance/ledgers/customers',
  'Paid to suppliers': '/finance/ledgers/vendors',
  'Operating expenses paid': '/finance/expenses',
  'Other receipts and payments': '/finance/cash',
};
/** A ledger opened at one customer or supplier, found by name. */
export const ledgerFor = (side, name) => `/finance/ledgers/${side}?name=${encodeURIComponent(name || '')}`;
