import { useState } from 'react';
import { Box, Button, Card, Chip, DialogContent, Grid, Stack, Typography, Tabs, Tab, Alert, Divider } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import { alpha } from '@mui/material/styles';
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

function Metrics({ summary }) {
  const items = [
    ['Active trucks', summary.truckCount ?? 0, LocalShippingIcon, summary.tripCount ? `${summary.tripCount} trips` : null, 'info'],
    ['Clients', summary.clientCount ?? 0, PeopleIcon, null, 'info'],
  ];
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(2, minmax(0, 280px))' }, gap: 1.25, mb: 1.5 }}>
      {items.map(([label, value, icon, detail, tone]) => (
        <Stat
          key={label}
          icon={icon}
          label={label}
          value={value}
          detail={detail ? <Typography variant="caption" color="text.secondary">{detail}</Typography> : null}
          tone={tone}
        />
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
    { field: 'name', headerName: 'Route', minWidth: 260, flex: 1.6, renderCell: ({ row }) => <Stack justifyContent="center" sx={{ height: '100%', minWidth: 0 }}><Typography fontWeight={800} noWrap>{row.name}</Typography><Typography variant="caption" color="text.secondary" noWrap>{[row.origin, row.destination].filter(Boolean).join(' → ') || '—'}</Typography></Stack> },
    { field: 'truckCount', headerName: 'Trucks', width: 95, type: 'number' },
    { field: 'tripCount', headerName: 'Trips', width: 85, type: 'number' },
    { field: 'clientCount', headerName: 'Clients', width: 95, type: 'number' },
    { field: 'createdAt', headerName: 'Created', width: 125, valueFormatter: date },
    { field: 'activeTruckCount', headerName: 'Active', width: 100, renderCell: ({ value }) => <Chip size="small" label={value || 0} color={value ? 'info' : 'default'} variant="outlined" /> },
  ];
  const tripColumns = [
    { field: 'truck', headerName: 'Truck number', width: 135 },
    { field: 'client', headerName: 'Client', minWidth: 140, flex: 1 },
    { field: 'driver', headerName: 'Driver', minWidth: 170, flex: 1 },
    { field: 'trailer', headerName: 'Trailer', width: 130 },
    { field: 'status', headerName: 'Status', width: 135, valueFormatter: pretty },
    { field: 'number', headerName: 'Trip', width: 175 },
    { field: 'createdAt', headerName: 'Created', width: 120, valueFormatter: date },
  ];
  return <>
    <Metrics summary={data?.summary || {}} />
    {!!data?.summary?.trucksWithMultipleActiveTrips && <Alert severity="warning" sx={{ mb: 1.5 }}>
      {data.summary.trucksWithMultipleActiveTrips} truck(s) have more than one open trip. Close delivered trips before creating new ones.
    </Alert>}
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
      Active trips only. One open trip per truck. <Link to="/fleet/vehicles">Truck register</Link>
    </Typography>
    <Card sx={{ ...card, overflow: 'hidden' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2.5, py: 1.75 }}>
        <Typography variant="h6" fontWeight={800}>Routes</Typography>
        <Chip size="small" label={routes.length} color="primary" variant="outlined" />
      </Stack>
      <Box sx={{ height: 560 }}><DataGrid rows={routes} columns={columns} loading={loading} rowHeight={70} disableRowSelectionOnClick onRowClick={({ row }) => { setSelectedId(row.id); setTab(0); }} pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} sx={{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' } }} /></Box>
    </Card>
    <Dialog open={!!selected} onClose={() => setSelectedId(null)} maxWidth="xl" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      {selected && <><DialogTitle sx={{ background: (t) => `linear-gradient(120deg, ${alpha(t.palette.primary.main, 0.13)}, ${alpha(t.palette.success.main, 0.06)})`, py: 2.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center"><Box><Typography variant="h5" fontWeight={900}>{selected.name}</Typography><Typography variant="body2" color="text.secondary">{[selected.origin, selected.destination].filter(Boolean).join(' → ')} · {selected.createdAtLabel}: {date(selected.createdAt)}</Typography></Box><Chip label={selected.configured ? 'Configured route' : 'Recorded route'} color={selected.configured ? 'success' : 'default'} /></Stack>
      </DialogTitle><DialogContent sx={{ pt: '20px !important' }}>
        <Metrics summary={selected} />
        {!selected.configured && <Alert severity="info" sx={{ mb: 2 }}>Recorded from trip locations. Match start and destination in Routes to link stops.</Alert>}
        <Tabs value={tab} onChange={(_, value) => setTab(value)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2 }}><Tab label={`Trips (${selected.tripCount})`} /><Tab label={`Clients (${selected.clientCount})`} /><Tab label="Stops" /></Tabs>
        {tab === 0 && <Box sx={{ height: 430 }}><DataGrid rows={selected.trips} columns={tripColumns} disableRowSelectionOnClick onRowClick={({ row }) => onOpenTrip(row.id, row.tripKind)} pageSizeOptions={[10, 25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 10 } } }} sx={{ '& .MuiDataGrid-row': { cursor: 'pointer' } }} /></Box>}
        {tab === 1 && <Grid container spacing={2}>{selected.clients.length ? selected.clients.map((client) => <Grid item xs={12} md={6} key={client.name}><Card sx={{ ...card, p: 2 }}><Typography fontWeight={800}>{client.name}</Typography><Typography color="text.secondary" variant="body2" sx={{ mb: 1 }}>{client.truckCount} trucks · {client.tripCount} trips</Typography><Stack direction="row" flexWrap="wrap" gap={0.5}>{client.trucks.map((truck) => <Chip key={truck} label={truck} size="small" />)}</Stack></Card></Grid>) : <Grid item xs={12}><Alert severity="info">No clients on this route.</Alert></Grid>}</Grid>}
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
