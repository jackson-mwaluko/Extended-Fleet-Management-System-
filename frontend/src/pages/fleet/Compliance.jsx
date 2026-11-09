import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress,
  Divider, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Paper, Skeleton, Stack, Switch,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import RouteIcon from '@mui/icons-material/AltRouteOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import DriveFolderUploadIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import { alpha, useTheme } from '@mui/material/styles';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip as ChartTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../api/client.js';

import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { SearchableRouteSelect } from '../../components/fleet/SearchableRouteSelect.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { pretty } from './_shared.js';
import { Deck, Eyebrow, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { pageSx } from './_ui.jsx';

// Which trip types a compliance document is checked for. Local / Transit /
// Both cover almost every case; the rest stay so existing settings still show.
const SCOPE_OPTIONS = [
  ['ALL', 'Local + Transit (both)'],
  ['LOCAL', 'Local trips only'],
  ['TRANSIT', 'Transit trips only'],
  ['CROSS_BORDER,TRANSIT', 'Cross-border + Transit'],
  ['CROSS_BORDER', 'Cross-border only'],
  ['CUSTOMS_CONTROL', 'Customs control only'],
];
const scopeLabel = (value) => (SCOPE_OPTIONS.find(([v]) => v === (value || 'ALL'))?.[1] || pretty(value));

const VIEW_META = {
  dashboard: ['Fleet Compliance Dashboard', 'Live readiness, expiry risk, verification and dispatch exposure across trucks, trailers and drivers.'],
  overview: ['All Asset Compliance', 'A combined view of compliance across trucks, trailers and drivers.'],
  trucks: ['Truck Compliance Register', 'Every truck and its current company compliance requirements.'],
  trailers: ['Trailer Compliance Register', 'Trailer-specific statutory, customs and operational compliance.'],
  drivers: ['Driver Compliance Register', 'Driver licence, passport, medical and company-defined requirements.'],
  actions: ['Compliance Action Desk', 'Exception-first renewal and verification work requiring Compliance attention.'],
  dispatch: ['Dispatch Compliance Simulator', 'Test route-aware Truck + Trailer + Driver readiness before creating a trip.'],
  documents: ['Compliance Document Register', 'The authoritative current document/evidence register with renewal and verification history.'],
  import: ['Compliance Bulk Import', 'Live templates and bulk expiry import.'],
  types: ['Compliance Types', 'Compliance category catalogue.'],
  policy: ['Compliance Policy & Requirements', 'Policy rules and requirement overrides.'],
};
const VIEW_PATH = Object.fromEntries(Object.keys(VIEW_META).map((k) => [k, k === 'dashboard' ? '/compliance' : `/compliance/${k}`]));
const statusColor = (s) => ({ COMPLIANT: 'success', VALID: 'success', EXPIRING: 'warning', EXPIRED: 'error', MISSING: 'error', REJECTED: 'error', UNVERIFIED: 'info', NOT_RECORDED: 'default', PASSED: 'success', BLOCKED: 'error' }[s] || 'default');
const fmtDate = (value) => value ? new Date(value).toLocaleDateString('en-GB') : '—';
const toInputDate = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';
const assetLabel = (type) => type === 'TRAILER' ? 'Trailer' : type === 'DRIVER' ? 'Driver' : 'Truck';
const ownerIdKey = (type) => type === 'TRAILER' ? 'trailerId' : type === 'DRIVER' ? 'driverId' : 'vehicleId';
const typeCode = (row) => String(row?.typeCode || row?.code || row?.kind || 'OTHER').toUpperCase();
const actionColor = (priority) => priority === 'CRITICAL' ? 'error' : priority === 'HIGH' ? 'warning' : 'default';
const pieColors = ['#22c55e','#f59e0b','#ef4444','#3b82f6','#a855f7','#64748b'];
const cardMotion = { transition: 'box-shadow .2s ease, border-color .2s ease' };
const REGISTER_VIEWS = new Set(['trucks', 'trailers', 'drivers', 'documents']);
const IMPORT_CHANNELS = [
  { ownerType: 'VEHICLE', icon: LocalShippingIcon, tone: 'primary' },
  { ownerType: 'TRAILER', icon: RvHookupIcon, tone: 'secondary' },
  { ownerType: 'DRIVER', icon: PersonIcon, tone: 'info' },
];
const reqHeader = (r) => {
  const raw = r.displayLabel || r.label || pretty(typeCode(r));
  return raw.replace(/\s+expiry$/i, ' Exp').replace(/\s+compliance$/i, '').replace(/\s+sticker$/i, ' Sticker');
};
const registerHeadSx = {
  '& th': {
    fontWeight: 700,
    fontSize: '0.68rem',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: 'text.secondary',
    bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.025 : 0.05),
    borderBottom: '1px solid',
    borderColor: 'divider',
    py: 1.1,
    px: 1.15,
    whiteSpace: 'nowrap',
    lineHeight: 1.25,
  },
};
const registerTableSx = (minWidth) => ({
  minWidth,
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 3,
    bgcolor: (t) => (t.palette.mode === 'light' ? '#fff' : t.palette.background.paper),
    boxShadow: (t) => `0 1px 0 ${t.palette.divider}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 0.9,
    px: 1.15,
    borderColor: (t) => alpha(t.palette.divider, 0.6),
    verticalAlign: 'top',
  },
  '& .MuiTableBody-root .MuiTableRow-root:hover .MuiTableCell-root': {
    bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.035 : 0.07),
  },
});
function SoftPill({ label, color = 'default' }) {
  return (
    <Box component="span" sx={{
      display: 'inline-flex', alignItems: 'center', height: 22, px: 1, borderRadius: 999,
      fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', lineHeight: 1,
      color: color === 'default' ? 'text.secondary' : `${color}.dark`,
      bgcolor: (t) => (color === 'default' ? alpha(t.palette.text.primary, 0.06) : alpha(t.palette[color].main, t.palette.mode === 'light' ? 0.12 : 0.22)),
    }}>
      {label}
    </Box>
  );
}
// Register summary palette — one hue per status so the stacked bars read at a glance.
const SUMMARY_TONES = {
  COMPLIANT: { label: 'Compliant', color: '#10b981' },
  VALID: { label: 'Valid', color: '#10b981' },
  EXPIRING: { label: 'Expiring', color: '#f59e0b' },
  EXPIRED: { label: 'Expired', color: '#ef4444' },
  MISSING: { label: 'Missing', color: '#f43f5e' },
  UNVERIFIED: { label: 'Unverified', color: '#3b82f6' },
  REJECTED: { label: 'Rejected', color: '#a855f7' },
};
function SegmentBar({ segments, height = 8 }) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <Box sx={{ display: 'flex', gap: '3px', height, borderRadius: 999, overflow: 'hidden', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
      {total > 0 && segments.filter((s) => s.value > 0).map((s) => (
        <Tooltip key={s.key} title={`${s.value} ${SUMMARY_TONES[s.key]?.label.toLowerCase() || s.key}`} arrow>
          <Box sx={{ flex: `${s.value} 1 0`, minWidth: 6, bgcolor: SUMMARY_TONES[s.key]?.color, borderRadius: 999, transition: 'flex .4s ease' }} />
        </Tooltip>
      ))}
    </Box>
  );
}
function SummaryTile({ code, count, active, onClick }) {
  const tone = SUMMARY_TONES[code];
  return (
    <Box component="button" type="button" onClick={onClick} sx={{
      all: 'unset', cursor: 'pointer', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 1,
      px: 1.25, py: 0.8, borderRadius: 2.5, minWidth: 116, flex: '1 1 116px',
      border: '1px solid', borderColor: active ? tone.color : 'transparent',
      bgcolor: alpha(tone.color, active ? 0.16 : 0.08),
      transition: 'transform .15s ease, background-color .15s ease, border-color .15s ease',
      '&:hover': { bgcolor: alpha(tone.color, 0.15), transform: 'translateY(-1px)' },
      '&:focus-visible': { outline: `2px solid ${tone.color}`, outlineOffset: 2 },
    }}>
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: tone.color, boxShadow: `0 0 0 4px ${alpha(tone.color, 0.18)}`, flexShrink: 0 }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{count}</Typography>
        <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'text.secondary', lineHeight: 1.2 }}>{tone.label}</Typography>
      </Box>
    </Box>
  );
}
function CategoryCard({ summary, total, activeStatus, selected, onPick }) {
  const issues = ['EXPIRING', 'EXPIRED', 'MISSING', 'UNVERIFIED', 'REJECTED'].filter((code) => summary[code] > 0);
  const pct = total ? Math.round((summary.VALID / total) * 100) : 0;
  const healthy = !issues.length;
  return (
    <Paper variant="outlined" sx={{
      p: 1.4, borderRadius: 3, height: '100%', display: 'flex', flexDirection: 'column', gap: 1,
      borderColor: (t) => selected ? t.palette.primary.main : alpha(t.palette.grey[500], 0.18),
      boxShadow: (t) => selected ? `0 0 0 3px ${alpha(t.palette.primary.main, 0.14)}` : 'none',
      transition: 'box-shadow .15s ease, border-color .15s ease, transform .15s ease',
      '&:hover': { transform: 'translateY(-2px)', boxShadow: (t) => `0 8px 24px ${alpha(t.palette.common.black, t.palette.mode === 'light' ? 0.06 : 0.3)}` },
    }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
        <Box sx={{ minWidth: 0, cursor: 'pointer' }} onClick={() => onPick('VALID')}>
          <Typography variant="body2" fontWeight={800} noWrap title={summary.label}>{summary.label}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{summary.VALID} of {total} valid</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4, px: 0.9, py: 0.3, borderRadius: 999, flexShrink: 0,
          color: healthy ? SUMMARY_TONES.VALID.color : SUMMARY_TONES.EXPIRING.color,
          bgcolor: alpha(healthy ? SUMMARY_TONES.VALID.color : SUMMARY_TONES.EXPIRING.color, 0.12) }}>
          {healthy ? <CheckCircleIcon sx={{ fontSize: 14 }} /> : <WarningAmberIcon sx={{ fontSize: 14 }} />}
          <Typography sx={{ fontSize: 12, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{pct}%</Typography>
        </Box>
      </Stack>
      <SegmentBar height={6} segments={['VALID', ...issues].map((key) => ({ key, value: summary[key] }))} />
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ minHeight: 24 }}>
        {healthy
          ? <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: SUMMARY_TONES.VALID.color }}>All clear — nothing to chase</Typography>
          : issues.map((code) => {
            const tone = SUMMARY_TONES[code]; const on = selected && activeStatus === code;
            return (
              <Box key={code} component="button" type="button" onClick={() => onPick(code)} sx={{
                all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 0.5, height: 24, px: 1, borderRadius: 999,
                fontSize: 11, fontWeight: 750, color: tone.color, bgcolor: alpha(tone.color, on ? 0.22 : 0.1),
                border: '1px solid', borderColor: on ? tone.color : 'transparent',
                '&:hover': { bgcolor: alpha(tone.color, 0.2) }, '&:focus-visible': { outline: `2px solid ${tone.color}` },
              }}>
                <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>{summary[code]}</Box>{tone.label.toLowerCase()}
              </Box>
            );
          })}
      </Stack>
    </Paper>
  );
}
const OVERVIEW_GROUPS = [
  { type: 'VEHICLE', label: 'Trucks', icon: LocalShippingIcon, color: '#6366f1' },
  { type: 'TRAILER', label: 'Trailers', icon: RvHookupIcon, color: '#8b5cf6' },
  { type: 'DRIVER', label: 'Drivers', icon: PersonIcon, color: '#0ea5e9' },
];
const healthTone = (pct) => (pct >= 95 ? SUMMARY_TONES.COMPLIANT.color : pct >= 80 ? SUMMARY_TONES.EXPIRING.color : SUMMARY_TONES.EXPIRED.color);
function HealthRing({ value, size = 68, thickness = 5, color, fontSize = 16 }) {
  return (
    <Box sx={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      <CircularProgress variant="determinate" value={100} size={size} thickness={thickness} sx={{ color: (t) => alpha(t.palette.text.primary, 0.07) }} />
      <CircularProgress variant="determinate" value={value} size={size} thickness={thickness} sx={{ color, position: 'absolute', left: 0, '& .MuiCircularProgress-circle': { strokeLinecap: 'round' } }} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography sx={{ fontSize, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{value}%</Typography>
      </Box>
    </Box>
  );
}
// Asset-group card on the All Asset view: shows the group's health and doubles as its show/hide toggle.
function GroupToggleCard({ group, stats, active, onToggle }) {
  const Icon = group.icon;
  const pct = stats.total ? Math.round((stats.compliant / stats.total) * 100) : 0;
  const attention = stats.total - stats.compliant;
  return (
    <Box component="button" type="button" onClick={onToggle} aria-pressed={active} sx={{
      all: 'unset', cursor: 'pointer', boxSizing: 'border-box', flex: '1 1 200px', minWidth: 0,
      display: 'flex', alignItems: 'center', gap: 1.25, p: 1.1, pr: 1.4, borderRadius: 3,
      border: '1px solid', borderColor: active ? alpha(group.color, 0.45) : (t) => alpha(t.palette.grey[500], 0.18),
      bgcolor: (t) => (active ? alpha(group.color, t.palette.mode === 'light' ? 0.07 : 0.16) : 'transparent'),
      opacity: active ? 1 : 0.6,
      transition: 'transform .15s ease, background-color .15s ease, border-color .15s ease, opacity .15s ease',
      '&:hover': { transform: 'translateY(-1px)', opacity: 1, borderColor: alpha(group.color, 0.6) },
      '&:focus-visible': { outline: `2px solid ${group.color}`, outlineOffset: 2 },
    }}>
      <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0,
        color: active ? '#fff' : group.color, bgcolor: active ? group.color : alpha(group.color, 0.12),
        boxShadow: active ? `0 6px 16px ${alpha(group.color, 0.35)}` : 'none' }}>
        <Icon sx={{ fontSize: 20 }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="baseline" justifyContent="space-between" spacing={1}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{group.label}</Typography>
          <Typography sx={{ fontSize: 12, fontWeight: 800, color: healthTone(pct), fontVariantNumeric: 'tabular-nums' }}>{pct}%</Typography>
        </Stack>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }} noWrap>
          {stats.compliant} / {stats.total} compliant{attention ? ` · ${attention} to chase` : ''}
        </Typography>
        <Box sx={{ mt: 0.6 }}>
          <SegmentBar height={5} segments={['COMPLIANT', 'EXPIRING', 'EXPIRED', 'MISSING', 'UNVERIFIED', 'REJECTED'].map((key) => ({ key, value: stats.counts[key] || 0 }))} />
        </Box>
      </Box>
    </Box>
  );
}
const registerScrollSx = { maxHeight: 'calc(100vh - 228px)', minHeight: 280, overflow: 'auto' };
const detailPanelGrey = (t) => t.palette.mode === 'light' ? t.palette.grey[50] : alpha(t.palette.common.white, 0.04);
const detailBorderGrey = (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32);
const detailHeaderGrey = (t) => t.palette.mode === 'light'
  ? `linear-gradient(180deg, ${t.palette.grey[100]}, ${t.palette.grey[200]})`
  : `linear-gradient(180deg, ${alpha(t.palette.grey[800], 0.95)}, ${alpha(t.palette.grey[900], 0.98)})`;

function ComplianceImportCard({ ownerType, icon: Icon, tone, reqCount, onDone, toast }) {
  const label = assetLabel(ownerType);
  const grabTemplate = async () => {
    try {
      const res = await api.get(`/fleet/compliance/import/template.xlsx?ownerType=${ownerType}`, { responseType: 'blob', _silent: true });
      downloadBlob(res.data, `${label.toLowerCase()}-compliance-template.xlsx`);
    } catch (err) {
      toast.error(await blobErrorMessage(err, 'Template download failed'));
    }
  };
  return (
    <Paper variant="outlined" sx={{
      height: '100%', borderRadius: 2.5, overflow: 'hidden', borderColor: detailBorderGrey, bgcolor: detailPanelGrey,
      transition: 'box-shadow .2s ease, transform .2s ease, border-color .2s ease',
      '&:hover': {
        transform: 'translateY(-2px)',
        borderColor: (t) => alpha(t.palette[tone]?.main || t.palette.primary.main, 0.35),
        boxShadow: (t) => t.fleetops?.shadow?.soft || '0 12px 28px -16px rgba(15,23,42,.22)',
      },
    }}>
      <Stack spacing={1.6} sx={{ p: 1.75, height: '100%' }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Box sx={{
            width: 44, height: 44, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0,
            color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone]?.main || t.palette.primary.main, t.palette.mode === 'light' ? 0.12 : 0.2),
            border: '1px solid', borderColor: (t) => alpha(t.palette[tone]?.main || t.palette.primary.main, 0.24),
          }}>
            <Icon fontSize="small" />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography fontWeight={900} sx={{ fontSize: 15, lineHeight: 1.2, letterSpacing: '-0.01em' }}>{label} import</Typography>
            <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.55 }}>
              <Chip size="small" variant="outlined" label={`${reqCount} columns`} sx={{ height: 22, fontWeight: 700, fontSize: 11, borderColor: detailBorderGrey }} />
              <Chip size="small" label="Live template" sx={{ height: 22, fontWeight: 700, fontSize: 11, bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.1 : 0.18), color: 'info.dark' }} />
            </Stack>
          </Box>
        </Stack>
        <Stack spacing={0.3}>
          {['Dates: YYYY-MM-DD', 'Blank or “not paid” leaves that expiry unchanged', 'Company is the buying owner, not the operating company', 'Re-download template after type changes'].map((tip) => (
            <Typography key={tip} variant="caption" color="text.secondary" sx={{ fontSize: 10.5, lineHeight: 1.35 }}>{tip}</Typography>
          ))}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75} sx={{ mt: 'auto' }}>
          <Button size="small" variant="outlined" startIcon={<DescriptionIcon />} onClick={grabTemplate} sx={{ flex: 1, minWidth: 0, borderColor: detailBorderGrey, bgcolor: 'background.paper' }}>
            Template
          </Button>
          <Box sx={{ flex: 1, minWidth: 0, '& .MuiButton-root': { width: '100%' } }}>
            <FleetBulkImport
              buttonLabel="Import"
              buttonVariant="contained"
              color={tone}
              title={`Import ${label} compliance`}
              importUrl={`/fleet/compliance/import?ownerType=${ownerType}`}
              onDone={onDone}
            />
          </Box>
        </Stack>
      </Stack>
    </Paper>
  );
}

const typeOwnerLabel = (owner) => (owner === 'VEHICLE' ? 'Truck' : pretty(owner));

function ComplianceTypeCard({ row, policy, onEdit, onDeactivate, onReactivate }) {
  const inactive = row.isActive === false;
  const owners = (row.owners || String(row.appliesTo || 'ALL').split(',')).filter(Boolean).map(typeOwnerLabel);
  const minDays = row.minimumValidityDays ?? policy?.dispatchMinValidityDays ?? 30;
  return (
    <Glass sx={{ height: '100%', opacity: inactive ? 0.72 : 1 }}>
      <Stack spacing={1.2} sx={{ p: 1.75, height: '100%' }}>
        <Stack direction="row" spacing={1} alignItems="flex-start">
          <Box sx={{
            width: 40, height: 40, borderRadius: 2.25, display: 'grid', placeItems: 'center', flexShrink: 0,
            color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.12 : 0.2),
            border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.22),
          }}>
            <CategoryIcon fontSize="small" />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" justifyContent="space-between" spacing={0.75} alignItems="flex-start">
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={700} noWrap sx={{ fontSize: 15, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{row.label}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: 10.5 }} noWrap display="block">{row.code}</Typography>
              </Box>
              <Stack direction="row" spacing={0.4} flexShrink={0}>
                <Chip size="small" variant="outlined" label={row.isSystem ? 'System' : 'Custom'} sx={{ height: 20, fontSize: 10, fontWeight: 700, borderColor: detailBorderGrey }} />
                <Chip size="small" color={inactive ? 'default' : 'success'} label={inactive ? 'Inactive' : 'Active'} sx={{ height: 20, fontSize: 10, fontWeight: 700 }} />
              </Stack>
            </Stack>
          </Box>
        </Stack>
        {!!row.description && (
          <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {row.description}
          </Typography>
        )}
        <Stack direction="row" spacing={0.45} flexWrap="wrap" useFlexGap>
          {owners.map((label) => (
            <Chip key={label} size="small" variant="outlined" color="info" label={label} sx={{ height: 20, fontSize: 10, fontWeight: 700 }} />
          ))}
        </Stack>
        <Stack direction="row" spacing={0.45} flexWrap="wrap" useFlexGap sx={{ mt: 'auto' }}>
          <Chip size="small" variant="outlined" label={row.blocksTripByDefault ? 'Trip block' : 'Advisory'} sx={{ height: 20, fontSize: 10, fontWeight: 700, borderColor: detailBorderGrey }} />
          <Chip size="small" variant="outlined" label={`${minDays}d min`} sx={{ height: 20, fontSize: 10, fontWeight: 700, borderColor: detailBorderGrey }} />
          <Chip size="small" variant="outlined" label={scopeLabel(row.operationScopes)} sx={{ height: 20, fontSize: 10, fontWeight: 700, borderColor: detailBorderGrey }} />
        </Stack>
        <Stack direction="row" spacing={0.65}>
          <Button size="small" variant="outlined" onClick={onEdit} sx={{ flex: 1, borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Edit</Button>
          {inactive
            ? <Button size="small" variant="contained" disableElevation color="success" onClick={onReactivate} sx={{ flex: 1, borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Reactivate</Button>
            : <Button size="small" variant="outlined" color="error" onClick={onDeactivate} sx={{ flex: 1, borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Deactivate</Button>}
        </Stack>
      </Stack>
    </Glass>
  );
}

function PolicyRequirementsTable({ ownerType, requirements, setRequirements }) {
  const rows = requirements.filter((r) => r.ownerType === ownerType);
  const patch = (id, data) => setRequirements((all) => all.map((x) => (x.id === id ? { ...x, ...data } : x)));
  const cellFieldSx = { '& .MuiInputBase-root': { fontSize: 12.5 }, '& .MuiInputBase-input': { py: 0.65, px: 0.75 } };
  return (
    <Card sx={{ overflow: 'hidden', borderRadius: '22px', boxShadow: 'none', border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ px: 1.35, py: 0.85, bgcolor: detailPanelGrey, borderBottom: '1px solid', borderColor: detailBorderGrey }}>
        <Typography fontWeight={900} sx={{ fontSize: 13.5 }}>{assetLabel(ownerType)} requirements</Typography>
        {ownerType === 'DRIVER' && <Typography variant="caption" color="text.secondary">Keep licence and passport expiry dates tracked with Required on. Turn Block off if they should not stop dispatch; passport scope can stay cross-border/transit only.</Typography>}
      </Box>
      <TableContainer sx={{ maxHeight: 420, overflow: 'auto' }}>
        <Table stickyHeader size="small" sx={registerTableSx(920)}>
          <TableHead>
            <TableRow sx={registerHeadSx}>
              <TableCell sx={{ minWidth: 118 }}>Type</TableCell>
              <TableCell sx={{ minWidth: 130 }}>Label</TableCell>
              <TableCell sx={{ minWidth: 170 }}>Required for trips</TableCell>
              <TableCell sx={{ width: 78 }}>Min</TableCell>
              <TableCell sx={{ width: 108 }}>Alerts</TableCell>
              <TableCell sx={{ width: 86 }} align="center">Required</TableCell>
              <TableCell sx={{ width: 102 }} align="center">Blocks trip</TableCell>
              <TableCell sx={{ width: 48 }} align="center">On</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                <TableCell>
                  <Typography fontWeight={800} sx={{ fontSize: 12.5, lineHeight: 1.2 }}>{reqHeader(r)}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: 10 }}>{typeCode(r)}</Typography>
                </TableCell>
                <TableCell>
                  <TextField fullWidth size="small" variant="outlined" value={r.label || ''} onChange={(e) => patch(r.id, { label: e.target.value })} sx={cellFieldSx} />
                </TableCell>
                <TableCell>
                  <TextField select fullWidth size="small" variant="outlined" value={r.operationScopes || 'ALL'} onChange={(e) => patch(r.id, { operationScopes: e.target.value })} sx={cellFieldSx}>
                    {SCOPE_OPTIONS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                  </TextField>
                </TableCell>
                <TableCell>
                  <TextField fullWidth size="small" type="number" variant="outlined" value={r.minimumValidityDays ?? ''} onChange={(e) => patch(r.id, { minimumValidityDays: e.target.value })} sx={cellFieldSx} />
                </TableCell>
                <TableCell>
                  <TextField fullWidth size="small" variant="outlined" value={r.alertDays || ''} onChange={(e) => patch(r.id, { alertDays: e.target.value })} sx={cellFieldSx} placeholder="Default" />
                </TableCell>
                <TableCell align="center"><Checkbox size="small" inputProps={{ 'aria-label': `${reqHeader(r)} required for compliance tracking` }} checked={r.required !== false} onChange={(e) => patch(r.id, { required: e.target.checked })} /></TableCell>
                <TableCell align="center"><Checkbox size="small" inputProps={{ 'aria-label': `${reqHeader(r)} blocks dispatch when invalid` }} checked={!!r.blocksTrip} onChange={(e) => patch(r.id, { blocksTrip: e.target.checked })} /></TableCell>
                <TableCell align="center"><Switch size="small" checked={r.isActive !== false} onChange={(e) => patch(r.id, { isActive: e.target.checked })} /></TableCell>
              </TableRow>
            ))}
            {!rows.length && (
              <TableRow><TableCell colSpan={8}><Typography sx={{ py: 2.5, textAlign: 'center' }} color="text.secondary" variant="body2">No requirements configured.</Typography></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}

function ComplianceActionDialog({ open, title, message, severity = 'warning', fieldLabel, required = false, multiline = true, confirmLabel = 'Confirm', cancelLabel = 'Cancel', confirmColor = 'primary', value, onChange, onConfirm, onClose, busy }) {
  const Icon = severity === 'error' ? CancelIcon : severity === 'info' ? FactCheckIcon : WarningAmberIcon;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden', border: '1px solid', borderColor: detailBorderGrey } }}>
      <DialogContent sx={{ pt: 3, pb: fieldLabel ? 1 : 2.5, px: 2.75 }}>
        <Stack alignItems="center" spacing={1.35} sx={{ textAlign: 'center' }}>
          <Box sx={{
            width: 52, height: 52, borderRadius: '50%', display: 'grid', placeItems: 'center',
            bgcolor: (t) => alpha(t.palette[severity]?.main || t.palette.warning.main, t.palette.mode === 'light' ? 0.12 : 0.2),
            color: `${severity}.main`,
            border: '1px solid', borderColor: (t) => alpha(t.palette[severity]?.main || t.palette.warning.main, 0.28),
          }}>
            <Icon />
          </Box>
          <Box><Typography fontWeight={950} sx={{ fontSize: 16, lineHeight: 1.25 }}>{title}</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 0.45 }}>{message}</Typography></Box>
          {fieldLabel && (
            <TextField
              fullWidth multiline={multiline} minRows={multiline ? 3 : 1} size="small" label={fieldLabel} value={value}
              onChange={onChange} required={required} autoFocus sx={{ mt: 0.5, textAlign: 'left' }}
              placeholder={required ? 'Required' : 'Optional'}
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2.75, pb: 2.25, pt: 0, justifyContent: 'center', gap: 1 }}>
        <Button onClick={onClose} disabled={busy} color="inherit">{cancelLabel}</Button>
        <Button variant="contained" color={confirmColor} onClick={onConfirm} disabled={busy}>{busy ? 'Please wait…' : confirmLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

function ComplianceChip({ status, small = true }) {
  return <Chip size={small ? 'small' : 'medium'} color={statusColor(status)} variant={['COMPLIANT','VALID'].includes(status) ? 'outlined' : 'filled'} label={pretty(status)} />;
}

function ExpiryCell({ item, compact = false }) {
  if (!item) return <Typography variant="caption" color="text.secondary">—</Typography>;
  if (item.status === 'MISSING') return <Chip size="small" color="error" variant="outlined" label="Missing" sx={{ height: 20, borderStyle: 'dashed', '& .MuiChip-label': { px: 0.75, fontSize: 11 } }} />;
  if (item.status === 'REJECTED') return <Chip size="small" color="error" label="Rejected" sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: 11 } }} />;
  const tone = statusColor(item.status);
  const urgent = ['EXPIRING', 'EXPIRED'].includes(item.status);
  return <Stack spacing={0.25} sx={{ minWidth: compact ? 88 : 105 }}>
    <Stack direction="row" spacing={0.6} alignItems="center">
      <Box sx={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, bgcolor: `${tone}.main`, boxShadow: (t) => `0 0 0 3px ${alpha(t.palette[tone]?.main || t.palette.grey[500], t.palette.mode === 'light' ? 0.16 : 0.24)}` }} />
      <Typography variant="body2" fontWeight={urgent ? 800 : 650} sx={{ fontSize: compact ? 12.5 : 14, lineHeight: 1.2 }} color={urgent ? `${tone}.main` : 'text.primary'}>{fmtDate(item.document?.expiryDate)}</Typography>
    </Stack>
    {item.daysLeft != null && (urgent
      ? <SoftPill color={tone} label={item.daysLeft < 0 ? `${Math.abs(item.daysLeft)}d late` : `${item.daysLeft}d`} />
      : <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10, pl: 1.6 }}>{item.daysLeft}d</Typography>)}
    {!compact && item.verificationStatus && item.verificationStatus !== 'VERIFIED' && <Typography variant="caption" color={item.verificationStatus === 'REJECTED' ? 'error.main' : 'info.main'} sx={{ fontSize: 10.5, pl: 1.6 }}>{pretty(item.verificationStatus)}</Typography>}
  </Stack>;
}

function ComplianceReqCard({ item, canManage, canVerify, onVerify, onRenew, onAdd }) {
  const tone = statusColor(item.status);
  const hasDoc = item.document?.id && !String(item.document.id).includes(':');
  return (
    <Paper variant="outlined" sx={{
      p: 0.8, borderRadius: 1.75, height: '100%', display: 'flex', flexDirection: 'column',
      bgcolor: detailPanelGrey,
      borderColor: detailBorderGrey,
      borderLeft: '2px solid',
      borderLeftColor: (t) => alpha(t.palette[tone]?.main || t.palette.grey[500], 0.85),
      transition: 'border-color .18s ease, box-shadow .18s ease',
      '&:hover': { borderColor: (t) => alpha(t.palette.grey[600], t.palette.mode === 'light' ? 0.35 : 0.5), boxShadow: (t) => `0 3px 10px -6px ${alpha(t.palette.common.black, t.palette.mode === 'light' ? 0.16 : 0.4)}` },
    }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={0.5} sx={{ mb: 0.35 }}>
        <Typography fontWeight={800} sx={{ fontSize: 11.5, lineHeight: 1.2, color: 'text.primary' }}>{item.label}</Typography>
        <Chip size="small" color={statusColor(item.status)} variant={['COMPLIANT','VALID'].includes(item.status) ? 'outlined' : 'filled'} label={pretty(item.status)} sx={{ height: 18, '& .MuiChip-label': { px: 0.55, fontSize: 9.5, fontWeight: 700 } }} />
      </Stack>
      <Stack spacing={0.15} sx={{ flex: 1 }}>
        <Stack direction="row" justifyContent="space-between" spacing={0.75}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>Expiry</Typography>
          <Typography variant="body2" fontWeight={800} sx={{ fontSize: 11.5 }}>{fmtDate(item.document?.expiryDate)}</Typography>
        </Stack>
        {item.document?.number && <Stack direction="row" justifyContent="space-between" spacing={0.75}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>Ref</Typography>
          <Typography variant="body2" fontWeight={700} noWrap sx={{ maxWidth: '58%', fontSize: 11.5 }}>{item.document.number}</Typography>
        </Stack>}
        <Stack direction="row" justifyContent="space-between" spacing={0.75}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>Verify</Typography>
          <Typography variant="body2" fontWeight={700} sx={{ fontSize: 11.5 }} color={item.verificationStatus === 'VERIFIED' ? 'success.main' : item.verificationStatus === 'REJECTED' ? 'error.main' : 'text.secondary'}>
            {pretty(item.verificationStatus || 'Pending')}
          </Typography>
        </Stack>
        {item.daysLeft != null && <Stack direction="row" justifyContent="space-between" spacing={0.75}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>Left</Typography>
          <Typography variant="body2" fontWeight={700} sx={{ fontSize: 11.5 }} color={item.daysLeft < 0 ? 'error.main' : item.daysLeft <= 30 ? 'warning.main' : 'text.primary'}>
            {item.daysLeft < 0 ? `${Math.abs(item.daysLeft)}d late` : `${item.daysLeft}d`}
          </Typography>
        </Stack>}
      </Stack>
      <Stack direction="row" spacing={0.35} flexWrap="wrap" useFlexGap sx={{ mt: 0.55 }}>
        {item.document?.fileUrl && <Button size="small" variant="outlined" color="inherit" href={item.document.fileUrl} target="_blank" sx={{ fontSize: 10.5, py: 0, px: 0.85, minHeight: 24, borderColor: detailBorderGrey }}>File</Button>}
        {canVerify && hasDoc && item.verificationStatus !== 'VERIFIED' && <Button size="small" color="success" variant="outlined" onClick={() => onVerify(item.document)} sx={{ fontSize: 10.5, py: 0, px: 0.85, minHeight: 24 }}>Verify</Button>}
        {canManage && <Button size="small" variant="outlined" color="inherit" onClick={() => (hasDoc ? onRenew(item) : onAdd(item))} sx={{ fontSize: 10.5, py: 0, px: 0.85, minHeight: 24, borderColor: detailBorderGrey, fontWeight: 700 }}>{hasDoc ? 'Renew' : 'Add'}</Button>}
      </Stack>
    </Paper>
  );
}

// Circular "credit-score style" gauge, drawn as a true ring via a radial-gradient
// CSS mask (not a filled disc + covering "hole" — that approach let the disc's own
// fill show through instead of the real surface behind it). tone="contrast" draws a
// white ring meant to sit directly on a coloured/gradient surface (e.g. the hero card).
function RadialGauge({ value = 0, size = 64, thickness = 7, tone = 'primary', children }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  const maskImage = `radial-gradient(farthest-side, transparent calc(100% - ${thickness}px), #000 calc(100% - ${thickness}px))`;
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
      <Box sx={{
        position: 'absolute', inset: 0, borderRadius: '50%',
        WebkitMask: maskImage, mask: maskImage,
        background: (t) => {
          const fill = tone === 'contrast' ? '#fff' : (t.palette[tone]?.main || t.palette.primary.main);
          const track = tone === 'contrast' ? alpha('#fff', 0.22) : alpha(t.palette[tone]?.main || t.palette.primary.main, t.palette.mode === 'light' ? 0.1 : 0.16);
          return `conic-gradient(${fill} ${pct * 3.6}deg, ${track} 0deg)`;
        },
        transition: 'background 0.6s cubic-bezier(.2,.8,.2,1)',
      }} />
      <Box sx={{ position: 'relative', textAlign: 'center', lineHeight: 1, color: tone === 'contrast' ? '#fff' : 'text.primary' }}>
        {children}
      </Box>
    </Box>
  );
}

function ComplianceHint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

// Older servers have no summary.byOwner; count from the register rows instead.
function ownerSplit(summaryRow, rows) {
  if (summaryRow) return summaryRow;
  const list = rows || [];
  const compliant = list.filter((r) => r.overallStatus === 'COMPLIANT').length;
  return { total: list.length, compliant, notCompliant: list.length - compliant, blocked: list.filter((r) => (r.blockingCount || 0) > 0).length };
}

function ReadinessCard({ row }) {
  const parts = [row.trucks,row.trailers,row.drivers].filter(Boolean);
  const ready = parts.reduce((n,x)=>n+(x.ready||0),0); const total=parts.reduce((n,x)=>n+(x.total||0),0); const held=parts.reduce((n,x)=>n+(x.held||0),0);
  const pct = total ? Math.round(ready/total*100) : 0;
  const tone = !total ? 'info' : held ? 'warning' : 'success';
  return <Paper variant="outlined" sx={{p:1.6,height:'100%',borderRadius:'18px',bgcolor:'background.paper',transition:'border-color .2s ease, transform .2s ease','&:hover':{borderColor:`${tone}.main`,transform:'translateY(-2px)'}}}>
    <Stack direction="row" spacing={1.3} alignItems="center">
      <RadialGauge value={pct} size={56} thickness={6} tone={tone}><Typography variant="body2" fontWeight={950} lineHeight={1}>{pct}%</Typography></RadialGauge>
      <Box sx={{minWidth:0,flex:1}}>
        <Typography variant="caption" color="text.secondary" noWrap display="block">{pretty(row.operation)}</Typography>
        <Typography fontWeight={900} noWrap>{ready}/{total} ready</Typography>
        <Chip size="small" color={tone} variant={held?'filled':'outlined'} label={!total ? 'No assets' : held ? `${held} hold` : 'All clear'} sx={{mt:.4,height:20,'& .MuiChip-label':{px:.8}}}/>
      </Box>
    </Stack>
  </Paper>;
}

const pctTone = (pct) => (pct >= 90 ? 'success' : pct >= 60 ? 'warning' : 'error');

// One trip type as a named figure: count, denominator and percentage, colour
// matched to its band in the readiness bar underneath.
function TripFigure({ label, swatch, ready, total, percent, first = false }) {
  const tone = pctTone(percent);
  return (
    <Box sx={{
      minWidth: 0, flex: 1,
      ...(first
        ? { pr: 1.75 }
        : { pl: 1.75, borderLeft: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}` }),
    }}>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: `${swatch}.main`, flexShrink: 0 }} />
        <Typography sx={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{label}</Typography>
      </Stack>
      <Typography sx={{ mt: 0.35, fontSize: 25, fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.15, color: `${tone}.main`, fontVariantNumeric: 'tabular-nums' }}>
        {ready.toLocaleString()}
        <Box component="span" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', letterSpacing: 0 }}> / {total.toLocaleString()}</Box>
      </Typography>
      <Typography sx={{ fontSize: 12, fontWeight: 700, color: `${tone}.main`, fontVariantNumeric: 'tabular-nums' }}>{percent}% ready</Typography>
    </Box>
  );
}

// Every non-zero band keeps a minimum width: a handful of blocked assets in a
// fleet of 595 still has to be visible.
function ReadinessBand({ parts, total }) {
  return (
    <Box sx={{ display: 'flex', height: 16, gap: '2px', borderRadius: 99, overflow: 'hidden', bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }}>
      {parts.filter((part) => part.value > 0).map((part) => (
        <Tooltip key={part.key} title={`${part.label}: ${part.value.toLocaleString()}`}>
          <Box sx={{ width: `${total ? (part.value / total) * 100 : 0}%`, minWidth: 7, bgcolor: `${part.tone}.main` }} />
        </Tooltip>
      ))}
    </Box>
  );
}

function RegisterCard({ title, unit, icon: Icon, split, readiness, onOpen }) {
  const local = readiness.LOCAL, transit = readiness.TRANSIT;
  const total = local.total || split.total || 0;
  const compliantPct = split.total ? Math.round((split.compliant / split.total) * 100) : 100;
  // Three tiers, widest first: clear for both trip types, clear for local only
  // (transit paperwork short), held from every trip.
  const cleared = transit.ready;
  const transitOnly = Math.max(0, local.ready - transit.ready);
  const blocked = Math.max(0, total - local.ready);
  const parts = [
    { key: 'cleared', label: 'Cleared for local and transit', short: 'Local + transit', value: cleared, tone: 'success' },
    { key: 'transitOnly', label: 'Local only — transit paperwork short', short: 'Local only', value: transitOnly, tone: 'warning' },
    { key: 'blocked', label: 'Blocked from all trips', short: 'Blocked', value: blocked, tone: 'error' },
  ];
  return (
    <Glass onClick={onOpen} sx={{ p: { xs: 2, md: 2.25 }, display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', gap: 1.75, height: '100%' }}>
      <Stack direction="row" alignItems="center" spacing={1.25}>
        <Box sx={{ width: 40, height: 40, borderRadius: '13px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main', flexShrink: 0 }}>
          <Icon fontSize="small" />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 17, fontWeight: 750, letterSpacing: '-0.02em' }}>{title}</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{total.toLocaleString()} {unit} in service</Typography>
        </Box>
      </Stack>

      <Box sx={{ display: 'flex' }}>
        <TripFigure first label="Local trips" swatch="success" ready={local.ready} total={total} percent={local.percent} />
        <TripFigure label="Transit trips" swatch="warning" ready={transit.ready} total={total} percent={transit.percent} />
      </Box>

      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1} sx={{ mb: 0.9 }}>
          <Eyebrow>Where the fleet stands</Eyebrow>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{total.toLocaleString()} {unit}</Typography>
        </Stack>
        <ReadinessBand parts={parts} total={total} />
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={2} sx={{ mt: 1.4 }}>
          {parts.map((part) => (
            <Stack key={part.key} direction="row" spacing={0.75} alignItems="baseline">
              <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: `${part.tone}.main`, flexShrink: 0, transform: 'translateY(1px)' }} />
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{part.short}</Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{part.value.toLocaleString()}</Typography>
            </Stack>
          ))}
        </Stack>
      </Box>

      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}
        sx={{ mt: 'auto', pt: 1.4, borderTop: (t) => `1px solid ${alpha(t.palette.text.primary, 0.08)}` }}>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
          Documents complete <Box component="span" sx={{ color: 'text.primary', fontWeight: 700 }}>{split.compliant.toLocaleString()}/{split.total.toLocaleString()}</Box>
          <Box component="span" sx={{ ml: 0.5 }}>· {compliantPct}%</Box>
        </Typography>
        <StatusPill label={blocked ? `${blocked.toLocaleString()} blocked` : 'All clear'} tone={blocked ? 'error' : 'success'} />
      </Stack>
    </Glass>
  );
}

function ComplianceBoard({ dashboard, types, gateEvents, loading, onRefresh, onOpen, onNavigate }) {
  const theme = useTheme();
  const summary = dashboard?.summary || {};
  const expiredMissing = (summary.overdueDocuments || 0) + (summary.missingDocuments || 0);
  const calm = Boolean(dashboard) && !dashboard.needsCompany && !summary.renewalHold30 && !expiredMissing && !summary.unverifiedDocuments;
  const minDays = dashboard?.policy?.minimumValidityDays ?? 30;
  const verificationRequired = Boolean(dashboard?.policy?.requireVerifiedDocuments);
  const statusPie = dashboard ? [
    { name: 'Compliant', value: summary.compliant },
    { name: 'Expiring', value: summary.expiring },
    { name: 'Expired', value: summary.expired },
    { name: 'Missing', value: summary.missing },
    { name: 'Unverified', value: summary.unverified },
    { name: 'Rejected', value: summary.rejected },
  ].filter((item) => item.value > 0) : [];
  const expiryBars = dashboard ? [
    { name: '0–7d', value: summary.due7 },
    { name: '8–14d', value: summary.due14 },
    { name: '15–30d', value: summary.due30 },
    { name: '31–60d', value: summary.due60 },
    { name: '61–90d', value: summary.due90 },
    { name: 'Overdue', value: summary.overdueDocuments },
  ] : [];
  const axisTick = { fill: theme.palette.text.secondary, fontSize: 12 };
  const gridStroke = alpha(theme.palette.divider, 0.7);
  const liveTone = (value, tone) => (Number(value) > 0 ? tone : 'info');
  const split = {
    trucks: ownerSplit(summary.byOwner?.trucks, dashboard?.trucks),
    trailers: ownerSplit(summary.byOwner?.trailers, dashboard?.trailers),
    drivers: ownerSplit(summary.byOwner?.drivers, dashboard?.drivers),
  };
  // Ready = no trip-blocking document problem for that trip type (a trailer
  // missing only C28 is still ready for local trips).
  const registerReadiness = (owner) => Object.fromEntries(['LOCAL', 'TRANSIT'].map((operation) => {
    const x = (dashboard?.operationReadiness || []).find((r) => r.operation === operation)?.[owner] || {};
    const total = x.total || 0, ready = x.ready || 0;
    return [operation, { ready, total, held: total - ready, percent: total ? Math.round((ready / total) * 100) : 100 }];
  }));
  const tiles = dashboard ? [
    // Trucks / trailers / drivers have their own cards above; these are the action queues.
    ['≤30d holds', summary.renewalHold30 ?? 0, liveTone(summary.renewalHold30, 'warning'), FactCheckIcon, 'actions', 'Renewal window'],
    ['Unverified', summary.unverifiedDocuments ?? 0, liveTone(summary.unverifiedDocuments, 'warning'), DescriptionIcon, 'documents', 'Awaiting check'],
    ['Expired / missing', expiredMissing, liveTone(expiredMissing, 'error'), CancelIcon, 'actions', 'Needs action'],
    ['Types', types.filter((row) => row.isActive !== false).length, 'info', CategoryIcon, 'types', 'Active catalogue'],
  ] : [];

  return (
    <Deck label="Fleet compliance">
      <Hero
        kicker="Compliance"
        title="Fleet compliance"
        lede={dashboard?.needsCompany
          ? 'Add a company before compliance can be measured.'
          : calm
            ? 'Trucks, trailers and drivers are clear for dispatch.'
            : 'Readiness, expiry and verification across the fleet.'}
        status={dashboard && (
          <StatusPill
            label={dashboard.needsCompany ? 'No company' : calm ? 'Running smoothly' : 'Needs a look'}
            tone={dashboard.needsCompany ? 'warning' : calm ? 'success' : 'warning'}
            pulse={Boolean(dashboard) && !calm}
          />
        )}
        meta={dashboard ? `${minDays}d dispatch window` : undefined}
        refreshing={loading}
        onRefresh={onRefresh}
        refreshLabel="Refresh compliance dashboard"
      />
      {dashboard?.needsCompany && (
        <Alert severity="info" sx={{ mb: 2, borderRadius: '16px' }} action={<Button color="inherit" size="small" onClick={() => onNavigate('/companies')}>Open Companies</Button>}>
          No company is registered yet. Add a company under Administration → Companies before using Fleet.
        </Alert>
      )}
      {!dashboard ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <Stack spacing={2}>
          {/* One card per register, trucks first: how many can go on Local and
              Transit trips (only documents set for that trip type count). */}
          <Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1.25 }}>
              <Eyebrow>Fleet compliance right now</Eyebrow>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <StatusPill label={`${minDays}d minimum`} tone="info" />
                <StatusPill label={verificationRequired ? 'Verification required' : 'Verification monitored'} tone={verificationRequired ? 'warning' : 'info'} />
              </Stack>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75 }}>
              <RegisterCard title="Trucks" unit="trucks" icon={LocalShippingIcon} split={split.trucks} readiness={registerReadiness('trucks')} onOpen={() => onNavigate(VIEW_PATH.trucks)} />
              <RegisterCard title="Trailers" unit="trailers" icon={RvHookupIcon} split={split.trailers} readiness={registerReadiness('trailers')} onOpen={() => onNavigate(VIEW_PATH.trailers)} />
              <RegisterCard title="Drivers" unit="drivers" icon={PersonIcon} split={split.drivers} readiness={registerReadiness('drivers')} onOpen={() => onNavigate(VIEW_PATH.drivers)} />
            </Box>
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75 }}>
            {tiles.map(([label, value, tone, icon, view, hint]) => (
              <Stat key={label} icon={icon} tone={tone} label={label} value={value} onClick={() => onNavigate(VIEW_PATH[view])} detail={typeof hint === 'string' ? <ComplianceHint>{hint}</ComplianceHint> : hint} />
            ))}
          </Box>

          <Grid container spacing={2}>
            <Grid item xs={12} lg={5}>
              <Glass sx={{ height: 360, p: 2.4, display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Compliance status mix</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>Truck, trailer and driver owner status.</Typography>
                {statusPie.length ? (
                  <Grid container alignItems="center" sx={{ flex: 1 }}>
                    <Grid item xs={7}>
                      <Box sx={{ height: 230, position: 'relative' }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={statusPie} dataKey="value" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={3} stroke="none">
                              {statusPie.map((_, index) => <Cell key={statusPie[index].name} fill={pieColors[index % pieColors.length]} />)}
                            </Pie>
                            <ChartTooltip />
                          </PieChart>
                        </ResponsiveContainer>
                        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                          <Box sx={{ textAlign: 'center' }}>
                            <Typography sx={{ fontSize: 22, fontWeight: 700, lineHeight: 1 }}>{summary.compliantPercent}%</Typography>
                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>compliant</Typography>
                          </Box>
                        </Box>
                      </Box>
                    </Grid>
                    <Grid item xs={5}>
                      <Stack spacing={0.7}>
                        {statusPie.map((item, index) => (
                          <Stack key={item.name} direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ p: 0.8, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}>
                            <Stack direction="row" spacing={0.7} alignItems="center" sx={{ minWidth: 0 }}>
                              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: pieColors[index % pieColors.length], flexShrink: 0 }} />
                              <Typography sx={{ fontSize: 12 }} noWrap>{item.name}</Typography>
                            </Stack>
                            <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{item.value}</Typography>
                          </Stack>
                        ))}
                      </Stack>
                    </Grid>
                  </Grid>
                ) : <Typography sx={{ mt: 3, color: 'text.secondary', fontWeight: 600 }}>No owner status yet.</Typography>}
              </Glass>
            </Grid>
            <Grid item xs={12} lg={7}>
              <Glass sx={{ height: 360, p: 2.4, display: 'flex', flexDirection: 'column' }}>
                <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Expiry horizon</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Documents entering renewal pressure in the next 90 days.</Typography>
                <Box sx={{ flex: 1, minHeight: 0, mt: 1 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={expiryBars} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={gridStroke} />
                      <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={{ stroke: gridStroke }} />
                      <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} width={32} />
                      <ChartTooltip cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }} />
                      <Bar dataKey="value" radius={[8, 8, 0, 0]} fill={theme.palette.primary.main} maxBarSize={42} />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              </Glass>
            </Grid>
          </Grid>

          {(dashboard.operationReadiness || []).length > 0 && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
              {dashboard.operationReadiness.map((row) => <ReadinessCard key={row.operation} row={row} />)}
            </Box>
          )}

          <Grid container spacing={2}>
            <Grid item xs={12} lg={7}>
              <Glass sx={{ p: { xs: 2, md: 2.4 }, overflow: 'hidden' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1}>
                  <Box>
                    <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Upcoming and overdue</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Nearest compliance deadlines across the fleet.</Typography>
                  </Box>
                  <Button size="small" onClick={() => onNavigate('/compliance/actions')} sx={{ fontWeight: 700, textTransform: 'none' }}>Open action desk</Button>
                </Stack>
                <TableContainer sx={{ maxHeight: 460, mt: 1 }}>
                  <Table stickyHeader size="small">
                    <TableHead>
                      <TableRow>
                        {['Owner', 'Requirement', 'Expiry', 'Days', 'Status'].map((heading) => (
                          <TableCell key={heading} sx={{ fontWeight: 700, fontSize: 12, color: 'text.secondary' }}>{heading}</TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(dashboard.upcoming || []).map((row, index) => (
                        <TableRow key={`${row.assetId}-${row.kind}-${index}`} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(row)}>
                          <TableCell><Typography sx={{ fontWeight: 700 }} noWrap>{row.registrationNumber}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{assetLabel(row.ownerType)}</Typography></TableCell>
                          <TableCell><Typography sx={{ fontSize: 14 }} noWrap title={row.label}>{row.label}</Typography></TableCell>
                          <TableCell>{fmtDate(row.expiryDate)}</TableCell>
                          <TableCell>{row.daysLeft ?? '—'}</TableCell>
                          <TableCell><ComplianceChip status={row.status} /></TableCell>
                        </TableRow>
                      ))}
                      {!(dashboard.upcoming || []).length && (
                        <TableRow><TableCell colSpan={5}><Typography sx={{ py: 3, color: 'text.secondary', fontWeight: 600 }}>Nothing due. The fleet is current.</Typography></TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Glass>
            </Grid>
            <Grid item xs={12} lg={5}>
              <Stack spacing={2}>
                <Glass sx={{ p: { xs: 2, md: 2.4 } }}>
                  <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Top compliance risks</Typography>
                  <Stack spacing={1} sx={{ mt: 1.5 }}>
                    {(dashboard.topRiskKinds || []).map((item) => (
                      <Stack key={item.kind} direction="row" justifyContent="space-between" alignItems="center">
                        <Typography sx={{ fontSize: 14 }}>{item.label}</Typography>
                        <Chip size="small" color="warning" variant="outlined" label={item.count} />
                      </Stack>
                    ))}
                    {!dashboard.topRiskKinds?.length && <Typography sx={{ color: 'text.secondary', fontWeight: 600 }}>No material compliance risks.</Typography>}
                  </Stack>
                </Glass>
                <Glass sx={{ p: { xs: 2, md: 2.4 } }}>
                  <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Recent dispatch blocks</Typography>
                  <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                    {gateEvents.slice(0, 5).map((event) => (
                      <Box key={event.id}>
                        <Typography sx={{ fontWeight: 700 }}>{event.trip?.tripNumber || event.vehicle?.registrationNumber || 'Compliance gate'}</Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{pretty(event.operation)} · {fmtDate(event.checkedAt || event.createdAt)} · {event.blockers?.length || 0} blocker(s)</Typography>
                      </Box>
                    ))}
                    {!gateEvents.length && <Typography sx={{ color: 'text.secondary', fontWeight: 600 }}>No recent blocked gate attempts.</Typography>}
                  </Stack>
                </Glass>
              </Stack>
            </Grid>
          </Grid>
        </Stack>
      )}
    </Deck>
  );
}

export default function Compliance({ view = 'dashboard' }) {
  const nav = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions();
  const canManage = can('fleet.compliance.manage');
  const canVerify = ['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(user?.role);
  const activeView = VIEW_META[view] ? view : 'dashboard';
  const [dashboard,setDashboard]=useState(null); const [trucks,setTrucks]=useState([]); const [trailers,setTrailers]=useState([]); const [drivers,setDrivers]=useState([]);
  const [documents,setDocuments]=useState([]); const [docHistory,setDocHistory]=useState([]); const [docRegisterTab,setDocRegisterTab]=useState('current'); const [requirements,setRequirements]=useState([]); const [types,setTypes]=useState([]); const [gateEvents,setGateEvents]=useState([]); const [renewalDesk,setRenewalDesk]=useState([]); const [routes,setRoutes]=useState([]);
  const [policy,setPolicy]=useState({alertDays:'90,60,30,14,7,1',dispatchMinValidityDays:30,requireVerifiedDocuments:false}); const [search,setSearch]=useState(''); const [status,setStatus]=useState(''); const [requirementTypeFilter,setRequirementTypeFilter]=useState(''); const [requirementStatusFilter,setRequirementStatusFilter]=useState(''); const [loading,setLoading]=useState(false);
  const [overviewTypes,setOverviewTypes]=useState(['VEHICLE','TRAILER','DRIVER']); const [overviewSearch,setOverviewSearch]=useState(''); const [overviewStatus,setOverviewStatus]=useState(''); const [overviewRequirement,setOverviewRequirement]=useState(''); const [overviewRequirementStatus,setOverviewRequirementStatus]=useState('');
  const [detail,setDetail]=useState(null); const [detailBusy,setDetailBusy]=useState(false); const [profileForm,setProfileForm]=useState({firstRegistrationDate:'',remarks:''});
  const [docDialog,setDocDialog]=useState(false); const [renewFrom,setRenewFrom]=useState(null); const [docForm,setDocForm]=useState({ownerType:'VEHICLE',ownerId:'',kind:'INSURANCE',typeCode:'INSURANCE',number:'',issueDate:'',expiryDate:'',remarks:'',blocksTrip:true,verified:false}); const [file,setFile]=useState(null); const [saving,setSaving]=useState(false); const [exporting,setExporting]=useState('');
  const [sim,setSim]=useState({routeId:'',vehicleId:'',trailerId:'',driverId:'',expectedArrival:''}); const [simResult,setSimResult]=useState(null); const [simBusy,setSimBusy]=useState(false);
  const [typeDialog,setTypeDialog]=useState(false); const [typeForm,setTypeForm]=useState({code:'',label:'',description:'',appliesTo:'ALL',requiresExpiry:true,requiredByDefault:false,blocksTripByDefault:false,operationScopes:'ALL',minimumValidityDays:30,alertDays:'90,60,30,14,7,1',isActive:true});
  const [actionDialog,setActionDialog]=useState(null); const [actionText,setActionText]=useState(''); const [actionBusy,setActionBusy]=useState(false);
  const [selectedAssets,setSelectedAssets]=useState({}); const [bulkVerifyBusy,setBulkVerifyBusy]=useState(false);

  // /fleet/compliance/dashboard already runs the full trucks/trailers/drivers
  // compliance scan to build its summary, and returns those same rows — so the
  // register tabs no longer re-request them via /fleet/compliance/assets,
  // which used to run that identical full-fleet scan a second time on every load.
  const load = useCallback(async()=>{ setLoading(true); try {
    const silent = { _silent: true };
    const [dash,docs,hist,reqs,typeRows,gates,desk,settings,routeRows]=await Promise.all([
      api.get('/fleet/compliance/dashboard', silent), api.get('/fleet/compliance/documents', silent), api.get('/fleet/compliance/documents/history', silent).catch(()=>({data:{data:[]}})), api.get('/fleet/compliance/requirements', silent), api.get('/fleet/compliance/types', silent).catch(()=>({data:{data:[]}})), api.get('/fleet/compliance/gate-events',{params:{decision:'BLOCKED',take:20}, ...silent}).catch(()=>({data:{data:[]}})), api.get('/fleet/compliance/renewal-desk', silent).catch(()=>({data:{data:[]}})), api.get('/fleet/compliance/settings', silent).catch(()=>({data:{data:null}})), api.get('/fleet/routes', silent).catch(()=>({data:{data:[]}})),
    ]);
    const d = dash.data?.data || null;
    setDashboard(d); setTrucks(d?.trucks||[]); setTrailers(d?.trailers||[]); setDrivers(d?.drivers||[]); setDocuments(docs.data?.data||[]); setDocHistory(hist.data?.data||[]); setRequirements(reqs.data?.data||[]); setTypes(typeRows.data?.data||[]); setGateEvents(gates.data?.data||[]); setRenewalDesk(desk.data?.data||[]); setRoutes(routeRows.data?.data||[]); if(settings.data?.data)setPolicy(settings.data.data);
  } catch(e){
    const msg = e.response?.data?.message || 'Could not load Compliance data';
    const code = e.response?.data?.details?.code;
    if (code === 'NO_COMPANY_REGISTERED' || code === 'FLEET_COMPANY_UNRESOLVED' || /No company is registered|No Fleet company could be resolved/i.test(msg)) {
      setDashboard((prev) => prev || {
        needsCompany: true, trucks: [], trailers: [], drivers: [], upcoming: [], topRiskKinds: [], operationReadiness: [],
        policy: { minimumValidityDays: 30, requireVerifiedDocuments: false },
        summary: { trucks: 0, trailers: 0, drivers: 0, compliant: 0, expiring: 0, expired: 0, missing: 0, unverified: 0, rejected: 0, compliantPercent: 0, renewalHold30: 0, unverifiedDocuments: 0, overdueDocuments: 0, missingDocuments: 0, due7: 0, due14: 0, due30: 0, due60: 0, due90: 0 },
      });
    } else toast.error(msg);
  } finally{setLoading(false);} },[toast]);
  useEffect(()=>{load();},[load]);

  const filtered=useCallback((rows,ownerType=null)=>rows.filter(row=>{const q=search.trim().toLowerCase(); const match=!q||[row.registrationNumber,row.name,row.make,row.model,row.chassisNumber,row.companyName,row.phone,row.licenceNumber,row.passportNumber,row.coordinatorName].some(v=>String(v||'').toLowerCase().includes(q)); if(!match||status&&row.overallStatus!==status)return false; if(ownerType&&ownerType!=='DRIVER'&&requirementTypeFilter){const item=(row.items||[]).find((entry)=>typeCode(entry)===requirementTypeFilter);if(!item||(requirementStatusFilter&&item.status!==requirementStatusFilter))return false;}return true;}),[search,status,requirementTypeFilter,requirementStatusFilter]);
  const truckRows=useMemo(()=>filtered(trucks,'VEHICLE'),[filtered,trucks]); const trailerRows=useMemo(()=>filtered(trailers,'TRAILER'),[filtered,trailers]); const driverRows=useMemo(()=>filtered(drivers,'DRIVER'),[filtered,drivers]);
  const ownerLookup=useMemo(()=>({VEHICLE:trucks,TRAILER:trailers,DRIVER:drivers}),[trucks,trailers,drivers]);
  const assetKey=(ownerType,id)=>`${ownerType}:${id}`;
  const pendingDocumentIds=(row)=>[...new Set((row?.items||[])
    .filter((item)=>item.document?.id && !['VERIFIED','REJECTED'].includes(item.verificationStatus))
    .map((item)=>item.document.id))];
  const pendingDocumentIdsForRows=(rows)=>[...new Set(rows.flatMap(pendingDocumentIds))];
  const toggleAssetSelected=(ownerType,row,checked)=>setSelectedAssets((current)=>{
    const next={...current}; const key=assetKey(ownerType,row.id);
    if(checked) next[key]=true; else delete next[key];
    return next;
  });
  const toggleVisibleAssets=(ownerType,rows,checked)=>setSelectedAssets((current)=>{
    const next={...current};
    rows.filter((row)=>pendingDocumentIds(row).length).forEach((row)=>{
      const key=assetKey(ownerType,row.id); if(checked) next[key]=true; else delete next[key];
    });
    return next;
  });
  const ownerIdForDoc=(d)=>d.ownerType==='TRAILER'?d.trailerId:d.ownerType==='DRIVER'?d.driverId:d.vehicleId;
  const filteredDocuments=useMemo(()=>documents.filter(d=>{const q=search.trim().toLowerCase();const rows=ownerLookup[d.ownerType]||[];const owner=rows.find(x=>x.id===ownerIdForDoc(d));const ownerLabel=d.ownerType==='DRIVER'?owner?.name:owner?.registrationNumber;const match=!q||[ownerLabel,d.number,d.displayLabel,pretty(typeCode(d)),pretty(d.ownerType),d.status,d.verificationStatus].some(v=>String(v||'').toLowerCase().includes(q));return match&&(!status||d.status===status);}),[documents,search,status,ownerLookup]);
  const filteredDocHistory=useMemo(()=>docHistory.filter(d=>{const q=search.trim().toLowerCase();const match=!q||[d.removedBy,d.displayLabel,d.number,pretty(typeCode(d)),pretty(d.ownerType),pretty(d.removalAction),d.removalReason].some(v=>String(v||'').toLowerCase().includes(q));return match;}),[docHistory,search]);
  const filteredTypes=useMemo(()=>types.filter(t=>{const q=search.trim().toLowerCase();return !q||[t.label,t.code,t.description,pretty(t.appliesTo),pretty(t.operationScopes)].some(v=>String(v||'').toLowerCase().includes(q));}),[types,search]);
  const archiveDocument=(doc)=>{setActionText('');setActionDialog({severity:'warning',title:'Remove compliance record',message:`This removes ${doc.displayLabel||pretty(typeCode(doc))} from the live register. History is kept with your name and reason.`,fieldLabel:'Removal reason',required:true,requiredMessage:'Please enter why this record is being removed',confirmLabel:'Remove record',confirmColor:'error',errorMessage:'Could not remove record',onSubmit:async(reason)=>{await api.post(`/fleet/compliance/documents/${doc.id}/archive`,{reason},{_silent:true});toast.success('Record removed — see History tab');await load();}});};
  const trailerByVehicleId=useMemo(()=>{const map=new Map();for(const t of trailers){if(t.assignedVehicleId)map.set(t.assignedVehicleId,t);}return map;},[trailers]);
  const driverByVehicleId=useMemo(()=>{const map=new Map();for(const d of drivers){if(d.vehicleId)map.set(d.vehicleId,d);}return map;},[drivers]);
  const simHookedTrailer=useMemo(()=>(sim.vehicleId?trailerByVehicleId.get(sim.vehicleId)||null:null),[sim.vehicleId,trailerByVehicleId]);
  const simAssignedDriver=useMemo(()=>(sim.vehicleId?driverByVehicleId.get(sim.vehicleId)||null:null),[sim.vehicleId,driverByVehicleId]);
  const selectSimVehicle=(vehicleId)=>{const hooked=vehicleId?trailerByVehicleId.get(vehicleId)||null:null;const driver=vehicleId?driverByVehicleId.get(vehicleId)||null:null;setSim((s)=>({...s,vehicleId,trailerId:hooked?.id||'',driverId:driver?.id||''}));setSimResult(null);};
  const reqFor=(ownerType)=>requirements.filter(r=>r.ownerType===ownerType&&r.isActive!==false);
  const itemFor=(row,req)=>row.items?.find(x=>typeCode(x)===typeCode(req));
  const statuses=['COMPLIANT','EXPIRING','EXPIRED','MISSING','UNVERIFIED','REJECTED'];
  const overviewRequirementOptions=useMemo(()=>['VEHICLE','TRAILER','DRIVER'].flatMap(ownerType=>reqFor(ownerType).map(req=>({key:`${ownerType}:${typeCode(req)}`,ownerType,code:typeCode(req),name:req.displayLabel||req.label||pretty(typeCode(req)),label:`${assetLabel(ownerType)} · ${req.displayLabel||req.label||pretty(typeCode(req))}`}))),[requirements]);
  const overviewRows=useMemo(()=>{
    const sources=[['VEHICLE',trucks],['TRAILER',trailers],['DRIVER',drivers]];
    const q=overviewSearch.trim().toLowerCase();
    return sources.filter(([ownerType])=>overviewTypes.includes(ownerType)).flatMap(([ownerType,items])=>items.map(row=>({...row,ownerType})))
      .filter(row=>{
        const label=row.ownerType==='DRIVER'?row.name:row.registrationNumber;
        const matchesSearch=!q||[label,row.registrationNumber,row.name,row.phone,row.licenceNumber,row.passportNumber,row.companyName,row.coordinatorName].some(v=>String(v||'').toLowerCase().includes(q));
        if(!matchesSearch||(overviewStatus&&row.overallStatus!==overviewStatus))return false;
        if(overviewRequirement){const [type,code]=overviewRequirement.split(':');if(row.ownerType!==type)return false;const item=(row.items||[]).find(entry=>typeCode(entry)===code);const state=item?.status==='COMPLIANT'?'VALID':(item?.status||'MISSING');if(overviewRequirementStatus&&state!==overviewRequirementStatus)return false;}
        return true;
      });
  },[trucks,trailers,drivers,overviewTypes,overviewSearch,overviewStatus,overviewRequirement,overviewRequirementStatus]);
  const overviewSummaries=useMemo(()=>overviewRequirementOptions.map(option=>{
    const rows=({VEHICLE:trucks,TRAILER:trailers,DRIVER:drivers}[option.ownerType]||[]);
    const summary={...option,total:rows.length,VALID:0,EXPIRING:0,EXPIRED:0,MISSING:0,UNVERIFIED:0,REJECTED:0};
    rows.forEach(row=>{const item=(row.items||[]).find(entry=>typeCode(entry)===option.code);const state=item?.status||'MISSING';if(state==='COMPLIANT')summary.VALID+=1;else if(Object.hasOwn(summary,state))summary[state]+=1;else summary.MISSING+=1;});
    return summary;
  }).filter(item=>overviewTypes.includes(item.ownerType)),[overviewRequirementOptions,trucks,trailers,drivers,overviewTypes]);
  const overviewHealth=useMemo(()=>{
    const groups={};
    [['VEHICLE',trucks],['TRAILER',trailers],['DRIVER',drivers]].forEach(([type,rows])=>{const counts={};rows.forEach(r=>{counts[r.overallStatus]=(counts[r.overallStatus]||0)+1;});groups[type]={total:rows.length,compliant:counts.COMPLIANT||0,counts};});
    const counts={};let total=0;
    overviewTypes.forEach(type=>{const g=groups[type];if(!g)return;total+=g.total;Object.entries(g.counts).forEach(([k,v])=>{counts[k]=(counts[k]||0)+v;});});
    return {groups,counts,total,compliant:counts.COMPLIANT||0};
  },[trucks,trailers,drivers,overviewTypes]);
  const toggleOverviewType=(type)=>setOverviewTypes(current=>current.includes(type)?(current.length>1?current.filter(t=>t!==type):current):[...current,type]);
  const pickOverviewStatus=(s)=>{setOverviewRequirement('');setOverviewRequirementStatus('');setOverviewStatus(current=>current===s?'':s);};
  const pickOverviewCategory=(key,state)=>{const same=overviewRequirement===key&&overviewRequirementStatus===state;setOverviewStatus('');setOverviewRequirement(same?'':key);setOverviewRequirementStatus(same?'':state);};

  const openDetail=async(row)=>{setDetailBusy(true);try{const r=await api.get(`/fleet/compliance/assets/${row.ownerType}/${row.id}`);setDetail(r.data.data);setProfileForm({firstRegistrationDate:toInputDate(r.data.data.asset?.firstRegistrationDate),remarks:r.data.data.asset?.complianceRemarks||''});}catch(e){toast.error(e.response?.data?.message||'Could not open compliance record');}finally{setDetailBusy(false);}};
  const beginDocument=({ownerType='VEHICLE',ownerId='',kind='INSURANCE',old=null}={})=>{const code=typeCode(old)||String(kind).toUpperCase();setRenewFrom(old);setFile(null);setDocForm({ownerType,ownerId,kind:code,typeCode:code,number:old?.number||'',issueDate:'',expiryDate:'',remarks:old?.remarks||'',blocksTrip:old?.blocksTrip??true,verified:false});setDocDialog(true);};
  const saveDocument=async()=>{if(!docForm.ownerId||!docForm.typeCode)return toast.error('Select an owner and compliance category');const req=reqFor(docForm.ownerType).find(r=>typeCode(r)===docForm.typeCode);if(req?.required&&!docForm.expiryDate)return toast.error('Expiry date is required for this required record');setSaving(true);try{let upload={};if(file){const fd=new FormData();fd.append('file',file);const r=await api.post('/fleet/uploads',fd,{headers:{'Content-Type':'multipart/form-data'},_silent:true});upload={fileKey:r.data.data.key,fileUrl:r.data.data.url,fileName:r.data.data.fileName,mimeType:r.data.data.mimeType};}const body={...docForm,kind:docForm.typeCode,typeCode:docForm.typeCode,[ownerIdKey(docForm.ownerType)]:docForm.ownerId,ownerId:undefined,...upload};if(renewFrom)await api.post(`/fleet/compliance/documents/${renewFrom.id}/renew`,body,{_silent:true});else await api.post('/fleet/compliance/documents',body,{_silent:true});toast.success(renewFrom?'Compliance record renewed':'Compliance record saved');setDocDialog(false);await load();}catch(e){toast.error(e.response?.data?.message||'Could not save compliance record');}finally{setSaving(false);}};
  const closeActionDialog=()=>{if(!actionBusy){setActionDialog(null);setActionText('');}};
  const submitActionDialog=async()=>{if(!actionDialog||actionBusy)return;if(actionDialog.required&&!actionText.trim())return toast.error(actionDialog.requiredMessage||'Please fill in the required field');setActionBusy(true);try{await actionDialog.onSubmit(actionText.trim());closeActionDialog();}catch(e){toast.error(e.response?.data?.message||actionDialog.errorMessage||'Action failed');}finally{setActionBusy(false);}};
  const runVerifyDocument=async(doc,decision,comment)=>{await api.post(`/fleet/compliance/documents/${doc.id}/verify`,{decision,comment},{_silent:true});toast.success(decision==='VERIFIED'?'Document verified':'Document rejected');await load();if(detail?.asset)await openDetail({ownerType:detail.asset.ownerType,id:detail.asset.id});};
  const verifyDocument=(doc,decision)=>{setActionText('');if(decision==='REJECTED'){setActionDialog({severity:'warning',title:'Reject document',message:'This marks the document rejected and may block dispatch until it is renewed.',fieldLabel:'Rejection reason',required:true,requiredMessage:'Please enter a rejection reason',confirmLabel:'Reject document',confirmColor:'error',errorMessage:'Could not reject document',onSubmit:(comment)=>runVerifyDocument(doc,'REJECTED',comment)});return;}setActionDialog({severity:'info',title:'Verify document',message:'Confirm this document is valid and acceptable for compliance.',fieldLabel:'Comment (optional)',required:false,confirmLabel:'Verify',confirmColor:'success',errorMessage:'Could not verify document',onSubmit:(comment)=>runVerifyDocument(doc,'VERIFIED',comment)});};
  const runBulkVerify=async(documentIds)=>{
    if(!canVerify)throw new Error('Only a Compliance Manager can verify compliance documents');
    setBulkVerifyBusy(true);
    try{
      const response=await api.post('/fleet/compliance/documents/verify-bulk',{documentIds},{_silent:true});
      const verified=Number(response.data?.data?.verified||0);
      toast.success(`${verified} compliance document${verified===1?'':'s'} verified`);
      setSelectedAssets({});
      await load();
    }finally{setBulkVerifyBusy(false);}
  };
  const confirmBulkVerify=(documentIds,scopeLabel)=>{
    const uniqueIds=[...new Set(documentIds)];
    if(!uniqueIds.length){toast.info('There are no pending documents to verify in this selection');return;}
    setActionText('');
    setActionDialog({
      severity:'info',title:'Verify compliance documents',
      message:`Verify ${uniqueIds.length} pending document${uniqueIds.length===1?'':'s'} for ${scopeLabel}? This records you as the Compliance Manager who verified them.`,
      required:false,confirmLabel:'Verify documents',confirmColor:'success',errorMessage:'Could not verify selected documents',
      onSubmit:()=>runBulkVerify(uniqueIds),
    });
  };
  const saveProfile=async()=>{if(!detail?.asset||detail.asset.ownerType==='DRIVER')return;try{await api.patch(`/fleet/compliance/assets/${detail.asset.ownerType}/${detail.asset.id}/profile`,profileForm,{_silent:true});toast.success('Compliance profile updated');await load();await openDetail({ownerType:detail.asset.ownerType,id:detail.asset.id});}catch(e){toast.error(e.response?.data?.message||'Could not update profile');}};
  const saveRequirementConfig=async()=>{try{await Promise.all([api.put('/fleet/compliance/requirements',{requirements},{_silent:true}),api.put('/fleet/compliance/settings',policy,{_silent:true})]);toast.success('Compliance policy updated');await load();}catch(e){toast.error(e.response?.data?.message||'Could not save Compliance policy');}};
  const transitionRenewal=async(id,action)=>{if(action==='COMPLETE'){setActionText('');setActionDialog({severity:'warning',title:'Complete compliance action',message:'Summarize the renewal evidence or completion note before closing this action.',fieldLabel:'Completion note',required:true,requiredMessage:'Please enter a completion note',confirmLabel:'Mark complete',confirmColor:'success',errorMessage:'Could not update action',onSubmit:async(note)=>{await api.patch(`/operations/actions/${id}`,{action,note},{_silent:true});toast.success('Compliance action updated');await load();}});return;}try{await api.patch(`/operations/actions/${id}`,{action,note:''},{_silent:true});toast.success('Compliance action updated');await load();}catch(e){toast.error(e.response?.data?.message||'Could not update action');}};
  const runSimulator=async()=>{if(!sim.vehicleId||!sim.routeId)return toast.error('Select at least a truck and route');setSimBusy(true);setSimResult(null);try{const r=await api.post('/fleet/compliance/trip-gate/preview',sim,{_silent:true});setSimResult(r.data?.data||null);}catch(e){toast.error(e.response?.data?.message||'Could not run dispatch check');}finally{setSimBusy(false);}};
  const doExport=async(ownerType,format)=>{setExporting(`${ownerType}-${format}`);try{const ext=format==='word'?'docx':format;const r=await api.get(`/fleet/compliance/export.${ext}`,{params:{ownerType,search:search||undefined,status:status||undefined},responseType:'blob',_silent:true});downloadBlob(r.data,`${ownerType.toLowerCase()}-compliance-register.${ext}`);}catch(e){toast.error(await blobErrorMessage(e,'Could not export compliance register'));}finally{setExporting('');}};

  const saveType=async()=>{if(!typeForm.label.trim())return toast.error('Compliance type name is required');try{await api.post('/fleet/compliance/types',typeForm,{_silent:true});toast.success('Compliance type saved. Live import templates have updated automatically.');setTypeDialog(false);await load();}catch(e){toast.error(e.response?.data?.message||'Could not save Compliance Type');}};
  const deactivateType=(row)=>{setActionDialog({severity:'warning',title:`Deactivate ${row.label}?`,message:'Removes this type from active registers and import templates. History is preserved.',required:false,confirmLabel:'Deactivate',confirmColor:'error',errorMessage:'Could not deactivate type',onSubmit:async()=>{await api.delete(`/fleet/compliance/types/${row.id}`,{_silent:true});toast.success('Compliance type deactivated');await load();}});};
  const reactivateType=async(row)=>{try{await api.post('/fleet/compliance/types',{code:row.code,label:row.label,description:row.description||'',appliesTo:row.appliesTo||'ALL',requiresExpiry:true,requiredByDefault:!!row.requiredByDefault,blocksTripByDefault:!!row.blocksTripByDefault,operationScopes:row.operationScopes||'ALL',minimumValidityDays:row.minimumValidityDays??30,alertDays:row.alertDays||'90,60,30,14,7,1',sortOrder:row.sortOrder??100,isActive:true},{_silent:true});toast.success('Compliance type reactivated. Live import templates have updated.');await load();}catch(e){toast.error(e.response?.data?.message||'Could not reactivate type');}};
  const editType=(row)=>{setTypeForm({code:row.code,label:row.label,description:row.description||'',appliesTo:row.appliesTo||'ALL',requiresExpiry:true,requiredByDefault:!!row.requiredByDefault,blocksTripByDefault:!!row.blocksTripByDefault,operationScopes:row.operationScopes||'ALL',minimumValidityDays:row.minimumValidityDays??30,alertDays:row.alertDays||'90,60,30,14,7,1',isActive:row.isActive!==false});setTypeDialog(true);};
  const openNewType=()=>{setTypeForm({code:'',label:'',description:'',appliesTo:'ALL',requiresExpiry:true,requiredByDefault:false,blocksTripByDefault:false,operationScopes:'ALL',minimumValidityDays:30,alertDays:'90,60,30,14,7,1',isActive:true});setTypeDialog(true);};

  const FilterBar=({ownerType,rows,baseRows,reqCount})=>{
    const requirementOptions=requirements.filter((req)=>req.ownerType===ownerType&&req.isActive!==false);
    const hasFilter = !!search || !!status || !!requirementTypeFilter || !!requirementStatusFilter;
    const allRows = baseRows || rows;
    const counts = {};
    allRows.forEach((r)=>{ counts[r.overallStatus]=(counts[r.overallStatus]||0)+1; });
    const breakdown = statuses.filter((s)=>counts[s]);
    const compliantPct = allRows.length ? Math.round(((counts.COMPLIANT||0)/allRows.length)*100) : 0;
    const healthColor = compliantPct>=95 ? SUMMARY_TONES.COMPLIANT.color : compliantPct>=80 ? SUMMARY_TONES.EXPIRING.color : SUMMARY_TONES.EXPIRED.color;
    const pillSelectSx = {minWidth:150,'& .MuiOutlinedInput-root':{borderRadius:999}};
    const selectableRows=rows.filter((row)=>pendingDocumentIds(row).length>0);
    const selectedRows=selectableRows.filter((row)=>selectedAssets[assetKey(ownerType,row.id)]);
    const allPendingIds=pendingDocumentIdsForRows(rows);
    const checkedPendingIds=pendingDocumentIdsForRows(selectedRows);
    const categorySummary=ownerType==='DRIVER'?[]:requirementOptions.map((req)=>{
      const code=typeCode(req);
      const summary={code,label:req.displayLabel||req.label||pretty(code),VALID:0,EXPIRING:0,EXPIRED:0,MISSING:0,UNVERIFIED:0,REJECTED:0};
      baseRows.forEach((row)=>{
        const item=(row.items||[]).find((entry)=>typeCode(entry)===code);
        const itemStatus=item?.status||'MISSING';
        if(Object.hasOwn(summary,itemStatus))summary[itemStatus]+=1;
      });
      return summary;
    });
    const pickCategory=(code,itemStatus)=>{
      const same=requirementTypeFilter===code&&requirementStatusFilter===itemStatus;
      setStatus(''); setRequirementTypeFilter(same?'':code); setRequirementStatusFilter(same?'':itemStatus);
    };
    const pickStatus=(s)=>{setRequirementTypeFilter('');setRequirementStatusFilter('');setStatus(status===s?'':s);};
    const noun=assetLabel(ownerType).toLowerCase();
    return <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 2 }}>
      <Stack spacing={1.75}>
        {/* Fleet health overview */}
        <Paper variant="outlined" sx={{
          p: { xs: 1.5, sm: 2 }, borderRadius: 3.5, borderColor: (t) => alpha(t.palette.grey[500], 0.16),
          background: (t) => t.palette.mode === 'light'
            ? `linear-gradient(135deg, ${alpha(healthColor, 0.07)} 0%, ${alpha(t.palette.background.paper, 1)} 55%)`
            : `linear-gradient(135deg, ${alpha(healthColor, 0.14)} 0%, ${alpha(t.palette.common.white, 0.02)} 60%)`,
        }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.75, md: 3 }} alignItems={{ md: 'center' }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexShrink: 0 }}>
              <Box sx={{ position: 'relative', display: 'inline-flex' }}>
                <CircularProgress variant="determinate" value={100} size={68} thickness={5} sx={{ color: (t) => alpha(t.palette.text.primary, 0.07) }} />
                <CircularProgress variant="determinate" value={compliantPct} size={68} thickness={5} sx={{ color: healthColor, position: 'absolute', left: 0, '& .MuiCircularProgress-circle': { strokeLinecap: 'round' } }} />
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{compliantPct}%</Typography>
                </Box>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{assetLabel(ownerType)} health</Typography>
                <Typography sx={{ fontSize: 20, fontWeight: 850, lineHeight: 1.2 }}>
                  {counts.COMPLIANT || 0}<Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, fontSize: 15 }}> / {allRows.length} compliant</Box>
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {allRows.length - (counts.COMPLIANT || 0) ? `${allRows.length - (counts.COMPLIANT || 0)} ${noun}s need attention` : `Every ${noun} is good to go`}
                </Typography>
              </Box>
            </Stack>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <SegmentBar height={10} segments={statuses.map((key) => ({ key, value: counts[key] || 0 }))} />
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.8} sx={{ mt: 1.25 }}>
                {breakdown.map((s) => <SummaryTile key={s} code={s} count={counts[s]} active={status === s} onClick={() => pickStatus(s)} />)}
              </Stack>
            </Box>
          </Stack>
        </Paper>

        {/* Requirement categories */}
        {ownerType!=='DRIVER'&&!!categorySummary.length&&<Box>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1, px: 0.25 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary' }}>Requirements</Typography>
            <Typography variant="caption" color="text.secondary">Tap a count to filter · covers all {noun}s</Typography>
          </Stack>
          <Grid container spacing={1.25}>
            {categorySummary.map((summary)=><Grid item xs={12} sm={6} lg={3} key={summary.code}>
              <CategoryCard summary={summary} total={allRows.length} selected={requirementTypeFilter===summary.code} activeStatus={requirementStatusFilter} onPick={(s)=>pickCategory(summary.code,s)} />
            </Grid>)}
          </Grid>
        </Box>}

        {/* Search, filters & actions */}
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder={`Search ${noun}s…`} value={search} onChange={e=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}} sx={{flex:'1 1 240px',minWidth:220,'& .MuiOutlinedInput-root':{borderRadius:999}}}/>
          <TextField select size="small" label="Status" value={status} onChange={e=>setStatus(e.target.value)} sx={pillSelectSx}><MenuItem value="">All</MenuItem>{statuses.map(s=><MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
          {ownerType!=='DRIVER'&&<>
            <TextField select size="small" label="Requirement" value={requirementTypeFilter} onChange={e=>{setRequirementTypeFilter(e.target.value);setStatus('');if(!e.target.value)setRequirementStatusFilter('');}} sx={{...pillSelectSx,minWidth:170}}><MenuItem value="">All requirements</MenuItem>{requirementOptions.map((req)=><MenuItem key={typeCode(req)} value={typeCode(req)}>{req.displayLabel||req.label||pretty(typeCode(req))}</MenuItem>)}</TextField>
            <TextField select size="small" label="Requirement status" value={requirementStatusFilter} disabled={!requirementTypeFilter} onChange={e=>{setRequirementStatusFilter(e.target.value);setStatus('');}} sx={{...pillSelectSx,minWidth:180}}><MenuItem value="">All statuses</MenuItem>{['MISSING','EXPIRED','EXPIRING','UNVERIFIED','REJECTED','VALID'].map((s)=><MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
          </>}
          {hasFilter&&<Button size="small" color="inherit" onClick={()=>{setSearch('');setStatus('');setRequirementTypeFilter('');setRequirementStatusFilter('');}} sx={{borderRadius:999,textTransform:'none',fontWeight:700}}>Clear filters</Button>}
        </Stack>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" color="text.secondary" sx={{ mr: 0.5 }}>
            Showing <Box component="b" sx={{ color: 'text.primary' }}>{rows.length}</Box> of {allRows.length}{reqCount!=null&&<> · {reqCount} requirements</>}
          </Typography>
          <Box sx={{ flex: 1 }} />
          {canVerify&&ownerType!=='DRIVER'&&<>
            <Button size="small" color="success" variant="outlined" startIcon={<VerifiedIcon sx={{fontSize:16}}/>} disabled={bulkVerifyBusy||!allPendingIds.length} onClick={()=>confirmBulkVerify(allPendingIds,`the ${rows.length} visible ${noun}s`)} sx={{borderRadius:999,textTransform:'none',fontWeight:800,whiteSpace:'nowrap'}}>
              Verify all ({allPendingIds.length})
            </Button>
            <Button size="small" color="success" variant="contained" disableElevation disabled={bulkVerifyBusy||!checkedPendingIds.length} onClick={()=>confirmBulkVerify(checkedPendingIds,`${selectedRows.length} selected ${noun}s`)} sx={{borderRadius:999,textTransform:'none',fontWeight:800,whiteSpace:'nowrap'}}>
              Verify checked ({checkedPendingIds.length})
            </Button>
          </>}
          <Tooltip title="Refresh"><IconButton size="small" onClick={load} sx={{border:'1px solid',borderColor:'divider'}}><RefreshIcon fontSize="small"/></IconButton></Tooltip>
          <Stack direction="row" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 999, overflow: 'hidden' }}>
            {['pdf','word','xlsx'].map((f,i)=><Button key={f} size="small" color="inherit" startIcon={i===0?<DownloadIcon sx={{fontSize:16}}/>:null} disabled={!!exporting} onClick={()=>doExport(ownerType,f)} sx={{minWidth:0,px:1.3,borderRadius:0,textTransform:'none',fontWeight:700,borderLeft:i?'1px solid':'none',borderColor:'divider'}}>{exporting===`${ownerType}-${f}`?<CircularProgress size={14}/>:f==='word'?'Word':f==='xlsx'?'Excel':'PDF'}</Button>)}
          </Stack>
        </Stack>
      </Stack>
    </Box>;
  };

  const TypesFilterBar=()=>{
    const activeCount=types.filter(t=>t.isActive!==false).length;
    const hasFilter=!!search.trim();
    return <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.6 }}>
      <Stack direction={{xs:'column',lg:'row'}} spacing={1} alignItems={{lg:'center'}}>
        <TextField fullWidth size="small" placeholder="Search types…" value={search} onChange={e=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}} sx={{flex:1,'& .MuiOutlinedInput-root':{borderRadius:999}}}/>
        {hasFilter&&<Button size="small" color="inherit" onClick={()=>setSearch('')} sx={{borderRadius:999,textTransform:'none',fontWeight:700}}>Clear</Button>}
        <Stack direction="row" spacing={0.55} alignItems="center" flexWrap="wrap" useFlexGap sx={{flexShrink:0}}>
          <Chip size="small" variant="outlined" label={`${activeCount} active`} sx={{ fontWeight: 700 }}/>
          <Chip size="small" variant="outlined" label={`${types.length} total`} sx={{ fontWeight: 700 }}/>
        </Stack>
      </Stack>
    </Box>;
  };

  const AssetTable=({ownerType,rows})=>{
    const reqs=reqFor(ownerType); const Icon=ownerType==='TRAILER'?RvHookupIcon:LocalShippingIcon;
    const minW=Math.max(1180,520+reqs.length*132);
    return <Box>
      <TableContainer sx={registerScrollSx}><Table stickyHeader size="small" sx={registerTableSx(minW)}>
        <TableHead><TableRow sx={registerHeadSx}>
          {canVerify&&<TableCell padding="checkbox"><Checkbox size="small" checked={rows.some((row)=>pendingDocumentIds(row).length)&&rows.filter((row)=>pendingDocumentIds(row).length).every((row)=>selectedAssets[assetKey(ownerType,row.id)])} indeterminate={rows.some((row)=>pendingDocumentIds(row).length>0&&selectedAssets[assetKey(ownerType,row.id)])&&!rows.filter((row)=>pendingDocumentIds(row).length).every((row)=>selectedAssets[assetKey(ownerType,row.id)])} disabled={!rows.some((row)=>pendingDocumentIds(row).length)} onClick={(e)=>e.stopPropagation()} onChange={(e)=>toggleVisibleAssets(ownerType,rows,e.target.checked)} inputProps={{'aria-label':`Select all visible ${assetLabel(ownerType).toLowerCase()} with pending documents`}}/></TableCell>}
          <TableCell sx={{width:44}}>#</TableCell>
          <TableCell sx={{minWidth:168}}>{ownerType==='TRAILER'?'Trailer':'Truck'}</TableCell>
          {reqs.map(r=><TableCell key={r.id} sx={{minWidth:118}} title={r.displayLabel||r.label||pretty(typeCode(r))}>{reqHeader(r)}</TableCell>)}
          <TableCell sx={{minWidth:128}}>Readiness</TableCell>
          <TableCell sx={{minWidth:120}}>Company</TableCell>
          <TableCell sx={{minWidth:130}}>Chassis</TableCell>
          <TableCell align="right" sx={{width:52}} />
        </TableRow></TableHead>
        <TableBody>{rows.map((row,i)=>{const pct=Math.max(0,Math.min(100,Number(row.compliancePercent||0)));const rowTone=statusColor(row.overallStatus);const pendingIds=pendingDocumentIds(row);const rowSelected=!!selectedAssets[assetKey(ownerType,row.id)];return <TableRow key={row.id} hover onClick={()=>openDetail(row)} sx={{cursor:'pointer','&:last-child td':{borderBottom:0}}}>{canVerify&&<TableCell padding="checkbox" onClick={(e)=>e.stopPropagation()}><Checkbox size="small" checked={rowSelected} disabled={!pendingIds.length} onChange={(e)=>toggleAssetSelected(ownerType,row,e.target.checked)} inputProps={{'aria-label':`Select ${row.registrationNumber} for verification`}}/></TableCell>}<TableCell sx={{borderLeft:'3px solid',borderLeftColor:(t)=>alpha(t.palette[rowTone]?.main||t.palette.grey[400],['COMPLIANT','VALID'].includes(row.overallStatus)?0.35:0.85)}}><Typography variant="caption" color="text.secondary" fontWeight={700}>{i+1}</Typography></TableCell><TableCell><Stack direction="row" spacing={0.85} alignItems="center"><Box sx={{width:32,height:32,borderRadius:2,display:'grid',placeItems:'center',bgcolor:ownerType==='TRAILER'?'secondary.main':'primary.main',color:ownerType==='TRAILER'?'secondary.contrastText':'primary.contrastText',flexShrink:0}}><Icon sx={{fontSize:17}}/></Box><Box sx={{minWidth:0}}><Typography fontWeight={900} color="primary.main" noWrap sx={{fontSize:13.5}}>{row.registrationNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap sx={{fontSize:11}}>{[row.make,row.model].filter(Boolean).join(' · ')||'—'}</Typography></Box></Stack></TableCell>{reqs.map(req=><TableCell key={req.id}><ExpiryCell item={itemFor(row,req)} compact/></TableCell>)}<TableCell><Stack spacing={0.45}><Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5}><ComplianceChip status={row.overallStatus}/><Typography variant="caption" fontWeight={900}>{pct}%</Typography></Stack><LinearProgress variant="determinate" value={pct} color={pct>=90?'success':pct>=70?'warning':'error'} sx={{height:4,borderRadius:99}}/></Stack></TableCell><TableCell><Typography variant="body2" fontWeight={700} noWrap sx={{fontSize:12.5}}>{row.companyName||'—'}</Typography></TableCell><TableCell><Typography variant="body2" sx={{fontFamily:'monospace',fontSize:11.5}} noWrap>{row.chassisNumber||'—'}</Typography></TableCell><TableCell align="right"><Tooltip title="Open record"><IconButton size="small" onClick={e=>{e.stopPropagation();openDetail(row);}}><VisibilityIcon sx={{fontSize:17}}/></IconButton></Tooltip></TableCell></TableRow>})}{!rows.length&&<TableRow><TableCell colSpan={20}><Typography sx={{py:5,textAlign:'center'}} color="text.secondary" variant="body2">No records match filters.</Typography></TableCell></TableRow>}</TableBody>
      </Table></TableContainer>
    </Box>;
  };

  const DriverTable=()=>{const reqs=reqFor('DRIVER');const minW=Math.max(1420,680+reqs.length*132);return <Box><TableContainer sx={registerScrollSx}><Table stickyHeader size="small" sx={registerTableSx(minW)}><TableHead><TableRow sx={registerHeadSx}><TableCell sx={{minWidth:180}}>Driver</TableCell><TableCell sx={{minWidth:100}}>Truck</TableCell><TableCell sx={{minWidth:120}}>TC</TableCell><TableCell sx={{minWidth:150}}>Licence number</TableCell><TableCell sx={{minWidth:150}}>Passport number</TableCell>{reqs.map(r=><TableCell key={r.id} title={r.displayLabel||pretty(typeCode(r))}>{reqHeader(r)}</TableCell>)}<TableCell>Status</TableCell><TableCell align="right" sx={{width:52}}/></TableRow></TableHead><TableBody>{driverRows.map(row=>{const rowTone=statusColor(row.overallStatus);return <TableRow key={row.id} hover sx={{cursor:'pointer'}} onClick={()=>openDetail(row)}><TableCell sx={{borderLeft:'3px solid',borderLeftColor:(t)=>alpha(t.palette[rowTone]?.main||t.palette.grey[400],['COMPLIANT','VALID'].includes(row.overallStatus)?0.35:0.85)}}><Stack direction="row" spacing={0.85} alignItems="center"><Box sx={{width:32,height:32,borderRadius:'50%',display:'grid',placeItems:'center',bgcolor:'info.main',color:'info.contrastText',flexShrink:0}}><PersonIcon sx={{fontSize:17}}/></Box><Box sx={{minWidth:0}}><Typography fontWeight={900} sx={{fontSize:13.5}} noWrap>{row.name}</Typography><Typography variant="caption" color="text.secondary" noWrap sx={{fontSize:11}}>{row.phone||row.employeeNumber||'—'}</Typography></Box></Stack></TableCell><TableCell><Typography variant="body2" fontWeight={700} sx={{fontSize:12.5}}>{row.registrationNumber||'—'}</Typography></TableCell><TableCell><Typography variant="body2" sx={{fontSize:12.5}}>{row.coordinatorName||'—'}</Typography></TableCell><TableCell><Typography variant="body2" title={row.licenceNumber||''} sx={{fontSize:12.5,fontFamily:'monospace',whiteSpace:'nowrap'}}>{row.licenceNumber||'\u2014'}</Typography></TableCell><TableCell><Typography variant="body2" title={row.passportNumber||''} sx={{fontSize:12.5,fontFamily:'monospace',whiteSpace:'nowrap'}}>{row.passportNumber||'\u2014'}</Typography></TableCell>{reqs.map(req=><TableCell key={req.id}><ExpiryCell item={itemFor(row,req)} compact/></TableCell>)}<TableCell><ComplianceChip status={row.overallStatus}/></TableCell><TableCell align="right"><IconButton size="small" onClick={e=>{e.stopPropagation();openDetail(row);}}><VisibilityIcon sx={{fontSize:17}}/></IconButton></TableCell></TableRow>;})}{!driverRows.length&&<TableRow><TableCell colSpan={20}><Typography sx={{py:5,textAlign:'center'}} color="text.secondary" variant="body2">No drivers match filters.</Typography></TableCell></TableRow>}</TableBody></Table></TableContainer></Box>};

  const DocumentFilterBar=()=>{const hasFilter=!!search||!!status;const tabSx=(on)=>({minWidth:0,px:1.35,borderRadius:999,textTransform:'none',fontWeight:700,color:on?'primary.main':'text.secondary',bgcolor:(t)=>on?alpha(t.palette.primary.main,0.1):'transparent'});return <Box sx={{px:{xs:1.5,sm:2},py:1.6}}><Stack spacing={1.1}><Stack direction="row" spacing={0.5} alignItems="center"><Button size="small" disableElevation onClick={()=>setDocRegisterTab('current')} sx={tabSx(docRegisterTab==='current')}>Current · {filteredDocuments.length}</Button><Button size="small" disableElevation startIcon={<HistoryIcon sx={{fontSize:16}}/>} onClick={()=>setDocRegisterTab('history')} sx={tabSx(docRegisterTab==='history')}>History · {filteredDocHistory.length}</Button></Stack><Stack direction={{xs:'column',lg:'row'}} spacing={1} alignItems={{lg:'center'}}><TextField fullWidth size="small" placeholder={docRegisterTab==='history'?'Search history, remover, type…':'Search owner, type, number…'} value={search} onChange={e=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}} sx={{flex:1,'& .MuiOutlinedInput-root':{borderRadius:999}}}/>{docRegisterTab==='current'&&<TextField select size="small" label="Status" value={status} onChange={e=>setStatus(e.target.value)} sx={{minWidth:160,'& .MuiOutlinedInput-root':{borderRadius:999}}}><MenuItem value="">All</MenuItem>{statuses.map(s=><MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>}{hasFilter&&<Button size="small" color="inherit" onClick={()=>{setSearch('');setStatus('');}} sx={{borderRadius:999,textTransform:'none',fontWeight:700}}>Clear</Button>}<Tooltip title="Refresh"><IconButton size="small" onClick={load} aria-label="Refresh document register"><RefreshIcon fontSize="small"/></IconButton></Tooltip></Stack></Stack></Box>;};

  const DocumentTable = () => (
    <Box>
      <TableContainer sx={registerScrollSx}>
        <Table stickyHeader size="small" sx={registerTableSx(1240)}>
          <TableHead>
            <TableRow sx={registerHeadSx}>
              <TableCell sx={{ minWidth: 170 }}>Owner</TableCell>
              <TableCell sx={{ minWidth: 150 }}>Type</TableCell>
              <TableCell sx={{ minWidth: 120 }}>Number</TableCell>
              <TableCell sx={{ minWidth: 110 }}>Expiry</TableCell>
              <TableCell sx={{ minWidth: 95 }}>Status</TableCell>
              <TableCell sx={{ minWidth: 110 }}>Verification</TableCell>
              <TableCell sx={{ minWidth: 88 }}>Evidence</TableCell>
              <TableCell align="right" sx={{ minWidth: 148 }}>Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredDocuments.map((d) => {
              const rows = ownerLookup[d.ownerType] || [];
              const id = ownerIdForDoc(d);
              const owner = rows.find((x) => x.id === id);
              const OwnerIcon = d.ownerType === 'DRIVER' ? PersonIcon : d.ownerType === 'TRAILER' ? RvHookupIcon : LocalShippingIcon;
              const ownerTone = d.ownerType === 'DRIVER' ? 'info' : d.ownerType === 'TRAILER' ? 'secondary' : 'primary';
              const verifyTone = d.verificationStatus === 'VERIFIED' ? 'success' : d.verificationStatus === 'REJECTED' ? 'error' : 'info';
              const docTone = statusColor(d.status);
              return (
                <TableRow
                  key={d.id} hover onClick={() => openDetail({ ownerType: d.ownerType, id })}
                  sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}
                >
                  <TableCell sx={{ borderLeft: '3px solid', borderLeftColor: (t) => alpha(t.palette[docTone]?.main || t.palette.grey[400], ['COMPLIANT', 'VALID'].includes(d.status) ? 0.35 : 0.85) }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box sx={{
                        width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0,
                        color: `${ownerTone}.main`, bgcolor: (t) => alpha(t.palette[ownerTone].main, t.palette.mode === 'light' ? 0.12 : 0.2),
                      }}>
                        <OwnerIcon sx={{ fontSize: 16 }} />
                      </Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={800} noWrap sx={{ fontSize: 13 }}>{d.ownerType === 'DRIVER' ? owner?.name || 'Driver' : owner?.registrationNumber || pretty(d.ownerType)}</Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>{pretty(d.ownerType)}</Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700} sx={{ fontSize: 12.5 }}>{d.displayLabel || pretty(typeCode(d))}</Typography>
                    {d.blocksTrip && <Box sx={{ mt: 0.4 }}><SoftPill color="error" label="Gate" /></Box>}
                  </TableCell>
                  <TableCell><Typography variant="body2" sx={{ fontSize: 12.5 }}>{d.number || '—'}</Typography></TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700} sx={{ fontSize: 12.5 }}>{fmtDate(d.expiryDate)}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>{d.daysLeft ?? '—'}d</Typography>
                  </TableCell>
                  <TableCell><SoftPill color={statusColor(d.status)} label={pretty(d.status)} /></TableCell>
                  <TableCell><SoftPill color={verifyTone} label={pretty(d.verificationStatus || 'PENDING')} /></TableCell>
                  <TableCell>
                    {d.fileUrl ? (
                      <Button
                        size="small" variant="text" color="inherit" href={d.fileUrl} target="_blank" rel="noreferrer"
                        onClick={(e) => e.stopPropagation()} endIcon={<OpenInNewIcon sx={{ fontSize: 13 }} />}
                        sx={{ fontSize: 10.5, py: 0, minHeight: 24, fontWeight: 700 }}
                      >
                        Open
                      </Button>
                    ) : '—'}
                  </TableCell>
                  <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                    <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                      {canVerify && d.verificationStatus !== 'VERIFIED' && <Tooltip title="Verify"><IconButton size="small" color="success" onClick={() => verifyDocument(d, 'VERIFIED')}><VerifiedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
                      {canVerify && d.verificationStatus !== 'REJECTED' && <Tooltip title="Reject"><IconButton size="small" color="error" onClick={() => verifyDocument(d, 'REJECTED')}><CancelIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
                      {canManage && <Button size="small" onClick={() => beginDocument({ ownerType: d.ownerType, ownerId: id, kind: typeCode(d), old: d })} sx={{ fontSize: 11, py: 0, minHeight: 24, fontWeight: 700 }}>Renew</Button>}
                      {canManage && <Tooltip title="Remove from register"><IconButton size="small" color="inherit" onClick={() => archiveDocument(d)}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })}
            {!filteredDocuments.length && (
              <TableRow><TableCell colSpan={20}><Typography sx={{ py: 5, textAlign: 'center' }} color="text.secondary" variant="body2">No documents match filters.</Typography></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );

  const DocumentHistoryTable=()=><Box><TableContainer sx={registerScrollSx}><Table stickyHeader size="small" sx={registerTableSx(1180)}><TableHead><TableRow sx={registerHeadSx}><TableCell sx={{minWidth:130}}>Type</TableCell><TableCell sx={{minWidth:110}}>Owner</TableCell><TableCell sx={{minWidth:100}}>Expiry</TableCell><TableCell sx={{minWidth:100}}>Action</TableCell><TableCell sx={{minWidth:130}}>Removed by</TableCell><TableCell sx={{minWidth:110}}>Removed</TableCell><TableCell sx={{minWidth:180}}>Reason</TableCell></TableRow></TableHead><TableBody>{filteredDocHistory.map(d=><TableRow key={d.id} hover sx={{'&:last-child td':{borderBottom:0}}}><TableCell><Typography variant="body2" fontWeight={800} sx={{fontSize:12.5}}>{d.displayLabel||pretty(typeCode(d))}</Typography><Typography variant="caption" color="text.secondary" sx={{fontSize:10.5}}>{d.number||'—'}</Typography></TableCell><TableCell><Typography variant="body2" sx={{fontSize:12.5}}>{pretty(d.ownerType)}</Typography></TableCell><TableCell><Typography variant="body2" fontWeight={700} sx={{fontSize:12.5}}>{fmtDate(d.expiryDate)}</Typography></TableCell><TableCell><Chip size="small" variant="outlined" color={d.removalAction==='ARCHIVED'?'error':'default'} label={pretty(d.removalAction||'REPLACED')} sx={{height:20,'& .MuiChip-label':{px:0.65,fontSize:10.5,fontWeight:700}}}/></TableCell><TableCell><Typography variant="body2" fontWeight={700} sx={{fontSize:12.5}}>{d.removedBy||'—'}</Typography></TableCell><TableCell><Typography variant="body2" sx={{fontSize:12.5}}>{fmtDate(d.removedAt)}</Typography></TableCell><TableCell><Typography variant="body2" color="text.secondary" sx={{fontSize:12,lineHeight:1.35}}>{d.removalReason||'—'}</Typography></TableCell></TableRow>)}{!filteredDocHistory.length&&<TableRow><TableCell colSpan={20}><Typography sx={{py:5,textAlign:'center'}} color="text.secondary" variant="body2">No removed or superseded records yet.</Typography></TableCell></TableRow>}</TableBody></Table></TableContainer></Box>;

  const currentAssets=docForm.ownerType==='TRAILER'?trailers:docForm.ownerType==='DRIVER'?drivers:trucks; const requirementKinds=reqFor(docForm.ownerType);
  const title=VIEW_META[activeView];
  const REGISTER_TITLE = { trucks: 'Trucks', trailers: 'Trailers', drivers: 'Drivers', documents: 'Documents' };
  const registerSource = activeView === 'trucks' ? trucks : activeView === 'trailers' ? trailers : activeView === 'drivers' ? drivers : documents;
  const registerIssues = registerSource.filter((r) => ['EXPIRED', 'MISSING', 'REJECTED'].includes(activeView === 'documents' ? r.status : r.overallStatus)).length;
  const registerCalm = !loading && registerIssues === 0;
  const registerOwner = { trucks: 'VEHICLE', trailers: 'TRAILER', drivers: 'DRIVER', documents: 'VEHICLE' }[activeView];

  return <Box sx={{ ...pageSx, animation:'fleetopsFadeUp .28s ease'}}>
    {activeView!=='dashboard'&&!REGISTER_VIEWS.has(activeView)&&dashboard?.needsCompany && (
      <Alert severity="info" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={() => nav('/companies')}>Open Companies</Button>}>
        No company is registered yet. Add a company under Administration → Companies before using Fleet. This message stays inside the system — it is not a login error.
      </Alert>
    )}

    {activeView==='dashboard'&&<ComplianceBoard dashboard={dashboard} types={types} gateEvents={gateEvents} loading={loading} onRefresh={load} onOpen={(row)=>openDetail({ownerType:row.ownerType,id:row.assetId})} onNavigate={nav}/>}

    {activeView==='overview'&&<Deck label="All asset compliance">
      {(()=>{const h=overviewHealth;const calm=h.total>0&&h.compliant===h.total;return <Hero compact kicker="Compliance" title="All asset compliance" lede={title[1]} status={!loading&&<StatusPill label={calm?'All clear':'Needs a look'} tone={calm?'success':'warning'} pulse={!calm}/>} refreshing={loading} onRefresh={load} refreshLabel="Refresh all compliance" />;})()}
      {(()=>{
        const h=overviewHealth; const pct=h.total?Math.round(h.compliant/h.total*100):0; const color=healthTone(pct); const attention=h.total-h.compliant;
        const breakdown=statuses.filter(s=>h.counts[s]);
        const pillSelectSx={'& .MuiOutlinedInput-root':{borderRadius:999}};
        const hasFilter=!!overviewSearch||!!overviewStatus||!!overviewRequirement||!!overviewRequirementStatus;
        const activeGroups=OVERVIEW_GROUPS.filter(g=>overviewTypes.includes(g.type));
        return <Glass sx={{mb:1.5}}><Box sx={{px:{xs:1.5,sm:2},py:2}}><Stack spacing={1.75}>
          {/* Combined health overview */}
          <Paper variant="outlined" sx={{
            p:{xs:1.5,sm:2},borderRadius:3.5,borderColor:(t)=>alpha(t.palette.grey[500],0.16),
            background:(t)=>t.palette.mode==='light'
              ?`linear-gradient(135deg, ${alpha(color,0.07)} 0%, ${alpha(t.palette.background.paper,1)} 55%)`
              :`linear-gradient(135deg, ${alpha(color,0.14)} 0%, ${alpha(t.palette.common.white,0.02)} 60%)`,
          }}>
            <Stack spacing={1.75}>
              <Stack direction={{xs:'column',md:'row'}} spacing={{xs:1.75,md:3}} alignItems={{md:'center'}}>
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{flexShrink:0}}>
                  <HealthRing value={pct} color={color}/>
                  <Box>
                    <Typography sx={{fontSize:11,fontWeight:800,letterSpacing:'.08em',textTransform:'uppercase',color:'text.secondary'}}>Fleet-wide health</Typography>
                    <Typography sx={{fontSize:20,fontWeight:850,lineHeight:1.2}}>
                      {h.compliant}<Box component="span" sx={{color:'text.secondary',fontWeight:600,fontSize:15}}> / {h.total} compliant</Box>
                    </Typography>
                    <Typography sx={{fontSize:12,color:'text.secondary'}}>{attention?`${attention} assets need attention`:'Every asset is good to go'}</Typography>
                  </Box>
                </Stack>
                <Box sx={{flex:1,minWidth:0}}>
                  <SegmentBar height={10} segments={statuses.map(key=>({key,value:h.counts[key]||0}))}/>
                  <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.8} sx={{mt:1.25}}>
                    {breakdown.map(s=><SummaryTile key={s} code={s} count={h.counts[s]} active={overviewStatus===s} onClick={()=>pickOverviewStatus(s)}/>)}
                  </Stack>
                </Box>
              </Stack>
              <Divider sx={{borderColor:(t)=>alpha(t.palette.grey[500],0.14)}}/>
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
                {OVERVIEW_GROUPS.map(g=><GroupToggleCard key={g.type} group={g} stats={h.groups[g.type]||{total:0,compliant:0,counts:{}}} active={overviewTypes.includes(g.type)} onToggle={()=>toggleOverviewType(g.type)}/>)}
              </Stack>
            </Stack>
          </Paper>

          {/* Requirements, grouped by asset type */}
          {activeGroups.map(g=>{
            const items=overviewSummaries.filter(s=>s.ownerType===g.type); if(!items.length)return null; const Icon=g.icon;
            return <Box key={g.type}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{mb:1,px:0.25}}>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <Box sx={{width:22,height:22,borderRadius:1.5,display:'grid',placeItems:'center',color:g.color,bgcolor:alpha(g.color,0.12)}}><Icon sx={{fontSize:14}}/></Box>
                  <Typography sx={{fontSize:12,fontWeight:800,letterSpacing:'.06em',textTransform:'uppercase',color:'text.secondary'}}>{g.label} requirements</Typography>
                </Stack>
                <Typography variant="caption" color="text.secondary">{items.length} tracked · tap a count to filter</Typography>
              </Stack>
              <Grid container spacing={1.25}>
                {items.map(summary=><Grid item xs={12} sm={6} lg={3} key={summary.key}>
                  <CategoryCard summary={{...summary,label:summary.name}} total={summary.total} selected={overviewRequirement===summary.key} activeStatus={overviewRequirementStatus} onPick={(s)=>pickOverviewCategory(summary.key,s)}/>
                </Grid>)}
              </Grid>
            </Box>;
          })}

          {/* Search & filters */}
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField size="small" placeholder="Search truck, trailer, driver or company…" value={overviewSearch} onChange={e=>setOverviewSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}} sx={{flex:'1 1 260px',minWidth:220,'& .MuiOutlinedInput-root':{borderRadius:999}}}/>
            <TextField select size="small" label="Status" value={overviewStatus} onChange={e=>setOverviewStatus(e.target.value)} sx={{...pillSelectSx,minWidth:150}}><MenuItem value="">All statuses</MenuItem>{statuses.map(value=><MenuItem key={value} value={value}>{pretty(value)}</MenuItem>)}</TextField>
            <TextField select size="small" label="Requirement" value={overviewRequirement} onChange={e=>{setOverviewRequirement(e.target.value);setOverviewStatus('');if(!e.target.value)setOverviewRequirementStatus('');}} sx={{...pillSelectSx,minWidth:220}}><MenuItem value="">All requirements</MenuItem>{overviewRequirementOptions.filter(item=>overviewTypes.includes(item.ownerType)).map(item=><MenuItem key={item.key} value={item.key}>{item.label}</MenuItem>)}</TextField>
            <TextField select size="small" label="Requirement status" value={overviewRequirementStatus} onChange={e=>{setOverviewRequirementStatus(e.target.value);setOverviewStatus('');}} sx={{...pillSelectSx,minWidth:180}} disabled={!overviewRequirement}><MenuItem value="">Any status</MenuItem>{['VALID','EXPIRING','EXPIRED','MISSING','UNVERIFIED','REJECTED'].map(value=><MenuItem key={value} value={value}>{pretty(value)}</MenuItem>)}</TextField>
            {hasFilter&&<Button size="small" color="inherit" onClick={()=>{setOverviewSearch('');setOverviewStatus('');setOverviewRequirement('');setOverviewRequirementStatus('');}} sx={{borderRadius:999,textTransform:'none',fontWeight:700}}>Clear filters</Button>}
          </Stack>
        </Stack></Box></Glass>;
      })()}
      <Glass sx={{overflow:'hidden'}}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{px:2,py:1.5}}><Box><Typography fontWeight={850}>Compliance register</Typography><Typography variant="body2" color="text.secondary">Showing <Box component="b" sx={{color:'text.primary'}}>{overviewRows.length}</Box> of {overviewHealth.total} assets across the selected groups</Typography></Box><Tooltip title="Refresh"><IconButton size="small" onClick={load} sx={{border:'1px solid',borderColor:'divider'}}><RefreshIcon fontSize="small"/></IconButton></Tooltip></Stack>
        <TableContainer sx={registerScrollSx}><Table stickyHeader size="small" sx={registerTableSx(1120)}><TableHead><TableRow sx={registerHeadSx}><TableCell>Type</TableCell><TableCell>Truck / trailer / driver</TableCell><TableCell>Phone</TableCell><TableCell>Licence</TableCell><TableCell>Passport</TableCell><TableCell>Readiness</TableCell><TableCell>Company</TableCell><TableCell align="right"/></TableRow></TableHead><TableBody>
          {overviewRows.map(row=>{const reqs=reqFor(row.ownerType);const validCount=(row.items||[]).filter(item=>['VALID','COMPLIANT'].includes(item.status)).length;const percent=reqs.length?Math.round(validCount/reqs.length*100):0;const label=row.ownerType==='DRIVER'?row.name:row.registrationNumber;return <TableRow key={`${row.ownerType}:${row.id}`} hover sx={{cursor:'pointer'}} onClick={()=>openDetail(row)}><TableCell>{(()=>{const g=OVERVIEW_GROUPS.find(x=>x.type===row.ownerType)||OVERVIEW_GROUPS[0];const Icon=g.icon;return <Stack direction="row" spacing={0.75} alignItems="center"><Box sx={{width:28,height:28,borderRadius:2,display:'grid',placeItems:'center',color:'#fff',bgcolor:g.color,flexShrink:0}}><Icon sx={{fontSize:16}}/></Box><Typography sx={{fontSize:12,fontWeight:750,color:g.color}}>{assetLabel(row.ownerType)}</Typography></Stack>;})()}</TableCell><TableCell><Typography fontWeight={850} color="primary.main">{label||'—'}</Typography>{row.ownerType==='DRIVER'&&<Typography variant="caption" color="text.secondary">Truck: {row.registrationNumber||'—'} · TC: {row.coordinatorName||'—'}</Typography>}</TableCell><TableCell>{row.ownerType==='DRIVER'?row.phone||'—':'—'}</TableCell><TableCell sx={{fontFamily:'monospace'}}>{row.ownerType==='DRIVER'?row.licenceNumber||'—':'—'}</TableCell><TableCell sx={{fontFamily:'monospace'}}>{row.ownerType==='DRIVER'?row.passportNumber||'—':'—'}</TableCell><TableCell><Stack spacing={.4}><Stack direction="row" justifyContent="space-between" spacing={.5}><ComplianceChip status={row.overallStatus}/><Typography variant="caption" fontWeight={850}>{percent}%</Typography></Stack><LinearProgress variant="determinate" value={percent} color={percent>=90?'success':percent>=70?'warning':'error'} sx={{height:4,borderRadius:99}}/></Stack></TableCell><TableCell><Typography variant="body2" noWrap>{row.companyName||'—'}</Typography></TableCell><TableCell align="right"><Tooltip title="Open compliance details"><IconButton size="small" onClick={e=>{e.stopPropagation();openDetail(row);}}><VisibilityIcon fontSize="small"/></IconButton></Tooltip></TableCell></TableRow>;})}
          {!overviewRows.length&&<TableRow><TableCell colSpan={8}><Typography sx={{py:5,textAlign:'center'}} color="text.secondary" variant="body2">No assets match the selected filters.</Typography></TableCell></TableRow>}
        </TableBody></Table></TableContainer>
      </Glass>
    </Deck>}

    {REGISTER_VIEWS.has(activeView)&&(
      <Deck label={REGISTER_TITLE[activeView]}>
        <Hero
          compact
          kicker="Compliance"
          title={REGISTER_TITLE[activeView]}
          lede={title[1]}
          status={!loading && <StatusPill label={registerCalm ? 'All clear' : 'Needs a look'} tone={registerCalm ? 'success' : 'warning'} pulse={!registerCalm} />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel={`Refresh ${REGISTER_TITLE[activeView].toLowerCase()}`}
          actions={canManage ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => beginDocument({ ownerType: registerOwner })} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.6 }}>Add record</Button> : undefined}
        />
        {dashboard?.needsCompany && (
          <Alert severity="info" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={() => nav('/companies')}>Open Companies</Button>}>
            No company is registered yet. Add a company under Administration → Companies before using Fleet. This message stays inside the system — it is not a login error.
          </Alert>
        )}
        <Glass sx={{ overflow: 'hidden' }}>
          {activeView==='trucks'&&<><FilterBar ownerType="VEHICLE" rows={truckRows} baseRows={trucks} reqCount={reqFor('VEHICLE').length}/><AssetTable ownerType="VEHICLE" rows={truckRows}/></>}
          {activeView==='trailers'&&<><FilterBar ownerType="TRAILER" rows={trailerRows} baseRows={trailers} reqCount={reqFor('TRAILER').length}/><AssetTable ownerType="TRAILER" rows={trailerRows}/></>}
          {activeView==='drivers'&&<><FilterBar ownerType="DRIVER" rows={driverRows}/><DriverTable/></>}
          {activeView==='documents'&&<><DocumentFilterBar/>{docRegisterTab==='history'?<DocumentHistoryTable/>:<DocumentTable/>}</>}
        </Glass>
      </Deck>
    )}

    {activeView==='actions'&&(
    <Deck label="Action desk">
      <Hero
        kicker="Compliance"
        title="Action desk"
        lede={title[1]}
        status={!loading && <StatusPill label={renewalDesk.length ? 'Needs a look' : 'All clear'} tone={renewalDesk.length ? 'warning' : 'success'} pulse={renewalDesk.length > 0} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh action desk"
      />
      <Stack spacing={1.6}>
      <Alert severity="info" variant="outlined">Fleet Management only surfaces renewal and verification exceptions that require action. When there is nothing to do, this desk stays quiet.</Alert>
      {renewalDesk.length>0&&<Stack direction="row" spacing={.8} flexWrap="wrap" useFlexGap alignItems="center">
        {['CRITICAL','HIGH','MEDIUM','LOW'].map(p=>{const count=renewalDesk.filter(a=>a.priority===p).length;return count?<Chip key={p} size="small" color={actionColor(p)} variant={['CRITICAL','HIGH'].includes(p)?'filled':'outlined'} label={`${count} ${pretty(p)}`}/>:null;})}
        <Chip size="small" variant="outlined" label={`${renewalDesk.length} open in total`}/>
      </Stack>}
      {renewalDesk.length?<Stack spacing={1.1}>{renewalDesk.map(a=>{const tone=actionColor(a.priority);return <Paper key={a.id} variant="outlined" sx={{p:1.6,borderRadius:3,position:'relative',overflow:'hidden',borderLeft:'4px solid',borderLeftColor:`${tone}.main`,transition:'box-shadow .2s ease, transform .2s ease','&:hover':{boxShadow:t=>t.fleetops?.shadow?.soft||2,transform:'translateY(-2px)'}}}>
        <Stack direction={{xs:'column',md:'row'}} spacing={1.4} alignItems={{md:'center'}}>
          <Box sx={{width:42,height:42,borderRadius:2.5,display:'grid',placeItems:'center',flexShrink:0,bgcolor:t=>alpha(t.palette[tone]?.main||t.palette.grey[500],t.palette.mode==='light'?.13:.2),color:`${tone}.main`}}><WarningAmberIcon fontSize="small"/></Box>
          <Box sx={{flex:1,minWidth:0}}>
            <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap alignItems="center"><Typography fontWeight={850}>{a.title}</Typography><Chip size="small" color={tone} label={a.priority}/><Chip size="small" variant="outlined" label={pretty(a.status)}/></Stack>
            <Typography variant="body2" color="text.secondary">{a.description||'Compliance action'}</Typography>
            {a.dueAt&&<Stack direction="row" spacing={.4} alignItems="center" sx={{mt:.4}}><ScheduleIcon sx={{fontSize:14}} color="action"/><Typography variant="caption" color="text.secondary">Due {new Date(a.dueAt).toLocaleDateString()}</Typography></Stack>}
          </Box>
          <Stack direction="row" spacing={.7} sx={{flexShrink:0}}>
            {['OPEN','RETURNED'].includes(a.status)&&<Button size="small" onClick={()=>transitionRenewal(a.id,'ACKNOWLEDGE')}>Acknowledge</Button>}
            {['OPEN','ACKNOWLEDGED','RETURNED'].includes(a.status)&&<Button size="small" variant="outlined" onClick={()=>transitionRenewal(a.id,'START')} startIcon={<PlayArrowIcon/>}>Start</Button>}
            {['ACKNOWLEDGED','IN_PROGRESS','WAITING_SOURCE','RETURNED'].includes(a.status)&&<Button size="small" variant="contained" color="success" onClick={()=>transitionRenewal(a.id,'COMPLETE')}>Complete</Button>}
          </Stack>
        </Stack>
      </Paper>;})}</Stack>:<Card sx={{borderRadius:3}}><CardContent sx={{textAlign:'center',py:6}}><Box sx={{width:64,height:64,mx:'auto',mb:1.4,borderRadius:'50%',display:'grid',placeItems:'center',bgcolor:t=>alpha(t.palette.success.main,t.palette.mode==='light'?.12:.18),color:'success.main'}}><CheckCircleIcon sx={{fontSize:32}}/></Box><Typography fontWeight={900}>All clear</Typography><Typography variant="body2" color="text.secondary">No open Compliance actions. Fleet Management is intentionally quiet.</Typography></CardContent></Card>}
      </Stack>
    </Deck>
    )}

    {activeView==='dispatch'&&(
      <Deck label="Dispatch readiness">
        <Hero
          kicker="Compliance"
          title="Dispatch readiness"
          lede="Check a route and truck with the same rules used at trip assignment and departure."
          status={simBusy
            ? <StatusPill label="Checking" tone="info" pulse />
            : simResult
              ? <StatusPill label={simResult.eligible ? 'Ready for dispatch' : 'Would be blocked'} tone={simResult.eligible ? 'success' : 'error'} pulse={!simResult.eligible} />
              : <StatusPill label="Ready to check" tone="info" />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh dispatch simulator"
        />
        <Grid container spacing={2}>
          <Grid item xs={12} lg={5}>
            <Glass sx={{ p: { xs: 2, md: 2.4 }, height: '100%' }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Journey check</Typography>
              <Typography sx={{ mt: 0.4, mb: 2, fontSize: 13.5, color: 'text.secondary' }}>Pick the route and truck. Trailer and driver follow the truck when they are already hooked.</Typography>
              <Stack spacing={1.4}>
                <SearchableRouteSelect routes={routes} value={sim.routeId} onChange={(id)=>setSim({...sim,routeId:id})} pretty={pretty} />
                <SearchableTruckSelect vehicles={trucks} value={sim.vehicleId} onChange={selectSimVehicle} label="Truck" getSecondaryText={(v)=>{const hooked=trailerByVehicleId.get(v.id);const driver=driverByVehicleId.get(v.id);return [pretty(v.overallStatus),driver?.name,hooked?`Trailer ${hooked.registrationNumber}`:''].filter(Boolean).join(' · ');}} searchFields={[(v)=>v.overallStatus,(v)=>trailerByVehicleId.get(v.id)?.registrationNumber,(v)=>driverByVehicleId.get(v.id)?.name]} />
                {simHookedTrailer&&<TextField fullWidth size="small" label="Trailer" value={simHookedTrailer.registrationNumber} InputProps={{readOnly:true,startAdornment:<InputAdornment position="start"><RvHookupIcon fontSize="small" color="action"/></InputAdornment>}} helperText="Hooked to selected truck"/>}
                {simAssignedDriver&&<TextField fullWidth size="small" label="Driver" value={simAssignedDriver.name} InputProps={{readOnly:true,startAdornment:<InputAdornment position="start"><PersonIcon fontSize="small" color="action"/></InputAdornment>}} helperText="Assigned to selected truck"/>}
                <TextField type="datetime-local" label="Expected arrival" InputLabelProps={{shrink:true}} value={sim.expectedArrival} onChange={e=>setSim({...sim,expectedArrival:e.target.value})}/>
                <Button variant="contained" disableElevation startIcon={<FactCheckIcon/>} onClick={runSimulator} disabled={simBusy} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, py: 1.1 }}>{simBusy?'Checking…':'Run readiness check'}</Button>
              </Stack>
            </Glass>
          </Grid>
          <Grid item xs={12} lg={7}>
            <Glass sx={{ p: { xs: 2, md: 2.4 }, height: '100%' }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Result</Typography>
              {!simResult ? (
                <Typography sx={{ mt: 2, color: 'text.secondary', fontWeight: 600 }}>Choose a route and truck to run the compliance gate.</Typography>
              ) : (
                <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                  <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{simResult.operationLabel} · Minimum validity {simResult.minimumValidityDays} days</Typography>
                  {simResult.blockers?.map((b,i)=><Box key={i} sx={{ p: 1.4, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.error.main, 0.08) }}><Typography sx={{ fontWeight: 700, color: 'error.main' }}>{b.message}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Owner: {pretty(b.ownerType)} · {pretty(b.typeCode||b.kind)}</Typography></Box>)}
                  <Stack spacing={1}>{(simResult.checked||[]).map((c,i)=>{const ok=c.status==='OK';return <Box key={i} sx={{ px: 1.2, py: 1, borderRadius: '14px', display: 'flex', alignItems: 'center', gap: 1, bgcolor: (t) => alpha(t.palette[ok?'success':'error'].main, 0.08) }}>
                    <Box sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette[ok?'success':'error'].main, 0.16), color: ok ? 'success.main' : 'error.main' }}>{ok?<CheckCircleIcon sx={{fontSize:16}}/>:<CancelIcon sx={{fontSize:16}}/>}</Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}><Typography sx={{ fontSize: 14, fontWeight: 700 }} noWrap>{pretty(c.typeCode||c.kind)}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{pretty(c.ownerType)} · {fmtDate(c.expiryDate)} · {pretty(c.verificationStatus||'—')}</Typography></Box>
                    <Chip size="small" color={ok?'success':'error'} label={c.status} sx={{ height: 22, fontWeight: 700 }} />
                  </Box>;})}</Stack>
                </Stack>
              )}
            </Glass>
          </Grid>
        </Grid>
      </Deck>
    )}

    {activeView==='import'&&(
      <Deck label="Bulk import">
        <Hero
          kicker="Compliance"
          title="Bulk import"
          lede={title[1]}
          status={<StatusPill label="Ready" tone="info" />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh import"
        />
        <Grid container spacing={1.5}>{IMPORT_CHANNELS.map(({ ownerType, icon, tone })=><Grid item xs={12} md={4} key={ownerType}><ComplianceImportCard ownerType={ownerType} icon={icon} tone={tone} reqCount={reqFor(ownerType).length} onDone={load} toast={toast}/></Grid>)}</Grid>
      </Deck>
    )}

    {activeView==='types'&&canManage&&(
      <Deck label="Types">
        <Hero
          compact
          kicker="Compliance"
          title="Types"
          lede={title[1]}
          status={!loading && <StatusPill label={types.some((t) => t.isActive !== false) ? 'All clear' : 'Needs a look'} tone={types.some((t) => t.isActive !== false) ? 'success' : 'warning'} pulse={!types.some((t) => t.isActive !== false)} />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh compliance types"
          actions={<Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openNewType} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.6 }}>New type</Button>}
        />
        <Glass sx={{ mb: 1.5 }}><TypesFilterBar /></Glass>
        <Grid container spacing={1.5}>
          {filteredTypes.map((row) => <Grid item xs={12} sm={6} lg={4} xl={3} key={row.id}><ComplianceTypeCard row={row} policy={policy} onEdit={() => editType(row)} onDeactivate={() => deactivateType(row)} onReactivate={() => reactivateType(row)} /></Grid>)}
          {!filteredTypes.length && <Grid item xs={12}><Glass sx={{ py: 5, textAlign: 'center' }}><Typography color="text.secondary" variant="body2">No compliance types match your search.</Typography></Glass></Grid>}
        </Grid>
      </Deck>
    )}

    {activeView==='policy'&&canManage&&(
      <Deck label="Policy">
        <Hero
          compact
          kicker="Compliance"
          title="Policy"
          lede={title[1]}
          status={!loading && <StatusPill label="Ready" tone="info" />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel="Refresh compliance policy"
          actions={<Button size="small" variant="contained" disableElevation startIcon={<SaveIcon />} onClick={saveRequirementConfig} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.6 }}>Save</Button>}
        />
        <Glass sx={{ mb: 1.5, px: { xs: 1.5, sm: 2 }, py: 1.6 }}>
          <Grid container spacing={1.25} alignItems="center">
            <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Alert days" value={policy.alertDays||''} onChange={e=>setPolicy({...policy,alertDays:e.target.value})} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }}/></Grid>
            <Grid item xs={12} sm={4}><TextField fullWidth size="small" type="number" label="Min validity (days)" value={policy.dispatchMinValidityDays??30} onChange={e=>setPolicy({...policy,dispatchMinValidityDays:e.target.value})} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }}/></Grid>
            <Grid item xs={12} sm={4}><FormControlLabel control={<Switch checked={!!policy.requireVerifiedDocuments} onChange={e=>setPolicy({...policy,requireVerifiedDocuments:e.target.checked})}/>} label="Verification before dispatch" sx={{ m: 0 }}/></Grid>
          </Grid>
        </Glass>
        <Stack spacing={1.5}>
          {['VEHICLE','TRAILER','DRIVER'].map((ownerType)=><PolicyRequirementsTable key={ownerType} ownerType={ownerType} requirements={requirements} setRequirements={setRequirements}/>)}
        </Stack>
      </Deck>
    )}

    <Dialog open={!!detail||detailBusy} onClose={()=>!detailBusy&&setDetail(null)} maxWidth={detail ? 'lg' : 'xs'} fullWidth={!!detail} PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden', bgcolor: 'background.paper', border: '1px solid', borderColor: detailBorderGrey, ...(detail ? {} : { width: 'auto', minWidth: 0 }) } }}>
      {detailBusy && !detail ? (
        <DialogContent sx={{ px: 2.25, py: 2, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Stack direction="row" spacing={1.1} alignItems="center">
            <CircularProgress size={18} thickness={5} />
            <Typography variant="body2" fontWeight={700} color="text.secondary">Opening…</Typography>
          </Stack>
        </DialogContent>
      ) : detail ? (<>
      <DialogContent sx={{ p: 0, maxHeight: '82vh', overflow: 'auto' }}>
        <Box sx={{ position: 'sticky', top: 0, zIndex: 5, bgcolor: 'background.paper' }}>
          <Box sx={{
            px: 2, py: 1.2, color: 'text.primary', borderBottom: '1px solid', borderColor: detailBorderGrey,
            background: detailHeaderGrey,
          }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1}>
                <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={{
                    width: 34, height: 34, borderRadius: 1.75, display: 'grid', placeItems: 'center', flexShrink: 0,
                    bgcolor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.14 : 0.22),
                    color: 'text.secondary', border: '1px solid', borderColor: detailBorderGrey,
                  }}>
                    {detail.asset.ownerType === 'DRIVER' ? <PersonIcon sx={{ fontSize: 17 }} /> : detail.asset.ownerType === 'TRAILER' ? <RvHookupIcon sx={{ fontSize: 17 }} /> : <LocalShippingIcon sx={{ fontSize: 17 }} />}
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body1" fontWeight={950} noWrap lineHeight={1.15} sx={{ fontSize: 15 }}>{detail.asset.registrationNumber || detail.asset.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">
                      {detail.asset.ownerType === 'DRIVER'
                        ? [detail.asset.phone, detail.asset.registrationNumber && `Truck ${detail.asset.registrationNumber}`, detail.asset.coordinatorName && `TC ${detail.asset.coordinatorName}`].filter(Boolean).join(' · ')
                        : [detail.asset.make, detail.asset.model, detail.asset.companyName].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={0.9} alignItems="center" flexShrink={0}>
                  <RadialGauge value={detail.compliancePercent} size={44} thickness={4} tone="info">
                    <Typography variant="caption" fontWeight={950} lineHeight={1} sx={{ fontSize: 10 }}>{detail.compliancePercent}%</Typography>
                  </RadialGauge>
                  <ComplianceChip status={detail.overallStatus} />
                </Stack>
              </Stack>
          </Box>
            <Box sx={{
              px: 2, py: 0.85, bgcolor: detailPanelGrey,
              borderBottom: '1px solid', borderColor: detailBorderGrey,
            }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} divider={<Divider flexItem orientation="vertical" sx={{ display: { xs: 'none', sm: 'block' }, borderColor: detailBorderGrey }}/>}>
                <Box><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Next expiry</Typography><Typography fontWeight={900} sx={{ fontSize: 12.5 }}>{fmtDate(detail.nextExpiryDate)}</Typography></Box>
                <Box><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Days left</Typography><Typography fontWeight={900} sx={{ fontSize: 12.5 }} color={detail.nextExpiryDays != null && detail.nextExpiryDays <= 30 ? 'warning.main' : 'text.primary'}>{detail.nextExpiryDays == null ? '—' : `${detail.nextExpiryDays}d`}</Typography></Box>
                {detail.asset.ownerType !== 'DRIVER' && detail.asset.chassisNumber && <Box><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Chassis</Typography><Typography fontWeight={800} sx={{ fontFamily: 'monospace', fontSize: 11.5 }}>{detail.asset.chassisNumber}</Typography></Box>}
                {detail.asset.companyName && <Box><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Company</Typography><Typography fontWeight={800} sx={{ fontSize: 12.5 }}>{detail.asset.companyName}</Typography></Box>}
              </Stack>
            </Box>
        </Box>
          <Box sx={{ px: 2, py: 1.15, bgcolor: (t) => t.palette.mode === 'light' ? t.palette.grey[100] : alpha(t.palette.common.black, 0.15) }}>
            <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mb: 0.75, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: 10 }}>Requirements · {detail.items?.length || 0}</Typography>
            <Grid container spacing={0.75}>
              {(detail.items || []).map((item) => (
                <Grid item xs={12} sm={6} md={4} lg={3} key={typeCode(item)}>
                  <ComplianceReqCard
                    item={item}
                    canManage={canManage}
                    canVerify={canVerify}
                    onVerify={(doc) => verifyDocument(doc, 'VERIFIED')}
                    onRenew={(it) => beginDocument({ ownerType: detail.asset.ownerType, ownerId: detail.asset.id, kind: typeCode(it), old: it.document?.id && !String(it.document.id).includes(':') ? it.document : null })}
                    onAdd={(it) => beginDocument({ ownerType: detail.asset.ownerType, ownerId: detail.asset.id, kind: typeCode(it), old: null })}
                  />
                </Grid>
              ))}
            </Grid>
            {detail.asset.ownerType !== 'DRIVER' && canManage && (
              <Paper variant="outlined" sx={{ p: 0.9, mt: 1.15, borderRadius: 1.75, bgcolor: detailPanelGrey, borderColor: detailBorderGrey }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.85} alignItems={{ sm: 'center' }}>
                  <TextField size="small" type="date" label="First registration" InputLabelProps={{ shrink: true }} value={profileForm.firstRegistrationDate} onChange={(e) => setProfileForm({ ...profileForm, firstRegistrationDate: e.target.value })} sx={{ minWidth: 160 }}/>
                  <TextField size="small" fullWidth label="Remarks" value={profileForm.remarks} onChange={(e) => setProfileForm({ ...profileForm, remarks: e.target.value })}/>
                  <Button variant="outlined" color="inherit" size="small" onClick={saveProfile} sx={{ flexShrink: 0, borderColor: detailBorderGrey }}>Save</Button>
                </Stack>
              </Paper>
            )}
            <Box sx={{ mt: 1.35 }}><OperationalThread companyId={detail.asset.companyId} entityType={detail.asset.ownerType} entityId={detail.asset.id} sourceModule="COMPLIANCE" title="Coordination" defaultTargetModule="FLEET"/></Box>
          </Box>
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 0.75, bgcolor: detailPanelGrey, borderTop: '1px solid', borderColor: detailBorderGrey }}><Button onClick={() => setDetail(null)} color="inherit" size="small">Close</Button></DialogActions>
      </>) : null}
    </Dialog>

    <ComplianceActionDialog
      open={!!actionDialog}
      title={actionDialog?.title || ''}
      message={actionDialog?.message || ''}
      severity={actionDialog?.severity || 'warning'}
      fieldLabel={actionDialog?.fieldLabel}
      required={!!actionDialog?.required}
      confirmLabel={actionDialog?.confirmLabel || 'Confirm'}
      confirmColor={actionDialog?.confirmColor || 'primary'}
      value={actionText}
      onChange={(e) => setActionText(e.target.value)}
      onConfirm={submitActionDialog}
      onClose={closeActionDialog}
      busy={actionBusy}
    />

    <Dialog open={docDialog} onClose={()=>!saving&&setDocDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden', border: '1px solid', borderColor: detailBorderGrey } }}>
      <Box sx={{ px: 2, py: 1.35, background: detailHeaderGrey, borderBottom: '1px solid', borderColor: detailBorderGrey }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 36, height: 36, borderRadius: 1.75, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.14 : 0.22), border: '1px solid', borderColor: detailBorderGrey }}>
            <DescriptionIcon fontSize="small" color="action" />
          </Box>
          <Box>
            <Typography fontWeight={950} lineHeight={1.2}>{renewFrom ? `Renew ${renewFrom.displayLabel || pretty(typeCode(renewFrom))}` : 'Add compliance record'}</Typography>
            <Typography variant="caption" color="text.secondary">Evidence optional · pending verification unless verified now</Typography>
          </Box>
        </Stack>
      </Box>
      <DialogContent sx={{ p: 0 }}>
        <Stack spacing={1.75} sx={{ p: 2 }}>
          <Paper variant="outlined" sx={{ p: 1.35, borderRadius: 2, bgcolor: detailPanelGrey, borderColor: detailBorderGrey }}>
            <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mb: 1, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Owner</Typography>
            <Grid container spacing={1.25}>
              <Grid item xs={12} sm={5}>
                <TextField select fullWidth size="small" label="Owner type" value={docForm.ownerType} disabled={!!renewFrom} onChange={e=>{const ownerType=e.target.value;const first=reqFor(ownerType)[0];setDocForm({...docForm,ownerType,ownerId:'',kind:typeCode(first),typeCode:typeCode(first)});}}>
                  <MenuItem value="VEHICLE">Truck</MenuItem><MenuItem value="TRAILER">Trailer</MenuItem><MenuItem value="DRIVER">Driver</MenuItem>
                </TextField>
              </Grid>
              <Grid item xs={12} sm={7}>
                {docForm.ownerType==='VEHICLE'
                  ? <SearchableTruckSelect vehicles={trucks} value={docForm.ownerId} onChange={(id)=>setDocForm({...docForm,ownerId:id})} label={assetLabel(docForm.ownerType)} disabled={!!renewFrom} getSecondaryText={(v)=>[v.make,v.model].filter(Boolean).join(' ')||pretty(v.overallStatus)} searchFields={[(v)=>v.overallStatus,(v)=>v.make,(v)=>v.model]}/>
                  : <TextField select fullWidth size="small" label={assetLabel(docForm.ownerType)} value={docForm.ownerId} disabled={!!renewFrom} onChange={e=>setDocForm({...docForm,ownerId:e.target.value})}>
                      {currentAssets.map(a=><MenuItem key={a.id} value={a.id}>{docForm.ownerType==='DRIVER'?`${a.name}${a.registrationNumber?` — ${a.registrationNumber}`:''}`:`${a.registrationNumber} — ${a.make||''}`}</MenuItem>)}
                    </TextField>}
              </Grid>
            </Grid>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.35, borderRadius: 2, bgcolor: detailPanelGrey, borderColor: detailBorderGrey }}>
            <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mb: 1, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Document details</Typography>
            <Grid container spacing={1.25}>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth size="small" label="Compliance type" value={docForm.typeCode} disabled={!!renewFrom} onChange={e=>{const code=e.target.value;const req=requirementKinds.find(r=>typeCode(r)===code);setDocForm({...docForm,kind:code,typeCode:code,blocksTrip:req?.blocksTrip??docForm.blocksTrip});}}>
                  {requirementKinds.map(r=><MenuItem key={r.id} value={typeCode(r)}>{r.displayLabel||r.label||pretty(typeCode(r))}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" label="Document / reference no." value={docForm.number} onChange={e=>setDocForm({...docForm,number:e.target.value})}/>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" type="date" label="Issue date" InputLabelProps={{shrink:true}} value={docForm.issueDate} onChange={e=>setDocForm({...docForm,issueDate:e.target.value})}/>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" type="date" label="Expiry date" InputLabelProps={{shrink:true}} value={docForm.expiryDate} onChange={e=>setDocForm({...docForm,expiryDate:e.target.value})}/>
              </Grid>
              <Grid item xs={12}>
                <TextField fullWidth size="small" multiline minRows={2} label="Remarks" value={docForm.remarks} onChange={e=>setDocForm({...docForm,remarks:e.target.value})}/>
              </Grid>
            </Grid>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.35, borderRadius: 2, bgcolor: detailPanelGrey, borderColor: detailBorderGrey }}>
            <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mb: 1, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Evidence</Typography>
            <Stack spacing={1.1}>
              <Button component="label" variant="outlined" color="inherit" startIcon={<DriveFolderUploadIcon/>} sx={{ alignSelf: 'flex-start', borderColor: detailBorderGrey }}>{file ? file.name : 'Attach evidence (optional)'}<input hidden type="file" accept="application/pdf,image/*,.doc,.docx" onChange={e=>setFile(e.target.files?.[0]||null)}/></Button>
              <Typography variant="caption" color="text.secondary">Trip blocking is controlled by Compliance requirements.</Typography>
              {canVerify&&<FormControlLabel control={<Checkbox size="small" checked={docForm.verified} onChange={e=>setDocForm({...docForm,verified:e.target.checked})}/>} label="Verify now"/>}
            </Stack>
          </Paper>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.1, bgcolor: detailPanelGrey, borderTop: '1px solid', borderColor: detailBorderGrey }}>
        <Button onClick={()=>setDocDialog(false)} disabled={saving} color="inherit">Cancel</Button>
        <Button variant="contained" onClick={saveDocument} disabled={saving}>{saving?'Saving…':renewFrom?'Renew':'Save'}</Button>
      </DialogActions>
    </Dialog>

    <Dialog open={typeDialog} onClose={()=>setTypeDialog(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden', border: '1px solid', borderColor: detailBorderGrey } }}>
      <DialogTitle sx={{ fontWeight: 900, bgcolor: detailPanelGrey, borderBottom: '1px solid', borderColor: detailBorderGrey, py: 1.35 }}>
        {typeForm.code ? 'Edit compliance type' : 'New compliance type'}
      </DialogTitle>
      <DialogContent dividers sx={{ pt: 2 }}>
        <Stack spacing={1.35}>
          <TextField size="small" label="Name" value={typeForm.label} onChange={e=>setTypeForm({...typeForm,label:e.target.value,code:typeForm.code||e.target.value.toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_|_$/g,'')})}/>
          <TextField size="small" label="Code" value={typeForm.code} onChange={e=>setTypeForm({...typeForm,code:e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g,'')})}/>
          <TextField size="small" label="Description" multiline minRows={2} value={typeForm.description} onChange={e=>setTypeForm({...typeForm,description:e.target.value})}/>
          <TextField select size="small" label="Affects" value={typeForm.appliesTo} onChange={e=>setTypeForm({...typeForm,appliesTo:e.target.value})}>
            <MenuItem value="ALL">Truck + Trailer + Driver</MenuItem>
            <MenuItem value="VEHICLE">Truck</MenuItem>
            <MenuItem value="TRAILER">Trailer</MenuItem>
            <MenuItem value="DRIVER">Driver</MenuItem>
            <MenuItem value="VEHICLE,TRAILER">Truck + Trailer</MenuItem>
            <MenuItem value="VEHICLE,DRIVER">Truck + Driver</MenuItem>
            <MenuItem value="TRAILER,DRIVER">Trailer + Driver</MenuItem>
          </TextField>
          <TextField select size="small" label="Required for which trips" value={typeForm.operationScopes} onChange={e=>setTypeForm({...typeForm,operationScopes:e.target.value})}
            helperText="Trip readiness only checks this document for the trip types chosen here.">
            {SCOPE_OPTIONS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>
          <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
            <TextField fullWidth size="small" type="number" label="Min validity (days)" value={typeForm.minimumValidityDays??''} onChange={e=>setTypeForm({...typeForm,minimumValidityDays:e.target.value})}/>
            <TextField fullWidth size="small" label="Alert days" value={typeForm.alertDays||''} onChange={e=>setTypeForm({...typeForm,alertDays:e.target.value})}/>
          </Stack>
          <Stack direction={{xs:'column',sm:'row'}} spacing={1}>
            <FormControlLabel control={<Switch checked={!!typeForm.requiredByDefault} onChange={e=>setTypeForm({...typeForm,requiredByDefault:e.target.checked})}/>} label="Required by default"/>
            <FormControlLabel control={<Switch checked={!!typeForm.blocksTripByDefault} onChange={e=>setTypeForm({...typeForm,blocksTripByDefault:e.target.checked})}/>} label="Blocks trip"/>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.1, bgcolor: detailPanelGrey, borderTop: '1px solid', borderColor: detailBorderGrey }}>
        <Button onClick={()=>setTypeDialog(false)} color="inherit">Cancel</Button>
        <Button variant="contained" startIcon={<CategoryIcon/>} onClick={saveType}>Save</Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
