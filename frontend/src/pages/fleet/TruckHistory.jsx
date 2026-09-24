import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Autocomplete, Avatar, Box, Button, Card, Chip, Grid, Pagination, Skeleton, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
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
  const chooseTruck = (_event, truck) => { setParams(truck ? { truck: truck.id } : {}); setPage(1); };
  const counts = history?.counts || {};
  const totalCount = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return <Box sx={pageSx}>
    <Box sx={{ borderRadius: 4, overflow: 'hidden', p: { xs: 2.5, md: 3.5 }, mb: 2.5, color: 'white', position: 'relative', background: 'linear-gradient(115deg, #18263f 0%, #233a68 58%, #315d80 100%)' }}>
      <HistoryIcon sx={{ position: 'absolute', right: -15, top: -30, fontSize: 220, opacity: .055 }} />
      <Typography variant="overline" sx={{ color: '#9cd4e7', letterSpacing: '.16em', fontWeight: 800 }}>FLEET RECORDS</Typography>
      <Typography variant="h4" fontWeight={850} sx={{ letterSpacing: '-.035em', mt: .5 }}>Truck History</Typography>
      <Typography sx={{ mt: .8, maxWidth: 640, color: '#cbd8e9', fontSize: 14 }}>Every journey. Every service. Every recorded cost. Follow a truck’s story from loading to delivery and beyond.</Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 2 }} useFlexGap flexWrap="wrap">
        {['Trips & cargo', 'People & maintenance', 'Money & mileage'].map((text) => <Chip key={text} size="small" label={text} sx={{ color: '#e3efff', bgcolor: '#ffffff12', border: '1px solid #ffffff24' }} />)}
      </Stack>
    </Box>

    <Card sx={{ ...panel, p: 2, mb: 2 }}>
      <Grid container spacing={1.5} alignItems="center">
        <Grid item xs={12} md={5}>
          <Autocomplete options={Array.isArray(trucks) ? trucks : []} loading={trucksLoading}
            value={(trucks || []).find((t) => t.id === truckId) || vehicle || null} isOptionEqualToValue={(a, b) => a.id === b.id}
            getOptionLabel={(t) => [t.registrationNumber, t.make, t.model].filter(Boolean).join(' · ')} onChange={chooseTruck}
            renderInput={(input) => <TextField {...input} label="Find a truck" placeholder="Search registration, make or model" size="small" />}
          />
        </Grid>
        <Grid item xs={6} md={2}><TextField fullWidth size="small" type="date" label="From" value={draftDates.from} onChange={(e) => setDraftDates({ ...draftDates, from: e.target.value })} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={6} md={2}><TextField fullWidth size="small" type="date" label="To" value={draftDates.to} onChange={(e) => setDraftDates({ ...draftDates, to: e.target.value })} InputLabelProps={{ shrink: true }} error={Boolean(invalidDates)} /></Grid>
        <Grid item xs={12} md={3}><Stack direction="row" spacing={1}>
          <Button variant="contained" disableElevation disabled={!truckId || Boolean(invalidDates)} onClick={() => { setDates(draftDates); setPage(1); }}>Apply</Button>
          <Button onClick={() => { setDates({ from: '', to: '' }); setDraftDates({ from: '', to: '' }); setPage(1); }}>All time</Button>
          <Button aria-label="Refresh history" disabled={!truckId || refreshing} onClick={() => refresh()}><RefreshIcon /></Button>
        </Stack></Grid>
      </Grid>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Dates filter when records were entered (UTC); actual loading, offloading and service dates appear inside each record.</Typography>
    </Card>
    {trucksError && <Alert severity="warning" action={<Button onClick={() => refreshTrucks()}>Retry</Button>} sx={{ mb: 2 }}>{trucksError}</Alert>}
    {!truckId ? <Card sx={{ ...panel, p: 6, textAlign: 'center' }}>
      <LocalShippingIcon sx={{ fontSize: 60, color: 'primary.main', opacity: .5 }} />
      <Typography variant="h6" fontWeight={800} sx={{ mt: 1 }}>Choose a truck to explore its history</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>Search above to see the records for any truck you have access to.</Typography>
    </Card> : <>
      {error && <Alert severity="error" action={<Button onClick={() => refresh()}>Retry</Button>} sx={{ mb: 2 }}>{error}</Alert>}
      {loading || (!history && !error) ? <HistoryLoading /> : history && <>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
          <Avatar variant="rounded" src={vehicle.primaryPhotoUrl || undefined} sx={{ width: 54, height: 54, borderRadius: 3, bgcolor: 'primary.main' }}><LocalShippingIcon /></Avatar>
          <Box sx={{ flex: 1 }}><Typography variant="h5" fontWeight={850}>{vehicle.registrationNumber}</Typography><Typography variant="body2" color="text.secondary">{[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' · ')}</Typography></Box>
          <Chip label={String(vehicle.status || '').replaceAll('_', ' ')} variant="outlined" />
        </Stack>
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          {[[RouteIcon, 'Trips', counts.trips || 0], [BuildIcon, 'Workshop jobs', counts.maintenance || 0], [PersonIcon, 'Driver assignments', counts.drivers || 0], [SpeedIcon, 'Current odometer', `${number(vehicle.currentOdometer)} km`]].map(([Icon, title, value]) => <Grid item xs={6} md={3} key={title}>
            <Card sx={{ ...panel, p: 2 }}><Stack direction="row" spacing={1} alignItems="center"><Icon fontSize="small" color="primary" /><Typography variant="caption" color="text.secondary">{title}</Typography></Stack><Typography variant="h5" fontWeight={800} sx={{ mt: 1 }}>{value}</Typography></Card>
          </Grid>)}
        </Grid>
        <Card sx={{ ...panel, p: 2, mb: 2.5 }}>
          <Typography fontWeight={800} sx={{ mb: 1.5 }}>Financial record</Typography>
          <Grid container spacing={2}>{[['revenue', 'Recorded revenue'], ['expenses', 'Trip expenses'], ['maintenance', 'Maintenance'], ['fines', 'Fines'], ['fuel', 'Fuel']].map(([key, title]) => <Grid key={key} item xs={6} md={2.4}>
            <Typography variant="caption" color="text.secondary">{title}</Typography>
            {(history.finances[key] || []).length ? history.finances[key].map((row) => <Typography key={row.currency} fontWeight={800} color={key === 'revenue' ? 'success.main' : 'text.primary'} sx={{ fontSize: 15, mt: .5 }}>{row.currency} {number(row.amount)}</Typography>) : <Typography sx={{ mt: .5 }} color="text.secondary">Not recorded</Typography>}
          </Grid>)}</Grid>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Recorded totals for the selected dates, including pending, rejected or cancelled entries where present. Categories are separate and may overlap; these are not paid totals or profit.</Typography>
        </Card>
        <Tabs value={category} onChange={(_e, value) => { setCategory(value); setPage(1); }} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', minHeight: 48, fontWeight: 700 } }}>
          {CATEGORIES.map(([key, title]) => <Tab key={key} value={key} label={`${title} (${key === 'all' ? totalCount : counts[key] || 0})`} />)}
        </Tabs>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 2 }}><Typography variant="body2" fontWeight={700}>{number(history.total)} records</Typography><Typography variant="caption" color="text.secondary">Newest first · Expand any record for details</Typography></Stack>
        {!history.records.length ? <Card sx={{ ...panel, p: 5, textAlign: 'center' }}><HistoryIcon color="disabled" sx={{ fontSize: 44 }} /><Typography fontWeight={750} sx={{ mt: 1 }}>No records in this view</Typography><Typography color="text.secondary" variant="body2">Try another category or a wider date range.</Typography></Card> : <Box sx={{ position: 'relative', '&:before': { content: '""', position: 'absolute', left: 18, top: 20, bottom: 30, width: 2, bgcolor: 'divider' } }}>{history.records.map((record) => <HistoryEntry key={record.id} record={record} />)}</Box>}
        {history.total > history.limit && <Stack alignItems="center" sx={{ mt: 2 }}><Pagination page={page} count={Math.ceil(history.total / history.limit)} onChange={(_e, value) => setPage(value)} color="primary" /></Stack>}
      </>}
    </>}
  </Box>;
}
