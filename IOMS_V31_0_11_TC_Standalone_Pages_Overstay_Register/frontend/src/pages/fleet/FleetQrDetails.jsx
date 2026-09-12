import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider, Grid,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import { api } from '../../api/client.js';

import { pretty, vehicleStatusColor } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';

const fmtDate = (v) => v ? new Date(v).toLocaleString() : '—';
const number = (v, suffix = '') => v === null || v === undefined ? '—' : `${Number(v).toLocaleString()}${suffix}`;
const ownerLabel = (record) => record?.ownerName || pretty(record?.ownershipType) || 'Not recorded';

export default function FleetQrDetails() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true); setError('');
    api.get(`/fleet/qr/scan/${encodeURIComponent(token)}`)
      .then((r) => setData(r.data?.data || null))
      .catch((e) => setError(e.response?.data?.message || 'Unable to open this Fleet QR record.'))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) return <Box sx={{ minHeight: 420, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={pageSx}><PageHero title="Fleet QR details" /><Alert severity="error" action={<Button color="inherit" onClick={() => navigate('/fleet/qr-scanner')}>Scanner</Button>}>{error}</Alert></Box>;
  if (!data) return null;

  if (data.entityType === 'TRAILER') {
    const t = data.trailer || {};
    return (
      <Box sx={pageSx}>
        <PageHero
          title={t.registrationNumber || 'Trailer'}
          subtitle="Authorised trailer QR operational view"
          action={<Stack direction="row" spacing={1}><Button startIcon={<ArrowBackIcon />} onClick={() => navigate(-1)}>Back</Button><Button variant="outlined" startIcon={<PublicIcon />} onClick={() => navigate(`/fleet/qr/${token}`)}>Public view</Button></Stack>}
        />
        <IdentityHero record={t} type="Trailer" />
        <Grid container spacing={2.25}>
          <Grid item xs={12} md={7}><InfoCard title="Trailer profile" icon={LocalShippingIcon} rows={[
            ['Registration', t.registrationNumber], ['Type', pretty(t.trailerType)],
            ['Make / model', [t.make, t.model].filter(Boolean).join(' ')], ['Year', t.year], ['Status', pretty(t.status)],
            ['Payload capacity', number(t.payloadCapacity, ' kg')], ['Axles', t.axles], ['Chassis number', t.chassisNumber],
            ['Owner', ownerLabel(t)], ['Ownership type', pretty(t.ownershipType)],
          ]} /></Grid>
          <Grid item xs={12} md={5}><InfoCard title="Current truck" icon={LocalShippingIcon} rows={data.currentVehicle ? [
            ['Registration', data.currentVehicle.registrationNumber], ['Chassis number', data.currentVehicle.chassisNumber],
            ['Owner', ownerLabel(data.currentVehicle)], ['Status', pretty(data.currentVehicle.status)],
          ] : [['Assignment', 'Not currently hooked']]} /></Grid>
        </Grid>
      </Box>
    );
  }

  const v = data.vehicle || {};
  const trip = data.activeTrip;
  const driver = data.driver;
  const fuel = data.fuelTotals || {};
  return (
    <Box>
      <PageHero
        title={v.registrationNumber || 'Truck'}
        subtitle="Secure operational details opened from the permanent Fleet QR code"
        action={<Stack direction="row" spacing={1}><Button startIcon={<ArrowBackIcon />} onClick={() => navigate(-1)}>Back</Button><Button variant="outlined" startIcon={<PublicIcon />} onClick={() => navigate(`/fleet/qr/${token}`)}>Public view</Button></Stack>}
      />

      <IdentityHero record={v} type="Truck" />

      <Grid container spacing={2} sx={{ mb: 2.25 }}>
        <Grid item xs={6} md={3}><Metric label="Vehicle status" value={<Chip size="small" color={vehicleStatusColor(v.status)} label={pretty(v.status)} />} /></Grid>
        <Grid item xs={6} md={3}><Metric label="Active trip" value={trip?.number || 'None'} /></Grid>
        <Grid item xs={6} md={3}><Metric label="Last location" value={data.lastLocation ? `${data.lastLocation.gpsLat}, ${data.lastLocation.gpsLng}` : 'No ping'} /></Grid>
        <Grid item xs={6} md={3}><Metric label="QR scans" value={data.qr?.scanCount ?? 0} /></Grid>
      </Grid>

      <Grid container spacing={2.25}>
        <Grid item xs={12} lg={6}>
          <Stack spacing={2.25}>
            <InfoCard title="Truck profile" icon={LocalShippingIcon} rows={[
              ['Registration', v.registrationNumber], ['Make / model', [v.make, v.model].filter(Boolean).join(' ')],
              ['Year / colour', [v.year, v.colour].filter(Boolean).join(' / ')], ['Chassis number', v.chassisNumber],
              ['Owner', ownerLabel(v)], ['Ownership type', pretty(v.ownershipType)], ['Engine number', v.engineNumber],
              ['Odometer', number(v.currentOdometer, ' km')], ['Standard consumption', number(v.kmPerLitre, ' km/L')],
              ['Tracker device', v.trackerDeviceId],
            ]} />
            <InfoCard title="Driver and coordinator" icon={PersonIcon} rows={[
              ['Driver', driver?.displayName || 'Not assigned'], ['Employee number', driver?.employee?.employeeNo],
              ['Phone', driver?.employee?.personalPhone || driver?.externalPhone], ['Licence', driver?.licenceNumber],
              ['Licence class', driver?.licenceClass], ['Licence expiry', driver?.licenceExpiry ? new Date(driver.licenceExpiry).toLocaleDateString() : null],
              ['Driver status', pretty(driver?.opStatus)], ['Coordinator', data.coordinator ? `${data.coordinator.firstName} ${data.coordinator.lastName}` : 'Not assigned'],
              ['Coordinator phone', data.coordinator?.personalPhone],
            ]} />
            <InfoCard title="Trailer" icon={LocalShippingIcon} rows={data.trailer ? [
              ['Registration', data.trailer.registrationNumber], ['Type', pretty(data.trailer.trailerType)],
              ['Chassis number', data.trailer.chassisNumber], ['Owner', ownerLabel(data.trailer)], ['Status', pretty(data.trailer.status)],
            ] : [['Assignment', 'No trailer currently hooked']]} />
          </Stack>
        </Grid>

        <Grid item xs={12} lg={6}>
          <Stack spacing={2.25}>
            <InfoCard title="Current trip" icon={RouteIcon} rows={trip ? [
              ['Trip number', trip.number], ['Status', pretty(trip.status)], ['Client', trip.client?.name],
              ['Route', trip.route?.name || `${trip.origin || ''} → ${trip.destination || ''}`], ['Cargo', trip.cargoDescription],
              ['Loading point', trip.loadingPoint], ['Offloading point', trip.offloadingPoint],
              ['Expected departure', fmtDate(trip.expectedDeparture)], ['Expected arrival', fmtDate(trip.expectedArrival)],
              ['Fuel allocation', number(trip.fuelAllocationLitres, ' L')], ['Safety cleared', trip.safetyCleared ? 'Yes' : 'No'],
            ] : [['Status', 'No active trip']]} />
            <InfoCard title="Fuel summary" icon={LocalGasStationIcon} rows={[
              ['Transactions', fuel._count?._all ?? 0], ['Total litres recorded', number(fuel._sum?.litres, ' L')],
              ['Total fuel cost', fuel._sum?.totalAmount === null || fuel._sum?.totalAmount === undefined ? '—' : `TZS ${Number(fuel._sum.totalAmount).toLocaleString()}`],
            ]} />
            <InfoCard title="Safety and workshop" icon={BuildIcon} rows={[
              ['Latest safety status', pretty(data.lastSafety?.status || 'NOT RECORDED')], ['Critical failures', data.lastSafety?.criticalFailures ?? 0],
              ['Open vehicle issues', data.openIssues?.length || 0], ['Open workshop jobs', data.workshopJobs?.length || 0],
              ['Last patrol check', fmtDate(data.patrolHistory?.[0]?.createdAt)],
            ]} />
          </Stack>
        </Grid>
      </Grid>

      <Card sx={{ mt: 2.25 }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><FactCheckIcon color="primary" /><Typography fontWeight={800}>Compliance documents</Typography></Stack>
          <Divider sx={{ mb: 1 }} />
          {!data.compliance?.length ? <Typography variant="body2" color="text.secondary">No compliance documents recorded.</Typography> : (
            <Table size="small">
              <TableHead><TableRow><TableCell>Document</TableCell><TableCell>Number</TableCell><TableCell>Expiry</TableCell><TableCell>Trip blocker</TableCell></TableRow></TableHead>
              <TableBody>{data.compliance.map((doc) => <TableRow key={doc.id}><TableCell>{pretty(doc.kind)}</TableCell><TableCell>{doc.number || '—'}</TableCell><TableCell>{doc.expiryDate ? new Date(doc.expiryDate).toLocaleDateString() : '—'}</TableCell><TableCell>{doc.blocksTrip ? 'Yes' : 'No'}</TableCell></TableRow>)}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {trip?.route?.refuelPoints?.length > 0 && (
        <Card sx={{ mt: 2.25 }}><CardContent>
          <Typography fontWeight={800} sx={{ mb: 1 }}>Planned refuelling points</Typography>
          <Table size="small"><TableHead><TableRow><TableCell>#</TableCell><TableCell>Location</TableCell><TableCell>Station</TableCell><TableCell>Distance</TableCell><TableCell>Expected litres</TableCell></TableRow></TableHead>
            <TableBody>{trip.route.refuelPoints.map((p) => <TableRow key={p.id}><TableCell>{p.sequence}</TableCell><TableCell>{p.locationName}</TableCell><TableCell>{p.stationName || '—'}</TableCell><TableCell>{number(p.distanceFromOriginKm, ' km')}</TableCell><TableCell>{number(p.expectedLitres, ' L')}</TableCell></TableRow>)}</TableBody>
          </Table>
        </CardContent></Card>
      )}
    </Box>
  );
}

function IdentityHero({ record, type }) {
  return <Card sx={{ mb: 2.25, overflow: 'hidden', background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}18, ${t.palette.secondary.main}12)` }}>
    <CardContent sx={{ py: 2.25 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
        <Box sx={{ width: 58, height: 58, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: 'primary.contrastText', boxShadow: 3 }}><BadgeIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}><Typography variant="overline" color="text.secondary">Primary {type.toLowerCase()} identifier</Typography><Typography variant="h4" fontWeight={900} lineHeight={1.05}>{record.registrationNumber || 'Not recorded'}</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{[record.make, record.model, record.year].filter(Boolean).join(' · ') || `${type} profile`}</Typography></Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap><Chip label={`Chassis: ${record.chassisNumber || 'Not set'}`} variant="outlined" /><Chip label={`Owner: ${ownerLabel(record)}`} variant="outlined" /></Stack>
      </Stack>
    </CardContent>
  </Card>;
}

function Metric({ label, value }) {
  return <Card sx={{ height: '100%', background: (t) => `linear-gradient(145deg, ${t.palette.background.paper}, ${t.palette.primary.main}08)` }}><CardContent><Typography variant="caption" color="text.secondary">{label}</Typography><Box sx={{ mt: 0.5, fontWeight: 800 }}>{value}</Box></CardContent></Card>;
}

function InfoCard({ title, icon: Icon, rows }) {
  return <Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: 'primary.contrastText' }}><Icon fontSize="small" /></Box><Typography fontWeight={800}>{title}</Typography></Stack><Divider sx={{ my: 1.5 }} /><Stack spacing={1}>{rows.map(([label, value]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2}><Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{value === null || value === undefined || value === '' ? '—' : value}</Typography></Stack>)}</Stack></CardContent></Card>;
}
