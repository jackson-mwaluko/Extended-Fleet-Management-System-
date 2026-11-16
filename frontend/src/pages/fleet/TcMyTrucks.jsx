/*
 * My Trucks (Transport Coordinator): every truck under my responsibility.
 *
 * A banner, five figures, then how the fleet is split, the last week's
 * safaris, quick insights and where the trucks were last seen; then the
 * trucks themselves as cards (or a list), each with its driver, where it is,
 * what it needs and the buttons a TC uses most.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Avatar, Box, Button, ButtonBase, Divider, IconButton, InputAdornment, ListItemIcon, ListItemText, Menu, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CheckIcon from '@mui/icons-material/CheckRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import ViewListIcon from '@mui/icons-material/ViewListRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import DriverLoginsDialog from '../../components/fleet/DriverLoginsDialog.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { EmptyState } from '../../components/common/ui.jsx';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';
import { pageSx } from './_ui.jsx';
import { pretty } from './_shared.js';
import { useBrand } from '../../theme/brand.js';

const WORKSHOP_STATUSES = ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT'];
const ON_ROAD = ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'];

/** Why a truck needs a look, in words; null when it is fine. Exported for the tests. */
export function attentionReason(row) {
  if (!row.driver) return 'No driver assigned';
  if (!row.trailer) return 'No trailer hooked';
  if (row.readiness && !row.readiness.eligible) {
    const first = [...(row.readiness.blockers || []), ...(row.readiness.warnings || [])][0];
    return first?.reason || first?.title || `Readiness: ${pretty(row.readiness.status || 'blocked').toLowerCase()}`;
  }
  if (row.trip?.expectedArrival && new Date(row.trip.expectedArrival) < new Date() && !['COMPLETED', 'CANCELLED'].includes(row.trip.status)) return 'Safari is overdue';
  if (row.currentLocation?.at && Date.now() - new Date(row.currentLocation.at).getTime() > 8 * 3600000) return 'Location not updated for 8+ hours';
  return null;
}

/** One state per truck, so the figures add up. Exported for the tests. */
export function truckState(row) {
  if (WORKSHOP_STATUSES.includes(row.vehicle?.status)) return 'WORKSHOP';
  if (row.trip && ON_ROAD.includes(row.trip.status)) return 'SAFARI';
  if (attentionReason(row)) return 'ATTENTION';
  return 'READY';
}
const STATE = {
  READY: { label: 'Ready', color: '#16a34a', icon: CheckCircleIcon },
  ATTENTION: { label: 'Need Attention', color: '#d97706', icon: WarningIcon },
  WORKSHOP: { label: 'In Workshop', color: '#2563eb', icon: BuildIcon },
  SAFARI: { label: 'On Safari', color: '#7c3aed', icon: RouteIcon },
};

const timeAgo = (v) => {
  if (!v) return '';
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
};

function StatePill({ state }) {
  const s = STATE[state];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.45, borderRadius: 99, fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color: s.color, bgcolor: alpha(s.color, 0.11) }}>
      <s.icon sx={{ fontSize: 16 }} />{s.label}
    </Box>
  );
}

function Panel({ title, children, sx }) {
  return (
    <Box sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(49,46,129,.6)', height: '100%', boxSizing: 'border-box', ...sx }}>
      {title && <Typography sx={{ fontSize: 16, fontWeight: 850, mb: 1.25 }}>{title}</Typography>}
      {children}
    </Box>
  );
}

function Select({ label, value, onChange, options, all }) {
  return (
    <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} InputLabelProps={{ shrink: true }}
      SelectProps={{ displayEmpty: true, renderValue: (v) => (v ? (options.find((o) => o[0] === v)?.[1] || v) : all) }}
      sx={{ minWidth: 170, flex: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }}>
      <MenuItem value="">{all}</MenuItem>
      {options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
}

export default function TcMyTrucks() {
  const B = useBrand();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activity, setActivity] = useState([]);
  const [dueSoon, setDueSoon] = useState(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState(() => { const v = String(searchParams.get('view') || '').toUpperCase(); return ({ ATTENTION: 'ATTENTION', HANDOVER: 'HANDOVER', ACTIVE: 'SAFARI' })[v] || 'ALL'; });
  const [fStatus, setFStatus] = useState('');
  const [fDriver, setFDriver] = useState('');
  const [fRoute, setFRoute] = useState('');
  const [view, setView] = useState('grid');
  const [menu, setMenu] = useState(null);
  const [loginsOpen, setLoginsOpen] = useState(false);
  const [loginFor, setLoginFor] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await api.get('/fleet/my-fleet'); setData(r.data?.data || null); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load your trucks'); }
    finally { setLoading(false); }
    api.get('/fleet/my-fleet/insights?days=7', { _silent: true }).then((r) => setActivity(r.data?.data?.charts?.tripActivity || [])).catch(() => setActivity([]));
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (data?.rows || []).map((r) => ({ ...r, state: truckState(r), reason: attentionReason(r) })), [data]);
  useEffect(() => {
    const mine = new Set(rows.map((r) => r.vehicle?.id));
    if (!mine.size) return;
    api.get('/workshop/maintenance/plans', { _silent: true })
      .then((r) => setDueSoon((r.data?.data || []).filter((pl) => mine.has(pl.vehicleId) && (['DUE', 'OVERDUE'].includes(pl.due?.status) || (pl.due?.dueInDays != null && pl.due.dueInDays <= 7))).length))
      .catch(() => setDueSoon(null));
  }, [rows]);

  const isHandover = (r) => r.responsibility?.type === 'HANDOVER_IN';
  const count = (st) => rows.filter((r) => r.state === st).length;
  const handoverCount = rows.filter(isHandover).length;
  const routeOf = (r) => (r.trip && (r.trip.origin || r.trip.destination) ? `${r.trip.origin || '—'} → ${r.trip.destination || '—'}` : null);
  const routeOptions = [...new Set(rows.map(routeOf).filter(Boolean))].map((x) => [x, x]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab === 'HANDOVER' ? !isHandover(r) : tab !== 'ALL' && r.state !== tab) return false;
      if (fStatus && r.state !== fStatus) return false;
      if (fDriver === 'WITH' && !r.driver) return false;
      if (fDriver === 'WITHOUT' && r.driver) return false;
      if (fDriver === 'NO_LOGIN' && !(r.driver && r.driver.hasLogin === false)) return false;
      if (fRoute && routeOf(r) !== fRoute) return false;
      if (!q) return true;
      return [r.vehicle?.registrationNumber, r.trailer?.registrationNumber, r.driver?.displayName, r.trip?.number, r.trip?.origin, r.trip?.destination, r.currentLocation?.label].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, search, tab, fStatus, fDriver, fRoute]);

  const chat = async (row) => {
    if (!row.driver?.id) return toast.error('No driver assigned');
    try { const r = await api.post(`/fleet/my-fleet/drivers/${row.driver.id}/message-thread`, {}, { _silent: true }); navigate(`/fleet/messages?thread=${r.data.data.id}`); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not open driver chat'); }
  };

  const total = rows.length;
  const mix = [['READY', count('READY')], ['ATTENTION', count('ATTENTION')], ['WORKSHOP', count('WORKSHOP')], ['SAFARI', count('SAFARI')]];
  let at = 0;
  const ring = total ? `conic-gradient(${mix.map(([k, v]) => { const from = at; at += (v / total) * 360; return `${STATE[k].color} ${from}deg ${at}deg`; }).join(', ')})` : B.wash;
  const actMax = Math.max(5, Math.ceil(Math.max(0, ...activity.map((d) => d.started)) / 5) * 5);
  const located = rows.filter((r) => r.currentLocation?.label).sort((a, b) => new Date(b.currentLocation.at || 0) - new Date(a.currentLocation.at || 0)).slice(0, 4);
  const pill = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper', color: 'text.primary', boxShadow: '0 8px 18px -12px rgba(30,27,75,.6)', '&:hover': { bgcolor: B.mist } };
  const tiles = [
    ['ALL', 'My Trucks', total, LocalShippingIcon, B.main],
    ['SAFARI', 'Active Safaris', count('SAFARI'), RouteIcon, '#2563eb'],
    ['READY', 'Ready', count('READY'), CheckIcon, '#16a34a'],
    ['ATTENTION', 'Need Attention', count('ATTENTION'), WarningIcon, '#ea580c'],
    ['HANDOVER', 'Handover Trucks', handoverCount, SwapHorizIcon, '#db2777'],
  ];

  const card = (row) => {
    const s = STATE[row.state];
    const handover = isHandover(row);
    const note = row.state === 'WORKSHOP' ? { tone: '#2563eb', icon: BuildIcon, text: 'In workshop: Workshop is repairing this truck.' }
      : row.state === 'SAFARI' ? { tone: B.main, icon: RouteIcon, text: `${row.trip.number}${routeOf(row) ? ` · ${routeOf(row)}` : ''}` }
        : row.reason ? { tone: '#d97706', icon: WarningIcon, text: row.reason }
          : { tone: '#16a34a', icon: CheckCircleIcon, text: 'No active safari: truck is available for the next assignment.' };
    return (
      <Box key={row.vehicle.id} sx={{ p: 2, borderRadius: '20px', bgcolor: handover ? alpha('#db2777', 0.04) : 'background.paper', border: '1.5px solid', borderColor: handover ? alpha('#db2777', 0.4) : 'divider', boxShadow: '0 16px 34px -30px rgba(49,46,129,.6)', display: 'flex', flexDirection: 'column', gap: 1.5, transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 20px 36px -26px ${s.color}` } }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1), flexShrink: 0 }}><LocalShippingIcon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 19, fontWeight: 900, letterSpacing: '-0.02em' }} noWrap>{row.vehicle.registrationNumber}</Typography>
            <Typography sx={{ fontSize: 12.5, color: row.trailer ? 'text.secondary' : 'warning.main' }} noWrap>{row.trailer?.registrationNumber ? `Trailer ${row.trailer.registrationNumber}` : 'No trailer hooked'}</Typography>
          </Box>
          <StatePill state={row.state} />
        </Stack>
        {handover && <Box component="span" sx={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, color: '#db2777', bgcolor: alpha('#db2777', 0.1) }}><SwapHorizIcon sx={{ fontSize: 15 }} />Handover from {row.responsibility.sourceCoordinatorName}</Box>}

        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ width: { xs: 110, sm: 140 }, height: 88, flexShrink: 0, display: 'grid', placeItems: 'center', borderRadius: '14px', background: `radial-gradient(70% 80% at 50% 85%, ${alpha(s.color, 0.14)}, transparent 70%)` }}>
            <Box component="img" src={row.vehicle.imageUrl || HOWO_PICTURE} alt="" loading="lazy" sx={{ maxWidth: '100%', maxHeight: 84, objectFit: 'contain', filter: 'drop-shadow(0 10px 10px rgba(15,23,42,.18))' }} />
          </Box>
          <Stack spacing={1.1} sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
              <Avatar src={row.driver ? (row.driver.profilePhotoUrl || DRIVER_AVATAR) : undefined} sx={{ width: 34, height: 34, flexShrink: 0 }}><PersonIcon sx={{ fontSize: 18 }} /></Avatar>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Driver</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 850, textTransform: 'uppercase', color: row.driver ? 'text.primary' : 'error.main' }} noWrap title={row.driver?.displayName}>{row.driver?.displayName || 'No driver assigned'}</Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
              <Box sx={{ width: 34, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{row.state === 'WORKSHOP' ? <BuildIcon sx={{ color: 'text.secondary' }} /> : <LocationOnIcon sx={{ color: 'text.secondary' }} />}</Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{row.state === 'WORKSHOP' ? 'Workshop' : 'Latest Location'}</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{row.state === 'WORKSHOP' ? 'Being repaired' : row.currentLocation?.label || 'Location pending'}</Typography>
                {row.currentLocation?.at && row.state !== 'WORKSHOP' && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{timeAgo(row.currentLocation.at)}</Typography>}
              </Box>
            </Stack>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.25, py: 0.9, borderRadius: '12px', bgcolor: alpha(note.tone, 0.08) }}>
          <note.icon sx={{ fontSize: 18, color: note.tone, flexShrink: 0 }} />
          <Typography sx={{ fontSize: 12.5, fontWeight: 650 }} noWrap title={note.text}>{note.text}</Typography>
        </Stack>

        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 'auto' }}>
          <Button size="small" variant="contained" disableElevation startIcon={<ViewInArIcon />} onClick={() => navigate(`/fleet/vehicles/${row.vehicle.id}/360`)} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark }, whiteSpace: 'nowrap' }}>Truck 360</Button>
          {row.state === 'WORKSHOP'
            ? <Button size="small" variant="outlined" startIcon={<DescriptionIcon />} onClick={() => navigate('/workshop/issues')} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 750, whiteSpace: 'nowrap', minWidth: 0 }}>Work Order</Button>
            : <Button size="small" variant="outlined" startIcon={<HistoryIcon />} onClick={() => navigate(`/fleet/truck-history?truck=${row.vehicle.id}`)} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 750, whiteSpace: 'nowrap', minWidth: 0 }}>Trip History</Button>}
          <Tooltip title={row.driver ? 'Chat driver' : 'No driver'}><span><IconButton size="small" disabled={!row.driver} onClick={() => chat(row)} aria-label="Chat driver" sx={{ borderRadius: '11px', border: '1px solid', borderColor: 'divider' }}><ForumIcon fontSize="small" /></IconButton></span></Tooltip>
          <Tooltip title={row.driver?.phone ? `Call ${row.driver.phone}` : 'No phone'}><span><IconButton size="small" disabled={!row.driver?.phone} component={row.driver?.phone ? 'a' : 'button'} href={row.driver?.phone ? `tel:${row.driver.phone}` : undefined} aria-label="Call driver" sx={{ borderRadius: '11px', border: '1px solid', borderColor: 'divider' }}><PhoneIcon fontSize="small" /></IconButton></span></Tooltip>
          <IconButton size="small" aria-label="More" onClick={(e) => setMenu({ anchor: e.currentTarget, row })} sx={{ ml: 'auto !important' }}><MoreVertIcon fontSize="small" /></IconButton>
        </Stack>
      </Box>
    );
  };

  const listRow = (row) => (
    <Box key={row.vehicle.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) minmax(0,1.2fr) 140px minmax(0,1.3fr) auto' }, gap: 1.5, alignItems: 'center', px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0 }}><Typography sx={{ fontWeight: 900 }} noWrap>{row.vehicle.registrationNumber}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{row.trailer?.registrationNumber ? `Trailer ${row.trailer.registrationNumber}` : 'No trailer'}</Typography></Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}><Avatar src={row.driver ? (row.driver.profilePhotoUrl || DRIVER_AVATAR) : undefined} sx={{ width: 30, height: 30 }} /><Typography sx={{ fontSize: 13, fontWeight: 800, textTransform: 'uppercase' }} noWrap>{row.driver?.displayName || 'No driver'}</Typography></Stack>
      <Box><StatePill state={row.state} /></Box>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{row.reason || routeOf(row) || row.currentLocation?.label || 'Available'}</Typography>
      <Stack direction="row" spacing={0.5}>
        <Button size="small" variant="contained" disableElevation onClick={() => navigate(`/fleet/vehicles/${row.vehicle.id}/360`)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, bgcolor: B.main }}>Truck 360</Button>
        <IconButton size="small" aria-label="More" onClick={(e) => setMenu({ anchor: e.currentTarget, row })}><MoreVertIcon fontSize="small" /></IconButton>
      </Stack>
    </Box>
  );

  return <Box sx={pageSx}>
    {/* ── Banner ── */}
    <Box sx={{ position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 }, borderRadius: '24px', color: '#fff', background: `linear-gradient(110deg, ${B.deep} 0%, ${B.main} 38%, ${B.mid} 62%, ${B.light} 100%)`, boxShadow: '0 22px 44px -30px rgba(76,29,149,.8)' }}>
      <Box aria-hidden sx={{ position: 'absolute', inset: 0, background: 'radial-gradient(40% 80% at 55% 110%, rgba(253,224,71,.35), transparent 70%), radial-gradient(60% 90% at 100% 0%, rgba(255,255,255,.18), transparent 60%)' }} />
      <Box sx={{ position: 'relative', display: 'grid', alignItems: 'center', columnGap: 2, rowGap: 1.75, gridTemplateColumns: { xs: '1fr', lg: 'auto minmax(0,1fr) auto' } }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)', flexShrink: 0 }}><LocalShippingIcon sx={{ fontSize: 32 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>My Trucks</Typography>
            <Typography sx={{ fontSize: 14.5, opacity: 0.88, mt: 0.25 }}>Your assigned trucks, drivers, safaris and current status.</Typography>
          </Box>
        </Stack>
        <Box sx={{ display: { xs: 'none', lg: 'flex' }, justifyContent: 'center', alignSelf: 'stretch', minWidth: 0, my: -1.25 }}>
          <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ height: 104, maxWidth: '100%', objectFit: 'contain', filter: 'drop-shadow(0 14px 14px rgba(30,27,75,.5))' }} />
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent={{ lg: 'flex-end' }}>
          <Button startIcon={<PersonAddIcon sx={{ color: B.main }} />} onClick={() => { setLoginFor([]); setLoginsOpen(true); }} sx={pill}>Driver Logins</Button>
          <Button startIcon={<SwapHorizIcon sx={{ color: B.main }} />} onClick={() => navigate('/fleet/my-handovers')} sx={pill}>Handover</Button>
          <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading} sx={{ ...pill, color: '#fff', bgcolor: B.main, border: '2px solid rgba(255,255,255,.85)', '&:hover': { bgcolor: B.dark } }}>Refresh</Button>
        </Stack>
      </Box>
    </Box>
    <DriverLoginsDialog open={loginsOpen} onClose={() => setLoginsOpen(false)} preselected={loginFor} onDone={load} />

    {/* ── Five figures ── */}
    <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' } }}>
      {tiles.map(([key, label, value, Icon, color]) => {
        const on = tab === key;
        return (
          <ButtonBase key={key} onClick={() => setTab(key)} aria-pressed={on}
            sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.5, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: on ? color : alpha(color, 0.15), boxShadow: on ? `0 12px 24px -18px ${color}` : 'none', transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
            <Box sx={{ width: 52, height: 52, borderRadius: '15px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 28 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1.05 }}>{loading && !data ? '—' : value}</Typography>
              <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: key === 'ATTENTION' ? color : 'text.primary' }} noWrap>{label}</Typography>
            </Box>
          </ButtonBase>
        );
      })}
    </Box>

    {/* ── Availability, activity, insights, locations ── */}
    <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'minmax(0,1fr) minmax(0,1.1fr) minmax(0,1fr) minmax(0,1fr)' } }}>
      <Panel title="Fleet Availability">
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: 124, height: 124, flexShrink: 0, borderRadius: '50%', background: ring }} role="img" aria-label={`${total} trucks`}>
            <Box sx={{ position: 'absolute', inset: 16, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box><Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1 }}>{total}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Trucks</Typography></Box>
            </Box>
          </Box>
          <Stack spacing={0.8} sx={{ flex: 1, minWidth: 0 }}>
            {[...mix, ['HANDOVER', handoverCount]].map(([k, v]) => (
              <Stack key={k} direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                <Stack direction="row" spacing={0.9} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: k === 'HANDOVER' ? '#94a3b8' : STATE[k].color }} /><Typography sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>{k === 'HANDOVER' ? 'Handover' : STATE[k].label}</Typography></Stack>
                <Typography sx={{ fontSize: 13, fontWeight: 850, whiteSpace: 'nowrap' }}>{v} ({total ? Math.round((v / total) * 100) : 0}%)</Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      </Panel>

      <Panel title={<>Safaris Started <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary' }}>(Last 7 Days)</Box></>}>
        {activity.length ? (
          <>
            <Stack direction="row" alignItems="flex-end" spacing={1} sx={{ height: 120 }}>
              {activity.map((d) => (
                <Tooltip key={d.date} title={`${d.started} started · ${d.completed} completed`}>
                  <Box sx={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                    <Box sx={{ width: '60%', maxWidth: 28, height: `${(d.started / actMax) * 100}%`, minHeight: d.started ? 6 : 3, borderRadius: '7px 7px 3px 3px', background: d.started ? `linear-gradient(180deg, ${B.soft}, ${B.main})` : 'rgba(109,40,217,.12)' }} />
                  </Box>
                </Tooltip>
              ))}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
              {activity.map((d) => <Typography key={d.date} sx={{ flex: 1, textAlign: 'center', fontSize: 11, color: 'text.secondary', whiteSpace: 'nowrap' }}>{new Date(d.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</Typography>)}
            </Stack>
          </>
        ) : <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 4, textAlign: 'center' }}>Safari activity appears once your trucks run safaris.</Typography>}
      </Panel>

      <Panel title="Quick Insights">
        <Stack spacing={1.25}>
          {[[BuildIcon, `${count('WORKSHOP')} truck${count('WORKSHOP') === 1 ? '' : 's'} in workshop`, '#2563eb', () => setTab('WORKSHOP')],
            [WarningIcon, `${count('ATTENTION')} truck${count('ATTENTION') === 1 ? '' : 's'} need attention`, '#dc2626', () => setTab('ATTENTION')],
            [RouteIcon, `${count('SAFARI')} active safari${count('SAFARI') === 1 ? '' : 's'}`, B.main, () => setTab('SAFARI')],
            [EventIcon, dueSoon == null ? 'Service due: not available' : `${dueSoon} due for service (≤ 7 days)`, B.main, () => navigate('/workshop/maintenance-plans')]].map(([Icon, text, c, fn]) => (
            <ButtonBase key={text} onClick={fn} sx={{ justifyContent: 'flex-start', gap: 1.25, py: 0.5, px: 0.5, borderRadius: '8px', textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}>
              <Icon sx={{ fontSize: 21, color: c }} /><Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{text}</Typography>
            </ButtonBase>
          ))}
        </Stack>
      </Panel>

      <Panel title="Truck Locations" sx={{ background: 'linear-gradient(160deg, #eff6ff, #ecfeff 50%, #f0fdf4)' }}>
        {located.length ? (
          <Stack spacing={1}>
            {located.map((r) => (
              <Stack key={r.vehicle.id} direction="row" spacing={1} alignItems="center" sx={{ p: 0.9, borderRadius: '12px', bgcolor: 'rgba(255,255,255,.75)' }}>
                <LocationOnIcon sx={{ color: B.main }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 850 }} noWrap>{r.vehicle.registrationNumber} · {r.currentLocation.label}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{timeAgo(r.currentLocation.at)}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        ) : (
          <Stack alignItems="center" spacing={1} sx={{ py: 2, textAlign: 'center' }}>
            <LocationOnIcon sx={{ fontSize: 36, color: alpha(B.main, 0.5) }} />
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck has reported a location yet. Locations appear as drivers and safaris update them.</Typography>
          </Stack>
        )}
        <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => navigate('/fleet/my-fleet')} sx={{ mt: 1, textTransform: 'none', fontWeight: 800, color: B.main, borderRadius: '10px', bgcolor: 'background.paper' }}>Open Transport Desk</Button>
      </Panel>
    </Box>

    {/* ── Tabs and view switch ── */}
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 1.25 }}>
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5 }}>
        {[['ALL', `All Trucks (${total})`, LocalShippingIcon, B.main], ['READY', `Ready (${count('READY')})`, CheckCircleIcon, '#16a34a'], ['ATTENTION', `Need Attention (${count('ATTENTION')})`, WarningIcon, '#dc2626'], ['WORKSHOP', `In Workshop (${count('WORKSHOP')})`, BuildIcon, '#2563eb'], ...(handoverCount ? [['HANDOVER', `Handover (${handoverCount})`, SwapHorizIcon, '#db2777']] : [])].map(([k, label, Icon, c]) => {
          const on = tab === k;
          return <ButtonBase key={k} onClick={() => setTab(k)} aria-pressed={on} sx={{ flexShrink: 0, gap: 0.9, px: 1.75, height: 42, borderRadius: 99, fontSize: 14, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', boxShadow: on ? `0 10px 20px -12px ${B.main}` : 'none' }}><Icon sx={{ fontSize: 19, color: on ? '#fff' : c }} />{label}</ButtonBase>;
        })}
      </Stack>
      <Stack direction="row" sx={{ p: 0.4, borderRadius: '13px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', alignSelf: { xs: 'flex-start', md: 'auto' } }}>
        {[['grid', 'Grid', GridViewIcon], ['list', 'List', ViewListIcon]].map(([v, label, Icon]) => (
          <ButtonBase key={v} onClick={() => setView(v)} aria-pressed={view === v} sx={{ gap: 0.6, px: 1.5, height: 36, borderRadius: '10px', fontSize: 13.5, fontWeight: 800, bgcolor: view === v ? B.main : 'transparent', color: view === v ? '#fff' : 'text.primary' }}><Icon sx={{ fontSize: 18 }} />{label}</ButtonBase>
        ))}
      </Stack>
    </Stack>

    {/* ── Search and filters ── */}
    <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1} sx={{ mb: 1.5 }}>
      <TextField size="small" placeholder="Search truck, trailer, driver, safari, route or location…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1.6 }}
        inputProps={{ 'aria-label': 'Search trucks' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }} />
      <Stack direction="row" spacing={1} sx={{ flex: 2, pt: { xs: 1, lg: 0.75 } }}>
        <Select label="Status" all="All Statuses" value={fStatus} onChange={setFStatus} options={Object.entries(STATE).map(([k, v]) => [k, v.label])} />
        <Select label="Driver" all="All Drivers" value={fDriver} onChange={setFDriver} options={[['WITH', 'With a driver'], ['WITHOUT', 'No driver'], ['NO_LOGIN', 'Driver without a login']]} />
        <Select label="Route" all="All Routes" value={fRoute} onChange={setFRoute} options={routeOptions} />
      </Stack>
    </Stack>

    {loading && !data ? (
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={280} animation="wave" sx={{ borderRadius: '20px' }} />)}</Box>
    ) : !visible.length ? (
      <Box sx={{ borderRadius: '20px', bgcolor: 'background.paper', border: '1px dashed', borderColor: 'divider' }}><EmptyState icon={LocalShippingIcon} title="No trucks match this view" subtitle="Only trucks currently under your operational responsibility are shown here." /></Box>
    ) : view === 'grid' ? (
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>{visible.map(card)}</Box>
    ) : (
      <Box sx={{ borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>{visible.map(listRow)}</Box>
    )}

    <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} PaperProps={{ sx: { borderRadius: '14px', minWidth: 210 } }}>
      {menu?.row?.trip && <MenuItem onClick={() => { navigate(`/fleet/trips/${menu.row.trip.id}/updates`); setMenu(null); }}><ListItemIcon><RouteIcon fontSize="small" /></ListItemIcon><ListItemText>Open safari</ListItemText></MenuItem>}
      <MenuItem onClick={() => { navigate(`/fleet/truck-history?truck=${menu.row.vehicle.id}`); setMenu(null); }}><ListItemIcon><HistoryIcon fontSize="small" /></ListItemIcon><ListItemText>Trip history</ListItemText></MenuItem>
      {menu?.row?.driver && menu.row.driver.hasLogin === false && <MenuItem onClick={() => { setLoginFor([menu.row.driver.id]); setLoginsOpen(true); setMenu(null); }}><ListItemIcon><PersonAddIcon fontSize="small" /></ListItemIcon><ListItemText>Create driver login</ListItemText></MenuItem>}
      {menu?.row?.driver && <MenuItem onClick={() => { chat(menu.row); setMenu(null); }}><ListItemIcon><ForumIcon fontSize="small" /></ListItemIcon><ListItemText>Chat driver</ListItemText></MenuItem>}
      <Divider />
      <MenuItem onClick={() => { navigate('/workshop/issues'); setMenu(null); }}><ListItemIcon><BuildIcon fontSize="small" /></ListItemIcon><ListItemText>Report a problem</ListItemText></MenuItem>
    </Menu>
  </Box>;
}
