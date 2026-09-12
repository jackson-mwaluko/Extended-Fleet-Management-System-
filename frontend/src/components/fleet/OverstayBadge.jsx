import { Chip, Stack, Typography } from '@mui/material';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';

// V33 — one place that decides how a trip overstay status looks, so the driver
// dashboard, the overstay board and the trips list all read identically.
// V34 — canonical delay reason categories (mirrors the backend list).
export const DELAY_REASONS = [
  'BORDER_DELAY', 'TRAFFIC', 'MECHANICAL_BREAKDOWN', 'TYRE_FAILURE', 'ACCIDENT',
  'POLICE_AUTHORITY', 'FUEL_ISSUE', 'DRIVER_ILLNESS', 'WEATHER', 'ROAD_CLOSURE',
  'CARGO_ISSUE', 'CLIENT_DELAY', 'OFFLOADING_DELAY', 'DOCUMENTATION_DELAY',
  'CUSTOMS_DELAY', 'SECURITY_ISSUE', 'OTHER',
];

export const delayReasonLabel = (r) => (r ? r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');

export function overstayMeta(status) {
  switch (status) {
    case 'ON_TRACK': return { label: 'On track', color: 'success', icon: CheckCircleIcon };
    case 'WARNING': return { label: 'Approaching deadline', color: 'warning', icon: WarningAmberIcon };
    case 'OVERSTAY': return { label: 'Overstay', color: 'error', icon: ReportProblemIcon };
    case 'CRITICAL_OVERSTAY': return { label: 'Critical overstay', color: 'error', icon: ReportProblemIcon };
    case 'NOT_STARTED': return { label: 'Not started', color: 'default', icon: HourglassTopIcon };
    default: return { label: 'No overstay rule', color: 'default', icon: HourglassTopIcon };
  }
}

// Compact one-line summary of the overstay object returned by the API.
export function overstayLine(overstay) {
  if (!overstay?.configured) return 'No overstay rule set for this route.';
  if (overstay.status === 'NOT_STARTED') return `Overstay after ${overstay.overstayDays} day${overstay.overstayDays === 1 ? '' : 's'} once the trip starts.`;
  if (overstay.status === 'OVERSTAY') return `${overstay.daysOverstay} day${overstay.daysOverstay === 1 ? '' : 's'} over the ${overstay.overstayDays}-day limit.`;
  if (overstay.status === 'WARNING') return `Approaching the ${overstay.overstayDays}-day limit — ${overstay.daysRemaining} day${overstay.daysRemaining === 1 ? '' : 's'} left.`;
  return `${overstay.daysRemaining} day${overstay.daysRemaining === 1 ? '' : 's'} left of the ${overstay.overstayDays}-day limit.`;
}

export default function OverstayBadge({ overstay, size = 'small', showLine = false }) {
  if (!overstay?.configured) return null;
  const meta = overstayMeta(overstay.status);
  const Icon = meta.icon;
  return (
    <Stack spacing={0.4}>
      <Chip size={size} color={meta.color} icon={<Icon />} label={meta.label} sx={{ fontWeight: 800, width: 'fit-content' }} />
      {showLine && <Typography variant="caption" color="text.secondary">{overstayLine(overstay)}</Typography>}
    </Stack>
  );
}
