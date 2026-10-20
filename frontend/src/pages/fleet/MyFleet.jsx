import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, Collapse,
  Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, IconButton, InputAdornment, LinearProgress,
  ListItemIcon, ListItemText, Menu, MenuItem, Pagination, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2Outlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import PasswordIcon from '@mui/icons-material/PasswordOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/CloseOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAllOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MoreVertIcon from '@mui/icons-material/MoreVertRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import { api } from '../../api/client.js';
import { peekApiCache, prefetchApi, primeApiCache } from '../../api/useApiData.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import PostTripChecklistQueue from '../../components/fleet/PostTripChecklistQueue.jsx';
import { MiniStat, SlimHeader } from '../../components/dashboard/commandUi.jsx';

// A safari can be cancelled up to Loaded, never once the journey has started — matches the server.
const CANCELLABLE_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'SUSPENDED'];
import { pretty, tripStatusColor } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip as ChartTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line } from 'recharts';

const n = (v, d = 0) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: d });
const money = (v, ccy = 'TZS') => `${ccy} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dateTime = (v) => v ? new Date(v).toLocaleString() : '—';
const dateInput = (v) => v ? new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const daysUntil = (v) => v ? Math.ceil((new Date(v).getTime() - Date.now()) / 86400000) : null;
const todayInput = () => new Date().toISOString().slice(0, 10);
const afterDaysInput = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const timeAgo = (v) => {
  if (!v) return '';
  const mins = Math.round((Date.now() - new Date(v).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} d ago`;
};
const PAGE_SIZE = 20;
const BOARD_URL = '/fleet/my-fleet';
// Truck · Driver · Journey · Alerts · Actions
const TRUCK_GRID = 'minmax(125px,.75fr) minmax(170px,1.05fr) minmax(190px,1.25fr) minmax(160px,1fr) 196px';
const STAGES = [['ALL', 'All'], ['ON_ROAD', 'On road'], ['BORDER', 'At border'], ['OFFLOADING', 'At destination'], ['AVAILABLE', 'Available'], ['ATTENTION', 'Need attention']];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const softInner = {
  borderRadius: 3.5,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 8px 20px -16px ${alpha(t.palette.common.black, 0.3)}`,
  backgroundImage: 'none',
};
const roundedPaper = { sx: { borderRadius: 4 } };
const hdrBtn = { borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 };

function operationalAlerts(row) {
  const alerts = [];
  const licenceDays = daysUntil(row.driver?.licenceExpiry);
  const passportDays = daysUntil(row.driver?.passportExpiry);
  if (!row.driver) alerts.push({ label: 'Driver missing', color: 'error' });
  if (!row.trailer) alerts.push({ label: 'Trailer not hooked', color: 'warning' });
  if (!row.driver?.licenceNumber) alerts.push({ label: 'Licence missing', color: 'warning' });
  else if (licenceDays != null && licenceDays < 0) alerts.push({ label: 'Licence expired', color: 'error' });
  else if (licenceDays != null && licenceDays <= 30) alerts.push({ label: `Licence ${licenceDays}d`, color: 'warning' });
  if (row.driver?.passportNumber && passportDays != null && passportDays < 0) alerts.push({ label: 'Passport expired', color: 'error' });
  else if (row.driver?.passportNumber && passportDays != null && passportDays <= 60) alerts.push({ label: `Passport ${passportDays}d`, color: 'warning' });
  if (row.trip?.fuel?.allocatedLitres > 0 && row.trip.fuel.usedLitres > row.trip.fuel.allocatedLitres) alerts.push({ label: 'Fuel over allocation', color: 'error' });
  if (row.trip?.expectedArrival && !['COMPLETED', 'CANCELLED'].includes(row.trip.status) && new Date(row.trip.expectedArrival) < new Date()) alerts.push({ label: 'Trip overdue', color: 'error' });
  if (row.trip && row.currentLocation?.at && (Date.now() - new Date(row.currentLocation.at).getTime()) > 8 * 3600000) alerts.push({ label: 'Location stale', color: 'warning' });
  return alerts;
}

const KPI = ({ icon, label, value, sub, color = 'primary', onClick }) => (
  <Card onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(); } : undefined} sx={{ ...softCard, height: '100%', position: 'relative', overflow: 'hidden', animation: 'fleetopsFadeUp .5s ease both', ...(onClick ? { cursor:'pointer', transition:'.18s ease', '&:hover':{ transform:'translateY(-2px)', borderColor:`${color}.main`, boxShadow:(t)=>`0 18px 34px -22px ${alpha(t.palette[color].main,.55)}` }, '&:focus-visible':{ outline:'3px solid', outlineColor:`${color}.main`, outlineOffset:2 } } : {}) }}>
    <Box sx={{ position: 'absolute', top: -26, right: -26, width: 74, height: 74, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
    <CardContent sx={{ p: 2, '&:last-child': { pb: 2 }, position: 'relative' }}>
      <Stack direction="row" spacing={1.2} alignItems="center">
        <Box sx={{ width: 38, height: 38, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}>{icon}</Box>
        <Box minWidth={0}>
          <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
          <Typography variant="h6" fontWeight={950} letterSpacing="-0.02em" noWrap>{value}</Typography>
          {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
        </Box>
      </Stack>
    </CardContent>
  </Card>
);

function stageMatches(stage, row) {
  if (stage === 'ALL') return true;
  if (stage === 'AVAILABLE') return !row.trip;
  if (stage === 'ATTENTION') return operationalAlerts(row).length > 0 || (row.readiness && row.readiness.status !== 'READY');
  if (stage === 'BORDER') return row.trip?.status === 'AT_BORDER';
  if (stage === 'OFFLOADING') return ['ARRIVED', 'OFFLOADING', 'DELIVERED'].includes(row.trip?.status);
  if (stage === 'ON_ROAD') return ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'].includes(row.trip?.status);
  return true;
}

function readinessMeta(readiness) {
  const status = readiness?.status || 'UNKNOWN';
  if (status === 'READY') return { color: 'success', label: 'Ready' };
  if (status === 'WARNING') return { color: 'warning', label: 'Ready · warning' };
  if (status === 'UNKNOWN') return { color: 'default', label: 'Readiness pending' };
  return { color: 'error', label: pretty(status) };
}

function driverScoreMeta(score) {
  if (score == null) return { color: 'default', label: 'Score pending' };
  if (score >= 85) return { color: 'success', label: `${score}/100` };
  if (score >= 70) return { color: 'primary', label: `${score}/100` };
  if (score >= 55) return { color: 'warning', label: `${score}/100` };
  return { color: 'error', label: `${score}/100` };
}

function Info({ label, value }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={700}>{value || '—'}</Typography></Box>;
}

function Milestones({ trip }) {
  const items = [
    ['Dispatch', trip?.dispatchAt], ['Loaded', trip?.loadedAt], ['Border in', trip?.borderArrivalAt], ['Border out', trip?.borderExitAt],
    ['Offloading site', trip?.offloadingSiteArrivalAt], ['Offloading started', trip?.offloadStartAt], ['Offloaded', trip?.offloadEndAt],
  ];
  return <Grid container spacing={1}>{items.map(([label, value]) => <Grid item xs={6} md={3} key={label}><Info label={label} value={dateTime(value)} /></Grid>)}</Grid>;
}

// Score bands: fixed status colours, always shown with a text label.
const SCORE_BANDS = [
  { min: 85, label: 'Strong', color: '#0ca30c' },
  { min: 70, label: 'Good', color: '#2a78d6' },
  { min: 55, label: 'Watch', color: '#fab219' },
  { min: 0, label: 'Review', color: '#d03b3b' },
];
const bandFor = (score) => SCORE_BANDS.find((b) => score >= b.min) || SCORE_BANDS[3];

function DriverPerformance({ insights, onOpen }) {
  const cards = insights.driverScorecards || [];
  const scored = cards.filter((d) => d.overallScore != null).sort((a, b) => a.overallScore - b.overallScore);
  const unscored = cards.length - scored.length;
  // Only real problems: a low score, or an operational alert such as a missing licence. Unscored is not a problem.
  const needsLook = cards.filter((d) => (d.overallScore != null && d.overallScore < 70) || d.alerts?.length)
    .sort((a, b) => (a.overallScore ?? 101) - (b.overallScore ?? 101));
  const review = insights.summary?.driversNeedAttention || 0;

  return (
    <Card sx={{ ...softCard, borderRadius: '14px', mb: 2 }}>
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <Box>
            <Typography sx={{ fontSize: 16, fontWeight: 800 }}>My driver performance</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Operational scores for drivers on your current trucks, lowest first.</Typography>
          </Box>
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            <Chip size="small" color={review ? 'error' : 'success'} label={review ? `${review} need review` : 'None need review'} sx={{ fontWeight: 700 }} />
            {unscored > 0 && <Tooltip title="Not enough recorded activity in this period to score fairly."><Chip size="small" variant="outlined" label={`${unscored} not scored yet`} sx={{ fontWeight: 700 }} /></Tooltip>}
            <Button size="small" variant="outlined" onClick={onOpen} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}>Open scorecards</Button>
          </Stack>
        </Stack>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.3fr 1fr' }, gap: 2 }}>
          <Box>
            {scored.length ? (
              <Stack spacing={0.75} sx={{ maxHeight: 330, overflowY: 'auto', pr: 0.5 }}>
                {scored.map((d) => {
                  const band = bandFor(d.overallScore);
                  return (
                    <Tooltip key={d.driverId} placement="top-start" title={`${d.truck} · Safety ${d.safetyScore ?? '—'} · Reliability ${d.reliabilityScore ?? '—'} · ${band.label}`}>
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 190px) 1fr 44px', alignItems: 'center', gap: 1.25, py: 0.25 }}>
                        <Typography sx={{ fontSize: 12.5, fontWeight: 650 }} noWrap>{d.driverName}</Typography>
                        <Box sx={{ height: 10, borderRadius: 5, bgcolor: 'action.hover', overflow: 'hidden' }}>
                          <Box sx={{ width: `${Math.max(2, d.overallScore)}%`, height: '100%', borderRadius: 5, bgcolor: band.color, transition: 'width .4s ease' }} />
                        </Box>
                        <Typography sx={{ fontSize: 13, fontWeight: 800, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{d.overallScore}</Typography>
                      </Box>
                    </Tooltip>
                  );
                })}
              </Stack>
            ) : <Alert severity="info" sx={{ borderRadius: '10px' }}>No driver has enough activity in this period to be scored yet.</Alert>}
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
              {SCORE_BANDS.map((b) => (
                <Stack key={b.label} direction="row" spacing={0.6} alignItems="center">
                  <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: b.color }} />
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{b.label} {b.min ? `${b.min}+` : '<55'}</Typography>
                </Stack>
              ))}
            </Stack>
          </Box>

          <Box>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>Needs a look</Typography>
            {needsLook.length ? (
              <Stack spacing={0.75} sx={{ maxHeight: 330, overflowY: 'auto', pr: 0.5 }}>
                {needsLook.slice(0, 8).map((d) => {
                  const band = d.overallScore != null ? bandFor(d.overallScore) : null;
                  return (
                    <Box key={d.driverId} sx={{ px: 1.25, py: 1, border: '1px solid', borderColor: 'divider', borderRadius: '10px', borderLeft: '3px solid', borderLeftColor: band?.color || 'divider' }}>
                      <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="center">
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{d.driverName}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{d.truck} · Safety {d.safetyScore ?? '—'} · Reliability {d.reliabilityScore ?? '—'}</Typography>
                          {d.alerts?.[0] && <Typography sx={{ fontSize: 12, color: 'warning.dark', fontWeight: 650 }} noWrap>{d.alerts[0]}</Typography>}
                        </Box>
                        <Typography sx={{ fontSize: 12, fontWeight: 800, color: band ? 'text.primary' : 'text.secondary', whiteSpace: 'nowrap' }}>{band ? `${d.overallScore} · ${band.label}` : 'Not scored'}</Typography>
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            ) : <Alert severity="success" sx={{ borderRadius: '10px' }}>No driver needs attention in this period.</Alert>}
          </Box>
        </Box>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>
          The score is an operational indicator, not a disciplinary decision. Truck defects from the post-trip checklist are not counted as driver fault.
        </Typography>
      </CardContent>
    </Card>
  );
}

const STEP_COPY = {
  DEPARTED: { tone: 'success', icon: DoneAllIcon, title: 'Start journey', confirm: 'Start journey', body: (r) => `Enter the tonnes actually loaded on ${r.vehicle.registrationNumber}. The safari moves to Departed.` },
  COMPLETED: { tone: 'success', icon: DoneAllIcon, title: 'Complete safari', confirm: 'Complete safari', body: (r) => `This marks ${r.trip.number} as completed. It can't be undone.` },
  CANCELLED: { tone: 'error', icon: CancelIcon, title: 'Cancel safari', confirm: 'Cancel safari', body: (r) => `${r.trip.number} will be cancelled and ${r.vehicle.registrationNumber} becomes available again.` },
  RESET: { tone: 'warning', icon: PasswordIcon, title: 'Reset driver password', confirm: 'Reset password', body: (r) => `A temporary password will be generated for ${r.driver?.displayName}. They must change it after signing in.` },
};

/** Centred confirm / input dialog for safari steps and password resets. */
function StepDialog({ step, busy, error, onChange, onClose, onSubmit }) {
  const copy = step ? STEP_COPY[step.kind] : null;
  const Icon = copy?.icon || DoneAllIcon;
  const row = step?.row;
  const showError = !!(step?.touched && error);
  return (
    <Dialog open={!!step} onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px', p: 1 } }}>
      {step && copy && <>
        <DialogContent sx={{ textAlign: 'center', pt: 3 }}>
          <Box sx={{ width: 56, height: 56, mx: 'auto', mb: 1.5, borderRadius: '50%', display: 'grid', placeItems: 'center', color: `${copy.tone}.main`, bgcolor: (t) => alpha(t.palette[copy.tone].main, 0.12) }}>
            <Icon />
          </Box>
          <Typography sx={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.01em' }}>{copy.title}</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.5, mb: 2 }}>{copy.body(row)}</Typography>
          <Stack direction="row" spacing={0.75} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Chip size="small" icon={<LocalShippingIcon />} label={row.vehicle.registrationNumber} sx={{ fontWeight: 700 }} />
            {row.trip && <Chip size="small" label={row.trip.number} sx={{ fontWeight: 700 }} />}
            {row.trip && (row.trip.origin || row.trip.destination) && <Chip size="small" variant="outlined" label={`${row.trip.origin || '—'} → ${row.trip.destination || '—'}`} />}
          </Stack>
          {step.kind === 'DEPARTED' && (
            <TextField
              autoFocus fullWidth type="number" label="Loaded tonnes" value={step.value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onSubmit(); }}
              error={showError} helperText={showError ? error : 'Actual weight on the truck, in tonnes (not kg).'}
              InputProps={{ endAdornment: <InputAdornment position="end">t</InputAdornment>, inputProps: { min: 0, step: 0.01 } }}
            />
          )}
          {step.kind === 'CANCELLED' && (
            <TextField
              autoFocus fullWidth multiline minRows={2} label="Reason for cancelling" value={step.value}
              onChange={(e) => onChange(e.target.value)}
              error={showError} helperText={showError ? error : 'Saved on the safari history.'}
            />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, '& > :not(style) ~ :not(style)': { ml: 0 } }}>
          <Button fullWidth variant="outlined" onClick={onClose} disabled={busy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, height: 42 }}>Go back</Button>
          <Button fullWidth variant="contained" color={copy.tone} disableElevation onClick={onSubmit} disabled={busy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, height: 42 }}>
            {busy ? 'Working…' : copy.confirm}
          </Button>
        </DialogActions>
      </>}
    </Dialog>
  );
}

export default function MyFleet() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const theme = useTheme();
  const [data, setData] = useState(() => peekApiCache(BOARD_URL) ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [routes, setRoutes] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(() => peekApiCache(BOARD_URL) === undefined);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const initialStage = ['ALL','ON_ROAD','BORDER','OFFLOADING','AVAILABLE','ATTENTION'].includes(String(searchParams.get('stage') || '').toUpperCase()) ? String(searchParams.get('stage')).toUpperCase() : 'ALL';
  const [stageFilter, setStageFilter] = useState(initialStage);
  const [tripEdit, setTripEdit] = useState(null);
  const [driverEdit, setDriverEdit] = useState(null);
  const [odometerEdit, setOdometerEdit] = useState(null);
  const [fuelEdit, setFuelEdit] = useState(null);
  const [saving, setSaving] = useState(false);
  const [qr, setQr] = useState(null);
  const [handovers, setHandovers] = useState([]);
  const [handoverMeta, setHandoverMeta] = useState({});
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handoverRecipients, setHandoverRecipients] = useState([]);
  const [handoverVehicles, setHandoverVehicles] = useState([]);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handoverForm, setHandoverForm] = useState({ recipientCoordinatorId: '', vehicleIds: [], reasonType: 'OTHER', reason: '', startDate: todayInput(), endDate: afterDaysInput(7) });
  const [driverCredentials, setDriverCredentials] = useState(null);
  const [insights, setInsights] = useState(null);
  const [insightDays, setInsightDays] = useState(30);
  const [tab, setTab] = useState('trucks');
  const [expanded, setExpanded] = useState(null);
  const [menu, setMenu] = useState(null);
  const [page, setPage] = useState(1);
  const [step, setStep] = useState(null);
  const [stepBusy, setStepBusy] = useState(false);

  // Board first (painted from cache when we have it), everything else in the background.
  // load(false) on mount reuses the login prefetch / server cache; any other call
  // (Refresh button, after an action) asks the server for a fresh board.
  const load = useCallback(async (fresh = true) => {
    setError('');
    setRefreshing(true);
    try {
      let board = fresh === false ? peekApiCache(BOARD_URL) : undefined;
      if (fresh === false && board === undefined) board = await prefetchApi(BOARD_URL);
      if (fresh !== false || board === undefined) {
        const r = await api.get(BOARD_URL, { params: fresh !== false ? { fresh: 1 } : undefined });
        board = r.data.data;
      }
      primeApiCache(BOARD_URL, board);
      setData(board);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not load My Fleet');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    api.get('/fleet/handovers', { _silent: true })
      .then((r) => { setHandovers(r.data?.data || []); setHandoverMeta(r.data?.meta || {}); })
      .catch(() => {});
  }, []);
  useEffect(() => {
    load(false);
    // A cached board was shown instantly; quietly bring it up to date.
    if (peekApiCache(BOARD_URL) !== undefined) {
      api.get(BOARD_URL, { _silent: true }).then((r) => { primeApiCache(BOARD_URL, r.data.data); setData(r.data.data); }).catch(() => {});
    }
  }, [load]);

  // Performance data is heavier and only feeds the Performance tab and driver scores.
  useEffect(() => {
    let live = true;
    api.get(`/fleet/my-fleet/insights?days=${insightDays}`, { _silent: true })
      .then((r) => { if (live) setInsights(r.data?.data || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [insightDays]);

  // Routes and clients are only needed by the trip office-fields dialog.
  const ensureLookups = useCallback(async () => {
    if (routes.length || clients.length) return;
    const [routeRes, clientRes] = await Promise.all([
      api.get('/fleet/routes', { _silent: true }).catch(() => ({ data: { data: [] } })),
      api.get('/fleet/clients', { _silent: true }).catch(() => ({ data: { data: [] } })),
    ]);
    setRoutes(routeRes.data?.data || []); setClients(clientRes.data?.data || []);
  }, [routes.length, clients.length]);

  const summary = data?.summary || {};
  const matches = useCallback((row) => {
    if (!search.trim()) return true;
    const hay = [row.vehicle?.registrationNumber, row.trailer?.registrationNumber, row.driver?.displayName, row.driver?.phone,
      row.trip?.number, row.trip?.routeName, row.trip?.origin, row.trip?.destination, row.trip?.clientName, row.trip?.cargoDescription,
      row.currentLocation?.label].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(search.trim().toLowerCase());
  }, [search]);
  const matchesStage = useCallback((row) => stageMatches(stageFilter, row), [stageFilter]);
  const visibleRows = useMemo(() => (data?.rows || []).filter(matches).filter(matchesStage), [data, matches, matchesStage]);
  const stageCounts = useMemo(() => {
    const rows = (data?.rows || []).filter(matches);
    return Object.fromEntries(STAGES.map(([key]) => [key, rows.filter((row) => stageMatches(key, row)).length]));
  }, [data, matches]);
  useEffect(() => { setPage(1); setExpanded(null); }, [search, stageFilter]);
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const pagedRows = visibleRows.slice((Math.min(page, pageCount) - 1) * PAGE_SIZE, Math.min(page, pageCount) * PAGE_SIZE);
  const focusTrucks = useCallback((stage = 'ALL') => { setTab('trucks'); setStageFilter(stage); setTimeout(() => document.getElementById('my-trucks')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40); }, []);
  useEffect(() => { const stage = String(searchParams.get('stage') || '').toUpperCase(); if (['ALL','ON_ROAD','BORDER','OFFLOADING','AVAILABLE','ATTENTION'].includes(stage)) setStageFilter(stage); if (window.location.hash === '#my-trucks') setTimeout(() => document.getElementById('my-trucks')?.scrollIntoView({ behavior:'smooth', block:'start' }), 120); }, [searchParams]);
  const pendingHandovers = useMemo(() => handovers.flatMap((handover) => (handover.invites || [])
    .filter((invite) => invite.recipientCoordinatorId === handoverMeta.myEmployeeId && invite.status === 'PENDING')
    .map((invite) => ({ ...invite, handover }))), [handovers, handoverMeta.myEmployeeId]);
  const activeHandovers = useMemo(() => handovers.filter((handover) => ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'].includes(handover.status)), [handovers]);
  const scorecardByDriver = useMemo(() => new Map((insights?.driverScorecards || []).map((row) => [row.driverId, row])), [insights]);

  const openTripEditor = (row) => {
    const t = row.trip; if (!t) return;
    ensureLookups();
    setTripEdit({ id: t.id, number: t.number, clientId: t.clientId || '', routeId: t.routeId || '', cargoDescription: t.cargoDescription || '', cargoCategory: t.cargoCategory || '', standardDistanceKm: t.routeDistanceKm || '', fuelAllocationLitres: t.fuel?.allocatedLitres || '', mileageAllowance: t.mileageAllowance || '', returnMileageAllowance: t.returnMileageAllowance || '', expectedDeparture: dateInput(t.expectedDeparture), expectedLoadingAt: dateInput(t.expectedLoadingAt), expectedBorderArrival: dateInput(t.expectedBorderArrival), expectedBorderExit: dateInput(t.expectedBorderExit), expectedOffloadingAt: dateInput(t.expectedOffloadingAt), expectedArrival: dateInput(t.expectedArrival) });
  };
  const saveTrip = async () => {
    setSaving(true);
    try {
      const payload = { ...tripEdit };
      delete payload.id; delete payload.number;
      for (const k of ['standardDistanceKm', 'fuelAllocationLitres', 'mileageAllowance', 'returnMileageAllowance']) payload[k] = payload[k] === '' ? null : Number(payload[k]);
      for (const k of ['clientId', 'routeId']) payload[k] = payload[k] || null;
      await api.patch(`/fleet/trips/${tripEdit.id}`, payload, { _silent: true });
      toast.success('Trip office controls updated'); setTripEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update trip'); }
    finally { setSaving(false); }
  };

  const saveDriver = async () => {
    setSaving(true);
    try {
      await api.patch(`/fleet/drivers/${driverEdit.id}/operational-profile`, driverEdit, { _silent: true });
      toast.success('Driver operational profile updated'); setDriverEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver'); } finally { setSaving(false); }
  };

  const saveOdometer = async () => {
    setSaving(true);
    try {
      await api.post(`/fleet/vehicles/${odometerEdit.vehicleId}/odometer`, { odometer: Number(odometerEdit.odometer), note: odometerEdit.note, tripId: odometerEdit.tripId || undefined }, { _silent: true });
      toast.success('Dashboard mileage updated'); setOdometerEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update odometer'); } finally { setSaving(false); }
  };

  const resetPassword = (row) => { if (row.driver?.id) setStep({ kind: 'RESET', row, value: '' }); };
  const doResetPassword = async (row) => {
    try {
      const r = await api.post(`/fleet/drivers/${row.driver.id}/reset-password`, {}, { _silent: true });
      setDriverCredentials({ driverName: row.driver.displayName, username: r.data?.data?.username || '', temporaryPassword: r.data?.data?.temporaryPassword || r.data?.data?.password || '' });
      toast.success('Driver password reset');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not reset driver password'); }
  };

  const loadFuelPoints = async (row) => {
    if (!row.trip) return;
    try {
      const r = await api.get(`/fleet/trips/${row.trip.id}/fuel-points`);
      setFuelEdit({ tripId: row.trip.id, number: row.trip.number, points: (r.data.data || []).map((p) => ({ locationName: p.locationName || '', region: p.region || '', country: p.country || '', stationName: p.stationName || '', expectedLitres: p.expectedLitres ?? '', notes: p.notes || '' })) });
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load fuel points'); }
  };
  const saveFuelPoints = async () => {
    setSaving(true);
    try {
      await api.put(`/fleet/trips/${fuelEdit.tripId}/fuel-points`, { points: fuelEdit.points.map((p) => ({ ...p, expectedLitres: p.expectedLitres === '' ? null : Number(p.expectedLitres) })) }, { _silent: true });
      toast.success('Trip fuel points updated'); setFuelEdit(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save fuel points'); } finally { setSaving(false); }
  };

  const showQr = async (row) => {
    try { const r = await api.get(`/fleet/qr/vehicle/${row.vehicle.id}`); setQr(r.data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not prepare QR label'); }
  };
  const printPdf = async (path, fallback) => {
    try {
      const r = await api.get(path, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data); const w = window.open(url, '_blank');
      if (!w) { const a = document.createElement('a'); a.href = url; a.download = fallback; a.click(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not generate report'); }
  };
  const uploadPhoto = async (row, file) => {
    if (!file) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads/vehicle-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.patch(`/fleet/vehicles/${row.vehicle.id}/operational-profile`, { primaryPhotoUrl: r.data.data.url, primaryPhotoKey: r.data.data.key }, { _silent: true });
      toast.success('Truck image updated'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update truck image'); }
  };
  const uploadDriverPhoto = async (row, file) => {
    if (!file || !row.driver?.id) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads/driver-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.patch(`/fleet/drivers/${row.driver.id}/operational-profile`, { profilePhotoUrl: r.data.data.url, profilePhotoKey: r.data.data.key }, { _silent: true });
      toast.success('Driver profile photo updated'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver photo'); }
  };

  const chatDriver = async (row) => {
    if (!row.driver?.id) return toast.error('No driver is assigned to this truck');
    try {
      const r = await api.post(`/fleet/my-fleet/drivers/${row.driver.id}/message-thread`, {}, { _silent: true });
      navigate(`/fleet/messages?thread=${r.data.data.id}`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not open driver chat'); }
  };

  const openHandover = async () => {
    setHandoverBusy(true);
    try {
      let sourceId = handoverMeta.myEmployeeId;
      if (!sourceId) {
        const h = await api.get('/fleet/handovers');
        setHandovers(h.data?.data || []); setHandoverMeta(h.data?.meta || {}); sourceId = h.data?.meta?.myEmployeeId;
      }
      if (!sourceId) throw new Error('Your Transport Coordinator employee profile is not linked');
      const [recipients, vehicles] = await Promise.all([
        api.get('/fleet/handovers/recipients'),
        api.get('/fleet/handovers/source-vehicles', { params: { sourceCoordinatorId: sourceId } }),
      ]);
      setHandoverRecipients(recipients.data?.data || []);
      setHandoverVehicles(vehicles.data?.data || []);
      setHandoverForm({ recipientCoordinatorId: '', vehicleIds: [], reasonType: 'OTHER', reason: '', startDate: todayInput(), endDate: afterDaysInput(7) });
      setHandoverOpen(true);
    } catch (e) { toast.error(e.response?.data?.message || e.message || 'Could not prepare handover'); }
    finally { setHandoverBusy(false); }
  };

  const createHandover = async () => {
    if (!handoverForm.recipientCoordinatorId) return toast.error('Select the receiving Transport Coordinator');
    if (!handoverForm.vehicleIds.length) return toast.error('Select at least one of your trucks');
    setHandoverBusy(true);
    try {
      await api.post('/fleet/handovers', {
        sourceCoordinatorId: handoverMeta.myEmployeeId,
        reasonType: handoverForm.reasonType, reason: handoverForm.reason, startDate: handoverForm.startDate, endDate: handoverForm.endDate,
        invites: [{ recipientCoordinatorId: handoverForm.recipientCoordinatorId, vehicleIds: handoverForm.vehicleIds }],
      }, { _silent: true });
      toast.success('Temporary handover request sent'); setHandoverOpen(false); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create handover'); }
    finally { setHandoverBusy(false); }
  };

  const respondHandover = async (inviteId, decision) => {
    try {
      await api.post(`/fleet/handovers/invites/${inviteId}/respond`, { decision }, { _silent: true });
      toast.success(decision === 'ACCEPT' ? 'Handover accepted. The trucks are now in your temporary operational responsibility.' : 'Handover declined');
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not respond to handover'); }
  };

  const [exportBusy, setExportBusy] = useState(null);
  const [exportAnchor, setExportAnchor] = useState(null);
  // Downloads the Transport Desk report built on the server, as Excel or PDF.
  const exportFleetReport = async (format) => {
    setExportAnchor(null);
    setExportBusy(format);
    try {
      const r = await api.get(`/fleet/my-fleet/report.${format}`, { responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `transport-desk-report-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      toast.success(format === 'xlsx' ? 'Excel report downloaded' : 'PDF report downloaded');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not prepare the fleet report'); }
    finally { setExportBusy(null); }
  };

  const openNextAction = (item) => {
    if (!item) return;
    if (item.action === 'VIEW_FINES') return navigate('/fleet/fines');
    if (item.action === 'VIEW_OVERSTAY_REGISTER') return navigate('/fleet/my-overstay');
    if (item.action === 'VIEW_DRIVER_SCORECARD') return navigate('/fleet/my-fleet/reports?tab=DRIVERS');
    const row = (data?.rows || []).find((r) => r.vehicle?.id === item.vehicleId);
    if (item.action === 'SET_REFUEL_PLAN' && row?.trip) return loadFuelPoints(row);
    if (item.tripId) return navigate(`/fleet/trips/${item.tripId}/updates`);
    if (item.vehicleId) return navigate(`/fleet/vehicles/${item.vehicleId}/360`);
  };

  // Opens the in-page step dialog (no blocking browser prompts).
  const transition = (row, toStatus) => {
    if (!row.trip) return;
    setStep({ kind: toStatus, row, value: toStatus === 'DEPARTED' && row.trip.loadedTonnes != null ? String(row.trip.loadedTonnes) : '' });
  };

  const stepError = (st) => {
    if (!st) return '';
    if (st.kind === 'DEPARTED') {
      if (st.value === '') return 'Enter the actual loaded tonnes.';
      const t = Number(st.value);
      if (!Number.isFinite(t) || t <= 0) return 'Loaded tonnes must be more than 0.';
      if (t > 200) return 'That looks like kilograms. Enter the load in tonnes.';
    }
    if (st.kind === 'CANCELLED' && !st.value.trim()) return 'Give a reason for cancelling.';
    return '';
  };

  const submitStep = async () => {
    if (!step || stepError(step)) { setStep((st) => st && { ...st, touched: true }); return; }
    const { kind, row, value } = step;
    setStepBusy(true);
    try {
      if (kind === 'RESET') {
        await doResetPassword(row);
      } else {
        await api.post(`/fleet/trips/${row.trip.id}/transition`, {
          toStatus: kind,
          reason: kind === 'CANCELLED' ? value.trim() : '',
          loadedTonnes: kind === 'DEPARTED' ? Number(value) : undefined,
        }, { _silent: true });
        toast.success(`${row.trip.number} moved to ${pretty(kind)}`);
        await load();
      }
      setStep(null);
    } catch (e) {
      toast.error(e.response?.data?.message || `Could not move trip to ${pretty(kind)}`);
    } finally {
      setStepBusy(false);
    }
  };

  const rowActions = (row) => {
    const items = [
      { label: 'View safari', icon: RouteIcon, show: !!row.trip, run: () => navigate(`/fleet/trips/${row.trip.id}/updates`) },
      { label: 'Refuel plan', icon: LocalGasStationIcon, show: !!row.trip && can('fleet.fuel.allocate'), run: () => loadFuelPoints(row) },
      { label: 'Truck 360', icon: LocalShippingIcon, show: true, run: () => navigate(`/fleet/vehicles/${row.vehicle.id}/360`) },
      { label: 'Maintenance', icon: BuildIcon, show: true, run: () => navigate(`/workshop/issues?vehicleId=${row.vehicle.id}`) },
      { divider: true },
      { label: 'Safari office fields', icon: EditIcon, show: !!row.trip && can('fleet.trip.update'), run: () => openTripEditor(row) },
      { label: 'Driver details', icon: PersonIcon, show: !!row.driver && can('fleet.driver.operational.manage'), run: () => setDriverEdit({ ...row.driver, licenceExpiry: row.driver.licenceExpiry ? String(row.driver.licenceExpiry).slice(0, 10) : '', passportExpiry: row.driver.passportExpiry ? String(row.driver.passportExpiry).slice(0, 10) : '' }) },
      { label: 'Reset driver password', icon: PasswordIcon, show: !!row.driver && can('fleet.driver.password.reset'), run: () => resetPassword(row) },
      { label: 'Update odometer', icon: SpeedIcon, show: can('fleet.vehicle.odometer.update'), run: () => setOdometerEdit({ vehicleId: row.vehicle.id, tripId: row.trip?.id || '', odometer: row.vehicle.currentOdometer ?? '', note: '' }) },
      { label: 'Truck QR', icon: QrCodeIcon, show: can('fleet.qr.manage'), run: () => showQr(row) },
      { label: 'Truck report', icon: PrintIcon, show: can('fleet.report.view'), run: () => printPdf(`/fleet/vehicles/${row.vehicle.id}/operational-report.pdf`, `${row.vehicle.registrationNumber}-operational-report.pdf`) },
      { label: 'Safari history', icon: HistoryIcon, show: can('fleet.report.view'), run: () => printPdf(`/fleet/vehicles/${row.vehicle.id}/trip-history-report.pdf`, `${row.vehicle.registrationNumber}-trip-history.pdf`) },
      { divider: true },
      { label: 'Cancel safari', icon: CancelIcon, danger: true, show: !!row.trip && can('fleet.trip.cancel') && CANCELLABLE_STATUSES.includes(row.trip.status) && !row.trip.actualDeparture, run: () => transition(row, 'CANCELLED') },
    ].filter((i) => i.divider || i.show);
    // Drop leading, trailing and doubled dividers left after permission filtering.
    return items.filter((i, idx, arr) => !i.divider || (idx > 0 && idx < arr.length - 1 && !arr[idx - 1].divider));
  };

  const iconBtnSx = { width: 30, height: 30, border: '1px solid', borderColor: 'divider', borderRadius: '8px' };

  const truckRow = (row) => {
    const alerts = operationalAlerts(row);
    const trip = row.trip;
    const driverScore = row.driver?.id ? scorecardByDriver.get(row.driver.id) : null;
    const phoneHref = row.driver?.phone ? `tel:${String(row.driver.phone).replace(/\s+/g, '')}` : undefined;
    const ready = readinessMeta(row.readiness);
    const open = expanded === row.vehicle.id;
    const location = row.currentLocation?.label || (row.currentLocation?.gpsLat ? `${row.currentLocation.gpsLat}, ${row.currentLocation.gpsLng}` : null);
    const route = trip && (trip.origin || trip.destination) ? `${trip.origin || '—'} → ${trip.destination || '—'}` : null;
    const primary = trip?.status === 'LOADED' && can('fleet.trip.update') ? { label: 'Start journey', short: 'Start', run: () => transition(row, 'DEPARTED') }
      : trip?.status === 'OFFLOADING' && can('fleet.trip.complete') ? { label: 'Complete safari', short: 'Complete', run: () => transition(row, 'COMPLETED') }
        : null;
    // Readiness issue first (with its reasons in a tooltip), then operational alerts.
    const readinessIssues = [...(row.readiness?.blockers || []), ...(row.readiness?.warnings || [])];
    const flags = [
      ...(row.readiness && row.readiness.status !== 'READY' ? [{ label: ready.label, color: ready.color, tip: readinessIssues.map((i) => i.reason || i.title).filter(Boolean).slice(0, 4).join(' · ') || 'Review readiness' }] : []),
      ...alerts.map((a) => ({ ...a, tip: a.label })),
    ];
    const worst = flags.some((f) => f.color === 'error') ? 'error' : flags.length ? 'warning' : 'success';
    const col = (order) => ({ order: { xs: order, lg: 0 }, gridColumn: { xs: '1 / -1', lg: 'auto' }, minWidth: 0 });
    const strong = { fontSize: 13, fontWeight: 700, lineHeight: 1.3 };
    const soft = { fontSize: 11.5, color: 'text.secondary', lineHeight: 1.35 };

    return <Box key={row.vehicle.id} sx={{ borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}>
      <Box
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setExpanded(open ? null : row.vehicle.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(open ? null : row.vehicle.id); } }}
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr auto', lg: TRUCK_GRID },
          columnGap: 1.5, rowGap: 0.75, alignItems: 'center', pl: 1.75, pr: 1.5, py: 1, cursor: 'pointer',
          // Coloured edge = overall state of the truck, so warnings are visible without taking text space.
          boxShadow: (t) => `inset 3px 0 0 ${t.palette[worst].main}`,
          bgcolor: (t) => (open ? alpha(t.palette.primary.main, 0.035) : 'transparent'),
          transition: 'background-color .15s ease',
          '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.045) },
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
        }}
      >
        {/* Truck + trailer */}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <Avatar variant="rounded" src={row.vehicle.imageUrl || undefined} sx={{ width: 34, height: 34, borderRadius: '9px', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><LocalShippingIcon sx={{ fontSize: 18 }} /></Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ ...strong, fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap' }}>{row.vehicle.registrationNumber}</Typography>
            <Typography sx={{ ...soft, color: row.trailer?.registrationNumber ? 'text.secondary' : 'warning.main', whiteSpace: 'nowrap' }}>
              {row.trailer?.registrationNumber ? `Trailer ${row.trailer.registrationNumber}` : 'No trailer'}
            </Typography>
          </Box>
        </Stack>

        {/* Actions: second cell on phones, last on desktop */}
        <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end" onClick={(e) => e.stopPropagation()} sx={{ order: { xs: 0, lg: 5 } }}>
          {primary && <Tooltip title={primary.label}><Button size="small" variant="contained" color="success" disableElevation startIcon={<DoneAllIcon sx={{ fontSize: 16 }} />} onClick={primary.run} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', height: 30, px: 1.25, display: { xs: 'none', sm: 'inline-flex' } }}>{primary.short}</Button></Tooltip>}
          <Tooltip title={row.driver ? 'Chat driver' : 'No driver assigned'}><span><IconButton size="small" color="primary" disabled={!row.driver} onClick={() => chatDriver(row)} sx={iconBtnSx} aria-label="Chat driver"><ForumIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
          <Tooltip title={phoneHref ? `Call ${row.driver.phone}` : 'Phone not recorded'}><span><IconButton size="small" color="primary" disabled={!phoneHref} component={phoneHref ? 'a' : 'button'} href={phoneHref} sx={iconBtnSx} aria-label="Call driver"><PhoneIcon sx={{ fontSize: 16 }} /></IconButton></span></Tooltip>
          <Tooltip title="More actions"><IconButton size="small" onClick={(e) => setMenu({ anchor: e.currentTarget, row })} sx={iconBtnSx} aria-label="More actions"><MoreVertIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
          <Tooltip title={open ? 'Hide details' : 'Show details'}>
            <IconButton size="small" aria-label={open ? 'Hide details' : 'Show details'} aria-expanded={open} onClick={() => setExpanded(open ? null : row.vehicle.id)} sx={{ width: 30, height: 30, borderRadius: '8px', bgcolor: open ? 'action.selected' : 'transparent' }}>
              <ExpandMoreIcon sx={{ fontSize: 20, transition: 'transform .2s ease', transform: open ? 'rotate(180deg)' : 'none' }} />
            </IconButton>
          </Tooltip>
        </Stack>

        {/* Driver + phone (score as small text, never squeezing the name) */}
        <Stack direction="row" spacing={1} alignItems="center" sx={col(2)}>
          <Avatar src={row.driver?.profilePhotoUrl || undefined} sx={{ width: 26, height: 26 }}><PersonIcon sx={{ fontSize: 15 }} /></Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Tooltip title={row.driver?.displayName || ''} disableHoverListener={!row.driver}>
              <Typography sx={{ ...strong, color: row.driver ? 'text.primary' : 'error.main', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.driver?.displayName || 'No driver assigned'}</Typography>
            </Tooltip>
            <Typography sx={{ ...soft, whiteSpace: 'nowrap' }}>
              {row.driver?.phone || 'No phone'}
              {driverScore?.overallScore != null && <> · <Box component="span" sx={{ fontWeight: 700, color: `${driverScoreMeta(driverScore.overallScore).color}.main` }}>{driverScore.overallScore}/100</Box></>}
            </Typography>
          </Box>
        </Stack>

        {/* Journey: status, route, load, location */}
        <Box sx={col(3)}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            {trip
              ? <Chip size="small" color={tripStatusColor(trip.status)} label={pretty(trip.status)} sx={{ height: 18, fontSize: 10.5, fontWeight: 700, flexShrink: 0 }} />
              : <Chip size="small" color="success" variant="outlined" label="Available" sx={{ height: 18, fontSize: 10.5, fontWeight: 700, flexShrink: 0 }} />}
            <Typography sx={{ ...strong, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {trip ? (route || 'Route not set') : 'Ready for next job'}
              {trip?.loadedTonnes != null && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}> · {n(trip.loadedTonnes, 2)} t</Box>}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={0.4} alignItems="center" sx={{ mt: 0.25, minWidth: 0 }}>
            <LocationOnIcon sx={{ fontSize: 13, color: location ? 'primary.main' : 'text.disabled', flexShrink: 0 }} />
            <Typography sx={{ ...soft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {location ? `${location}${row.currentLocation?.at ? ` · ${timeAgo(row.currentLocation.at)}` : ''}` : 'Location pending'}
            </Typography>
          </Stack>
        </Box>

        {/* Alerts: their own column, so they never hide the truck or driver */}
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center" sx={col(4)}>
          {flags.length ? flags.slice(0, 3).map((f) => (
            <Tooltip key={f.label} title={f.tip}>
              <Chip size="small" color={f.color === 'default' ? 'default' : f.color} variant={f.color === 'error' ? 'filled' : 'outlined'} label={f.label} sx={{ height: 20, fontSize: 10.5, fontWeight: 700, maxWidth: 170 }} />
            </Tooltip>
          )) : <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: 'success.main' }}><CheckIcon sx={{ fontSize: 15 }} /><Typography sx={{ fontSize: 12, fontWeight: 700 }}>All good</Typography></Stack>}
          {flags.length > 3 && <Tooltip title={flags.slice(3).map((f) => f.label).join(' · ')}><Chip size="small" label={`+${flags.length - 3}`} sx={{ height: 20, fontSize: 10.5, fontWeight: 700 }} /></Tooltip>}
        </Stack>
      </Box>

      <Collapse in={open} unmountOnExit>
        <Box sx={{ px: 2, pb: 2, pt: 0.5, bgcolor: (t) => alpha(t.palette.primary.main, 0.02) }}>
          {primary && <Button fullWidth size="small" variant="contained" color="success" disableElevation startIcon={<DoneAllIcon />} onClick={primary.run} sx={{ mb: 1.25, borderRadius: '8px', textTransform: 'none', fontWeight: 700, display: { sm: 'none' } }}>{primary.label}</Button>}
          {readinessIssues.length > 0 && row.readiness?.status !== 'READY' && (
            <Alert severity={row.readiness.eligible ? 'warning' : 'error'} sx={{ mb: 1.25, borderRadius: '10px', py: 0, '& .MuiAlert-message': { fontSize: 12.5 } }}>
              {readinessIssues.slice(0, 4).map((i) => i.reason || i.title).filter(Boolean).join(' · ')}
            </Alert>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
            {trip && <Info label="Safari number" value={trip.number} />}
            <Info label="Driver licence" value={[row.driver?.licenceNumber, row.driver?.licenceClass].filter(Boolean).join(' · ')} />
            <Info label="Odometer" value={`${n(row.vehicle.currentOdometer, 1)} km`} />
            <Info label="Completed safaris" value={n(row.completedTrips)} />
            <Info label="Location updated" value={dateTime(row.currentLocation?.at)} />
            {trip && <>
              <Info label="Client" value={trip.clientName} />
              <Info label="Cargo" value={trip.cargoDescription || trip.cargoCategory} />
              <Info label="Fuel used / allocated" value={`${n(trip.fuel?.usedLitres)} / ${n(trip.fuel?.allocatedLitres)} L`} />
              <Info label="Expected arrival" value={dateTime(trip.expectedArrival)} />
              {trip.loadedTonnes != null && <Info label="Tonnage" value={`${n(trip.loadedTonnes, 2)} t loaded${trip.offloadedTonnes != null ? ` · ${n(trip.offloadedTonnes, 2)} t offloaded · diff ${n(trip.tonnageDifference, 2)} t` : ''}`} />}
              {!!trip.fuel?.points?.length && <Info label="Refuel plan" value={`${trip.fuel.points.length} stop(s) · first ${trip.fuel.points[0].locationName}`} />}
            </>}
          </Box>
          {trip && <><Divider sx={{ my: 1.25 }} /><Typography sx={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>Milestones</Typography><Milestones trip={trip} /></>}
        </Box>
      </Collapse>
    </Box>;
  };

  if (loading && !data) return <Box><Typography variant="h5" fontWeight={950} letterSpacing="-0.02em">My Transport Desk</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>Loading your trucks, drivers and safaris…</Typography><LinearProgress sx={{ mt: 2, borderRadius: 5 }} /></Box>;
  if (error && !data) return <Box><Typography variant="h5" fontWeight={950} sx={{ mb: 2 }}>My Transport Desk</Typography><Alert severity="error" sx={{ borderRadius: 3 }} action={<Button onClick={() => load()}>Retry</Button>}>{error}</Alert></Box>;

  return <Box sx={pageSx}>
    <SlimHeader
      icon={LocalShippingIcon}
      title="My Transport Desk"
      lede="Your trucks, your drivers and their safaris"
      refreshing={refreshing}
      onRefresh={() => load()}
      refreshLabel="Refresh transport desk"
      actions={<>
        <Button size="small" variant="outlined" startIcon={<AssessmentIcon/>} onClick={()=>navigate('/fleet/my-fleet/reports')} sx={hdrBtn}>Fleet Intelligence</Button>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon/>} endIcon={<ExpandMoreIcon/>} onClick={(e)=>setExportAnchor(e.currentTarget)} disabled={!!exportBusy} aria-haspopup="menu" sx={hdrBtn}>{exportBusy?`Preparing ${exportBusy==='xlsx'?'Excel':'PDF'}…`:'Export'}</Button>
        <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={()=>setExportAnchor(null)} anchorOrigin={{vertical:'bottom',horizontal:'right'}} transformOrigin={{vertical:'top',horizontal:'right'}} PaperProps={{sx:{borderRadius:'12px',minWidth:220,mt:.5}}}>
          <MenuItem onClick={()=>exportFleetReport('xlsx')}><ListItemIcon><TableChartIcon fontSize="small" sx={{color:'#107C41'}}/></ListItemIcon><ListItemText primary="Excel (.xlsx)" secondary="Sheets you can filter and sort" primaryTypographyProps={{fontSize:13.5,fontWeight:700}} secondaryTypographyProps={{fontSize:12}}/></MenuItem>
          <MenuItem onClick={()=>exportFleetReport('pdf')}><ListItemIcon><PictureAsPdfIcon fontSize="small" sx={{color:'#B42318'}}/></ListItemIcon><ListItemText primary="PDF" secondary="Branded report ready to print" primaryTypographyProps={{fontSize:13.5,fontWeight:700}} secondaryTypographyProps={{fontSize:12}}/></MenuItem>
        </Menu>
        <Button size="small" variant="outlined" onClick={()=>navigate('/fleet/reports')} sx={hdrBtn}>Standard Reports</Button>
        <Button size="small" variant="contained" disableElevation startIcon={<SwapHorizIcon/>} onClick={openHandover} disabled={handoverBusy} sx={hdrBtn}>Handover{pendingHandovers.length?` (${pendingHandovers.length})`:''}</Button>
      </>}
    />

    {pendingHandovers.length>0&&<Card sx={{...softCard,mb:2,borderColor:(t)=>alpha(t.palette.warning.main,.45)}}><CardContent sx={{p:2,'&:last-child':{pb:2}}}><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1.5}><Box><Typography fontWeight={950}>Handover requests awaiting you</Typography><Typography variant="body2" color="text.secondary">Accepting gives you temporary operational control only. Permanent truck ownership does not change.</Typography></Box><Chip color="warning" label={`${pendingHandovers.length} pending`}/></Stack><Stack spacing={1} sx={{mt:1.5}}>{pendingHandovers.map((invite)=><Box key={invite.id} sx={{p:1.4,borderRadius:2.5,border:'1px solid',borderColor:'divider'}}><Stack direction={{xs:'column',sm:'row'}} justifyContent="space-between" spacing={1.2} alignItems={{sm:'center'}}><Box><Typography fontWeight={850}>{invite.handover?.sourceCoordinator?.name||'Transport Coordinator'} · {(invite.vehicles||[]).length} truck(s)</Typography><Typography variant="caption" color="text.secondary">{new Date(invite.handover.startDate).toLocaleDateString()} – {new Date(invite.handover.endDate).toLocaleDateString()} · {pretty(invite.handover.reasonType)}</Typography><Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap sx={{mt:.7}}>{(invite.vehicles||[]).map((item)=><Chip key={item.id} size="small" variant="outlined" label={item.vehicle?.registrationNumber||'Truck'}/>)}</Stack></Box><Stack direction="row" spacing={1}><Button size="small" color="error" startIcon={<CloseIcon/>} onClick={()=>respondHandover(invite.id,'DECLINE')}>Decline</Button><Button size="small" variant="contained" startIcon={<CheckIcon/>} onClick={()=>respondHandover(invite.id,'ACCEPT')}>Accept</Button></Stack></Stack></Box>)}</Stack></CardContent></Card>}

    {can('fleet.trip.complete') && <Box sx={{mb:1.5}}><PostTripChecklistQueue onChanged={() => load()} /></Box>}

    <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr 1fr',md:'repeat(4,minmax(0,1fr))'},gap:1.25,mb:1.5}}>
      <MiniStat icon={LocalShippingIcon} label="My trucks" hint={`${n(summary.readyTrucks)} ready`} value={n(summary.trucks)} onClick={()=>focusTrucks('ALL')} selected={tab==='trucks'&&stageFilter==='ALL'} />
      <MiniStat icon={PersonIcon} tone={insights?.summary?.driversNeedAttention?'warning':'info'} label="My drivers" hint={insights?.summary?.avgDriverScore!=null?`Avg ${insights.summary.avgDriverScore}/100 · ${n(insights.summary.driversNeedAttention)} to review`:'Assigned to my trucks'} value={n(summary.drivers)} onClick={()=>navigate('/fleet/my-fleet/reports?tab=DRIVERS')} />
      <MiniStat icon={RouteIcon} label="On safari" hint={`${n(summary.completedTrips)} completed in total`} value={n(summary.activeTrips)} onClick={()=>focusTrucks('ON_ROAD')} selected={tab==='trucks'&&stageFilter==='ON_ROAD'} />
      <MiniStat icon={FactCheckIcon} tone={summary.attentionTrucks?'warning':'success'} label="Need attention" hint={summary.attentionTrucks?'Review highlighted trucks':'Everything looks normal'} value={n(summary.attentionTrucks)} onClick={()=>focusTrucks('ATTENTION')} selected={tab==='trucks'&&stageFilter==='ATTENTION'} />
    </Box>

    <Tabs value={tab} onChange={(_e,v)=>setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{mb:1.5,minHeight:40,borderBottom:1,borderColor:'divider','& .MuiTab-root':{minHeight:40,textTransform:'none',fontWeight:700,fontSize:14,px:1.5}}}>
      <Tab value="trucks" label={`Trucks & drivers (${(data?.rows||[]).length})`} />
      <Tab value="performance" label="Performance" />
      <Tab value="actions" label={`Next actions${insights?.nextActions?.length?` (${insights.nextActions.length})`:''}`} />
    </Tabs>

    {tab==='trucks'&&<Card id="my-trucks" sx={{...softCard,borderRadius:'14px',overflow:'hidden',scrollMarginTop:88}}>
      <Box sx={{px:1.5,py:1.25,borderBottom:'1px solid',borderColor:'divider'}}>
        <Stack direction={{xs:'column',lg:'row'}} spacing={1.25} alignItems={{lg:'center'}}>
          <TextField size="small" placeholder="Find truck, trailer, driver, safari, route or location…" value={search} onChange={(e)=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>,sx:{borderRadius:'10px'}}} sx={{flex:1,minWidth:{lg:260}}} />
          <Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap>
            {STAGES.map(([key,label])=><Chip key={key} clickable size="small" label={`${label} · ${stageCounts[key]??0}`} color={stageFilter===key?'primary':'default'} variant={stageFilter===key?'filled':'outlined'} onClick={()=>setStageFilter(key)} sx={{fontWeight:700}} />)}
          </Stack>
        </Stack>
      </Box>
      <Box sx={{display:{xs:'none',lg:'grid'},gridTemplateColumns:TRUCK_GRID,columnGap:1.5,pl:1.75,pr:1.5,py:.75,bgcolor:(t)=>alpha(t.palette.text.primary,.03),borderBottom:'1px solid',borderColor:'divider','& > span':{fontSize:11,fontWeight:700,letterSpacing:'.06em',textTransform:'uppercase',color:'text.secondary'}}}>
        <span>Truck</span><span>Driver</span><span>Journey</span><span>Alerts</span><span style={{textAlign:'right'}}>Actions</span>
      </Box>
      {pagedRows.length ? pagedRows.map(truckRow) : <Box sx={{p:3}}><EmptyState title="No trucks found" subtitle={search?'Nothing in your responsibility matches this search.':stageFilter!=='ALL'?'No truck is in this stage right now.':'Transport/Operations management has not assigned an operational truck to you yet.'}/></Box>}
      {visibleRows.length>0&&<Stack direction="row" justifyContent="space-between" alignItems="center" sx={{px:2,py:1,borderTop:'1px solid',borderColor:'divider'}}>
        <Typography sx={{fontSize:12.5,color:'text.secondary'}}>{(Math.min(page,pageCount)-1)*PAGE_SIZE+1}–{Math.min(Math.min(page,pageCount)*PAGE_SIZE,visibleRows.length)} of {visibleRows.length} trucks</Typography>
        {pageCount>1&&<Pagination size="small" shape="rounded" color="primary" count={pageCount} page={Math.min(page,pageCount)} onChange={(_e,p)=>{setPage(p);setExpanded(null);document.getElementById('my-trucks')?.scrollIntoView({behavior:'smooth',block:'start'});}} />}
      </Stack>}
    </Card>}

    {tab==='performance'&&(insights?<>
      <Card sx={{...softCard,mb:2}}><CardContent sx={{p:1.5,'&:last-child':{pb:1.5}}}><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" alignItems={{md:'center'}} spacing={1}><Box><Typography fontWeight={950}>Fleet performance snapshot</Typography><Typography variant="body2" color="text.secondary">Everything below is calculated only from trucks currently under your operational responsibility.</Typography></Box><Stack direction="row" spacing={.6}>{[7,30,90].map((d)=><Chip key={d} clickable label={`${d} days`} color={insightDays===d?'primary':'default'} variant={insightDays===d?'filled':'outlined'} onClick={()=>setInsightDays(d)} sx={{fontWeight:800}}/>)}</Stack></Stack></CardContent></Card>

      <Grid container spacing={1.4} sx={{mb:2}}>
        <Grid item xs={6} md={2.4}><KPI icon={<SpeedIcon/>} color="info" label="Mileage" value={`${n(insights.summary?.mileageKm,1)} km`} sub={`${insightDays}-day recorded movement`} onClick={()=>navigate('/fleet/my-fleet/reports?tab=MILEAGE')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<LocalGasStationIcon/>} color="success" label="Fuel" value={`${n(insights.summary?.fuelLitres,0)} L`} sub={money(insights.summary?.fuelCost, insights.currency)} onClick={()=>navigate('/fleet/my-fleet/reports?tab=ROUTES')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<PaidIcon/>} color="secondary" label="Operating Cost" value={money(insights.summary?.totalOperatingCost, insights.currency)} sub={insights.summary?.costPerKm!=null?`${money(insights.summary.costPerKm, insights.currency)} / km`:'Cost / km pending'} onClick={()=>navigate('/fleet/my-fleet/reports?tab=EXPENSES')} /></Grid>
        <Grid item xs={6} md={2.4}><KPI icon={<GavelIcon/>} color={insights.summary?.unpaidFines?'warning':'success'} label="Fines" value={n(insights.summary?.fines)} sub={`${n(insights.summary?.unpaidFines)} open · ${money(insights.summary?.fineAmount, insights.currency)}`} onClick={()=>navigate('/fleet/fines')} /></Grid>
        <Grid item xs={12} md={2.4}><KPI icon={<HourglassTopIcon/>} color={insights.summary?.overstay?'error':insights.summary?.overstayWarning?'warning':'success'} label="Overstay" value={n(insights.summary?.overstay)} sub={`${n(insights.summary?.overstayWarning)} approaching`} onClick={()=>navigate('/fleet/my-overstay')} /></Grid>
      </Grid>

      <Grid container spacing={1.6} sx={{mb:2}}>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>My fleet status</Typography><Typography variant="caption" color="text.secondary">Where your trucks are right now.</Typography><Box sx={{height:255,position:'relative'}}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={insights.charts?.fleetStatus||[]} dataKey="value" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={4}>{(insights.charts?.fleetStatus||[]).map((_,i)=><Cell key={i} fill={[theme.palette.primary.main,theme.palette.info.main,theme.palette.warning.main,theme.palette.success.main,theme.palette.error.main,theme.palette.secondary.main][i%6]}/>)}</Pie><ChartTooltip/></PieChart></ResponsiveContainer><Box sx={{position:'absolute',inset:0,display:'grid',placeItems:'center',pointerEvents:'none'}}><Box textAlign="center"><Typography variant="h5" fontWeight={950}>{n(insights.summary?.trucks)}</Typography><Typography variant="caption" color="text.secondary">trucks</Typography></Box></Box></Box></CardContent></Card></Grid>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>Mileage trend</Typography><Typography variant="caption" color="text.secondary">Recorded odometer movement across your fleet.</Typography><ResponsiveContainer width="100%" height={245}><LineChart data={insights.charts?.mileageTrend||[]} margin={{top:18,right:10,left:-12,bottom:0}}><CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider}/><XAxis dataKey="date" tick={{fontSize:10}}/><YAxis tick={{fontSize:10}}/><ChartTooltip/><Line type="monotone" dataKey="km" name="Kilometres" stroke={theme.palette.primary.main} strokeWidth={3} dot={false}/></LineChart></ResponsiveContainer></CardContent></Card></Grid>
        <Grid item xs={12} lg={4}><Card sx={{...softCard,height:330}}><CardContent sx={{height:'100%'}}><Typography fontWeight={950}>Operating cost mix</Typography><Typography variant="caption" color="text.secondary">Fuel, trip expenses and fines for your trucks only.</Typography><ResponsiveContainer width="100%" height={245}><BarChart data={(insights.charts?.expenseBreakdown||[]).slice(0,7)} layout="vertical" margin={{top:12,right:14,left:28,bottom:0}}><CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={theme.palette.divider}/><XAxis type="number" hide/><YAxis type="category" dataKey="name" width={86} tick={{fontSize:10}}/><ChartTooltip formatter={(v)=>money(v,insights.currency)}/><Bar dataKey="value" name="Cost" fill={theme.palette.secondary.main} radius={[0,8,8,0]}/></BarChart></ResponsiveContainer></CardContent></Card></Grid>
      </Grid>

      {!!insights.driverScorecards?.length&&<DriverPerformance insights={insights} onOpen={()=>navigate('/fleet/my-fleet/reports?tab=DRIVERS')} />}
    </>:<Alert severity="info" sx={{borderRadius:'12px'}}>Performance data is not available right now.</Alert>)}

    {tab==='actions'&&(insights?.nextActions?.length?<Card sx={{...softCard,mb:2,borderColor:(t)=>alpha(t.palette.warning.main,.35)}}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1}><Box><Stack direction="row" spacing={1} alignItems="center"><WarningAmberIcon color="warning"/><Typography variant="h6" fontWeight={950}>Needs your attention</Typography></Stack><Typography variant="body2" color="text.secondary">FleetOps has translated your fleet data into the next operational actions.</Typography></Box><Button size="small" startIcon={<AssessmentIcon/>} onClick={()=>navigate('/fleet/my-fleet/reports')}>Open Fleet Intelligence</Button></Stack><Grid container spacing={1.1} sx={{mt:.8}}>{insights.nextActions.slice(0,8).map((a,i)=><Grid item xs={12} md={6} key={`${a.type}-${a.vehicleId||i}-${i}`}><Box sx={{p:1.35,border:'1px solid',borderColor:'divider',borderRadius:2.5,bgcolor:(t)=>alpha(a.priority==='CRITICAL'?t.palette.error.main:a.priority==='HIGH'?t.palette.warning.main:t.palette.info.main,.045)}}><Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start"><Box minWidth={0}><Stack direction="row" spacing={.65} alignItems="center" flexWrap="wrap" useFlexGap><Typography fontWeight={900}>{a.truck}{a.trailer&&a.trailer!=='—'?` · ${a.trailer}`:''}</Typography><Chip size="small" color={a.priority==='CRITICAL'?'error':a.priority==='HIGH'?'warning':'info'} label={a.priority}/></Stack><Typography variant="body2" fontWeight={800} sx={{mt:.35}}>{a.title}</Typography><Typography variant="caption" color="text.secondary">{a.detail}</Typography></Box><Button size="small" variant="outlined" onClick={()=>openNextAction(a)} sx={{flexShrink:0}}>Open</Button></Stack></Box></Grid>)}</Grid></CardContent></Card>:<Alert severity="success" sx={{borderRadius:'12px'}}>Nothing needs your attention right now.</Alert>)}

    <Menu anchorEl={menu?.anchor} open={!!menu} onClose={()=>setMenu(null)} anchorOrigin={{vertical:'bottom',horizontal:'right'}} transformOrigin={{vertical:'top',horizontal:'right'}} PaperProps={{sx:{borderRadius:'12px',minWidth:230}}}>
      {menu&&rowActions(menu.row).map((a,i)=>{
        if (a.divider) return <Divider key={`divider-${i}`} />;
        const Icon = a.icon;
        return <MenuItem key={a.label} onClick={()=>{setMenu(null);a.run();}} sx={{color:a.danger?'error.main':undefined}}><ListItemIcon sx={{color:'inherit',minWidth:32}}><Icon fontSize="small"/></ListItemIcon><ListItemText primaryTypographyProps={{fontSize:13.5,fontWeight:600}}>{a.label}</ListItemText></MenuItem>;
      })}
    </Menu>

    <Dialog open={!!tripEdit} onClose={() => setTripEdit(null)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Office trip controls — {tripEdit?.number}</DialogTitle><DialogContent dividers>{tripEdit && <Grid container spacing={2}>
      <Grid item xs={12} sm={6}><TextField select fullWidth label="Client" value={tripEdit.clientId} onChange={(e) => setTripEdit((f) => ({ ...f, clientId: e.target.value }))}><MenuItem value="">No client</MenuItem>{clients.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}</TextField></Grid>
      <Grid item xs={12} sm={6}><TextField select fullWidth label="Route" value={tripEdit.routeId} onChange={(e) => { const id = e.target.value; const r = routes.find((x) => x.id === id); const plannedFuel = (r?.refuelPoints || []).reduce((sum, point) => sum + Number(point.expectedLitres || 0), 0); const distance = r?.distanceKm == null ? '' : Number(r.distanceKm); const mileage = r?.mileageRate && distance ? Number(r.mileageRate) * distance : ''; setTripEdit((f) => ({ ...f, routeId: id, standardDistanceKm: distance || f.standardDistanceKm, fuelAllocationLitres: plannedFuel || f.fuelAllocationLitres, mileageAllowance: mileage || f.mileageAllowance })); }}><MenuItem value="">Custom route</MenuItem>{routes.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}{r.distanceKm ? ` · ${Number(r.distanceKm).toLocaleString()} km` : ''}</MenuItem>)}</TextField></Grid>
      <Grid item xs={12} sm={6}><TextField fullWidth label="Cargo / load" value={tripEdit.cargoDescription} onChange={(e) => setTripEdit((f) => ({ ...f, cargoDescription: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Cargo type" value={tripEdit.cargoCategory} onChange={(e) => setTripEdit((f) => ({ ...f, cargoCategory: e.target.value }))} /></Grid>
      <Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Trip distance km" value={tripEdit.standardDistanceKm} onChange={(e) => setTripEdit((f) => ({ ...f, standardDistanceKm: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Fuel allocated L" value={tripEdit.fuelAllocationLitres} onChange={(e) => setTripEdit((f) => ({ ...f, fuelAllocationLitres: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Mileage money allocated" value={tripEdit.mileageAllowance} onChange={(e) => setTripEdit((f) => ({ ...f, mileageAllowance: e.target.value }))} /></Grid><Grid item xs={6} sm={3}><TextField type="number" fullWidth label="Return mileage money" value={tripEdit.returnMileageAllowance} onChange={(e) => setTripEdit((f) => ({ ...f, returnMileageAllowance: e.target.value }))} /></Grid>
      {[['Expected dispatch','expectedDeparture'],['Expected loading','expectedLoadingAt'],['Expected border arrival','expectedBorderArrival'],['Expected border exit','expectedBorderExit'],['Expected offloading','expectedOffloadingAt'],['Expected final arrival','expectedArrival']].map(([label,key]) => <Grid item xs={12} sm={6} key={key}><TextField type="datetime-local" fullWidth label={label} InputLabelProps={{ shrink: true }} value={tripEdit[key]} onChange={(e) => setTripEdit((f) => ({ ...f, [key]: e.target.value }))} /></Grid>)}
    </Grid>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setTripEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveTrip} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save office fields'}</Button></DialogActions></Dialog>

    <Dialog open={!!driverEdit} onClose={() => setDriverEdit(null)} maxWidth="sm" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Driver operational details</DialogTitle><DialogContent dividers>{driverEdit && <Grid container spacing={2}><Grid item xs={12}><Alert severity="info" sx={{ borderRadius: 2.5 }}>The Fleet display name/contact can be corrected here without overwriting the HR legal employee master record.</Alert></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Fleet display name" value={driverEdit.displayName || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, operationalName: e.target.value, displayName: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={driverEdit.phone || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, operationalPhone: e.target.value, phone: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Licence number" value={driverEdit.licenceNumber || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Licence class" value={driverEdit.licenceClass || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" fullWidth label="Licence expiry" InputLabelProps={{ shrink: true }} value={driverEdit.licenceExpiry || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, licenceExpiry: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Passport number" value={driverEdit.passportNumber || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, passportNumber: e.target.value }))} /></Grid><Grid item xs={12} sm={6}><TextField type="date" fullWidth label="Passport expiry" InputLabelProps={{ shrink: true }} value={driverEdit.passportExpiry || ''} onChange={(e) => setDriverEdit((f) => ({ ...f, passportExpiry: e.target.value }))} /></Grid></Grid>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDriverEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveDriver} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save driver details'}</Button></DialogActions></Dialog>

    <Dialog open={!!odometerEdit} onClose={() => setOdometerEdit(null)} maxWidth="xs" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Update dashboard mileage</DialogTitle><DialogContent dividers>{odometerEdit && <Stack spacing={2}><TextField type="number" fullWidth label="Odometer / dashboard km" value={odometerEdit.odometer} onChange={(e) => setOdometerEdit((f) => ({ ...f, odometer: e.target.value }))} /><TextField multiline minRows={2} fullWidth label="Note" value={odometerEdit.note} onChange={(e) => setOdometerEdit((f) => ({ ...f, note: e.target.value }))} /><Alert severity="info" sx={{ borderRadius: 2.5 }}>Mileage cannot go backwards. Every change is kept in the Fleet audit/odometer history.</Alert></Stack>}</DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setOdometerEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || odometerEdit?.odometer === ''} onClick={saveOdometer} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>Save mileage</Button></DialogActions></Dialog>

    <Dialog open={!!fuelEdit} onClose={() => setFuelEdit(null)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{ fontWeight: 900 }}>Fuel points — {fuelEdit?.number}</DialogTitle><DialogContent dividers><Stack spacing={1.5}>{fuelEdit?.points?.map((p, i) => <Grid container spacing={1} key={i} alignItems="center"><Grid item xs={12} md={3}><TextField size="small" fullWidth label={`Point ${i + 1} location`} value={p.locationName} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, locationName:e.target.value } : x) }))} /></Grid><Grid item xs={6} md={2}><TextField size="small" fullWidth label="Station" value={p.stationName} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, stationName:e.target.value } : x) }))} /></Grid><Grid item xs={6} md={2}><TextField size="small" type="number" fullWidth label="Litres" value={p.expectedLitres} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, expectedLitres:e.target.value } : x) }))} /></Grid><Grid item xs={10} md={4}><TextField size="small" fullWidth label="Notes" value={p.notes} onChange={(e) => setFuelEdit((f) => ({ ...f, points: f.points.map((x,j) => j===i ? { ...x, notes:e.target.value } : x) }))} /></Grid><Grid item xs={2} md={1}><IconButton color="error" onClick={() => setFuelEdit((f) => ({ ...f, points:f.points.filter((_,j)=>j!==i) }))}><DeleteOutlineIcon /></IconButton></Grid></Grid>)}<Button startIcon={<AddIcon />} onClick={() => setFuelEdit((f) => ({ ...f, points:[...f.points,{ locationName:'',region:'',country:'',stationName:'',expectedLitres:'',notes:'' }] }))} sx={{ borderRadius: 2, textTransform: 'none', alignSelf: 'flex-start' }}>Add fuel point</Button><Alert severity="info" sx={{ borderRadius: 2.5 }}>These ordered refuelling points are shown directly to the driver in My Truck / Driver Workspace. Fuel requests and transactions can also be linked to the plan.</Alert></Stack></DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setFuelEdit(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveFuelPoints} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>Save fuel plan</Button></DialogActions></Dialog>

    <Dialog open={handoverOpen} onClose={()=>!handoverBusy&&setHandoverOpen(false)} maxWidth="md" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{fontWeight:950}}>Create temporary truck handover</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{borderRadius:2.5}}>This does <b>not</b> permanently reassign your truck. The receiving TC gets temporary operational cover only after accepting the request. You cannot see their capacity.</Alert><Grid container spacing={2}><Grid item xs={12} sm={6}><TextField select fullWidth label="Receiving Transport Coordinator" value={handoverForm.recipientCoordinatorId} onChange={(e)=>setHandoverForm((f)=>({...f,recipientCoordinatorId:e.target.value}))}><MenuItem value="">Select TC</MenuItem>{handoverRecipients.map((tc)=><MenuItem key={tc.id} value={tc.id}>{tc.name}{tc.employeeNo?` · ${tc.employeeNo}`:''}</MenuItem>)}</TextField></Grid><Grid item xs={6} sm={3}><TextField type="date" fullWidth label="From" InputLabelProps={{shrink:true}} value={handoverForm.startDate} onChange={(e)=>setHandoverForm((f)=>({...f,startDate:e.target.value}))}/></Grid><Grid item xs={6} sm={3}><TextField type="date" fullWidth label="Until" InputLabelProps={{shrink:true}} value={handoverForm.endDate} onChange={(e)=>setHandoverForm((f)=>({...f,endDate:e.target.value}))}/></Grid><Grid item xs={12} sm={4}><TextField select fullWidth label="Reason" value={handoverForm.reasonType} onChange={(e)=>setHandoverForm((f)=>({...f,reasonType:e.target.value}))}><MenuItem value="LEAVE">Leave</MenuItem><MenuItem value="OFF_DUTY">Off duty</MenuItem><MenuItem value="TRAINING">Training</MenuItem><MenuItem value="EMERGENCY">Emergency</MenuItem><MenuItem value="OTHER">Other</MenuItem></TextField></Grid><Grid item xs={12} sm={8}><TextField fullWidth label="Handover note" value={handoverForm.reason} onChange={(e)=>setHandoverForm((f)=>({...f,reason:e.target.value}))}/></Grid></Grid><Box><Typography fontWeight={900} mb={1}>Select my trucks</Typography>{handoverVehicles.length?<Grid container spacing={1}>{handoverVehicles.map((v)=>{const selected=handoverForm.vehicleIds.includes(v.id);return <Grid item xs={12} sm={6} md={4} key={v.id}><Button fullWidth variant={selected?'contained':'outlined'} color={selected?'primary':'inherit'} startIcon={<LocalShippingIcon/>} onClick={()=>setHandoverForm((f)=>({...f,vehicleIds:selected?f.vehicleIds.filter((id)=>id!==v.id):[...f.vehicleIds,v.id]}))} sx={{justifyContent:'flex-start',borderRadius:2.5,textTransform:'none'}}>{v.registrationNumber}</Button></Grid>})}</Grid>:<Alert severity="warning">No permanently assigned truck is currently available for handover.</Alert>}</Box>{activeHandovers.length>0&&<Typography variant="caption" color="text.secondary">You currently have {activeHandovers.length} active/pending handover record(s). Trucks already in an overlapping handover are automatically excluded.</Typography>}</Stack></DialogContent><DialogActions sx={{px:3,pb:2}}><Button onClick={()=>setHandoverOpen(false)} disabled={handoverBusy}>Cancel</Button><Button variant="contained" disableElevation startIcon={<SwapHorizIcon/>} onClick={createHandover} disabled={handoverBusy||!handoverForm.recipientCoordinatorId||!handoverForm.vehicleIds.length}>{handoverBusy?'Sending…':'Send handover request'}</Button></DialogActions></Dialog>

    <Dialog open={!!driverCredentials} onClose={()=>setDriverCredentials(null)} maxWidth="xs" fullWidth PaperProps={roundedPaper}><DialogTitle sx={{fontWeight:950}}>Temporary driver login</DialogTitle><DialogContent dividers><Alert severity="warning" sx={{mb:2,borderRadius:2.5}}>Show these credentials securely to {driverCredentials?.driverName || 'the driver'}. The driver must change the password after signing in.</Alert><Typography variant="caption" color="text.secondary">Username</Typography><Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}><Typography variant="h6" fontWeight={900} sx={{wordBreak:'break-all'}}>{driverCredentials?.username||'—'}</Typography><IconButton onClick={()=>navigator.clipboard?.writeText(driverCredentials?.username||'')}><ContentCopyIcon/></IconButton></Stack><Divider sx={{my:1.5}}/><Typography variant="caption" color="text.secondary">Temporary password</Typography><Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}><Typography variant="h6" fontWeight={900} sx={{wordBreak:'break-all'}}>{driverCredentials?.temporaryPassword||'—'}</Typography><IconButton onClick={()=>navigator.clipboard?.writeText(driverCredentials?.temporaryPassword||'')}><ContentCopyIcon/></IconButton></Stack></DialogContent><DialogActions><Button variant="contained" onClick={()=>setDriverCredentials(null)}>Done</Button></DialogActions></Dialog>

    <StepDialog step={step} busy={stepBusy} error={stepError(step)} onChange={(value)=>setStep((st)=>({...st,value}))} onClose={()=>!stepBusy&&setStep(null)} onSubmit={submitStep} />

    <FleetQrLabelDialog open={!!qr} qr={qr} onClose={() => setQr(null)} />
  </Box>;
}