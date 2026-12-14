import { useCallback, useEffect, useMemo, useState } from 'react';
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined';
import SendToWorkshopDialog from '../workshop/SendToWorkshop.jsx';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import {
  Alert, Box, Button, ButtonBase, Card, CardContent, Checkbox, Chip, CircularProgress, DialogContent, LinearProgress, Divider, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Paper, Skeleton, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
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
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import { alpha } from '@mui/material/styles';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import BlockIcon from '@mui/icons-material/BlockRounded';
import { useNavigate, useParams } from 'react-router-dom';
import ComplianceActionDesk from '../../components/compliance/ComplianceActionDesk.jsx';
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
import { Deck, Eyebrow, Glass, Hero, SlimHeader, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import DispatchReadiness from '../../components/compliance/DispatchReadiness.jsx';
import PolicyOutlinedIcon from '@mui/icons-material/PolicyOutlined';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import CampaignOutlinedIcon from '@mui/icons-material/CampaignOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupOutlinedIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { MetricTile, QuickActions, UtilizationDonut } from '../../components/dashboard/journeyDeck.jsx';
import {
  ComplianceHero, ComplianceTrendSoon, NonCompliantList, PercentBars, UpcomingExpiries, complianceFigures,
} from '../../components/dashboard/complianceDeck.jsx';
import { pageSx } from './_ui.jsx';
import TruckComplianceBoard from '../../components/compliance/TruckComplianceBoard.jsx';
import TruckCompliancePage from '../../components/compliance/TruckCompliancePage.jsx';
import DriverCompliancePage from '../../components/compliance/DriverCompliancePage.jsx';
import FullComplianceBoard from '../../components/compliance/FullComplianceBoard.jsx';
import NewAssetsCard, { NewAssetsStripe } from '../../components/compliance/NewAssetsCard.jsx';
import { DocumentPaymentDialog } from '../../components/payments/DocumentPayments.jsx';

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
  overview: ['Full Compliance', 'Combined compliance of each truck, its trailer and its driver, with readiness for local and transit operations.'],
  trucks: ['Truck Compliance Register', 'Every truck and its current company compliance requirements.'],
  truck: ['Truck compliance', 'One truck: its documents, their expiry, history and the hooked trailer.'],
  trailer: ['Trailer compliance', 'One trailer: its documents, their expiry, history and the truck pulling it.'],
  driver: ['Driver details', 'One driver: their documents, expiry, history, and the truck and trailer they run.'],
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
// The same document under other codes (as the server reads them).
const KIND_ALIASES = { LATRA: ['LATRA', 'ROAD_LICENCE'], COMESA: ['COMESA', 'COMESA_YELLOW_CARD'], SAFETY_STICKER: ['SAFETY_STICKER', 'INSPECTION'] };
const plainName = (v) => String(v || '').toUpperCase().replace(/[_-]/g, ' ').replace(/\bEXPIRY\b/g, '').replace(/[^A-Z0-9]/g, '');
/**
 * The requirement a card's "Add" / "Renew" is about, so the form opens on that
 * type: the same code, a known alias, or the same name ("C40 Expiry" = C40).
 * Exported for the tests.
 */
export function matchRequirement(requirements, code, label) {
  const want = String(code || '').toUpperCase();
  const aliases = Object.values(KIND_ALIASES).find((list) => list.includes(want)) || [want];
  return requirements.find((r) => typeCode(r) === want)
    || requirements.find((r) => aliases.includes(typeCode(r)))
    || (label ? requirements.find((r) => plainName(r.displayLabel || r.label) === plainName(label)) : null)
    || requirements.find((r) => plainName(typeCode(r)) === plainName(want))
    || null;
}
const actionColor = (priority) => priority === 'CRITICAL' ? 'error' : priority === 'HIGH' ? 'warning' : 'default';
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

/** The alert days as numbers, largest first: "90, 60,30" → [90, 60, 30]. */
export const parseAlertDays = (text) => [...new Set(String(text || '').split(/[\s,;]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => b - a);

const OWNER_LOOK = { VEHICLE: ['Trucks', LocalShippingOutlinedIcon, '#4f46e5'], TRAILER: ['Trailers', RvHookupOutlinedIcon, '#0891b2'], DRIVER: ['Drivers', BadgeOutlinedIcon, '#7c3aed'] };

/** A two-state chip that reads as what it does: on in its colour, off in grey. */
function RuleToggle({ on, onChange, label, hint, color }) {
  return (
    <Tooltip title={hint}>
      <ButtonBase onClick={() => onChange(!on)} aria-pressed={on} aria-label={label}
        sx={{ gap: 0.6, px: 1.1, py: 0.6, borderRadius: '10px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', border: '1.5px solid',
          borderColor: on ? alpha(color, 0.5) : 'divider', color: on ? color : 'text.disabled', bgcolor: on ? alpha(color, 0.1) : 'transparent' }}>
        <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: on ? color : 'divider' }} />{label}
      </ButtonBase>
    </Tooltip>
  );
}

/** One requirement: what it is, what it applies to, its limits, and whether it counts. */
function RequirementRow({ r, patch }) {
  const on = r.isActive !== false;
  const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '10px', fontSize: 13 } };
  return (
    <Box sx={{ p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', opacity: on ? 1 : 0.6, transition: 'opacity .15s, border-color .15s', '&:hover': { borderColor: alpha('#4f46e5', 0.35) } }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color: r.blocksTrip && on ? '#dc2626' : '#4f46e5', bgcolor: alpha(r.blocksTrip && on ? '#dc2626' : '#4f46e5', 0.1) }}><FactCheckIcon sx={{ fontSize: 20 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap>{reqHeader(r)}</Typography>
            {!on && <Box component="span" sx={{ flexShrink: 0, px: 0.8, py: 0.1, borderRadius: 99, fontSize: 11, fontWeight: 800, color: 'text.secondary', bgcolor: 'action.hover' }}>Off</Box>}
          </Stack>
          <Typography sx={{ fontSize: 11, color: 'text.secondary', fontFamily: 'ui-monospace, monospace' }}>{on ? typeCode(r) : `${typeCode(r)} · switch on to use it again`}</Typography>
        </Box>
        <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap justifyContent="flex-end">
          <RuleToggle on={r.required !== false} onChange={(v) => patch(r.id, { required: v })} label="Tracked" color="#4f46e5" hint="Count it in compliance and send expiry alerts" />
          <RuleToggle on={!!r.blocksTrip} onChange={(v) => patch(r.id, { blocksTrip: v })} label="Blocks dispatch" color="#dc2626" hint="A missing or expired document stops the truck being dispatched" />
          <Tooltip title={on ? 'In use — turn off to ignore this requirement' : 'Off — this requirement is ignored'}>
            <Switch size="small" checked={on} onChange={(e) => patch(r.id, { isActive: e.target.checked })} inputProps={{ 'aria-label': `${reqHeader(r)} in use` }} />
          </Tooltip>
        </Stack>
      </Stack>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1.2fr 1.4fr 0.6fr 1fr' } }}>
        <TextField size="small" label="Label" value={r.label || ''} onChange={(e) => patch(r.id, { label: e.target.value })} sx={fieldSx} />
        <TextField select size="small" label="Required for trips" value={r.operationScopes || 'ALL'} onChange={(e) => patch(r.id, { operationScopes: e.target.value })} sx={fieldSx}>
          {SCOPE_OPTIONS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
        </TextField>
        <TextField size="small" type="number" label="Min days" placeholder="Default" InputLabelProps={{ shrink: true }} value={r.minimumValidityDays ?? ''} onChange={(e) => patch(r.id, { minimumValidityDays: e.target.value })} sx={fieldSx} />
        <TextField size="small" label="Alert days" placeholder="Default" InputLabelProps={{ shrink: true }} value={r.alertDays || ''} onChange={(e) => patch(r.id, { alertDays: e.target.value })} sx={fieldSx} />
      </Box>
    </Box>
  );
}

/** The whole policy: the rules every document follows, then each requirement by what it belongs to. */
function PolicyEditor({ policy, setPolicy, requirements, setRequirements, loading, onSave, onRefresh }) {
  const [owner, setOwner] = useState('VEHICLE');
  const [saving, setSaving] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const current = JSON.stringify({ policy, requirements });
  // What "saved" looks like: taken once the data is in, and again after each save.
  useEffect(() => { if (!loading && snapshot === null && requirements.length) setSnapshot(current); }, [loading, requirements.length, snapshot, current]);
  const dirty = snapshot !== null && snapshot !== current;
  const patch = (id, data) => setRequirements((all) => all.map((x) => (x.id === id ? { ...x, ...data } : x)));
  const save = async () => { setSaving(true); try { await onSave(); setSnapshot(null); } finally { setSaving(false); } };
  const days = parseAlertDays(policy.alertDays);
  // In use first; switched-off ones stay listed (greyed) so they can be switched back on.
  const rows = requirements.filter((r) => r.ownerType === owner).sort((a, b) => (a.isActive === false) - (b.isActive === false));
  const count = (type, test) => requirements.filter((r) => r.ownerType === type && r.isActive !== false && test(r)).length;

  return (
    <Deck label="Policy">
      <PageTitle icon={PolicyOutlinedIcon} title="Compliance Policy" lede="The rules every document follows, and what each truck, trailer and driver must carry.">
        {dirty ? <StatusPill label="Unsaved changes" tone="warning" pulse /> : !loading && <StatusPill label="Saved" tone="success" />}
        <Tooltip title="Reload"><span><IconButton aria-label="Reload compliance policy" onClick={() => { setSnapshot(null); onRefresh(); }} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshRoundedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
        <Button variant="contained" disableElevation startIcon={<SaveIcon />} onClick={save} disabled={saving || (snapshot !== null && !dirty)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>{saving ? 'Saving…' : 'Save'}</Button>
      </PageTitle>

      {/* ── The rules every document follows ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', lg: '1.3fr 1fr 1fr 1.3fr' } }}>
        <Glass sx={{ p: 1.75 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#f59e0b', bgcolor: alpha('#f59e0b', 0.12) }}><NotificationsActiveOutlinedIcon sx={{ fontSize: 18 }} /></Box>
            <Box><Typography sx={{ fontSize: 14, fontWeight: 850 }}>Expiry alerts</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Days before expiry an alert goes out</Typography></Box>
          </Stack>
          <TextField fullWidth size="small" value={policy.alertDays || ''} onChange={(e) => setPolicy({ ...policy, alertDays: e.target.value })} placeholder="90,60,30,14,7,1" inputProps={{ 'aria-label': 'Alert days' }} InputProps={{ sx: { borderRadius: '10px' } }} />
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            {days.map((d) => <Box key={d} component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: d <= 7 ? '#dc2626' : d <= 30 ? '#d97706' : '#4f46e5', bgcolor: alpha(d <= 7 ? '#dc2626' : d <= 30 ? '#f59e0b' : '#4f46e5', 0.1) }}>{d} {d === 1 ? 'day' : 'days'}</Box>)}
            {!days.length && <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>No alerts — enter days separated by commas.</Typography>}
          </Stack>
        </Glass>
        <Glass sx={{ p: 1.75 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#0891b2', bgcolor: alpha('#0891b2', 0.12) }}><EventAvailableOutlinedIcon sx={{ fontSize: 18 }} /></Box>
            <Box><Typography sx={{ fontSize: 14, fontWeight: 850 }}>Valid long enough</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Days left a document needs to dispatch</Typography></Box>
          </Stack>
          <TextField fullWidth size="small" type="number" value={policy.dispatchMinValidityDays ?? 30} onChange={(e) => setPolicy({ ...policy, dispatchMinValidityDays: e.target.value })} inputProps={{ 'aria-label': 'Minimum validity in days', min: 0 }}
            InputProps={{ sx: { borderRadius: '10px' }, endAdornment: <InputAdornment position="end">days</InputAdornment> }} />
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>A requirement's own "Min days" overrides this.</Typography>
        </Glass>
        <Glass sx={{ p: 1.75 }}>
          <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.12) }}><VerifiedUserOutlinedIcon sx={{ fontSize: 18 }} /></Box>
              <Box><Typography sx={{ fontSize: 14, fontWeight: 850 }}>Verified documents only</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Before dispatch</Typography></Box>
            </Stack>
            <Switch checked={!!policy.requireVerifiedDocuments} onChange={(e) => setPolicy({ ...policy, requireVerifiedDocuments: e.target.checked })} inputProps={{ 'aria-label': 'Verification before dispatch' }} />
          </Stack>
          <Typography sx={{ fontSize: 12, color: policy.requireVerifiedDocuments ? '#15803d' : 'text.secondary', fontWeight: policy.requireVerifiedDocuments ? 700 : 500 }}>
            {policy.requireVerifiedDocuments ? 'On — an uploaded document must be verified before it counts.' : 'Off — an uploaded document counts as soon as it is in.'}
          </Typography>
        </Glass>
        <Glass sx={{ p: 1.75 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#7c3aed', bgcolor: alpha('#7c3aed', 0.12) }}><CampaignOutlinedIcon sx={{ fontSize: 18 }} /></Box>
            <Box><Typography sx={{ fontSize: 14, fontWeight: 850 }}>Operations & HR alerts</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Documents blocking dispatch</Typography></Box>
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField fullWidth size="small" type="number" label="Repeat every" value={policy.alertRepeatDays ?? 7} onChange={(e) => setPolicy({ ...policy, alertRepeatDays: e.target.value })} inputProps={{ 'aria-label': 'Repeat alerts every days', min: 1 }}
              InputProps={{ sx: { borderRadius: '10px' }, endAdornment: <InputAdornment position="end">days</InputAdornment> }} />
            <TextField fullWidth size="small" type="number" label="Escalate after" value={policy.escalateAfterDays ?? 3} onChange={(e) => setPolicy({ ...policy, escalateAfterDays: e.target.value })} inputProps={{ 'aria-label': 'Escalate expired documents after days', min: 0 }}
              InputProps={{ sx: { borderRadius: '10px' }, endAdornment: <InputAdornment position="end">days</InputAdornment> }} />
          </Stack>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>
            Transport / Operations Managers get trucks, trailers and drivers; HR Managers get drivers; sent when the list changes. Expired past the escalation days goes to the General, Compliance and Operations Managers{Number(policy.escalateAfterDays) === 0 ? ' (0: off)' : ''}.
          </Typography>
        </Glass>
      </Box>

      {/* ── What each must carry ── */}
      <Glass sx={{ p: { xs: 1.5, md: 1.75 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={0.6} sx={{ overflowX: 'auto' }} role="group" aria-label="Requirements for">
            {Object.entries(OWNER_LOOK).map(([key, [label, Icon, hex]]) => {
              const active = owner === key;
              return (
                <ButtonBase key={key} onClick={() => setOwner(key)} aria-pressed={active}
                  sx={{ flexShrink: 0, gap: 0.75, px: 1.4, py: 0.8, borderRadius: '12px', fontSize: 13, fontWeight: 800, border: '1.5px solid', borderColor: active ? hex : 'divider', color: active ? '#fff' : 'text.primary', bgcolor: active ? hex : 'background.paper' }}>
                  <Icon sx={{ fontSize: 18 }} />{label}<Box component="span" sx={{ opacity: 0.8 }}>{requirements.filter((r) => r.ownerType === key && r.isActive !== false).length}</Box>{requirements.some((r) => r.ownerType === key && r.isActive === false) && <Box component="span" sx={{ opacity: 0.7, fontWeight: 650, fontSize: 11.5 }}>+{requirements.filter((r) => r.ownerType === key && r.isActive === false).length} off</Box>}
                </ButtonBase>
              );
            })}
          </Stack>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{count(owner, (r) => r.required !== false)} tracked · {count(owner, (r) => r.blocksTrip)} block dispatch</Typography>
        </Stack>
        {owner === 'DRIVER' && <Alert severity="info" sx={{ mb: 1.25, borderRadius: '12px', py: 0.25 }}>Keep licence and passport expiry tracked. Turn "Blocks dispatch" off where they should not stop a trip; the passport can stay cross-border / transit only.</Alert>}
        {loading && !rows.length ? (
          <Stack spacing={1}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" animation="wave" height={118} sx={{ borderRadius: '16px' }} />)}</Stack>
        ) : rows.length ? (
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' } }}>{rows.map((r) => <RequirementRow key={r.id} r={r} patch={patch} />)}</Box>
        ) : (
          <Typography sx={{ py: 3, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No requirements set for {OWNER_LOOK[owner][0].toLowerCase()}.</Typography>
        )}
      </Glass>
    </Deck>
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

export function ExpiryCell({ item, compact = false }) {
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

function ComplianceReqCard({ item, canManage, canVerify, onVerify, onRenew, onAdd, onPay }) {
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
        {canManage && hasDoc && onPay && <Button size="small" variant="outlined" color="primary" onClick={() => onPay(item.document)} sx={{ fontSize: 10.5, py: 0, px: 0.85, minHeight: 24, fontWeight: 700 }}>Payment</Button>}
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


// Older servers have no summary.byOwner; count from the register rows instead.
function ownerSplit(summaryRow, rows) {
  if (summaryRow) return summaryRow;
  const list = rows || [];
  const compliant = list.filter((r) => r.overallStatus === 'COMPLIANT').length;
  return { total: list.length, compliant, notCompliant: list.length - compliant, blocked: list.filter((r) => (r.blockingCount || 0) > 0).length };
}

const pctTone = (pct) => (pct >= 90 ? 'success' : pct >= 60 ? 'warning' : 'error');

// Each register carries its own identity colour on the icon and surface wash.
// Success / warning / error stay reserved for state, so colour never has to
// mean two things at once in the same card.
const REGISTER_IDENTITY = { trucks: '#6366f1', trailers: '#0891b2', drivers: '#7c3aed' };




const ringTone = (pct) => (pct >= 95 ? '#16a34a' : pct >= 80 ? '#d97706' : '#dc2626');

/** A ring gauge with its figure in the middle. */
function ReadyRing({ percent, color, size = 96, stroke = 10, children }) {
  const v = Math.max(0, Math.min(100, Number(percent || 0)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(color, 0.14)} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset .7s ease' }} />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>{children}</Box>
    </Box>
  );
}

function RegisterCard({ title, unit, identity, icon: Icon, split, readiness, onOpen }) {
  const local = readiness.LOCAL, transit = readiness.TRANSIT;
  const total = local.total || split.total || 0;
  const blocked = Math.max(0, total - local.ready);
  const localOnly = Math.max(0, local.ready - transit.ready);
  const rings = [['Local trips', local], ['Transit trips', transit]];
  return (
    <Box role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      aria-label={`${title}: ${local.percent}% ready for local trips, ${transit.percent}% for transit trips`}
      sx={{
        p: { xs: 1.5, md: 1.75 }, borderRadius: '20px', cursor: 'pointer', bgcolor: 'background.paper', position: 'relative', overflow: 'hidden',
        border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)',
        transition: 'transform .18s ease, border-color .18s ease, box-shadow .18s ease',
        '&:hover': { transform: 'translateY(-3px)', borderColor: alpha(identity, 0.45), boxShadow: `0 22px 40px -28px ${identity}` },
        '&:hover .reg-go': { transform: 'translateX(3px)' },
        '&:focus-visible': { outline: '2px solid', outlineColor: identity, outlineOffset: 2 },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
      }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -60, right: -40, width: 130, height: 130, borderRadius: '50%', background: `radial-gradient(circle, ${alpha(identity, 0.14)}, transparent 68%)` }} />
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ position: 'relative' }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color: identity, bgcolor: alpha(identity, 0.13) }}><Icon sx={{ fontSize: 18 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{total.toLocaleString()} {unit} in service</Typography>
        </Box>
        <ChevronRightIcon className="reg-go" sx={{ color: 'text.secondary', transition: 'transform .18s ease' }} />
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, my: 1.25, position: 'relative' }}>
        {rings.map(([label, r]) => {
          const color = ringTone(r.percent);
          return (
            <Stack key={label} direction="row" alignItems="center" spacing={1} sx={{ minWidth: 0 }}>
              <ReadyRing percent={r.percent} color={color} size={54} stroke={6}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 900, letterSpacing: '-0.03em', color }}>{r.percent}%</Typography>
              </ReadyRing>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 800 }} noWrap>{label}</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }} noWrap><b>{r.ready.toLocaleString()}</b>/{total.toLocaleString()} ready</Typography>
              </Box>
            </Stack>
          );
        })}
      </Box>

      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ position: 'relative' }}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: blocked ? '#dc2626' : '#16a34a', bgcolor: alpha(blocked ? '#dc2626' : '#16a34a', 0.1) }}>
          <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'currentColor' }} />{blocked ? `${blocked.toLocaleString()} blocked` : 'All clear'}
        </Box>
        {localOnly > 0 && (
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: '#d97706', bgcolor: alpha('#d97706', 0.1) }}>
            <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'currentColor' }} />{localOnly.toLocaleString()} local only
          </Box>
        )}
      </Stack>
    </Box>
  );
}

/*
 * The compliance dashboard.
 *
 * Top to bottom it answers: how compliant is the fleet (tiles, donut), which
 * asset needs a look right now (the truck), which documents are the problem
 * (category bars, expiries, overdue), and — kept from the previous board —
 * how many trucks, trailers and drivers can actually take a local or transit
 * trip. Every figure is derived once in complianceFigures().
 */
function ComplianceBoard({ dashboard, gateEvents, loading, onRefresh, onOpen, onNavigate }) {
  const summary = dashboard?.summary || {};
  const figures = complianceFigures(dashboard);
  const expiredMissing = (summary.overdueDocuments || 0) + (summary.missingDocuments || 0);
  const calm = Boolean(dashboard) && !dashboard.needsCompany && !summary.renewalHold30 && !expiredMissing && !summary.unverifiedDocuments;
  const minDays = dashboard?.policy?.minimumValidityDays ?? 30;
  const verificationRequired = Boolean(dashboard?.policy?.requireVerifiedDocuments);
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
  const ratio = (o) => `${o.compliant} / ${o.total}`;
  const chip = (o) => (o.percent == null ? null : `${o.percent}%`);
  const ownerTone = (o) => (o.percent == null ? 'info' : o.percent >= 95 ? 'success' : o.percent >= 80 ? 'warning' : 'error');
  const go = (view) => () => onNavigate(VIEW_PATH[view]);
  const quickActions = [
    { label: 'Add Document', icon: AddIcon, onClick: go('documents') },
    { label: 'Import Register', icon: DriveFolderUploadIcon, tone: 'info', onClick: go('import') },
    { label: 'Update Expiry', icon: ScheduleIcon, tone: 'warning', onClick: go('actions') },
    { label: 'Verify Documents', icon: VerifiedIcon, tone: 'success', onClick: go('documents') },
    { label: 'Compliance Register', icon: FactCheckIcon, tone: 'secondary', onClick: go('trucks') },
  ];

  return (
    <Deck label="Fleet compliance">
      <SlimHeader
        icon={VerifiedIcon}
        title="Compliance Dashboard"
        lede={dashboard?.needsCompany
          ? 'Add a company before compliance can be measured.'
          : 'Fleet, Driver and Regulatory Compliance Status'}
        status={dashboard && (
          <StatusPill
            label={dashboard.needsCompany ? 'No company' : calm ? 'Running smoothly' : 'Needs a look'}
            tone={dashboard.needsCompany ? 'warning' : calm ? 'success' : 'warning'}
            pulse={Boolean(dashboard) && !calm}
          />
        )}
        refreshing={loading}
        onRefresh={onRefresh}
        refreshLabel="Refresh compliance dashboard"
        actions={dashboard && !dashboard.needsCompany ? (
          <>
            <StatusPill label={`${minDays}d dispatch window`} tone="info" />
            <StatusPill label={verificationRequired ? 'Verification required' : 'Verification monitored'} tone={verificationRequired ? 'warning' : 'info'} />
          </>
        ) : null}
      />
      {dashboard?.needsCompany && (
        <Alert severity="info" sx={{ mb: 2, borderRadius: '16px' }} action={<Button color="inherit" size="small" onClick={() => onNavigate('/companies')}>Open Companies</Button>}>
          No company is registered yet. Add a company under Administration → Companies before using Fleet.
        </Alert>
      )}
      {!dashboard ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(7, 1fr)' }, gap: 1.25 }}>
          {[0, 1, 2, 3, 4, 5, 6].map((key) => <Skeleton key={key} variant="rounded" height={88} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : (
        <Stack spacing={2}>
          {/* ── Seven figures on one line; trailers have a tile of their own ── */}
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)', lg: 'repeat(7, minmax(0, 1fr))' },
            gap: 1.25,
          }}
          >
            <MetricTile
              icon={VerifiedIcon} tone={figures.overallPercent == null ? 'info' : figures.overallPercent >= 95 ? 'success' : 'warning'}
              label="Overall Compliance" value={figures.overallPercent == null ? '—' : `${figures.overallPercent}%`}
              detail={`${summary.compliant ?? 0} of ${summary.assets ?? 0} records compliant`} onClick={go('overview')}
            />
            <MetricTile
              icon={LocalShippingIcon} tone={ownerTone(figures.trucks)} label="Vehicles Compliant"
              value={ratio(figures.trucks)} chip={chip(figures.trucks)} detail="trucks" onClick={go('trucks')}
            />
            <MetricTile
              icon={RvHookupIcon} tone={ownerTone(figures.trailers)} label="Trailers Compliant"
              value={ratio(figures.trailers)} chip={chip(figures.trailers)} detail="trailers" onClick={go('trailers')}
            />
            <MetricTile
              icon={PersonIcon} tone={ownerTone(figures.drivers)} label="Drivers Compliant"
              value={ratio(figures.drivers)} chip={chip(figures.drivers)} detail="drivers" onClick={go('drivers')}
            />
            <MetricTile
              icon={DescriptionIcon} tone="info" label="Documents Valid" value={figures.documentsValid.toLocaleString()}
              detail={`${summary.unverifiedDocuments ?? 0} awaiting verification`} onClick={go('documents')}
            />
            <MetricTile
              icon={WarningAmberIcon} tone={figures.expiring30 ? 'warning' : 'info'} label="Expiring (≤ 30 Days)" value={figures.expiring30}
              detail={`${summary.due7 ?? 0} within 7 days`} onClick={go('actions')}
            />
            <MetricTile
              icon={CancelIcon} tone={figures.nonCompliantAssets ? 'error' : 'info'} label="Overdue / Non-Compliant" value={figures.nonCompliantAssets}
              detail={`${summary.blocked ?? 0} blocked from dispatch`} onClick={go('actions')}
            />
          </Box>

          {/* ── The asset to look at, and the fleet as a whole ───────────── */}
          <Box sx={{
            display: 'grid', gap: 2, alignItems: 'stretch',
            gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.5fr) minmax(0, 1fr)' },
          }}
          >
            <ComplianceHero trucks={dashboard.trucks} trailers={dashboard.trailers} onOpen={onOpen} />
            <UtilizationDonut
              title="Fleet Compliance"
              mix={figures.mix}
              colors={['#6366f1', '#fbbf24', '#38bdf8', '#ef4444']}
              centreValue={figures.overallPercent == null ? '—' : `${figures.overallPercent}%`}
              centreCaption="Compliant"
              empty="No trucks, trailers or drivers to measure yet."
            />
          </Box>

          {/* ── Which documents, which assets ───────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            // Three across on a desktop; on a two-column screen the third card
            // takes the full width instead of leaving half a row empty.
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :last-child': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, 1.15fr)',
              '& > :last-child': { gridColumn: 'auto' },
            },
          }}
          >
            <PercentBars
              title="Compliance by Category"
              rows={figures.categories.map((c) => ({ label: c.label, percent: c.percent, detail: `${c.label} · ${c.inDate} of ${c.total} in date` }))}
              empty="No documents are required yet. Set them under Requirements."
            />
            <UpcomingExpiries rows={figures.expiries} onOpen={onOpen} onViewAll={go('actions')} />
            <NonCompliantList rows={figures.overdue} onOpen={onOpen} onViewAll={go('actions')} />
          </Box>

          {/* ── Trend, registers, actions ───────────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            // Three across on a desktop; on a two-column screen the third card
            // takes the full width instead of leaving half a row empty.
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :last-child': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr)',
              '& > :last-child': { gridColumn: 'auto' },
            },
          }}
          >
            <ComplianceTrendSoon currentPercent={figures.overallPercent} />
            <PercentBars
              title="Compliance by Fleet"
              rows={[
                { label: 'Trucks', percent: figures.trucks.percent, detail: `${ratio(figures.trucks)} trucks compliant` },
                { label: 'Trailers', percent: figures.trailers.percent, detail: `${ratio(figures.trailers)} trailers compliant` },
                { label: 'Drivers', percent: figures.drivers.percent, detail: `${ratio(figures.drivers)} drivers compliant` },
              ].filter((row) => row.percent != null)}
              empty="Nothing registered yet."
            />
            <QuickActions actions={quickActions} />
          </Box>

          {/* ── Can they take a trip? Local and transit, per register ───── */}
          <Box>
            <Eyebrow>Ready for a trip right now</Eyebrow>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mt: 1.25 }}>
              <RegisterCard title="Trucks" unit="trucks" identity={REGISTER_IDENTITY.trucks} icon={LocalShippingIcon} split={split.trucks} readiness={registerReadiness('trucks')} onOpen={() => onNavigate(VIEW_PATH.trucks)} />
              <RegisterCard title="Trailers" unit="trailers" identity={REGISTER_IDENTITY.trailers} icon={RvHookupIcon} split={split.trailers} readiness={registerReadiness('trailers')} onOpen={() => onNavigate(VIEW_PATH.trailers)} />
              <RegisterCard title="Drivers" unit="drivers" identity={REGISTER_IDENTITY.drivers} icon={PersonIcon} split={split.drivers} readiness={registerReadiness('drivers')} onOpen={() => onNavigate(VIEW_PATH.drivers)} />
            </Box>
          </Box>

          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <RiskCard items={dashboard.topRiskKinds || []} />
            <BlocksCard events={gateEvents} />
          </Box>
        </Stack>
      )}
    </Deck>
  );
}

export default function Compliance({ view = 'dashboard' }) {
  const [workshopFor,setWorkshopFor]=useState(null);
  const nav = useNavigate();
  const { id: routeAssetId } = useParams();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions();
  const canManage = can('fleet.compliance.manage');
  const canVerify = ['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(user?.role);
  const activeView = VIEW_META[view] ? view : 'dashboard';
  const [dashboard,setDashboard]=useState(null); const [trucks,setTrucks]=useState([]); const [trailers,setTrailers]=useState([]); const [drivers,setDrivers]=useState([]);
  const [documents,setDocuments]=useState([]); const [docHistory,setDocHistory]=useState([]); const [docRegisterTab,setDocRegisterTab]=useState('current'); const [requirements,setRequirements]=useState([]); const [types,setTypes]=useState([]); const [gateEvents,setGateEvents]=useState([]); const [renewalDesk,setRenewalDesk]=useState([]); const [routes,setRoutes]=useState([]);
  const [policy,setPolicy]=useState({alertDays:'90,60,30,14,7,1',dispatchMinValidityDays:30,requireVerifiedDocuments:false,alertRepeatDays:7,escalateAfterDays:3}); const [search,setSearch]=useState(''); const [status,setStatus]=useState(''); const [requirementTypeFilter,setRequirementTypeFilter]=useState(''); const [requirementStatusFilter,setRequirementStatusFilter]=useState(''); const [loading,setLoading]=useState(false);
  const [overviewTypes,setOverviewTypes]=useState(['VEHICLE','TRAILER','DRIVER']); const [overviewSearch,setOverviewSearch]=useState(''); const [overviewStatus,setOverviewStatus]=useState(''); const [overviewRequirement,setOverviewRequirement]=useState(''); const [overviewRequirementStatus,setOverviewRequirementStatus]=useState('');
  const [detail,setDetail]=useState(null); const [detailBusy,setDetailBusy]=useState(false); const [profileForm,setProfileForm]=useState({firstRegistrationDate:'',remarks:''});
  const [docDialog,setDocDialog]=useState(false); const [payDoc,setPayDoc]=useState(null); const [renewFrom,setRenewFrom]=useState(null); const [docForm,setDocForm]=useState({ownerType:'VEHICLE',ownerId:'',kind:'INSURANCE',typeCode:'INSURANCE',number:'',issueDate:'',expiryDate:'',remarks:'',blocksTrip:true,verified:false}); const [file,setFile]=useState(null); const [saving,setSaving]=useState(false); const [exporting,setExporting]=useState('');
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
    /*
     * Nine reads, but the page only waits for the one it draws from. The
     * full document list and its history are by far the heaviest and only the
     * Documents tab uses them; waiting for them held the dashboard on grey
     * boxes. Each read now lands in its own state as soon as it returns, and a
     * failure in one leaves the others standing.
     */
    const into = (request, set, empty) => request.then((r) => set(r.data?.data ?? empty)).catch(() => {});
    into(api.get('/fleet/compliance/documents', silent), setDocuments, []);
    into(api.get('/fleet/compliance/documents/history', silent), setDocHistory, []);
    // all=1: switched-off requirements too, so the policy page can switch them back on (everything else uses only the ones in use).
    into(api.get('/fleet/compliance/requirements', { ...silent, params: { all: 1 } }), setRequirements, []);
    into(api.get('/fleet/compliance/types', silent), setTypes, []);
    into(api.get('/fleet/compliance/gate-events', { params: { decision: 'BLOCKED', take: 20 }, ...silent }), setGateEvents, []);
    into(api.get('/fleet/compliance/renewal-desk', silent), setRenewalDesk, []);
    into(api.get('/fleet/routes', silent), setRoutes, []);
    api.get('/fleet/compliance/settings', silent).then((r) => { if (r.data?.data) setPolicy(r.data.data); }).catch(() => {});
    // The dashboard is awaited: it decides the loading state, and its failure
    // is the one that explains a missing company.
    const dash = await api.get('/fleet/compliance/dashboard', silent);
    const d = dash.data?.data || null;
    setDashboard(d); setTrucks(d?.trucks||[]); setTrailers(d?.trailers||[]); setDrivers(d?.drivers||[]);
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
  const sendUploadReminders=async()=>{try{const r=await api.post('/fleet/compliance/missing-documents/run',{},{_silent:true});const d=r.data?.data||{};toast.success(d.sent?`Upload reminders sent: ${d.sent} message${d.sent===1?'':'s'} about ${d.assets} truck/trailer/driver record${d.assets===1?'':'s'}`:'Nothing new to remind — everyone already has the latest list');}catch(e){toast.error(e.response?.data?.message||'Could not send the reminders');}};
  const beginDocument=({ownerType='VEHICLE',ownerId='',kind='INSURANCE',label=null,old=null}={})=>{const asked=old?typeCode(old):String(kind).toUpperCase();const req=matchRequirement(reqFor(ownerType),asked,label||old?.label);const code=req?typeCode(req):asked;setRenewFrom(old);setFile(null);setDocForm({ownerType,ownerId,kind:code,typeCode:code,number:old?.number||'',issueDate:'',expiryDate:'',remarks:old?.remarks||'',blocksTrip:old?.blocksTrip??true,verified:false});setDocDialog(true);};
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


  const DocumentFilterBar=()=>{const hasFilter=!!search||!!status;const tabSx=(on)=>({minWidth:0,px:1.35,borderRadius:999,textTransform:'none',fontWeight:700,color:on?'primary.main':'text.secondary',bgcolor:(t)=>on?alpha(t.palette.primary.main,0.1):'transparent'});return <Box sx={{px:{xs:1.5,sm:2},py:1.6}}><Stack spacing={1.1}><Stack direction="row" spacing={0.5} alignItems="center"><Button size="small" disableElevation onClick={()=>setDocRegisterTab('current')} sx={tabSx(docRegisterTab==='current')}>Current · {filteredDocuments.length}</Button><Button size="small" disableElevation startIcon={<HistoryIcon sx={{fontSize:16}}/>} onClick={()=>setDocRegisterTab('history')} sx={tabSx(docRegisterTab==='history')}>History · {filteredDocHistory.length}</Button></Stack><Stack direction={{xs:'column',lg:'row'}} spacing={1} alignItems={{lg:'center'}}><TextField fullWidth size="small" placeholder={docRegisterTab==='history'?'Search history, remover, type…':'Search owner, type, number…'} value={search} onChange={e=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}} sx={{flex:1,'& .MuiOutlinedInput-root':{borderRadius:999}}}/>{docRegisterTab==='current'&&<TextField select size="small" label="Status" value={status} onChange={e=>setStatus(e.target.value)} sx={{minWidth:160,'& .MuiOutlinedInput-root':{borderRadius:999}}}><MenuItem value="">All</MenuItem>{statuses.map(s=><MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>}{hasFilter&&<Button size="small" color="inherit" onClick={()=>{setSearch('');setStatus('');}} sx={{borderRadius:999,textTransform:'none',fontWeight:700}}>Clear</Button>}{canManage&&<Tooltip title="Tell each TC and driver which documents to upload, and send Compliance the summary — now instead of the 08:45 run"><Button size="small" variant="outlined" startIcon={<NotificationsActiveIcon fontSize="small"/>} onClick={sendUploadReminders} sx={{borderRadius:999,textTransform:'none',fontWeight:750,whiteSpace:'nowrap'}}>Send upload reminders</Button></Tooltip>}<Tooltip title="Refresh"><IconButton size="small" onClick={load} aria-label="Refresh document register"><RefreshIcon fontSize="small"/></IconButton></Tooltip></Stack></Stack></Box>;};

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
                      {canManage && <Button size="small" onClick={() => setPayDoc(d)} sx={{ fontSize: 11, py: 0, minHeight: 24, fontWeight: 700 }}>Payment</Button>}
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
  const REGISTER_TITLE = { trucks: 'Trucks Compliance', trailers: 'Trailers Compliance', drivers: 'Driver Compliance', documents: 'Documents' };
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

    {/* One truck's compliance page: its documents, expiries, history and its trailer. */}
    {activeView==='truck'&&routeAssetId&&canManage&&(
      // A failed inspection or roadworthiness check: open the repair; Compliance hears when it is released.
      <Stack direction="row" justifyContent="flex-end" sx={{mb:1}}>
        <Button size="small" variant="outlined" startIcon={<BuildOutlinedIcon/>} onClick={()=>setWorkshopFor(routeAssetId)} sx={{textTransform:'none',fontWeight:800,borderRadius:'10px'}}>Send to workshop</Button>
      </Stack>
    )}
    {workshopFor&&(
      <SendToWorkshopDialog kind="COMPLIANCE" vehicleId={workshopFor} label="A failed inspection or roadworthiness check. The workshop opens a repair; you are told when the truck is released."
        onClose={()=>setWorkshopFor(null)} onDone={()=>setWorkshopFor(null)}/>
    )}
    {activeView==='truck'&&routeAssetId&&(
      <TruckCompliancePage
        vehicleId={routeAssetId}
        version={dashboard}
        canManage={canManage}
        onBack={()=>nav('/compliance/trucks')}
        onOpenPartner={(type,id)=>nav(type==='TRAILER'?`/compliance/trailers/${id}`:`/compliance/trucks/${id}`)}
        onManage={(ownerType,id)=>openDetail({ownerType,id})}
        onRenew={(ownerType,id,doc)=>beginDocument({ownerType,ownerId:id,old:doc})}
        onAdd={(ownerType,id,code)=>beginDocument({ownerType,ownerId:id,kind:code})}
      />
    )}
    {/* One driver's page: who they are, their documents, and the truck and trailer they run. */}
    {activeView==='driver'&&routeAssetId&&(
      <DriverCompliancePage
        driverId={routeAssetId}
        version={dashboard}
        canManage={canManage}
        onBack={()=>nav('/compliance/drivers')}
        onOpenPage={(type,id)=>nav(type==='TRAILER'?`/compliance/trailers/${id}`:`/compliance/trucks/${id}`)}
        // Compliance staff do not use Fleet, so no link out to the Fleet driver profile.
        onOpenProfile={['COMPLIANCE_MANAGER','COMPLIANCE_OFFICER'].includes(user?.role)?undefined:(id)=>nav(`/fleet/drivers/${id}`)}
        onManage={(ownerType,id)=>openDetail({ownerType,id})}
        onRenew={(ownerType,id,doc)=>beginDocument({ownerType,ownerId:id,old:doc})}
        onAdd={(ownerType,id,code)=>beginDocument({ownerType,ownerId:id,...(code?{kind:code}:{})})}
      />
    )}
    {/* One trailer's compliance page: the same, with the truck pulling it. */}
    {activeView==='trailer'&&routeAssetId&&(
      <TruckCompliancePage
        ownerType="TRAILER"
        vehicleId={routeAssetId}
        version={dashboard}
        canManage={canManage}
        onBack={()=>nav('/compliance/trailers')}
        onOpenPartner={(type,id)=>nav(type==='TRAILER'?`/compliance/trailers/${id}`:`/compliance/trucks/${id}`)}
        onManage={(ownerType,id)=>openDetail({ownerType,id})}
        onRenew={(ownerType,id,doc)=>beginDocument({ownerType,ownerId:id,old:doc})}
        onAdd={(ownerType,id,code)=>beginDocument({ownerType,ownerId:id,kind:code})}
      />
    )}

    {activeView==='dashboard'&&<NewAssetsStripe version={dashboard} onOpen={nav} sx={{mb:2}}/>}
    {activeView==='dashboard'&&<ComplianceBoard dashboard={dashboard} gateEvents={gateEvents} loading={loading} onRefresh={load} onOpen={(row)=>openDetail({ownerType:row.ownerType,id:row.assetId})} onNavigate={nav}/>}

    {activeView==='overview'&&(
      <Deck label="Full compliance">
        <Hero
          kicker="Compliance"
          title="Full Compliance"
          lede="Combined compliance of each truck, its trailer and its driver, with readiness for local and transit operations."
        />
        <FullComplianceBoard
          version={dashboard}
          onOpenTruck={(id)=>nav(`/compliance/trucks/${id}`)}
          onOpenTrailer={(id)=>nav(`/compliance/trailers/${id}`)}
          onOpenDriver={(id)=>nav(`/compliance/drivers/${id}`)}
        />
      </Deck>
    )}

    {REGISTER_VIEWS.has(activeView)&&(
      <Deck label={REGISTER_TITLE[activeView]}>
        <Hero
          compact
          kicker="Compliance"
          title={REGISTER_TITLE[activeView]}
          lede={activeView === 'trucks' ? 'Complete compliance overview for all fleet trucks, with status, expiries and renewal actions.' : activeView === 'trailers' ? 'Complete compliance overview for all fleet trailers, the truck each is hooked to, and renewal actions.' : activeView === 'drivers' ? 'Manage driver documents, validity and regulatory compliance.' : title[1]}
          status={!loading && <StatusPill label={registerCalm ? 'All clear' : 'Needs a look'} tone={registerCalm ? 'success' : 'warning'} pulse={!registerCalm} />}
          refreshing={loading}
          onRefresh={load}
          refreshLabel={`Refresh ${REGISTER_TITLE[activeView].toLowerCase()}`}
          // The trucks board carries its own Add Record button, beside its filters.
          actions={canManage && activeView !== 'trucks' ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => beginDocument({ ownerType: registerOwner })} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.6 }}>Add record</Button> : undefined}
        />
        {dashboard?.needsCompany && (
          <Alert severity="info" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={() => nav('/companies')}>Open Companies</Button>}>
            No company is registered yet. Add a company under Administration → Companies before using Fleet. This message stays inside the system — it is not a login error.
          </Alert>
        )}
        {['trucks','trailers','drivers'].includes(activeView)&&(
          <NewAssetsCard only={registerOwner} version={dashboard} onOpen={nav} expanded={new URLSearchParams(window.location.search).get('new')==='1'} onAdd={canManage?(ownerType,id)=>beginDocument({ownerType,ownerId:id}):null} sx={{mb:2}}/>
        )}
        {activeView==='trucks'&&(
          <TruckComplianceBoard
            rows={trucks}
            reqs={reqFor('VEHICLE')}
            itemFor={itemFor}
            ExpiryCell={ExpiryCell}
            loading={loading}
            onOpen={(row)=>nav(`/compliance/trucks/${row.id}`)}
            onAdd={(row)=>beginDocument({ownerType:'VEHICLE',ownerId:row?.id||''})}
            onRefresh={load}
            onExport={(format)=>doExport('VEHICLE',format)}
            exporting={exporting}
            canManage={canManage}
            canVerify={canVerify}
            pendingIds={pendingDocumentIds}
            onVerify={confirmBulkVerify}
            verifyBusy={bulkVerifyBusy}
          />
        )}
        {activeView==='trailers'&&(
          <TruckComplianceBoard
            kind="trailer"
            rows={trailers}
            reqs={reqFor('TRAILER')}
            itemFor={itemFor}
            ExpiryCell={ExpiryCell}
            loading={loading}
            onOpen={(row)=>nav(`/compliance/trailers/${row.id}`)}
            onAdd={(row)=>beginDocument({ownerType:'TRAILER',ownerId:row?.id||''})}
            onRefresh={load}
            onExport={(format)=>doExport('TRAILER',format)}
            exporting={exporting}
            canManage={canManage}
            canVerify={canVerify}
            pendingIds={pendingDocumentIds}
            onVerify={confirmBulkVerify}
            verifyBusy={bulkVerifyBusy}
          />
        )}
        {activeView==='drivers'&&(
          <TruckComplianceBoard
            kind="driver"
            rows={drivers}
            reqs={reqFor('DRIVER')}
            itemFor={itemFor}
            ExpiryCell={ExpiryCell}
            loading={loading}
            onOpen={(row)=>nav(`/compliance/drivers/${row.id}`)}
            onAdd={(row)=>beginDocument({ownerType:'DRIVER',ownerId:row?.id||''})}
            onRefresh={load}
            onExport={(format)=>doExport('DRIVER',format)}
            exporting={exporting}
            canManage={canManage}
            canVerify={canVerify}
            pendingIds={pendingDocumentIds}
            onVerify={confirmBulkVerify}
            verifyBusy={bulkVerifyBusy}
          />
        )}
        {activeView!=='trucks'&&activeView!=='trailers'&&activeView!=='drivers'&&<Glass sx={{ overflow: 'hidden' }}>
          {activeView==='documents'&&<><DocumentFilterBar/>{docRegisterTab==='history'?<DocumentHistoryTable/>:<DocumentTable/>}</>}
        </Glass>}
      </Deck>
    )}

    {activeView==='actions'&&(
    <Deck label="Action desk">
      <ComplianceActionDesk
        tasks={renewalDesk}
        loading={loading}
        onRefresh={load}
        onTransition={transitionRenewal}
        onRenew={canManage ? (t)=>beginDocument({ownerType:t.asset.ownerType,ownerId:t.asset.id,old:t.document}) : undefined}
        onOpenAsset={(asset)=>nav(`/compliance/${{VEHICLE:'trucks',TRAILER:'trailers',DRIVER:'drivers'}[asset.ownerType]}/${asset.id}`)}
      />
    </Deck>
    )}

    {activeView==='dispatch'&&(
      <DispatchReadiness
        routes={routes} trucks={trucks} sim={sim} setSim={setSim} onSelectTruck={selectSimVehicle}
        trailer={simHookedTrailer} driver={simAssignedDriver} result={simResult} busy={simBusy} onRun={runSimulator}
        onRefresh={load} refreshing={loading} RouteSelect={SearchableRouteSelect} pretty={pretty} fmtDate={fmtDate}
        truckSecondary={(v)=>{const hooked=trailerByVehicleId.get(v.id);const driver=driverByVehicleId.get(v.id);return [pretty(v.overallStatus),driver?.name,hooked?`Trailer ${hooked.registrationNumber}`:''].filter(Boolean).join(' · ');}}
        truckSearch={[(v)=>v.overallStatus,(v)=>trailerByVehicleId.get(v.id)?.registrationNumber,(v)=>driverByVehicleId.get(v.id)?.name]}
      />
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
      <PolicyEditor policy={policy} setPolicy={setPolicy} requirements={requirements} setRequirements={setRequirements} loading={loading} onSave={saveRequirementConfig} onRefresh={load} />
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
                    onRenew={(it) => beginDocument({ ownerType: detail.asset.ownerType, ownerId: detail.asset.id, kind: typeCode(it), label: it.label, old: it.document?.id && !String(it.document.id).includes(':') ? it.document : null })}
                    onAdd={(it) => beginDocument({ ownerType: detail.asset.ownerType, ownerId: detail.asset.id, kind: typeCode(it), label: it.label, old: null })}
                    onPay={(doc) => setPayDoc({ ...doc, displayLabel: doc.displayLabel || item.label })}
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

    {payDoc && <DocumentPaymentDialog document={payDoc} canManage={canManage} onClose={()=>setPayDoc(null)} />}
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

const RISK_RED = '#dc2626';
const RISK_AMBER = '#d97706';
const RISK_GREEN = '#16a34a';

function CardHead({ icon: Icon, color, title, sub, count }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.25 }}>
      <Box sx={{ width: 34, height: 34, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}><Icon fontSize="small" /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 15, fontWeight: 900, letterSpacing: '-0.02em' }}>{title}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{sub}</Typography>
      </Box>
      {count != null && <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12.5, fontWeight: 900, color, bgcolor: alpha(color, 0.12) }}>{count}</Box>}
    </Stack>
  );
}

const RISK_PALETTE = ['#f43f5e', '#f59e0b', '#8b5cf6', '#0891b2', '#10b981', '#64748b'];

/** Document types with the most problems: one donut, biggest slice first, and its legend. */
function RiskCard({ items }) {
  const sorted = [...items].sort((a, b) => b.count - a.count);
  // Five named slices at most; the tail is one "Other" slice.
  const rows = sorted.length > 5
    ? [...sorted.slice(0, 5), { kind: '__other__', label: 'Other documents', count: sorted.slice(5).reduce((t, r) => t + Number(r.count || 0), 0) }]
    : sorted;
  const total = rows.reduce((t, r) => t + Number(r.count || 0), 0);
  const size = 112;
  const stroke = 16;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <Glass sx={{ p: { xs: 1.5, md: 1.75 } }}>
      <CardHead icon={WarningAmberIcon} color={total ? RISK_AMBER : RISK_GREEN} title="Top compliance risks" sub={total ? 'Which documents are expired, missing or about to expire' : 'Every document type is in order'} />
      {!total ? (
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', bgcolor: alpha(RISK_GREEN, 0.07) }}>
          <CheckCircleIcon sx={{ color: RISK_GREEN }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>No material compliance risks</Typography>
        </Stack>
      ) : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1.5, sm: 2.25 }} alignItems="center">
          <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
            <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} role="img" aria-label={`${total} problem records by document type`}>
              {rows.map((item, i) => {
                const len = (item.count / total) * c;
                const el = <circle key={item.kind} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={RISK_PALETTE[i % RISK_PALETTE.length]} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - (rows.length > 1 ? 3 : 0))} ${c}`} strokeDashoffset={-offset} />;
                offset += len;
                return el;
              })}
            </svg>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: 21, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1 }}>{total.toLocaleString()}</Typography>
                <Typography sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary' }}>problems</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={0.1} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
            {rows.map((item, i) => {
              const color = RISK_PALETTE[i % RISK_PALETTE.length];
              return (
                <Stack key={item.kind} direction="row" spacing={1} alignItems="center" sx={{ px: 0.75, py: 0.45, borderRadius: '8px', transition: 'background-color .15s ease', '&:hover': { bgcolor: alpha(color, 0.07) } }}>
                  <Box sx={{ width: 11, height: 11, borderRadius: '4px', bgcolor: color, flexShrink: 0 }} />
                  <Typography sx={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700 }} noWrap title={item.label}>{item.label}</Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{Number(item.count).toLocaleString()}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', width: 40, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Math.round((item.count / total) * 100)}%</Typography>
                </Stack>
              );
            })}
          </Stack>
        </Stack>
      )}
    </Glass>
  );
}

/** Trips the compliance gate refused, newest first. */
function BlocksCard({ events }) {
  const rows = events.slice(0, 5);
  return (
    <Glass sx={{ p: { xs: 1.5, md: 1.75 } }}>
      <CardHead icon={BlockIcon} color={rows.length ? RISK_RED : RISK_GREEN} title="Recent dispatch blocks" sub="Trips the compliance gate stopped from leaving" count={events.length ? events.length : null} />
      {!rows.length ? (
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', bgcolor: alpha(RISK_GREEN, 0.07) }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: RISK_GREEN, bgcolor: alpha(RISK_GREEN, 0.12) }}><CheckCircleIcon sx={{ fontSize: 20 }} /></Box>
          <Box>
            <Typography sx={{ fontSize: 13.5, fontWeight: 900 }}>No blocked dispatches</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Every recent trip passed the compliance gate.</Typography>
          </Box>
        </Stack>
      ) : (
        <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }} />}>
          {rows.map((event) => {
            const blockers = event.blockers || [];
            return (
              <Stack key={event.id} direction="row" spacing={1.1} alignItems="center" sx={{ py: 0.8 }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color: RISK_RED, bgcolor: alpha(RISK_RED, 0.1) }}><BlockIcon sx={{ fontSize: 17 }} /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap>{event.trip?.tripNumber || event.vehicle?.registrationNumber || 'Compliance gate'}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>
                    {pretty(event.operation)} · {fmtDate(event.checkedAt || event.createdAt)}
                    {blockers.length ? ` · ${blockers.slice(0, 2).map((b) => b.label || b.title || pretty(b.code || b.kind || 'Document')).join(', ')}${blockers.length > 2 ? ` +${blockers.length - 2}` : ''}` : ''}
                  </Typography>
                </Box>
                <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: RISK_RED, bgcolor: alpha(RISK_RED, 0.1), flexShrink: 0 }}>{blockers.length} blocker{blockers.length === 1 ? '' : 's'}</Box>
              </Stack>
            );
          })}
        </Stack>
      )}
    </Glass>
  );
}
