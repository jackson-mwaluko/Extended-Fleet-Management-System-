/*
 * What a signed-in user sees after scanning a truck's (or trailer's) permanent
 * QR code: the vehicle, its crew, its trip, its documents and its health, at a
 * glance. GET /fleet/qr/scan/:token. Brand colours come from Settings.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Box, Button, IconButton, Skeleton, Stack, Tooltip, Typography, alpha } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2Rounded';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import { api } from '../../api/client.js';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { useBrand } from '../../theme/brand.js';
import { FigureTile } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';

const GREEN = '#16a34a';
const AMBER = '#d97706';
const RED = '#dc2626';
const SLATE = '#64748b';
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (v) => (v ? new Date(v).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const number = (v, suffix = '') => (v === null || v === undefined || v === '' ? '—' : `${Number(v).toLocaleString()}${suffix}`);
const ownerLabel = (record) => record?.ownerName || pretty(record?.ownershipType) || 'Not recorded';
const tel = (v) => (v ? `tel:${String(v).replace(/\s+/g, '')}` : undefined);
const STATUS_COLOUR = { AVAILABLE: GREEN, ASSIGNED: '#2563eb', LOADING: '#2563eb', LOADED: '#2563eb', IN_TRANSIT: '#4f46e5', OFFLOADING: '#2563eb', UNDER_MAINTENANCE: AMBER, BREAKDOWN: RED, ACCIDENT: RED, SUSPENDED: SLATE, OUT_OF_SERVICE: SLATE, RETIRED: SLATE };

/** A document's state from its expiry date: expired, due within 30 days, valid, or no date. Exported for the tests. */
export function documentState(expiryDate, now = new Date()) {
  if (!expiryDate) return { label: 'No expiry', color: SLATE };
  const days = Math.ceil((new Date(expiryDate) - now) / 864e5);
  if (days < 0) return { label: `Expired ${-days}d ago`, color: RED };
  if (days <= 30) return { label: `${days}d left`, color: AMBER };
  return { label: 'Valid', color: GREEN };
}

function Pill({ children, color, solid = false }) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: solid ? '#fff' : color, bgcolor: solid ? color : alpha(color, 0.12) }}>{children}</Box>;
}

function Card({ icon: Icon, title, action, children, sx }) {
  const B = useBrand();
  return (
    <Box sx={{ p: { xs: 2, md: 2.25 }, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', minWidth: 0, ...sx }}>
      <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', flexShrink: 0, color: B.main, bgcolor: alpha(B.main, 0.1) }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Typography sx={{ flex: 1, fontSize: 16, fontWeight: 900 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** Label-and-value tiles in a two-column grid; blanks show as a dash. */
function Facts({ rows }) {
  return (
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
      {rows.map(([label, value]) => {
        const empty = value === null || value === undefined || value === '';
        return (
          <Box key={label} sx={{ px: 1.25, py: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), minWidth: 0 }}>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
            <Typography sx={{ fontSize: 14, fontWeight: 800, color: empty ? 'text.disabled' : 'text.primary', wordBreak: 'break-word' }}>{empty ? '—' : value}</Typography>
          </Box>
        );
      })}
    </Box>
  );
}

function Person({ picture, icon: Icon, role, name, lines = [], phone }) {
  const B = useBrand();
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
      <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: B.main, bgcolor: alpha(B.main, 0.1), overflow: 'hidden' }}>
        {picture ? <Box component="img" src={picture} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Icon />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.05em' }}>{role}</Typography>
        <Typography sx={{ fontSize: 14.5, fontWeight: 900, color: name ? 'text.primary' : 'text.secondary' }} noWrap>{name || 'Not assigned'}</Typography>
        {lines.filter(Boolean).length > 0 && <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{lines.filter(Boolean).join(' · ')}</Typography>}
      </Box>
      {phone && (
        <Tooltip title={`Call ${phone}`}>
          <IconButton component="a" href={tel(phone)} aria-label={`Call ${name || role}`} sx={{ color: '#fff', bgcolor: GREEN, '&:hover': { bgcolor: '#15803d' } }}><PhoneIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
    </Stack>
  );
}

/** The vehicle on the brand colour: picture, number, what it is, and where to go next. */
function Banner({ picture, number: reg, subtitle, kind, status, pills, actions }) {
  const B = useBrand();
  const statusColor = STATUS_COLOUR[status] || SLATE;
  return (
    <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '20px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}` }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -90, right: '18%', width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.22), transparent 62%)' }} />
      <Box sx={{ position: 'relative', display: 'grid', alignItems: 'center', gap: 1.5, px: { xs: 2, md: 2.25 }, py: { xs: 1.75, md: 1.5 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto' } }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.5 }} flexWrap="wrap" useFlexGap>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(255,255,255,.2)', border: '1px solid rgba(255,255,255,.3)' }}>
              <QrCodeIcon sx={{ fontSize: 15 }} />{kind} QR
            </Box>
            {status && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: statusColor, bgcolor: '#fff' }}><Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: statusColor }} />{pretty(status)}</Box>}
            {pills}
          </Stack>
          <Typography component="h1" sx={{ fontSize: { xs: 24, md: 28 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>{reg || 'Not recorded'}</Typography>
          <Typography sx={{ fontSize: 13, opacity: 0.9, mt: 0.2 }}>{subtitle}</Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ justifySelf: { md: 'end' } }} flexWrap="wrap" useFlexGap>{actions}</Stack>
      </Box>
    </Box>
  );
}

const ghost = { borderRadius: '12px', height: 38, textTransform: 'none', fontWeight: 800, color: '#fff', bgcolor: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.28)', '&:hover': { bgcolor: 'rgba(255,255,255,.26)' } };

export default function FleetQrDetails() {
  const B = useBrand();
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

  if (loading) {
    return (
      <Box sx={pageSx} aria-busy="true" aria-label="Loading QR details">
        <Skeleton variant="rounded" height={96} sx={{ borderRadius: '20px', mb: 2 }} />
        <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={84} sx={{ borderRadius: '16px' }} />)}</Box>
        <Skeleton variant="rounded" height={300} sx={{ borderRadius: '20px' }} />
      </Box>
    );
  }
  if (error) return <Box sx={pageSx}><Alert severity="error" sx={{ borderRadius: '14px' }} action={<Button color="inherit" onClick={() => navigate(-1)}>Back</Button>}>{error}</Alert></Box>;
  if (!data) return null;

  const back = <Button key="back" startIcon={<ArrowBackIcon />} onClick={() => navigate(-1)} sx={ghost}>Back</Button>;
  const publicView = <Button key="public" startIcon={<PublicIcon />} onClick={() => navigate(`/fleet/qr/${token}`)} sx={ghost}>Public view</Button>;

  if (data.entityType === 'TRAILER') {
    const t = data.trailer || {};
    const truck = data.currentVehicle;
    return (
      <Box sx={pageSx}>
        <Banner picture={TRAILER_PICTURE} number={t.registrationNumber} kind="Trailer" status={t.status}
          subtitle={[pretty(t.trailerType), [t.make, t.model].filter(Boolean).join(' '), t.year].filter(Boolean).join(' · ') || 'Trailer'}
          actions={[back, publicView]} />
        <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1.4fr) minmax(0,1fr)' } }}>
          <Card icon={RvHookupIcon} title="Trailer profile">
            <Facts rows={[
              ['Registration', t.registrationNumber], ['Type', pretty(t.trailerType)], ['Make / model', [t.make, t.model].filter(Boolean).join(' ')], ['Year', t.year],
              ['Payload capacity', number(t.payloadCapacity, ' kg')], ['Axles', t.axles], ['Chassis number', t.chassisNumber], ['Owner', ownerLabel(t)],
            ]} />
          </Card>
          <Card icon={LocalShippingIcon} title="Hooked to" action={truck?.id ? <Button size="small" endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/vehicles/${truck.id}`)} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800, color: B.main }}>Open truck</Button> : null}>
            {truck ? (
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 90, objectFit: 'contain' }} />
                <Box>
                  <Typography sx={{ fontSize: 22, fontWeight: 900 }}>{truck.registrationNumber}</Typography>
                  <Pill color={STATUS_COLOUR[truck.status] || SLATE}>{pretty(truck.status)}</Pill>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>Owner: {ownerLabel(truck)}</Typography>
                </Box>
              </Stack>
            ) : <Typography sx={{ py: 2, color: 'text.secondary', fontWeight: 600 }}>Not hooked to a truck right now.</Typography>}
          </Card>
        </Box>
      </Box>
    );
  }

  const v = data.vehicle || {};
  const trip = data.activeTrip;
  const driver = data.driver;
  const fuel = data.fuelTotals || {};
  const docs = data.compliance || [];
  const docStates = docs.map((d) => documentState(d.expiryDate));
  const expired = docStates.filter((d) => d.color === RED).length;
  const openIssues = data.openIssues?.length || 0;
  const openJobs = data.workshopJobs?.length || 0;
  const safety = data.lastSafety;
  const loc = data.lastLocation;
  const truckPhoto = Array.isArray(v.photos) ? (typeof v.photos[0] === 'string' ? v.photos[0] : v.photos[0]?.url) || null : null;

  return (
    <Box sx={pageSx}>
      <Banner picture={truckPhoto || TRACTOR_PICTURE} number={v.registrationNumber} kind="Truck" status={v.status}
        subtitle={[[v.make, v.model].filter(Boolean).join(' '), v.year, `Owner: ${ownerLabel(v)}`].filter(Boolean).join(' · ')}
        pills={trip ? <Box component="span" sx={{ px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(255,255,255,.2)' }}>On trip {trip.number}</Box> : null}
        actions={[
          v.id && <Button key="open" variant="contained" disableElevation endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/vehicles/${v.id}`)} sx={{ borderRadius: '12px', height: 38, textTransform: 'none', fontWeight: 850, color: B.main, bgcolor: '#fff', '&:hover': { bgcolor: '#fff' } }}>Open truck</Button>,
          back, publicView,
        ].filter(Boolean)} />

      <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' } }}>
        <FigureTile icon={RouteIcon} color={trip ? '#4f46e5' : SLATE} value={trip ? trip.number : 'None'} label="Active trip" hint={trip ? pretty(trip.status) : 'Not on a trip'} />
        <FigureTile icon={PlaceIcon} color={loc ? '#0891b2' : SLATE} value={loc ? fmtDateTime(loc.createdAt || loc.at) : 'No ping'} label="Last location" hint={loc ? `${Number(loc.gpsLat).toFixed(4)}, ${Number(loc.gpsLng).toFixed(4)}` : 'No GPS position received'} />
        <FigureTile icon={FactCheckIcon} color={expired ? RED : docs.length ? GREEN : SLATE} value={expired ? `${expired} expired` : docs.length ? 'All valid' : 'None'} label="Documents" hint={`${docs.length} on record`} />
        <FigureTile icon={QrCodeIcon} color={B.main} value={data.qr?.scanCount ?? 0} label="QR scans" hint="Times this code has been scanned" />
      </Box>

      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1.25fr) minmax(0,1fr)' } }}>
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Card icon={PersonIcon} title="Crew">
            <Stack spacing={1}>
              <Person icon={PersonIcon} role="Driver" name={driver?.displayName} phone={driver?.employee?.personalPhone || driver?.externalPhone}
                lines={[driver?.employee?.employeeNo, driver?.licenceNumber ? `Licence ${driver.licenceNumber}${driver.licenceClass ? ` (${driver.licenceClass})` : ''}` : null, driver?.licenceExpiry ? `expires ${fmtDate(driver.licenceExpiry)}` : null]} />
              <Person icon={SupportAgentIcon} role="Transport Coordinator" name={data.coordinator ? `${data.coordinator.firstName} ${data.coordinator.lastName}` : null} phone={data.coordinator?.personalPhone} />
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: alpha(B.main, 0.08) }}><Box component="img" src={TRAILER_PICTURE} alt="" aria-hidden sx={{ width: 36, objectFit: 'contain' }} /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.05em' }}>Trailer</Typography>
                  <Typography sx={{ fontSize: 14.5, fontWeight: 900, color: data.trailer ? 'text.primary' : 'text.secondary' }}>{data.trailer?.registrationNumber || 'No trailer hooked'}</Typography>
                  {data.trailer && <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[pretty(data.trailer.trailerType), pretty(data.trailer.status)].filter(Boolean).join(' · ')}</Typography>}
                </Box>
              </Stack>
            </Stack>
          </Card>

          <Card icon={LocalShippingIcon} title="Truck profile">
            <Facts rows={[
              ['Make / model', [v.make, v.model].filter(Boolean).join(' ')], ['Year / colour', [v.year, v.colour].filter(Boolean).join(' / ')],
              ['Chassis number', v.chassisNumber], ['Engine number', v.engineNumber],
              ['Odometer', v.currentOdometer != null ? number(v.currentOdometer, ' km') : null], ['Standard consumption', v.kmPerLitre != null ? number(v.kmPerLitre, ' km/L') : null],
              ['Ownership', pretty(v.ownershipType)], ['Tracker device', v.trackerDeviceId],
            ]} />
          </Card>
        </Stack>

        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Card icon={RouteIcon} title="Current trip" action={trip ? <Pill color="#4f46e5">{pretty(trip.status)}</Pill> : null}>
            {!trip ? (
              <Stack alignItems="center" spacing={0.5} sx={{ py: 2.5 }}>
                <RouteIcon sx={{ fontSize: 30, color: 'text.disabled' }} />
                <Typography sx={{ fontWeight: 700, color: 'text.secondary' }}>Not on a trip</Typography>
              </Stack>
            ) : (
              <>
                <Stack direction="row" spacing={1.25} alignItems="stretch" sx={{ mb: 1.5 }}>
                  <Stack alignItems="center" sx={{ pt: 0.5 }}>
                    <Box sx={{ width: 12, height: 12, borderRadius: '50%', border: '3px solid', borderColor: B.main }} />
                    <Box sx={{ flex: 1, width: 2, my: 0.5, bgcolor: alpha(B.main, 0.3) }} />
                    <PlaceIcon sx={{ fontSize: 18, color: B.main }} />
                  </Stack>
                  <Stack justifyContent="space-between" spacing={1.5}>
                    <Box><Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>From</Typography><Typography sx={{ fontWeight: 900 }}>{trip.loadingPoint || trip.origin || '—'}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Leaves {fmtDateTime(trip.expectedDeparture)}</Typography></Box>
                    <Box><Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>To</Typography><Typography sx={{ fontWeight: 900 }}>{trip.offloadingPoint || trip.destination || '—'}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Arrives {fmtDateTime(trip.expectedArrival)}</Typography></Box>
                  </Stack>
                </Stack>
                <Facts rows={[
                  ['Trip', trip.number], ['Client', trip.client?.name], ['Route', trip.route?.name], ['Cargo', trip.cargoDescription],
                  ['Fuel allocated', trip.fuelAllocationLitres != null ? number(trip.fuelAllocationLitres, ' L') : null], ['Safety cleared', trip.safetyCleared ? 'Yes' : 'No'],
                ]} />
                {trip.route?.refuelPoints?.length > 0 && (
                  <Box sx={{ mt: 1.5 }}>
                    <Typography sx={{ fontSize: 13, fontWeight: 850, mb: 0.75 }}>Planned refuelling</Typography>
                    <Stack spacing={0.6}>
                      {trip.route.refuelPoints.map((pt) => (
                        <Stack key={pt.id} direction="row" spacing={1} alignItems="center" sx={{ px: 1.1, py: 0.75, borderRadius: '10px', bgcolor: alpha('#0891b2', 0.06) }}>
                          <Box sx={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 11.5, fontWeight: 900, color: '#fff', bgcolor: '#0891b2', flexShrink: 0 }}>{pt.sequence}</Box>
                          <Typography sx={{ flex: 1, fontSize: 13, fontWeight: 700 }} noWrap>{pt.locationName}{pt.stationName ? ` · ${pt.stationName}` : ''}</Typography>
                          <Typography sx={{ fontSize: 12, color: 'text.secondary', flexShrink: 0 }}>{number(pt.distanceFromOriginKm, ' km')} · {number(pt.expectedLitres, ' L')}</Typography>
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                )}
              </>
            )}
          </Card>

          <Card icon={HealthAndSafetyIcon} title="Safety and workshop">
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: '1fr 1fr' }}>
              {[
                ['Latest safety check', pretty(safety?.status || 'Not recorded'), safety?.criticalFailures ? RED : safety ? GREEN : SLATE, safety?.criticalFailures ? `${safety.criticalFailures} critical` : null],
                ['Open defects', openIssues, openIssues ? AMBER : GREEN],
                ['Open workshop jobs', openJobs, openJobs ? AMBER : GREEN],
                ['Last patrol check', data.patrolHistory?.[0] ? fmtDate(data.patrolHistory[0].createdAt) : 'Never', data.patrolHistory?.[0] ? GREEN : SLATE],
              ].map(([label, value, color, sub]) => (
                <Box key={label} sx={{ p: 1.25, borderRadius: '12px', bgcolor: alpha(color, 0.07), border: '1px solid', borderColor: alpha(color, 0.18) }}>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
                  <Typography sx={{ fontSize: 16, fontWeight: 900, color }}>{value}</Typography>
                  {sub && <Typography sx={{ fontSize: 11.5, color }}>{sub}</Typography>}
                </Box>
              ))}
            </Box>
          </Card>

          <Card icon={LocalGasStationIcon} title="Fuel summary">
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
              {[
                ['Fill-ups', fuel._count?._all ?? 0],
                ['Litres', fuel._sum?.litres != null ? number(Math.round(fuel._sum.litres), ' L') : '—'],
                ['Cost', fuel._sum?.totalAmount != null ? `TZS ${Number(fuel._sum.totalAmount).toLocaleString()}` : '—'],
              ].map(([label, value]) => (
                <Box key={label} sx={{ p: 1.25, borderRadius: '12px', textAlign: 'center', bgcolor: alpha('#0891b2', 0.06) }}>
                  <Typography sx={{ fontSize: 17, fontWeight: 900 }} noWrap>{value}</Typography>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
                </Box>
              ))}
            </Box>
          </Card>
        </Stack>
      </Box>

      <Card icon={FactCheckIcon} title="Compliance documents" action={docs.length ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{docs.length} on record</Typography> : null}>
        {!docs.length ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            <FactCheckIcon sx={{ color: 'text.disabled' }} />
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>No compliance documents recorded for this truck.</Typography>
          </Stack>
        ) : (
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0,1fr))' } }}>
            {docs.map((doc, i) => {
              const st = docStates[i];
              return (
                <Stack key={doc.id} direction="row" spacing={1.1} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: alpha(st.color, 0.25), bgcolor: alpha(st.color, 0.04) }}>
                  <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: st.color, bgcolor: alpha(st.color, 0.12) }}>{st.color === GREEN ? <CheckCircleIcon sx={{ fontSize: 19 }} /> : <FactCheckIcon sx={{ fontSize: 19 }} />}</Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{pretty(doc.kind)}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{doc.number || 'No number'} · {fmtDate(doc.expiryDate)}{doc.blocksTrip ? ' · blocks trips' : ''}</Typography>
                  </Box>
                  <Pill color={st.color}>{st.label}</Pill>
                </Stack>
              );
            })}
          </Box>
        )}
      </Card>

    </Box>
  );
}
