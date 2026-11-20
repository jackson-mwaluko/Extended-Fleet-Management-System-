/*
 * Fleet → Trucks, in the registers' design language (the same as Compliance →
 * Trucks / Trailers / Drivers): five figures on one line, three small insight
 * cards, then the trucks — quick tabs, filters, a column picker, and a table
 * that scrolls in its own box with its header pinned.
 *
 * Presentational: the page owns loading, the server-side filters and the
 * dialogs (edit, hook a trailer, assign a TC, QR); this owns what is on screen.
 */
import { useMemo, useState } from 'react';
import {
  Box, ButtonBase, Chip, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Pagination, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { REASON_SHORT, REASON_TONE } from '../dashboard/FleetStatusBoard.jsx';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import EditIcon from '@mui/icons-material/EditOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import CreditCardIcon from '@mui/icons-material/CreditCardOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import SwapIcon from '@mui/icons-material/SwapHorizOutlined';
import { Glass } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';
import { ColumnPicker, DRIVER_AVATAR } from '../compliance/TruckComplianceBoard.jsx';
import DriverPeriod from './DriverPeriod.jsx';
import SwapHorizIcon from '@mui/icons-material/SwapHorizRounded';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveOutlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import ManageHistoryIcon from '@mui/icons-material/ManageHistoryOutlined';
import { useTableColumns } from '../../utils/tableColumns.js';

const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const pct = (n, total) => (total ? Math.round((n / total) * 1000) / 10 : 0);

export const ON_TRIP = new Set(['ASSIGNED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'OFFLOADING']);
export const ATTENTION = new Set(['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'OUT_OF_SERVICE']);

/** Which status group a truck is in — for the ring and the quick tabs. */
export function statusGroup(status) {
  if (status === 'AVAILABLE') return 'AVAILABLE';
  if (ON_TRIP.has(status)) return 'ON_TRIP';
  if (ATTENTION.has(status)) return 'ATTENTION';
  return 'OTHER';
}

export const GROUP_LOOK = {
  AVAILABLE: { label: 'Available', color: '#16a34a' },
  ON_TRIP: { label: 'On a trip', color: '#2563eb' },
  ATTENTION: { label: 'Workshop / attention', color: '#f59e0b' },
  OTHER: { label: 'Suspended / retired', color: '#94a3b8' },
};

const STATUS_COLOUR = {
  AVAILABLE: '#16a34a', ASSIGNED: '#2563eb', LOADING: '#2563eb', LOADED: '#2563eb', IN_TRANSIT: '#2563eb', OFFLOADING: '#2563eb',
  UNDER_MAINTENANCE: '#f59e0b', BREAKDOWN: '#dc2626', ACCIDENT: '#dc2626', OUT_OF_SERVICE: '#dc2626', SUSPENDED: '#64748b', RETIRED: '#64748b',
};

/** The headline figures and the insight cards' numbers. */
export function truckSummary(rows = []) {
  const groups = { AVAILABLE: 0, ON_TRIP: 0, ATTENTION: 0, OTHER: 0 };
  const byTc = new Map();
  for (const r of rows) {
    groups[statusGroup(r.status)] += 1;
    if (r.coordinator?.name) {
      const key = r.assignedCoordinatorId || r.coordinator.name;
      const e = byTc.get(key) || { id: r.assignedCoordinatorId || null, name: r.coordinator.name, count: 0 };
      e.count += 1; byTc.set(key, e);
    }
  }
  const total = rows.length;
  const hooked = rows.filter((r) => r.hookedTrailer).length;
  const withDriver = rows.filter((r) => r.assignedDriver?.name).length;
  const withTc = rows.filter((r) => r.assignedCoordinatorId || r.coordinator?.name).length;
  return {
    total, groups,
    available: groups.AVAILABLE, onTrip: groups.ON_TRIP, attention: groups.ATTENTION,
    notHooked: total - hooked, noTc: total - withTc,
    coverage: { hooked, withDriver, withTc },
    byTc: [...byTc.values()].sort((a, b) => b.count - a.count),
  };
}

export const QUICK_TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'AVAILABLE', label: 'Available', test: (r) => r.status === 'AVAILABLE' },
  // From the readiness check (driver, trailer, documents, holds) — a truck can
  // be "Available" by status and still not ready for a journey. Shown only when
  // the page has the readiness for its rows.
  { key: 'NOT_READY', label: 'Not ready', test: (r) => r.readiness?.state === 'NOT_READY', needsReadiness: true },
  { key: 'ON_TRIP', label: 'On a trip', test: (r) => ON_TRIP.has(r.status) },
  { key: 'ATTENTION', label: 'Need attention', test: (r) => ATTENTION.has(r.status) },
  { key: 'NOT_HOOKED', label: 'Not hooked', test: (r) => !r.hookedTrailer },
  { key: 'NO_TC', label: 'No TC', test: (r) => !(r.assignedCoordinatorId || r.coordinator?.name), adminOnly: true },
];

export function Kpi({ icon: Icon, color, label, value, percent, active, onClick }) {
  return (
    <ButtonBase onClick={onClick} aria-pressed={!!active} sx={{ display: 'block', textAlign: 'left', borderRadius: '22px', width: '100%' }}>
      <Glass sx={{
        px: 1.5, py: 1, display: 'flex', alignItems: 'center', gap: 1.2, minWidth: 0,
        border: '1.5px solid', borderColor: active ? alpha(color, 0.6) : 'transparent', transition: 'border-color .15s ease, transform .15s ease',
        '&:hover': { transform: 'translateY(-1px)' },
      }}
      >
        <Box sx={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}>
          <Icon sx={{ fontSize: 19 }} />
        </Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 650, color: 'text.secondary' }} noWrap>{label}</Typography>
          <Stack direction="row" spacing={0.8} alignItems="center">
            <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15 }}>{value}</Typography>
            {percent != null && <Box sx={{ px: 0.8, py: 0.1, borderRadius: '8px', fontSize: 11.5, fontWeight: 800, color, bgcolor: alpha(color, 0.12) }}>{percent}%</Box>}
          </Stack>
        </Box>
      </Glass>
    </ButtonBase>
  );
}

/** Fleet status ring, hook-up & assignment, trucks by TC (or the TC's own split). */
export function TruckInsights({ summary, isCoordinator, permanent, handover, onPickGroup, onPickTc }) {
  const total = summary.total || 0;
  let at = 0;
  const ring = total
    ? `conic-gradient(${Object.entries(summary.groups).map(([k, v]) => { const from = at; at += (v / total) * 360; return `${GROUP_LOOK[k].color} ${from}deg ${at}deg`; }).join(', ')})`
    : '#e5e7eb';
  const bars = [
    ['Trailer hooked', summary.coverage.hooked],
    ['Driver assigned', summary.coverage.withDriver],
    ...(!isCoordinator ? [['TC assigned', summary.coverage.withTc]] : []),
  ];
  const maxTc = Math.max(1, ...summary.byTc.map((t) => t.count));
  return (
    <Box sx={{ display: 'grid', gap: 1.5, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', lg: 'repeat(3, minmax(0, 1fr))' } }}>
      <Glass sx={{ px: 2, py: 1.6 }}>
        <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 1 }}>Fleet Status</Typography>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: 100, height: 100, flexShrink: 0, borderRadius: '50%', background: ring }}>
            <Box sx={{ position: 'absolute', inset: 12, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: 20, fontWeight: 900, lineHeight: 1 }}>{Math.round(pct(summary.available, total))}%</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 650 }}>Available</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={0.25} sx={{ flex: 1, minWidth: 0 }}>
            {Object.entries(summary.groups).map(([key, value]) => (
              <ButtonBase key={key} onClick={() => onPickGroup?.(key)} sx={{ justifyContent: 'space-between', px: 0.6, py: 0.35, borderRadius: '8px', '&:hover': { bgcolor: alpha(GROUP_LOOK[key].color, 0.07) } }}>
                <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: GROUP_LOOK[key].color, flexShrink: 0 }} />
                  <Typography sx={{ fontSize: 13 }} noWrap>{GROUP_LOOK[key].label}</Typography>
                </Stack>
                <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{value}</Typography>
              </ButtonBase>
            ))}
          </Stack>
        </Stack>
      </Glass>

      <Glass sx={{ px: 2, py: 1.6 }}>
        <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 0.25 }}>Hook-up & Assignment</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 1.1 }}>How many trucks are ready to run as a set</Typography>
        <Stack spacing={1.1}>
          {bars.map(([label, n]) => {
            const p = pct(n, total);
            const color = p >= 95 ? '#16a34a' : p >= 80 ? '#f59e0b' : '#dc2626';
            return (
              <Box key={label}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                  <Typography sx={{ fontSize: 13 }}>{label}</Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{n}<Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}> / {total} · {p}%</Box></Typography>
                </Stack>
                <Box sx={{ height: 7, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}>
                  <Box sx={{ height: '100%', width: `${p}%`, borderRadius: 99, bgcolor: color, transition: 'width .4s ease' }} />
                </Box>
              </Box>
            );
          })}
        </Stack>
      </Glass>

      <Glass sx={{ px: 2, py: 1.6 }}>
        {isCoordinator ? (
          <>
            <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 0.25 }}>My Responsibility</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 1.1 }}>Permanent trucks and temporary cover</Typography>
            {[[LocalShippingIcon, 'Permanently mine', permanent], [SwapIcon, 'Accepted as cover', handover]].map(([Icon, label, n]) => (
              <Stack key={label} direction="row" spacing={1.25} alignItems="center" sx={{ py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 19 }} /></Box>
                <Typography sx={{ fontSize: 13.5, flex: 1 }}>{label}</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 900 }}>{n ?? 0}</Typography>
              </Stack>
            ))}
          </>
        ) : (
          <>
            <Typography sx={{ fontWeight: 850, fontSize: 15, mb: 0.25 }}>Trucks by TC</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.9 }}>{summary.byTc.length} coordinators · click one to see their trucks</Typography>
            <Stack spacing={0.55} sx={{ maxHeight: 112, overflowY: 'auto', pr: 0.5 }}>
              {summary.byTc.map((tc) => (
                <ButtonBase key={tc.id || tc.name} onClick={() => tc.id && onPickTc?.(tc.id)} sx={{ display: 'flex', gap: 1.2, alignItems: 'center', borderRadius: '8px', px: 0.4, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}>
                  <Typography sx={{ fontSize: 12.5, width: '42%', textAlign: 'left', flexShrink: 0 }} noWrap title={tc.name}>{tc.name}</Typography>
                  <Box sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: (t) => alpha(t.palette.secondary.main, 0.1), overflow: 'hidden' }}>
                    <Box sx={{ height: '100%', width: `${(tc.count / maxTc) * 100}%`, borderRadius: 99, bgcolor: 'secondary.main' }} />
                  </Box>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 850, width: 30, textAlign: 'right' }}>{tc.count}</Typography>
                </ButtonBase>
              ))}
              {!summary.byTc.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck has a coordinator yet.</Typography>}
            </Stack>
          </>
        )}
      </Glass>
    </Box>
  );
}

export const TRUCK_COLUMNS = (isCoordinator) => [
  { key: 'identity', label: 'Truck', group: 'Details', locked: true },
  { key: 'trailer', label: 'Trailer', group: 'Details' },
  { key: 'driver', label: 'Driver', group: 'Details' },
  { key: 'owner', label: 'Owner', group: 'Details' },
  ...(!isCoordinator ? [{ key: 'coordinator', label: 'Transport Coordinator', group: 'Details' }] : []),
  { key: 'odometer', label: 'Odometer', group: 'Status' },
  { key: 'status', label: 'Status', group: 'Status' },
];

/** Why a truck is not ready for a journey: one chip per reason, the details on hover. Exported for the tests. */
export function NotReadyReasons({ readiness, max = 3 }) {
  if (readiness?.state !== 'NOT_READY') return null;
  const tones = { error: '#dc2626', warning: '#d97706', info: '#2563eb', secondary: '#7c3aed' };
  const reasons = readiness.reasons || [];
  const detail = (key) => (readiness.blockers || []).filter((b) => b.key === key).map((b) => b.reason || b.title).filter(Boolean);
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.6, maxWidth: 260 }}>
      <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: '#dc2626', width: '100%' }}>Not ready for a journey</Typography>
      {reasons.slice(0, max).map((key) => {
        const c = tones[REASON_TONE[key]] || '#64748b';
        const lines = detail(key);
        return (
          <Tooltip key={key} title={lines.length ? lines.join(' · ') : ''}>
            <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: '7px', fontSize: 11.5, fontWeight: 800, whiteSpace: 'nowrap', color: c, bgcolor: alpha(c, 0.1) }}>{REASON_SHORT[key] || key}</Box>
          </Tooltip>
        );
      })}
      {reasons.length > max && <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: '7px', fontSize: 11.5, fontWeight: 800, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>+{reasons.length - max}</Box>}
    </Stack>
  );
}

function StatusBadge({ status }) {
  const color = STATUS_COLOUR[status] || '#64748b';
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ display: 'inline-flex', px: 1.1, py: 0.4, borderRadius: '10px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.1), border: '1px solid', borderColor: alpha(color, 0.25) }}>
      <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color }} /><span>{pretty(status)}</span>
    </Stack>
  );
}

/**
 * @param rows        the trucks to show (already narrowed by the page's server-side filters)
 * @param table       the column-preference key (one per section)
 * @param toolbar     the page's filters, drawn in the toolbar
 * @param actions     { open, edit, tc, hook, history, qr } — each (row) =>, or missing when not allowed
 * @param tab / onTab the quick tab, owned by the page so the figure cards can set it
 */
export function TruckRegister({ rows = [], loading, isCoordinator, table = 'fleet.trucks', toolbar, actions = {}, tab = 'ALL', onTab, title, subtitle, accent, refine, readinessLoaded = false }) {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [menu, setMenu] = useState(null);
  const columns = useMemo(() => TRUCK_COLUMNS(isCoordinator), [isCoordinator]);
  const { hidden, setHidden, status: columnsStatus } = useTableColumns(table);
  const on = (key) => !hidden.has(key) && columns.some((c) => c.key === key);
  const hasReadiness = readinessLoaded || rows.some((r) => r.readiness);
  const tabs = QUICK_TABS.filter((t) => !(t.adminOnly && isCoordinator) && !(t.needsReadiness && !hasReadiness));
  const count = (t) => (t.test ? rows.filter(t.test).length : rows.length);
  const active = tabs.find((t) => t.key === tab) || tabs[0];
  // `refine` narrows the chosen tab further (e.g. one not-ready reason).
  const tabbed = active.test ? rows.filter(active.test) : rows;
  const visible = refine ? tabbed.filter(refine) : tabbed;
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * perPage, current * perPage);
  const locked = (r) => r.responsibility?.type === 'TEMPORARY_HANDOVER' || !!r.outgoingHandover;
  const shownCols = columns.filter((c) => on(c.key)).length;

  return (
    <Box>
      {(title || onTab) && (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {title && (
            <Box sx={{ mr: 1 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 16, color: accent || 'text.primary' }}>{title}</Typography>
              {subtitle && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{subtitle}</Typography>}
            </Box>
          )}
          {onTab && tabs.map((t) => {
            const on2 = t.key === active.key;
            return (
              <ButtonBase
                key={t.key} onClick={() => { onTab(t.key); setPage(1); }} aria-pressed={on2}
                sx={{ px: 1.5, py: 0.5, borderRadius: 999, fontSize: 13, fontWeight: 750, border: '1px solid', borderColor: on2 ? 'primary.main' : 'divider', color: on2 ? '#fff' : 'text.primary', bgcolor: on2 ? 'primary.main' : 'background.paper' }}
              >
                {t.key === 'ALL' ? `All Trucks (${count(t)})` : `${t.label} (${count(t)})`}
              </ButtonBase>
            );
          })}
        </Stack>
      )}

      <Glass sx={{ overflow: 'hidden', ...(accent ? { border: '1px solid', borderColor: alpha(accent, 0.45) } : {}) }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
          {toolbar}
          <Box sx={{ flex: 1 }} />
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}><b>{visible.length}</b> of {rows.length} trucks</Typography>
          <ColumnPicker columns={columns} hidden={hidden} onChange={setHidden} status={columnsStatus} />
        </Stack>

        <Box sx={{ overflow: 'auto', maxHeight: { xs: 560, md: 'max(440px, calc(100vh - 300px))' } }}>
          <Box component="table" sx={{
            width: '100%', minWidth: 200 + shownCols * 150, borderCollapse: 'collapse',
            '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1.25, py: 1.2, whiteSpace: 'nowrap', borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
            '& td': { px: 1.25, py: 1.1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle' },
            '& tbody tr': { cursor: 'pointer', transition: 'background-color .12s ease' },
            '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          }}
          >
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Truck</th>
                {on('trailer') && <th>Trailer</th>}
                {on('driver') && <th>Driver</th>}
                {on('owner') && <th>Owner</th>}
                {on('coordinator') && <th>Transport Coord.</th>}
                {on('odometer') && <th>Odometer</th>}
                {on('status') && <th>Status</th>}
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row, i) => {
                const photo = Array.isArray(row.photos) ? (typeof row.photos[0] === 'string' ? row.photos[0] : row.photos[0]?.url) : null;
                const details = [row.make, row.model, row.year].filter(Boolean).join(' · ');
                return (
                  <tr key={row.id} onClick={() => actions.open?.(row)}>
                    <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(current - 1) * perPage + i + 1}</Typography></td>
                    <td>
                      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                        <Box component="img" src={photo || TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: photo ? 64 : 48, height: photo ? 30 : 32, objectFit: photo ? 'cover' : 'contain', borderRadius: photo ? 1.5 : 0, flexShrink: 0 }} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 900, fontSize: 14.5, lineHeight: 1.25 }} noWrap>{row.registrationNumber}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }} noWrap>{details || '—'}</Typography>
                          {row.responsibility?.type === 'TEMPORARY_HANDOVER' && <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'info.main' }} noWrap>Temporary cover · from {row.responsibility.sourceCoordinatorName}</Typography>}
                          {row.outgoingHandover && <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'warning.main' }} noWrap>Handed to {row.outgoingHandover.temporaryCoordinatorName}</Typography>}
                        </Box>
                      </Stack>
                    </td>
                    {on('trailer') && (
                      <td>
                        {row.hookedTrailer
                          ? <Stack direction="row" spacing={1} alignItems="center"><Box component="img" src={TRAILER_PICTURE} alt="" aria-hidden sx={{ width: 56, height: 22, objectFit: 'contain' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{row.hookedTrailer.registrationNumber}</Typography></Stack>
                          : <Stack direction="row" spacing={0.6} alignItems="center" sx={{ color: 'error.main' }}><LinkOffIcon sx={{ fontSize: 17 }} /><Typography sx={{ fontSize: 13, fontWeight: 750 }}>Not hooked</Typography></Stack>}
                      </td>
                    )}
                    {on('driver') && (
                      <td>
                        {row.assignedDriver?.name
                          ? (
                            <Stack direction="row" spacing={1} alignItems="center" sx={{ maxWidth: 240 }}>
                              <Box component="img" src={row.assignedDriver.photoUrl || DRIVER_AVATAR} alt="" aria-hidden onError={(e) => { e.currentTarget.src = DRIVER_AVATAR; }} sx={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, objectFit: 'cover', filter: row.assignedDriver.period ? 'grayscale(.6)' : 'none' }} />
                              <Box sx={{ minWidth: 0 }}>
                                <Typography sx={{ fontSize: 13.5, fontWeight: 750, lineHeight: 1.25 }} noWrap title={row.assignedDriver.name}>{row.assignedDriver.name}</Typography>
                                {row.assignedDriver.period
                                  ? <DriverPeriod period={row.assignedDriver.period} />
                                  : <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{row.assignedDriver.employeeNo || pretty(row.assignedDriver.status)}</Typography>}
                              </Box>
                            </Stack>
                          )
                          : <Typography sx={{ fontSize: 13, fontWeight: 750, color: 'warning.dark' }}>No driver</Typography>}
                      </td>
                    )}
                    {on('owner') && (
                      <td>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.25 }} noWrap>{row.ownerName || '—'}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{pretty(row.ownershipType)}</Typography>
                      </td>
                    )}
                    {on('coordinator') && (
                      <td>
                        {row.coordinator?.name
                          ? <Chip size="small" label={row.coordinator.name} sx={{ fontWeight: 800, color: 'secondary.dark', bgcolor: (t) => alpha(t.palette.secondary.main, 0.12), maxWidth: 200 }} />
                          : <Chip size="small" label="No TC" sx={{ fontWeight: 800, color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.14) }} />}
                      </td>
                    )}
                    {on('odometer') && (
                      <td>
                        {row.currentOdometer != null
                          ? <Stack direction="row" spacing={0.6} alignItems="center"><SpeedIcon sx={{ fontSize: 16, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{Number(row.currentOdometer).toLocaleString()} km</Typography></Stack>
                          : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>}
                      </td>
                    )}
                    {on('status') && <td><StatusBadge status={row.status} /><NotReadyReasons readiness={row.readiness} /></td>}
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="Open truck"><IconButton size="small" onClick={() => actions.open?.(row)} sx={{ border: '1px solid', borderColor: 'divider', mr: 0.5 }}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
                      <IconButton size="small" aria-label={`More for ${row.registrationNumber}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row })} sx={{ border: '1px solid', borderColor: 'divider' }}><MoreHorizIcon fontSize="small" /></IconButton>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={20}><Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>{loading ? 'Loading trucks…' : 'No trucks match these filters.'}</Typography></td></tr>}
            </tbody>
          </Box>
        </Box>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Showing {visible.length ? (current - 1) * perPage + 1 : 0} – {Math.min(current * perPage, visible.length)} of {visible.length} trucks
          </Typography>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Rows per page:</Typography>
            <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 84 }}>
              {[10, 25, 50, 100].map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
            </TextField>
            <Pagination count={pages} page={current} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" size="small" />
          </Stack>
        </Stack>
      </Glass>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {[
          ['open', VisibilityIcon, 'Open truck', true],
          ['edit', EditIcon, 'Edit truck', !locked(menu?.row || {})],
          ['hook', RvHookupIcon, 'Hook or swap trailer', !locked(menu?.row || {})],
          ['tc', ManageAccountsIcon, 'Assign Transport Coordinator', !locked(menu?.row || {})],
          ['driverChange', SwapHorizIcon, menu?.row?.assignedDriver ? 'Change driver' : 'Put a driver on', !locked(menu?.row || {})],
          ['driverRemove', PersonRemoveIcon, 'Take driver off', !locked(menu?.row || {}) && !!menu?.row?.assignedDriver],
          ['driverStatus', EventBusyIcon, 'Driver leave, suspension or termination', !!menu?.row?.assignedDriver],
          ['driverHistory', ManageHistoryIcon, 'Driver history of this truck', true],
          ['history', HistoryIcon, 'Truck history', true],
          ['card', CreditCardIcon, 'Registration card: view, download or upload', true],
          ['qr', QrCode2Icon, 'Permanent QR', true],
        ].filter(([key, , , allowed]) => actions[key] && allowed).map(([key, Icon, label]) => (
          <MenuItem key={key} onClick={() => { const r = menu.row; setMenu(null); actions[key](r); }}>
            <ListItemIcon><Icon fontSize="small" /></ListItemIcon><ListItemText>{label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}

export const KPI_ICONS = { total: LocalShippingIcon, available: CheckCircleIcon, attention: BuildIcon, notHooked: LinkOffIcon, noTc: ManageAccountsIcon, onTrip: RouteIcon };
export default TruckRegister;
