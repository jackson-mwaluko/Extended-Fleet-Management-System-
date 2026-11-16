import { alpha } from '@mui/material/styles';
import { getActingCompany } from '../../../api/client.js';
import { pretty, money } from '../_shared.js';

export { pretty, money };

export const CARGO_STATUSES = ['ALLOCATED', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED', 'CLOSED', 'CANCELLED'];
export const CARGO_ACTIVE = ['ALLOCATED', 'LOADED', 'IN_TRANSIT', 'ARRIVED'];

// ARRIVED is stored as-is but shown to users as "Awaiting offload".
export const CARGO_STATUS_LABELS = {
  ALLOCATED: 'Allocated', LOADED: 'Loaded', IN_TRANSIT: 'In transit', ARRIVED: 'Awaiting offload',
  OFFLOADED: 'Offloaded', CLOSED: 'Closed', CANCELLED: 'Cancelled',
};

export function cargoStatusLabel(status) {
  return CARGO_STATUS_LABELS[status] || pretty(status);
}
export const CONTAINER_SIZES = ['C20', 'C40', 'LOOSE'];
export const DIRECTIONS = ['NB', 'SB'];

export const DIRECTION_LABELS = {
  NB: 'NORTH BOUND',
  SB: 'SOUTH BOUND',
};

export function formatDirection(value) {
  if (!value) return '—';
  return DIRECTION_LABELS[value] || String(value).replace(/_/g, ' ');
}

/** Uppercase operational labels; trim and collapse whitespace. */
export function normalizeMasterText(value) {
  if (value == null) return '';
  return String(value).trim().replace(/\s+/g, ' ').toUpperCase();
}

export function formatDays(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  return `${n} day${n === 1 ? '' : 's'}`;
}

export const cargoStatusColor = (s) => ({
  ALLOCATED: 'info',
  LOADED: 'warning',
  IN_TRANSIT: 'primary',
  ARRIVED: 'secondary',
  OFFLOADED: 'success',
  CLOSED: 'default',
  CANCELLED: 'error',
}[s] || 'default');

export const softCard = {
  borderRadius: '16px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

export const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 700 };

/** Consistent Allocate / cargo form controls (small outlined fields, equal input height). */
export const cargoTextFieldProps = { size: 'small', fullWidth: true };

export const cargoFormAutocompleteSx = {
  '& .MuiOutlinedInput-root': {
    minHeight: 40,
    alignItems: 'center',
  },
};

export function requireCompanyId() {
  const id = getActingCompany();
  if (!id || id === 'ALL') return null;
  return id;
}

export function shipmentRef(row) {
  return row?.shipmentNumber || row?.number || '—';
}

export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

export function fmtDateInput(v) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
