import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Autocomplete, Avatar, Box, Button, ButtonBase, Card, Chip, Grid, IconButton, InputAdornment, Pagination, Skeleton, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import { pageSx } from './_ui.jsx';

const CATEGORIES = [
  ['all', 'All history', HistoryIcon, 'primary'], ['trips', 'Trips', RouteIcon, 'primary'],
  ['loading', 'Loading', InventoryIcon, 'info'], ['offloading', 'Offloading', InventoryIcon, 'success'],
  ['maintenance', 'Maintenance', BuildIcon, 'warning'], ['drivers', 'Drivers', PersonIcon, 'secondary'],
  ['updates', 'Driver reports', HistoryIcon, 'info'], ['fines', 'Fines', PaymentsIcon, 'error'],
  ['expenses', 'Expenses', PaymentsIcon, 'warning'], ['revenue', 'Revenue', PaymentsIcon, 'success'],
  ['odometer', 'Odometer', SpeedIcon, 'primary'], ['fuel', 'Fuel', LocalGasStationIcon, 'info'],
];
const number = (v) => v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
const date = (v) => v ? new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
const detailValue = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[\d.]+Z$/.test(v) ? date(v) : String(v);
const panel = { borderRadius: 3, border: '1px solid', borderColor: 'divider', boxShadow: 'none', backgroundImage: 'none' };

export function HistoryEntry({ record }) {
  const [, title, Icon, color] = CATEGORIES.find(([key]) => key === record.category) || CATEGORIES[0];
  return <Stack direction="row" spacing={{ xs: 1, sm: 2 }} sx={{ position: 'relative', pb: 1.5 }}>
    <Avatar sx={{ width: 38, height: 38, mt: 1, bgcolor: (t) => alpha(t.palette[color].main, 0.12), color: `${color}.main`, zIndex: 1 }}><Icon fontSize="small" /></Avatar>
    <Accordion disableGutters sx={{ ...panel, flex: 1, minWidth: 0, '&:before': { display: 'none' }, '&.Mui-expanded': { my: 0 } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: { xs: 1.5, sm: 2 }, '& .MuiAccordionSummary-content': { minWidth: 0, my: 1.5 } }}>
        <Box sx={{ width: '100%', minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: .65 }}>
            <Typography variant="caption" color={`${color}.main`} fontWeight={800}>{title}</Typography>
            <Typography variant="caption" color="text.secondary">{date(record.at)}</Typography>
            {record.trip && <Chip size="small" label={record.trip} variant="outlined" sx={{ height: 21, fontSize: 10 }} />}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={.75}>
            <Typography fontWeight={750} sx={{ fontSize: 14, overflowWrap: 'anywhere' }}>{record.title}</Typography>
            {record.amount != null && <Typography fontWeight={850} color={`${color}.main`} sx={{ whiteSpace: 'nowrap', fontSize: 14 }}>{record.currency} {number(record.amount)}</Typography>}
          </Stack>
          {record.status && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: .5 }}>{record.status}</Typography>}
        </Box>
      </AccordionSummary>
      <AccordionDetails sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 2 }}>
        <Grid container spacing={2}>{record.details.map((field) => <Grid key={field.label} item xs={12} sm={6} md={4}>
          <Typography variant="caption" color="text.secondary">{field.label}</Typography>
          <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{detailValue(field.value)}</Typography>
        </Grid>)}</Grid>
        {!record.details.length && <Typography variant="body2" color="text.secondary">No additional details were recorded.</Typography>}
      </AccordionDetails>
    </Accordion>
  </Stack>;
}

function HistoryLoading() {
  return <Stack spacing={1.5} role="status" aria-label="Loading truck history" aria-busy="true">
    <Skeleton animation="wave" variant="rounded" height={105} />
    {[1, 2, 3].map((key) => <Skeleton key={key} animation="wave" variant="rounded" height={88} />)}
  </Stack>;
}

// Vehicle states map onto the reserved status tones; every chip also carries its label.
const STATUS_TONE = {
  AVAILABLE: 'success', ASSIGNED: 'info', INSPECTION_PENDING: 'info', LOADING: 'info', LOADED: 'info', IN_TRANSIT: 'info', OFFLOADING: 'info',
  UNDER_MAINTENANCE: 'warning', BREAKDOWN: 'error', ACCIDENT: 'error', SUSPENDED: 'warning', OUT_OF_SERVICE: 'error', RETIRED: 'default',
};
const ON_THE_MOVE = ['ASSIGNED', 'INSPECTION_PENDING', 'LOADING', 'LOADED', 'IN_TRANSIT', 'OFFLOADING'];
const STATUS_GROUPS = [
  ['all', 'All trucks', () => true],
  ['available', 'Available', (s) => s === 'AVAILABLE'],
  ['working', 'On the move', (s) => ON_THE_MOVE.includes(s)],
  ['attention', 'Needs attention', (s) => ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'].includes(s)],
  ['retired', 'Retired', (s) => s === 'RETIRED'],
];
const PAGE_SIZE = 24;
const pretty = (v) => String(v || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const truckLabel = (t) => [t.registrationNumber, t.make, t.model].filter(Boolean).join(' · ');

function StatusChip({ status }) {
  const tone = STATUS_TONE[status] || 'default';
  return <Chip size="small" label={pretty(status) || 'Unknown'} sx={{ fontWeight: 700, height: 24,
    ...(tone === 'default' ? {} : { color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }) }} />;
}

// Brand hero: primary/secondary come from the company or user brand settings via the theme.
function Hero({ children }) {
  return <Card className="fleetops-hero" sx={{ mb: 2.5, border: 0, borderRadius: 4, color: 'primary.contrastText', position: 'relative', overflow: 'visible',
    background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 58%, ${t.palette.secondary.main} 140%)` }}>
    <Box sx={{ position: 'absolute', inset: 0, borderRadius: 4, overflow: 'hidden', pointerEvents: 'none' }}>
      <Box sx={{ position: 'absolute', inset: 0, background: 'radial-gradient(520px 180px at 88% -10%, rgba(255,255,255,.22), transparent 65%)' }} />
      <HistoryIcon sx={{ position: 'absolute', right: { xs: -10, md: 24 }, top: -14, fontSize: 150, opacity: .08 }} />
    </Box>
    <Box sx={{ position: 'relative', px: { xs: 2.25, md: 3.5 }, py: { xs: 2.5, md: 3 } }}>{children}</Box>
  </Card>;
}

function TruckAvatar({ truck, size = 56 }) {
  return <Avatar variant="rounded" src={truck.primaryPhotoUrl || undefined} alt={truck.registrationNumber}
    sx={{ width: size, height: size, borderRadius: 3, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
    <LocalShippingIcon sx={{ fontSize: size * 0.5 }} />
  </Avatar>;
}

function CardLine({ icon: Icon, value, empty }) {
  return <Stack direction="row" spacing={1} alignItems="center">
    <Icon sx={{ fontSize: 16 }} color="action" />
    <Typography variant="caption" color={value ? 'text.primary' : 'text.secondary'} fontWeight={value ? 650 : 400} noWrap>{value || empty}</Typography>
  </Stack>;
}

function TruckCard({ truck, onOpen }) {
  return <Card sx={{ height: '100%', transition: 'transform .15s, box-shadow .15s, border-color .15s',
    '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main', boxShadow: (t) => `0 12px 28px ${alpha(t.palette.primary.main, 0.14)}` } }}>
    <ButtonBase onClick={() => onOpen(truck)} aria-label={`Open history for ${truck.registrationNumber}`} sx={{ width: '100%', height: '100%', display: 'block', textAlign: 'left', p: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <TruckAvatar truck={truck} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850} sx={{ fontSize: 17, letterSpacing: '-.01em' }} noWrap>{truck.registrationNumber}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[truck.make, truck.model, truck.year].filter(Boolean).join(' · ') || 'Truck'}</Typography>
        </Box>
        <ChevronRightIcon color="action" />
      </Stack>
      <Box sx={{ mt: 1.5 }}><StatusChip status={truck.status} /></Box>
      <Stack spacing={.75} sx={{ mt: 1.5, pt: 1.5, borderTop: '1px dashed', borderColor: 'divider' }}>
        <CardLine icon={PersonIcon} value={truck.assignedDriver?.name} empty="No driver assigned" />
        <CardLine icon={RvHookupIcon} value={truck.hookedTrailer?.registrationNumber} empty="No trailer hooked" />
        <CardLine icon={SpeedIcon} value={truck.currentOdometer != null ? `${number(truck.currentOdometer)} km` : null} empty="Odometer not recorded" />
      </Stack>
    </ButtonBase>
  </Card>;
}

function FleetOverview({ trucks, loading, onOpen }) {
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);
  const list = useMemo(() => (Array.isArray(trucks) ? trucks : []), [trucks]);
  const counts = useMemo(() => Object.fromEntries(STATUS_GROUPS.map(([key, , test]) => [key, list.filter((t) => test(t.status)).length])), [list]);
  const filtered = useMemo(() => {
    const test = STATUS_GROUPS.find(([key]) => key === group)?.[2] || (() => true);
    const q = query.trim().toLowerCase();
    return list.filter((t) => test(t.status) && (!q || [t.registrationNumber, t.make, t.model, t.assignedDriver?.name, t.hookedTrailer?.registrationNumber]
      .some((v) => String(v || '').toLowerCase().includes(q))));
  }, [list, group, query]);
  if (loading && !list.length) {
    return <Grid container spacing={2}>{Array.from({ length: 8 }).map((_, i) => <Grid key={i} item xs={12} sm={6} md={4} lg={3}><Skeleton animation="wave" variant="rounded" height={196} sx={{ borderRadius: 4 }} /></Grid>)}</Grid>;
  }
  return <Box>
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 2 }}>
      <Box>
        <Typography variant="h6" fontWeight={850}>Choose a truck to explore its history</Typography>
        <Typography variant="body2" color="text.secondary">Pick any truck below, or search in the header, to see its trips, loading, maintenance and costs.</Typography>
      </Box>
      <TextField size="small" placeholder="Filter trucks, drivers, trailers" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE_SIZE); }}
        sx={{ minWidth: { md: 300 }, '& .MuiOutlinedInput-root': { borderRadius: 3, bgcolor: 'background.paper' } }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} inputProps={{ 'aria-label': 'Filter trucks' }} />
    </Stack>
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
      {STATUS_GROUPS.map(([key, label]) => <Chip key={key} clickable label={`${label} · ${counts[key] || 0}`} onClick={() => { setGroup(key); setShown(PAGE_SIZE); }}
        color={group === key ? 'primary' : 'default'} variant={group === key ? 'filled' : 'outlined'} sx={{ fontWeight: 700 }} />)}
    </Stack>
    {!filtered.length ? <Card sx={{ ...panel, p: 6, textAlign: 'center' }}>
      <LocalShippingIcon sx={{ fontSize: 56, color: 'primary.main', opacity: .45 }} />
      <Typography fontWeight={800} sx={{ mt: 1 }}>{list.length ? 'No trucks match this filter' : 'No trucks available to you yet'}</Typography>
      <Typography color="text.secondary" variant="body2" sx={{ mt: .5 }}>{list.length ? 'Try another status or clear the search.' : 'Trucks you have access to will appear here.'}</Typography>
    </Card> : <>
      <Grid container spacing={2}>{filtered.slice(0, shown).map((truck) => <Grid key={truck.id} item xs={12} sm={6} md={4} lg={3}><TruckCard truck={truck} onOpen={onOpen} /></Grid>)}</Grid>
      {filtered.length > shown && <Stack alignItems="center" sx={{ mt: 2.5 }}>
        <Button variant="outlined" onClick={() => setShown((n) => n + PAGE_SIZE)} sx={{ borderRadius: 3, fontWeight: 700 }}>Show more ({filtered.length - shown} remaining)</Button>
      </Stack>}
    </>}
  </Box>;
}

function StatTile({ icon: Icon, label, value }) {
  return <Card sx={{ ...panel, p: 2, height: '100%' }}>
    <Stack direction="row" spacing={1.25} alignItems="center">
      <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon fontSize="small" /></Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
    </Stack>
    <Typography variant="h5" fontWeight={850} sx={{ mt: 1.25, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
  </Card>;
}

const FINANCE_TILES = [['revenue', 'Recorded revenue', 'success'], ['expenses', 'Trip expenses', 'warning'], ['maintenance', 'Maintenance', 'warning'], ['fines', 'Fines', 'error'], ['fuel', 'Fuel', 'info']];

export default function TruckHistory() {
  const { user } = useAuth();
  const { can, loading: permissionsLoading } = useFleetPermissions(user);
  const allowed = user?.role !== 'DRIVER' && (can('fleet.myfleet.view') || can('fleet.report.view'));
  const [params, setParams] = useSearchParams();
  const truckId = params.get('truck') || '';
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [draftDates, setDraftDates] = useState({ from: '', to: '' });
  const [dates, setDates] = useState({ from: '', to: '' });
  const invalidDates = draftDates.from && draftDates.to && draftDates.from > draftDates.to;
  const { data: trucks, loading: trucksLoading, error: trucksError, refresh: refreshTrucks } = useApiData('/fleet/truck-history/vehicles', { enabled: allowed });
  const { data, loading, refreshing, error, refresh } = useApiData(`/fleet/vehicles/${truckId}/history`, {
    enabled: allowed && Boolean(truckId), params: { category, page, ...dates },
  });
  if (permissionsLoading) return <Box sx={pageSx}><HistoryLoading /></Box>;
  if (!allowed) return <AccessDenied />;
  // Prevent a previous truck's response from flashing while the cache key changes.
  const history = data?.vehicle?.id === truckId ? data : null;
  const vehicle = history?.vehicle;
  const truckList = Array.isArray(trucks) ? trucks : [];
  const listed = truckList.find((t) => t.id === truckId);
  const heroTruck = vehicle || listed;
  const chooseTruck = (_event, truck) => {
    setParams(truck ? { truck: truck.id } : {});
    setPage(1);
    setCategory('all');
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  const counts = history?.counts || {};
  const totalCount = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const filtersActive = Boolean(dates.from || dates.to);
  const clearDates = () => { setDates({ from: '', to: '' }); setDraftDates({ from: '', to: '' }); setPage(1); };

  return <Box sx={pageSx}>
    <Hero>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ md: 'center' }} justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          {truckId && <Button size="small" color="inherit" startIcon={<ArrowBackIcon />} onClick={(e) => chooseTruck(e, null)} sx={{ mb: 1, ml: -1, fontWeight: 700, opacity: .9 }}>All trucks</Button>}
          <Typography component="h1" fontWeight={850} sx={{ fontSize: { xs: 24, md: 30 }, lineHeight: 1.2, letterSpacing: '-.025em' }}>Truck History</Typography>
          <Typography sx={{ mt: .5, opacity: .85, fontSize: 14 }}>Trips, loading, offloading, maintenance and costs in one place.</Typography>
          {!truckId && truckList.length > 0 && <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} useFlexGap flexWrap="wrap">
            <Chip size="small" icon={<LocalShippingIcon sx={{ color: 'inherit !important' }} />} label={`${truckList.length} trucks`} sx={{ bgcolor: 'rgba(255,255,255,.16)', color: 'inherit', fontWeight: 700 }} />
            <Chip size="small" label={`${truckList.filter((t) => ON_THE_MOVE.includes(t.status)).length} on the move`} sx={{ bgcolor: 'rgba(255,255,255,.12)', color: 'inherit', fontWeight: 600 }} />
          </Stack>}
        </Box>
        <Box sx={{ width: { xs: '100%', md: 420 }, flexShrink: 0 }}>
          <Autocomplete options={truckList} loading={trucksLoading}
            value={listed || vehicle || null} isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={truckLabel} onChange={chooseTruck}
            renderOption={({ key, ...props }, t) => <Box component="li" key={key} {...props}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                <TruckAvatar truck={t} size={34} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={750}>{t.registrationNumber}</Typography>
                  <Typography variant="caption" color="text.secondary">{[t.make, t.model].filter(Boolean).join(' · ')}</Typography>
                </Box>
                <StatusChip status={t.status} />
              </Stack>
            </Box>}
            renderInput={(input) => <TextField {...input} label="Find a truck" placeholder="Search registration, make or model" size="small"
              sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'background.paper', borderRadius: 3 },
                '& .MuiInputLabel-shrink': { color: 'primary.contrastText', '&.Mui-focused': { color: 'primary.contrastText' } } }} />}
          />
        </Box>
      </Stack>
    </Hero>

    {trucksError && <Alert severity="warning" action={<Button onClick={() => refreshTrucks()}>Retry</Button>} sx={{ mb: 2 }}>{trucksError}</Alert>}

    {!truckId ? <FleetOverview trucks={trucks} loading={trucksLoading} onOpen={(truck) => chooseTruck(null, truck)} /> : <>
      {/* Selected truck summary + date filters */}
      <Card sx={{ ...panel, p: { xs: 2, md: 2.5 }, mb: 2, position: 'relative', overflow: 'hidden' }}>
        <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: 'primary.main' }} />
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} justifyContent="space-between">
          {heroTruck ? <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
            <TruckAvatar truck={heroTruck} size={64} />
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="h5" fontWeight={850}>{heroTruck.registrationNumber}</Typography>
                <StatusChip status={heroTruck.status} />
              </Stack>
              <Typography variant="body2" color="text.secondary">{[heroTruck.make, heroTruck.model, heroTruck.year].filter(Boolean).join(' · ')}</Typography>
              {listed && <Typography variant="caption" color="text.secondary">
                {listed.assignedDriver?.name ? `Driver: ${listed.assignedDriver.name}` : 'No driver assigned'}{listed.hookedTrailer ? ` · Trailer ${listed.hookedTrailer.registrationNumber}` : ''}
              </Typography>}
            </Box>
          </Stack> : <Skeleton width={260} height={64} />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="date" label="From" value={draftDates.from} onChange={(e) => setDraftDates({ ...draftDates, from: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: { xs: '50%', sm: 160 } }} />
              <TextField size="small" type="date" label="To" value={draftDates.to} onChange={(e) => setDraftDates({ ...draftDates, to: e.target.value })} InputLabelProps={{ shrink: true }} error={Boolean(invalidDates)} sx={{ width: { xs: '50%', sm: 160 } }} />
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button variant="contained" disableElevation startIcon={<EventIcon />} disabled={Boolean(invalidDates)} onClick={() => { setDates(draftDates); setPage(1); }} sx={{ borderRadius: 2.5, fontWeight: 700 }}>Apply</Button>
              <Button disabled={!filtersActive && !draftDates.from && !draftDates.to} onClick={clearDates} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>All time</Button>
              <Tooltip title="Refresh history"><span><IconButton aria-label="Refresh history" disabled={refreshing} onClick={() => refresh()}><RefreshIcon /></IconButton></span></Tooltip>
            </Stack>
          </Stack>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Dates filter when records were entered (UTC); actual loading, offloading and service dates appear inside each record.</Typography>
      </Card>

      {error && <Alert severity="error" action={<Button onClick={() => refresh()}>Retry</Button>} sx={{ mb: 2 }}>{error}</Alert>}
      {loading || (!history && !error) ? <HistoryLoading /> : history && <>
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          {[[RouteIcon, 'Trips', counts.trips || 0], [BuildIcon, 'Workshop jobs', counts.maintenance || 0], [PersonIcon, 'Driver assignments', counts.drivers || 0], [SpeedIcon, 'Current odometer', `${number(vehicle.currentOdometer)} km`]].map(([Icon, title, value]) => <Grid item xs={6} md={3} key={title}>
            <StatTile icon={Icon} label={title} value={value} />
          </Grid>)}
        </Grid>
        <Card sx={{ ...panel, p: 2.5, mb: 2.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
            <PaymentsIcon color="primary" fontSize="small" />
            <Typography fontWeight={800}>Financial record</Typography>
            {filtersActive && <Chip size="small" label={`${dates.from || '…'} → ${dates.to || 'today'}`} sx={{ ml: 1 }} />}
          </Stack>
          <Grid container spacing={1.5}>{FINANCE_TILES.map(([key, title, tone]) => <Grid key={key} item xs={6} md={2.4}>
            <Box sx={{ p: 1.5, height: '100%', borderRadius: 2.5, bgcolor: (t) => alpha(t.palette[tone].main, 0.06), borderLeft: '3px solid', borderColor: `${tone}.main` }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{title}</Typography>
              {(history.finances[key] || []).length
                ? history.finances[key].map((row) => <Typography key={row.currency} fontWeight={850} color={key === 'revenue' ? 'success.main' : 'text.primary'} sx={{ fontSize: 15, mt: .5, fontVariantNumeric: 'tabular-nums' }}>{row.currency} {number(row.amount)}</Typography>)
                : <Typography sx={{ mt: .5, fontSize: 14 }} color="text.secondary">Not recorded</Typography>}
            </Box>
          </Grid>)}</Grid>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Recorded totals for the selected dates, including pending, rejected or cancelled entries where present. Categories are separate and may overlap; these are not paid totals or profit.</Typography>
        </Card>
        <Tabs value={category} onChange={(_e, value) => { setCategory(value); setPage(1); }} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', minHeight: 48, fontWeight: 700 } }}>
          {CATEGORIES.map(([key, title]) => <Tab key={key} value={key} label={`${title} (${key === 'all' ? totalCount : counts[key] || 0})`} />)}
        </Tabs>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 2 }}><Typography variant="body2" fontWeight={700}>{number(history.total)} records</Typography><Typography variant="caption" color="text.secondary">Newest first · Expand any record for details</Typography></Stack>
        {!history.records.length
          ? <Card sx={{ ...panel, p: 5, textAlign: 'center' }}><HistoryIcon color="disabled" sx={{ fontSize: 44 }} /><Typography fontWeight={750} sx={{ mt: 1 }}>No records in this view</Typography><Typography color="text.secondary" variant="body2">Try another category or a wider date range.</Typography></Card>
          : <Box sx={{ position: 'relative', '&:before': { content: '""', position: 'absolute', left: 18, top: 20, bottom: 30, width: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.18) } }}>{history.records.map((record) => <HistoryEntry key={record.id} record={record} />)}</Box>}
        {history.total > history.limit && <Stack alignItems="center" sx={{ mt: 2 }}><Pagination page={page} count={Math.ceil(history.total / history.limit)} onChange={(_e, value) => setPage(value)} color="primary" /></Stack>}
      </>}
    </>}
  </Box>;
}
