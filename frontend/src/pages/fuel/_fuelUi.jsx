/*
 * Shared bits for the Fuel module tabs: labels, colours, the access hook and
 * Excel export. Tables and cards come from the Finance page kit (modernUi).
 */
import { Box, Button, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { errorText, fmt, isoDay } from '../finance/_ui.jsx';

export { fmt, fmtDate, errorText, isoDay } from '../finance/_ui.jsx';

export const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();
export const cap = (s) => pretty(s).replace(/^\w/, (x) => x.toUpperCase());
export const litres = (v, d = 0) => (v == null ? '—' : `${fmt(v, d)} L`);
export const money = (v, ccy) => (v == null ? '—' : `${fmt(v)}${ccy ? ` ${ccy}` : ''}`);
export const hoursText = (h) => (h == null ? '—' : h < 24 ? `${fmt(h, 1)} h` : `${fmt(h / 24, 1)} days`);
export const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' };

/** A small coloured label. `tone` is a theme palette key. */
export function Tag({ tone = 'primary', children, title }) {
  const tag = (
    <Box
      component="span"
      sx={{
        px: 0.85, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', display: 'inline-block',
        color: (t) => t.palette[tone]?.dark || t.palette.text.secondary,
        bgcolor: (t) => alpha(t.palette[tone]?.main || t.palette.text.primary, 0.13),
      }}
    >
      {children}
    </Box>
  );
  return title ? <Tooltip title={title} arrow>{tag}</Tooltip> : tag;
}

export const LOSS_STATUS = {
  DETECTED: ['Detected', 'warning'],
  UNDER_REVIEW: ['Under review', 'info'],
  DRIVER_NOTIFIED: ['Driver asked', 'info'],
  CONFIRMED: ['Confirmed', 'error'],
  READY_FOR_HR: ['Ready for HR', 'secondary'],
  RECOVERING: ['Recovering', 'primary'],
  RECOVERED: ['Recovered', 'success'],
  WAIVED: ['Waived', 'success'],
  WRITTEN_OFF: ['Written off', 'error'],
  SENT_TO_WORKSHOP: ['Workshop', 'warning'],
};
export const LOSS_CAUSES = [
  ['OVER_CONSUMPTION', 'Over-consumption'], ['SIPHONING', 'Siphoning / theft'], ['UNAUTHORISED_FILL', 'Unauthorised fill'], ['ROUTE_DEVIATION', 'Route deviation'],
  ['EXCESS_IDLING', 'Excess idling'], ['MECHANICAL', 'Mechanical fault'], ['DATA_ERROR', 'Data error'], ['OTHER', 'Other'],
];
export const causeLabel = (c) => LOSS_CAUSES.find(([k]) => k === c)?.[1] || cap(c);
export const TERM_LABEL = { CREDIT: 'Credit', CASH: 'Cash', CARD: 'Card', VOUCHER: 'Voucher' };
export const TERM_TONE = { CREDIT: 'secondary', CASH: 'success', CARD: 'info', VOUCHER: 'primary' };
export const PREP_METHODS = [['DEPOT', 'Company depot'], ['CREDIT_STATION', 'Station on credit'], ['CASH', 'Cash at station'], ['VOUCHER', 'Voucher'], ['CARD', 'Fuel card']];

export function LossStatus({ status }) {
  const [label, tone] = LOSS_STATUS[status] || [cap(status), 'primary'];
  return <Tag tone={tone}>{label}</Tag>;
}

/** Over-ratio: 1.00 is exactly as expected. */
export function Ratio({ value }) {
  if (value == null) return '—';
  const v = Number(value);
  const tone = v > 1.1 ? 'error' : v > 1.03 ? 'warning' : 'success';
  return <Tag tone={tone} title={`${fmt((v - 1) * 100, 1)}% ${v >= 1 ? 'above' : 'below'} expected`}>{fmt(v, 2)}×</Tag>;
}

/** What this user can do in the Fuel module. */
export function useFuelAccess() {
  const res = useApiData('/fleet/fuel-module/access');
  const p = res.data?.permissions || {};
  const finance = !!res.data?.finance;
  const has = (...keys) => keys.some((k) => p[k]);
  const ops = has('fleet.fuel.view', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile', 'fleet.fuel.prep', 'fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.loss.approve', 'fleet.fuel.settings');
  return {
    loading: res.loading,
    error: res.error,
    has,
    finance,
    role: res.data?.role,
    ops,
    any: ops || finance || has('fleet.fuel.request', 'fleet.fuel.loss.explain', 'fleet.fuel.recovery.manage'),
  };
}

/** Download one of the module's Excel exports. */
export async function exportFuel(kind, params, toast) {
  try {
    const res = await api.get(`/fleet/fuel-module/export/${kind}`, { params, responseType: 'blob', _silent: true });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fuel-${kind}-${isoDay()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast?.error(errorText(e, 'Export failed'));
  }
}

export function ExportButton({ kind, params, toast, label = 'Export' }) {
  return <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={() => exportFuel(kind, params, toast)} sx={btnSx}>{label}</Button>;
}

/** Label + value pair for detail panels. */
export function Fact({ label, children }) {
  return (
    <Stack spacing={0.25} sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ wordBreak: 'break-word' }}>{children ?? '—'}</Typography>
    </Stack>
  );
}
