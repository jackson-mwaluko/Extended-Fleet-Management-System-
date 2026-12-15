/*
 * Shared building blocks for the Finance module pages: the page shell,
 * period picker, money formatting, status chips, a config-driven form
 * dialog, a reason prompt and a compact data table.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useMemo, useState } from 'react';
import {
  Box, Button, Card, Chip, DialogContent, FormControlLabel, Grid, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import { Deck, Hero } from '../../components/dashboard/commandUi.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { settingsHeaderGrey } from '../settings/_ui.jsx';
import { Bone, useShimmer } from '../../components/common/Shimmer.jsx';

export const COST_GROUPS = {
  FUEL: 'Fuel',
  DRIVER: 'Driver allowances & trip costs',
  BORDER: 'Border, transit & permits',
  LOADING: 'Loading & offloading',
  WORKSHOP: 'Workshop & maintenance',
  COMPLIANCE: 'Compliance (insurance, licences)',
  FINES: 'Fines (company paid)',
  ADMINISTRATION: 'Administration & communications',
  PROCUREMENT: 'Procurement',
  OTHER: 'Other',
};
export const COST_GROUP_OPTIONS = Object.entries(COST_GROUPS).map(([value, label]) => ({ value, label }));
export const CURRENCY_OPTIONS = ['TZS', 'USD', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'EUR'].map((c) => ({ value: c, label: c }));
export const METHOD_OPTIONS = [
  { value: 'BANK', label: 'Bank transfer' }, { value: 'CASH', label: 'Cash' },
  { value: 'MOBILE_MONEY', label: 'Mobile money' }, { value: 'CHEQUE', label: 'Cheque' },
];

/* ── Formatting ───────────────────────────────────────────────────────────── */

export const fmt = (n, digits = 0) => (n == null || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const fmtMoney = (n, currency) => (n == null ? '—' : `${currency ? `${currency} ` : ''}${fmt(n, Math.abs(Number(n)) < 1000 ? 2 : 0)}`);
export const compact = (n) => {
  const v = Number(n || 0);
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return fmt(v);
};
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const isoDay = (d = new Date()) => new Date(d).toISOString().slice(0, 10);
export const errorText = (e, fallback) => e?.response?.data?.message || fallback;

/* ── Status chips ─────────────────────────────────────────────────────────── */

const STATUS_TONE = {
  DRAFT: 'default', SUBMITTED: 'info', VERIFIED: 'secondary', APPROVED: 'primary', ISSUED: 'info',
  PARTIALLY_PAID: 'warning', PAID: 'success', CANCELLED: 'default', REJECTED: 'error', REVERSED: 'default',
  OPEN: 'success', CLOSED: 'default', OVERDUE: 'error',
};
export function StatusChip({ status, overdue = false }) {
  const label = overdue ? 'OVERDUE' : status;
  return <Chip size="small" label={String(label || '').replace(/_/g, ' ').toLowerCase()} color={STATUS_TONE[label] || 'default'} variant={['DRAFT', 'CANCELLED', 'REVERSED', 'CLOSED'].includes(label) ? 'outlined' : 'filled'} sx={{ textTransform: 'capitalize', fontWeight: 700 }} />;
}

export function Money({ value, currency, tone = 'auto', bold = false }) {
  const n = Number(value);
  const color = tone === 'auto' ? (n < 0 ? 'error.main' : 'text.primary') : tone;
  return <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: bold ? 800 : 500, color, whiteSpace: 'nowrap', fontSize: 'inherit' }}>{fmtMoney(value, currency)}</Typography>;
}

/* ── Page shell & sections ────────────────────────────────────────────────── */

export function FinanceShell({ title, subtitle, actions, refreshing, onRefresh, children }) {
  return (
    <Deck label={title}>
      <Hero kicker="Finance" title={title} lede={subtitle} actions={actions} refreshing={refreshing} onRefresh={onRefresh} refreshLabel="Refresh" />
      <Box sx={{
        '& .MuiOutlinedInput-root': { borderRadius: '12px' },
        '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none', fontWeight: 700 },
      }}
      >
        {children}
      </Box>
    </Deck>
  );
}

export function Section({ title, action, children, sx }) {
  return (
    <Card sx={{ mb: 2, overflow: 'hidden', borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08), boxShadow: 'none', ...sx }}>
      {(title || action) && (
        <Box sx={{ px: 2, py: 1.25, background: (t) => settingsHeaderGrey(t), borderBottom: 1, borderColor: 'divider' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
            <Typography fontWeight={850} variant="subtitle2">{title}</Typography>
            {action}
          </Stack>
        </Box>
      )}
      <Box>{children}</Box>
    </Card>
  );
}

export function Kpi({ label, value, hint, tone, loading = false }) {
  const shimmer = useShimmer(loading);
  if (shimmer) {
    return (
      <Card sx={{ p: 2, height: '100%', boxSizing: 'border-box', borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08), boxShadow: 'none' }}>
        <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
        <Bone w="60%" h={26} sx={{ mt: 0.75 }} /><Bone w="45%" h={12} sx={{ mt: 0.75 }} />
      </Card>
    );
  }
  return (
    <Card sx={{ p: 2, height: '100%', boxSizing: 'border-box', borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08), boxShadow: 'none' }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography sx={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', color: tone || 'text.primary', mt: 0.5 }}>{value}</Typography>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Card>
  );
}

export function KpiRow({ items }) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      {items.map((k) => <Grid item xs={6} md={12 / Math.min(items.length, 4)} lg={12 / Math.min(items.length, 6)} key={k.label}><Kpi {...k} /></Grid>)}
    </Grid>
  );
}

/* ── Period & currency picker ─────────────────────────────────────────────── */

const startOfMonth = (offset = 0) => { const d = new Date(); return isoDay(new Date(Date.UTC(d.getFullYear(), d.getMonth() + offset, 1))); };
const endOfMonth = (offset = 0) => { const d = new Date(); return isoDay(new Date(Date.UTC(d.getFullYear(), d.getMonth() + offset + 1, 0))); };
export const PRESETS = {
  month: { label: 'This month', from: () => startOfMonth(0), to: () => isoDay() },
  last: { label: 'Last month', from: () => startOfMonth(-1), to: () => endOfMonth(-1) },
  quarter: { label: 'Last 3 months', from: () => startOfMonth(-2), to: () => isoDay() },
  year: { label: 'This year', from: () => `${new Date().getFullYear()}-01-01`, to: () => isoDay() },
};

export function usePeriod(initial = 'month', search = null) {
  const [period, setPeriod] = useState(() => {
    const readDate = (key) => {
      const value = search?.get(key);
      return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : null;
    };
    const from = readDate('from');
    const to = readDate('to');
    return { preset: from || to ? null : initial, from: from || PRESETS[initial].from(), to: to || PRESETS[initial].to(), currency: '' };
  });
  const params = useMemo(() => ({ from: period.from, to: period.to, ...(period.currency ? { currency: period.currency } : {}) }), [period]);
  return { period, setPeriod, params };
}

export function PeriodBar({ period, setPeriod, showCurrency = true, children }) {
  const pick = (preset) => preset && setPeriod((p) => ({ ...p, preset, from: PRESETS[preset].from(), to: PRESETS[preset].to() }));
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
      <ToggleButtonGroup size="small" exclusive value={period.preset} onChange={(_, v) => pick(v)}>
        {Object.entries(PRESETS).map(([k, p]) => <ToggleButton key={k} value={k} sx={{ textTransform: 'none', px: 1.5 }}>{p.label}</ToggleButton>)}
      </ToggleButtonGroup>
      <TextField size="small" type="date" label="From" value={period.from} onChange={(e) => setPeriod((p) => ({ ...p, preset: null, from: e.target.value }))} InputLabelProps={{ shrink: true }} />
      <TextField size="small" type="date" label="To" value={period.to} onChange={(e) => setPeriod((p) => ({ ...p, preset: null, to: e.target.value }))} InputLabelProps={{ shrink: true }} />
      {showCurrency && (
        <ViewCurrencySelect emptyLabel="Default" label="Currency" value={period.currency} onChange={(e) => setPeriod((p) => ({ ...p, currency: e.target.value }))} sx={{ minWidth: 120 }} />
      )}
      <Box sx={{ flex: 1 }} />
      {children}
    </Stack>
  );
}

/* ── Table ────────────────────────────────────────────────────────────────── */

/**
 * columns: [{ key, label, align, render(row) }]
 */
export function DataTable({ columns, rows, onRowClick, empty = 'Nothing to show for this period.', maxHeight = 560, rowKey = 'id', footer, loading = false }) {
  const shimmer = useShimmer(loading) && !rows.length;
  return (
    <TableContainer sx={{ maxHeight }}>
      <Table stickyHeader size="small" sx={{
        '& thead th': { fontWeight: 700, fontSize: 12, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary', bgcolor: 'background.paper', whiteSpace: 'nowrap' },
        '& tbody td': { borderColor: (t) => alpha(t.palette.divider, 0.55) },
      }}
      >
        <TableHead>
          <TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align || 'left'}>{c.label}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={row[rowKey] ?? i} hover onClick={onRowClick ? () => onRowClick(row) : undefined} sx={onRowClick ? { cursor: 'pointer' } : undefined}>
              {columns.map((c) => <TableCell key={c.key} align={c.align || 'left'}>{c.render ? c.render(row) : (row[c.key] ?? '—')}</TableCell>)}
            </TableRow>
          ))}
          {shimmer && Array.from({ length: 5 }, (_, i) => (
            <TableRow key={`shimmer-${i}`}>{columns.map((c, k) => <TableCell key={c.key} align={c.align || 'left'}><Bone w={['70%', '55%', '80%', '45%', '65%'][(i + k) % 5]} h={16} sx={{ display: 'inline-block', minWidth: 40 }} /></TableCell>)}</TableRow>
          ))}
          {!rows.length && !shimmer && (
            <TableRow><TableCell colSpan={columns.length}><Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{empty}</Typography></TableCell></TableRow>
          )}
          {footer}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/* ── Dialogs ──────────────────────────────────────────────────────────────── */

/**
 * A form from a field list: [{ name, label, type: text|number|date|select|switch|textarea, options, required, xs }].
 * onSubmit(values) returns a promise; errors are shown as a toast.
 */
export function FormDialog({ open, title, fields, initial = {}, submitLabel = 'Save', onClose, onSubmit, intro }) {
  const { toast } = useToast();
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [lastOpen, setLastOpen] = useState(false);
  if (open !== lastOpen) { setLastOpen(open); if (open) setValues(initial); }
  const set = (name, v) => setValues((s) => ({ ...s, [name]: v }));
  const missing = fields.filter((f) => f.required && (values[f.name] === undefined || values[f.name] === '' || values[f.name] === null));
  const submit = async () => {
    setSaving(true);
    try { await onSubmit(values); onClose(); } catch (e) { toast.error(errorText(e, 'Could not save')); } finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 850 }}>{title}</DialogTitle>
      <DialogContent dividers>
        {intro && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{intro}</Typography>}
        <Grid container spacing={1.5}>
          {fields.filter((f) => !f.hidden || !f.hidden(values)).map((f) => (
            <Grid item xs={12} sm={f.xs || 12} key={f.name}>
              {f.type === 'switch' ? (
                <FormControlLabel control={<Switch checked={!!values[f.name]} onChange={(e) => set(f.name, e.target.checked)} />} label={f.label} />
              ) : (
                <TextField
                  fullWidth
                  size="small"
                  label={f.label}
                  required={f.required}
                  type={['number', 'date'].includes(f.type) ? f.type : 'text'}
                  select={f.type === 'select'}
                  multiline={f.type === 'textarea'}
                  minRows={f.type === 'textarea' ? 2 : undefined}
                  value={values[f.name] ?? ''}
                  onChange={(e) => set(f.name, e.target.value)}
                  helperText={f.help}
                  InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
                >
                  {f.type === 'select' && [
                    ...(f.required ? [] : [<MenuItem key="__none" value="">—</MenuItem>]),
                    ...(f.options || []).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>),
                  ]}
                </TextField>
              )}
            </Grid>
          ))}
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving || missing.length > 0}>{saving ? 'Saving…' : submitLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Ask for a reason (reject, cancel, reverse). */
export function ReasonDialog({ open, title, label = 'Reason', confirmLabel = 'Confirm', onClose, onConfirm }) {
  return (
    <FormDialog
      open={open}
      title={title}
      fields={[{ name: 'reason', label, type: 'textarea', required: true }]}
      submitLabel={confirmLabel}
      onClose={onClose}
      onSubmit={(v) => onConfirm(v.reason)}
    />
  );
}

/** POST an action and toast the outcome; resolves true on success. */
export function useFinanceAction(onDone) {
  const { toast } = useToast();
  return async (url, body = {}, success = 'Saved') => {
    try {
      await api.post(url, body, { _silent: true });
      toast.success(success);
      onDone?.();
      return true;
    } catch (e) {
      toast.error(errorText(e, 'Action failed'));
      return false;
    }
  };
}

/** Download an Excel export. */
export async function downloadExport(kind, params, toast) {
  try {
    const res = await api.get(`/finance/export/${kind}`, { params, responseType: 'blob', _silent: true });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kind}-${isoDay()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast?.error(errorText(e, 'Export failed'));
  }
}

/* ── Trip filters (truck, route, customer, driver, status) ─────────────────── */

export const TRIP_STATUS_OPTIONS = ['ALLOCATED', 'IN_TRANSIT', 'AT_BORDER', 'ARRIVED', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED']
  .map((s) => ({ value: s, label: s.replace(/_/g, ' ').toLowerCase() }));

/** Filter state + the query params it adds. */
export function useTripFilters() {
  const [filters, setFilters] = useState({ vehicleId: '', routeId: '', clientId: '', driverId: '', status: '' });
  const params = useMemo(() => Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), [filters]);
  return { filters, setFilters, params };
}

export function TripFilterBar({ filters, setFilters, options, show = ['vehicleId', 'routeId', 'clientId', 'driverId', 'status'] }) {
  const defs = {
    vehicleId: { label: 'Truck', items: options?.vehicles },
    routeId: { label: 'Route', items: options?.routes },
    clientId: { label: 'Customer', items: options?.clients },
    driverId: { label: 'Driver', items: options?.drivers },
    status: { label: 'Trip status', items: TRIP_STATUS_OPTIONS.map((o) => ({ id: o.value, label: o.label })) },
  };
  const active = Object.values(filters).some(Boolean);
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
      {show.map((k) => (
        <TextField key={k} select size="small" label={defs[k].label} value={filters[k] || ''} onChange={(e) => setFilters((f) => ({ ...f, [k]: e.target.value }))} sx={{ minWidth: 160 }}>
          <MenuItem value="">All</MenuItem>
          {(defs[k].items || []).map((o) => <MenuItem key={o.id} value={o.id}>{o.label}</MenuItem>)}
        </TextField>
      ))}
      {active && <Button size="small" onClick={() => setFilters({ vehicleId: '', routeId: '', clientId: '', driverId: '', status: '' })}>Clear filters</Button>}
    </Stack>
  );
}

export const RECON_LABEL = {
  PENDING: 'Ready to reconcile', IN_PROGRESS: 'In progress', AWAITING_DOCUMENTS: 'Awaiting documents', AWAITING_APPROVAL: 'Awaiting approval',
  VARIANCE_IDENTIFIED: 'Variance identified', REQUIRES_REVIEW: 'Requires review', RECONCILED: 'Reconciled',
};
const RECON_TONE = { PENDING: 'info', IN_PROGRESS: 'info', AWAITING_DOCUMENTS: 'warning', AWAITING_APPROVAL: 'warning', VARIANCE_IDENTIFIED: 'error', REQUIRES_REVIEW: 'error', RECONCILED: 'success' };
export function ReconChip({ status, changed }) {
  if (!status) return <Typography variant="caption" color="text.secondary">Not delivered</Typography>;
  return <Chip size="small" color={changed ? 'warning' : RECON_TONE[status] || 'default'} variant={status === 'RECONCILED' && !changed ? 'outlined' : 'filled'} label={changed ? 'Changed since reconciled' : RECON_LABEL[status] || status} sx={{ fontWeight: 700 }} />;
}

export const perKm = (v) => (v == null ? '—' : fmt(v, Math.abs(Number(v)) < 100 ? 1 : 0));

export function Empty({ children }) {
  return <Typography variant="body2" color="text.secondary" sx={{ p: 3, textAlign: 'center' }}>{children}</Typography>;
}

/** Download an invoice as a PDF on the company letterhead (to send to the customer). */
export async function downloadInvoicePdf(id, number, toast) {
  try {
    const res = await api.get(`/finance/invoices/${id}/pdf`, { responseType: 'blob', _silent: true });
    const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${number || 'invoice'}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  } catch (e) {
    toast?.error?.(e?.response?.status === 404 ? 'Invoice not found' : 'Could not create the PDF');
    return false;
  }
}
