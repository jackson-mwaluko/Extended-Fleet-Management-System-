import { useState } from 'react';
import { Box, Button, Card, Chip, Dialog, DialogTitle, DialogContent, DialogActions, Grid, Stack, Typography, Tabs, Tab, Alert, Divider } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { alpha } from '@mui/material/styles';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PeopleIcon from '@mui/icons-material/PeopleOutline';
import HotelIcon from '@mui/icons-material/HotelOutlined';
import { Link } from 'react-router-dom';
import { Stat } from '../../components/dashboard/commandUi.jsx';
import { pretty } from './_shared.js';

const number = (v) => v == null ? 'Not set' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
const date = (v) => v ? new Date(v).toLocaleDateString('en-GB') : '—';
const card = { borderRadius: 3, border: '1px solid', borderColor: 'divider', boxShadow: 'none' };

function Metrics({ summary, route = false }) {
  const missingFuel = Number(summary.missingFuelAllocations || 0);
  const missingDistance = Number(summary.missingDistances || 0);
  const distance = route ? summary.distanceKm : summary.totalRouteDistanceKm;
  const items = [
    ['Trucks with active trips', summary.truckCount ?? 0, LocalShippingIcon, `${summary.tripCount || 0} active trips`, 'info'],
    ['Clients', summary.clientCount ?? 0, PeopleIcon, 'Distinct clients in this view', 'info'],
    ['Fuel allocated', `${number(summary.fuelAllocatedLitres || 0)} L`, LocalGasStationIcon, missingFuel ? `${missingFuel} trips have no allocation` : 'Saved trip allocations', missingFuel ? 'warning' : 'info'],
    [route ? 'Route distance' : 'Total route distance', `${distance == null && route ? 'Not set' : `${number(distance || 0)} km`}`, RouteIcon,
      route ? (summary.expectedHours ? `${number(summary.expectedHours)} expected hours` : 'One journey along this route') : `${summary.routeCount || 0} routes · ${missingDistance} without distance`,
      !route && missingDistance ? 'warning' : 'info'],
  ];
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
      {items.map(([label, value, icon, detail, tone]) => (
        <Stat key={label} icon={icon} label={label} value={value} detail={detail} tone={tone} />
      ))}
    </Box>
  );
}

function StopCard({ title, subtitle, children, rest = false }) {
  return <Card sx={{ ...card, p: 2, height: '100%' }}><Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
    {rest ? <HotelIcon color="success" /> : <LocalGasStationIcon color="primary" />}<Box><Typography fontWeight={800}>{title}</Typography><Typography variant="caption" color="text.secondary">{subtitle}</Typography></Box>
  </Stack>{children}</Card>;
}

export default function TripRouteOverview({ data, loading, onOpenTrip, canManageRoutes }) {
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState(0);
  const routes = data?.routes || [];
  const selected = routes.find((r) => r.id === selectedId);
  const columns = [
    { field: 'name', headerName: 'Route / journey', minWidth: 260, flex: 1.6, renderCell: ({ row }) => <Stack justifyContent="center" sx={{ height: '100%', minWidth: 0 }}><Typography fontWeight={800} noWrap>{row.name}</Typography><Typography variant="caption" color="text.secondary" noWrap>{row.configured ? 'Configured route' : 'Recorded route'} · {[row.origin, row.destination].filter(Boolean).join(' → ')}</Typography></Stack> },
    { field: 'truckCount', headerName: 'Trucks', width: 95, type: 'number' },
    { field: 'tripCount', headerName: 'Trips', width: 85, type: 'number' },
    { field: 'clientCount', headerName: 'Clients', width: 95, type: 'number' },
    { field: 'fuelAllocatedLitres', headerName: 'Allocated fuel (L)', width: 165, type: 'number' },
    { field: 'distanceKm', headerName: 'Distance (km)', width: 135, valueFormatter: (v) => number(v) },
    { field: 'createdAt', headerName: 'Created', width: 125, valueFormatter: date },
    { field: 'activeTruckCount', headerName: 'Active trucks', width: 130, renderCell: ({ value }) => <Chip size="small" label={`${value} active`} color={value ? 'info' : 'default'} variant="outlined" /> },
  ];
  const tripColumns = [
    { field: 'truck', headerName: 'Truck number', width: 135 },
    { field: 'client', headerName: 'Client', minWidth: 140, flex: 1 },
    { field: 'driver', headerName: 'Driver', minWidth: 170, flex: 1 },
    { field: 'trailer', headerName: 'Trailer', width: 130 },
    { field: 'status', headerName: 'Status', width: 135, valueFormatter: pretty },
    { field: 'fuelAllocationLitres', headerName: 'Allocated (L)', width: 125, valueFormatter: number },
    { field: 'fuelFilledLitres', headerName: 'Refuelled (L)', width: 125, valueFormatter: number },
    { field: 'number', headerName: 'Trip reference', width: 175 },
    { field: 'createdAt', headerName: 'Created', width: 120, valueFormatter: date },
  ];
  return <>
    <Metrics summary={data?.summary || {}} />
    {!!data?.summary?.trucksWithMultipleActiveTrips && <Alert severity="warning" sx={{ mb: 2 }}>
      {data.summary.trucksWithMultipleActiveTrips} trucks have multiple existing active trips. Open their trip records and close delivered trips with the driver or TC. New trips for these trucks are blocked until all existing trips are closed.
    </Alert>}
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
      Only active trips are shown. Each truck must finish its current trip before another can be created. Delivered cargo remains active until the driver or TC closes the trip. <Link to="/fleet/vehicles">View truck register</Link>
    </Typography>
    <Card sx={{ ...card, overflow: 'hidden' }}>
      <Stack direction="row" justifyContent="space-between" sx={{ px: 2.5, py: 2 }}><Box><Typography variant="h6" fontWeight={800}>Routes & assigned trucks</Typography><Typography variant="body2" color="text.secondary">Open a route to view clients, truck movements and journey stops.</Typography></Box><Chip label={`${routes.length} routes`} color="primary" variant="outlined" /></Stack>
      <Box sx={{ height: 560 }}><DataGrid rows={routes} columns={columns} loading={loading} rowHeight={70} disableRowSelectionOnClick onRowClick={({ row }) => { setSelectedId(row.id); setTab(0); }} pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} sx={{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' } }} /></Box>
    </Card>
    <Dialog open={!!selected} onClose={() => setSelectedId(null)} maxWidth="xl" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      {selected && <><DialogTitle sx={{ background: (t) => `linear-gradient(120deg, ${alpha(t.palette.primary.main, 0.13)}, ${alpha(t.palette.success.main, 0.06)})`, py: 2.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center"><Box><Typography variant="h5" fontWeight={900}>{selected.name}</Typography><Typography variant="body2" color="text.secondary">{[selected.origin, selected.destination].filter(Boolean).join(' → ')} · {selected.createdAtLabel}: {date(selected.createdAt)}</Typography></Box><Chip label={selected.configured ? 'Configured route' : 'Recorded route'} color={selected.configured ? 'success' : 'default'} /></Stack>
      </DialogTitle><DialogContent sx={{ pt: '20px !important' }}>
        <Metrics summary={selected} route />
        {!selected.configured && <Alert severity="info" sx={{ mb: 2 }}>This route comes from saved trip locations. Configure the route with matching start and destination to connect its distance, fuel stations and rest stops.</Alert>}
        <Tabs value={tab} onChange={(_, value) => setTab(value)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2 }}><Tab label={`Trucks & trips (${selected.tripCount})`} /><Tab label={`Clients (${selected.clientCount})`} /><Tab label="Fuel & rest stops" /></Tabs>
        {tab === 0 && <Box sx={{ height: 430 }}><DataGrid rows={selected.trips} columns={tripColumns} disableRowSelectionOnClick onRowClick={({ row }) => onOpenTrip(row.id, row.tripKind)} pageSizeOptions={[10, 25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 10 } } }} sx={{ '& .MuiDataGrid-row': { cursor: 'pointer' } }} /></Box>}
        {tab === 1 && <Grid container spacing={2}>{selected.clients.length ? selected.clients.map((client) => <Grid item xs={12} md={6} key={client.name}><Card sx={{ ...card, p: 2 }}><Typography fontWeight={800}>{client.name}</Typography><Typography color="text.secondary" variant="body2" sx={{ mb: 1 }}>{client.truckCount} trucks · {client.tripCount} trips · {number(client.fuelAllocatedLitres)} L allocated</Typography><Stack direction="row" flexWrap="wrap" gap={0.5}>{client.trucks.map((truck) => <Chip key={truck} label={truck} size="small" />)}</Stack></Card></Grid>) : <Grid item xs={12}><Alert severity="info">No clients recorded for these trips.</Alert></Grid>}</Grid>}
        {tab === 2 && <Stack spacing={2}>
          <Typography fontWeight={800}>Route refuelling plan</Typography>
          <Grid container spacing={2}>{selected.refuelPoints.length ? selected.refuelPoints.map((p) => <Grid item xs={12} md={4} key={p.id}><StopCard title={`${p.sequence}. ${p.locationName}`} subtitle={[p.stationName, p.region, p.country].filter(Boolean).join(' · ')}><Typography variant="body2">{number(p.expectedLitres)} L planned · {number(p.distanceFromOriginKm)} km from start</Typography>{p.notes && <Typography variant="body2" color="text.secondary">{p.notes}</Typography>}</StopCard></Grid>) : <Grid item xs={12}><Alert severity="info">No route refuelling points configured.</Alert></Grid>}</Grid>
          <Typography fontWeight={800}>Parking & overnight rest</Typography>
          <Grid container spacing={2}>{selected.restStops.length ? selected.restStops.map((p, i) => <Grid item xs={12} md={4} key={i}><StopCard rest title={p.locationName} subtitle={[pretty(p.type), p.dayNumber ? `Day ${p.dayNumber}` : '', p.country].filter(Boolean).join(' · ')}>{p.distanceFromOriginKm != null && <Typography variant="body2">{number(p.distanceFromOriginKm)} km from start</Typography>}<Typography variant="body2" color="text.secondary">{p.notes || 'No additional instructions'}</Typography></StopCard></Grid>) : <Grid item xs={12}><Alert severity="info">No approved rest or parking stops configured for this route.</Alert></Grid>}</Grid>
          <Divider /><Typography fontWeight={800}>Truck fuel plans & recorded refuelling</Typography>
          <Typography variant="body2" color="text.secondary">{number(selected.fuelFilledLitres)} L recorded across these trips. A planned stop does not confirm a refuelling event.</Typography>
          {selected.trips.filter((t) => t.fuelPoints.length || t.fuelTransactions.length).map((trip) => <Card key={trip.id} sx={{ ...card, p: 2 }}><Typography fontWeight={800}>{trip.truck || 'Unassigned truck'} · {trip.client || 'Client not recorded'}</Typography><Typography variant="caption" color="text.secondary">{trip.number}</Typography>
            {trip.fuelPoints.map((p) => <Typography key={p.id} variant="body2">Planned: {p.locationName}{p.stationName ? ` · ${p.stationName}` : ''} · {number(p.expectedLitres)} L{p.notes ? ` · ${p.notes}` : ''}</Typography>)}
            {trip.fuelTransactions.map((f) => <Typography key={f.id} variant="body2" color="success.main">Refuelled: {f.stationName || 'Station not recorded'} · {number(f.litres)} L · {date(f.filledAt)}</Typography>)}
          </Card>)}
          {!selected.trips.some((t) => t.fuelPoints.length || t.fuelTransactions.length) && <Alert severity="info">No trip-specific fuel stops or refuelling transactions recorded.</Alert>}
        </Stack>}
      </DialogContent><DialogActions sx={{ px: 3, pb: 2 }}>{canManageRoutes && <Button component={Link} to={`/fleet/routes?${new URLSearchParams(selected.routeId ? { edit: selected.routeId } : { configure: '1', companyId: selected.companyId, name: selected.name, origin: selected.origin, destination: selected.destination })}`}>Configure routes & stops</Button>}<Button onClick={() => setSelectedId(null)}>Close</Button></DialogActions></>}
    </Dialog>
  </>;
}
