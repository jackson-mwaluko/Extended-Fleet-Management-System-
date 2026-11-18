/*
 * The top of the driver's dashboard: a greeting, four figures (active trip,
 * completed trips, on-time rate, compliance), the current trip with its steps
 * beside a picture of the route, then my vehicle, my compliance and quick
 * actions. Everything comes from what the driver page already loads.
 */
import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import ScheduleIcon from '@mui/icons-material/ScheduleRounded';
import ShieldIcon from '@mui/icons-material/VerifiedUserOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingRounded';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import SosIcon from '@mui/icons-material/PhoneInTalkOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import PhotoIcon from '@mui/icons-material/PhotoCameraOutlined';
import { HOWO_PICTURE } from '../dashboard/TruckPicture.jsx';

const day = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const dateOnly = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null);
const ago = (v) => {
  if (!v) return '';
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};

/** "Good morning / afternoon / evening". Exported for the tests. */
export const greetingFor = (hour) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');

/** Share of completed trips that arrived by their expected time; null when none can be judged. */
export function onTimeRate(trips = []) {
  const judged = trips.filter((t) => t.expectedArrival && (t.actualArrival || t.offloadingSiteArrivalAt));
  if (!judged.length) return null;
  const onTime = judged.filter((t) => new Date(t.actualArrival || t.offloadingSiteArrivalAt) <= new Date(t.expectedArrival)).length;
  return Math.round((onTime / judged.length) * 100);
}

/** The trip's steps from its milestones, and which one it is on. Exported for the tests. */
export function tripSteps(trip, crossBorder = false) {
  const m = trip?.milestones || {};
  const steps = [
    { key: 'loaded', label: 'Loaded', at: m.loadedAt, place: trip?.origin },
    { key: 'departed', label: 'Departed', at: m.dispatchAt, place: trip?.origin },
    ...(crossBorder || m.borderArrivalAt ? [{ key: 'border', label: 'Border', at: m.borderExitAt || m.borderArrivalAt, place: null }] : []),
    { key: 'arrived', label: 'Arrived', at: m.offloadingSiteArrivalAt, place: trip?.destination },
    { key: 'offloaded', label: 'Offloaded', at: m.offloadingEndAt, place: trip?.destination },
  ];
  let current = steps.findIndex((s) => !s.at);
  if (current === -1) current = steps.length;
  return { steps, current };
}

function Figure({ icon: Icon, color, label, value, sub, filled, onClick }) {
  return (
    <ButtonBase onClick={onClick} disabled={!onClick}
      sx={{ justifyContent: 'flex-start', gap: 1.5, p: 2, borderRadius: '20px', textAlign: 'left', minWidth: 0,
        color: filled ? '#fff' : 'text.primary',
        background: filled ? (t) => `linear-gradient(135deg, ${t.palette.primary.dark}, ${t.palette.primary.main})` : undefined,
        bgcolor: filled ? undefined : 'background.paper',
        border: filled ? 'none' : '1px solid', borderColor: 'divider',
        boxShadow: filled ? (t) => `0 18px 34px -22px ${t.palette.primary.main}` : '0 16px 34px -30px rgba(15,23,42,.5)' }}>
      <Box sx={{ width: 54, height: 54, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: filled ? '#fff' : color, bgcolor: filled ? 'rgba(255,255,255,.16)' : alpha(color, 0.12) }}><Icon sx={{ fontSize: 28 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 800, opacity: filled ? 0.9 : 1 }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: 30, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em' }}>{value}</Typography>
        {sub && <Typography sx={{ fontSize: 12, opacity: filled ? 0.8 : 1, color: filled ? undefined : 'text.secondary' }} noWrap>{sub}</Typography>}
      </Box>
    </ButtonBase>
  );
}

function Card({ icon: Icon, title, action, children, sx }) {
  return (
    <Box sx={{ p: 2.25, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', minWidth: 0, ...sx }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.75 }}>
        <Icon sx={{ color: 'primary.main' }} />
        <Typography sx={{ fontSize: 17, fontWeight: 900, flex: 1 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** A picture of the route: start, destination, and the truck along the way. */
function RouteCard({ trip, progress, location, L }) {
  const t = Math.min(1, Math.max(0, progress));
  // A gentle S-curve from bottom-right (start) to top-left (destination).
  const P0 = [300, 160]; const P1 = [210, 175]; const P2 = [140, 40]; const P3 = [40, 40];
  const at = (k) => [0, 1].map((i) => (1 - k) ** 3 * P0[i] + 3 * (1 - k) ** 2 * k * P1[i] + 3 * (1 - k) * k ** 2 * P2[i] + k ** 3 * P3[i]);
  const [tx, ty] = at(t);
  return (
    <Box sx={{ position: 'relative', borderRadius: '20px', overflow: 'hidden', minHeight: 250, color: '#fff', background: (th) => `radial-gradient(120% 90% at 20% 0%, ${alpha(th.palette.primary.main, 0.55)}, transparent 60%), linear-gradient(160deg, #0f172a, #1e1b4b)` }}>
      <Box component="svg" viewBox="0 0 340 200" preserveAspectRatio="none" sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden>
        <defs><linearGradient id="routeGlow" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#a5b4fc" /><stop offset="1" stopColor="#c084fc" /></linearGradient></defs>
        <path d={`M${P0} C${P1} ${P2} ${P3}`} fill="none" stroke="url(#routeGlow)" strokeWidth="9" strokeOpacity=".18" strokeLinecap="round" />
        <path d={`M${P0} C${P1} ${P2} ${P3}`} fill="none" stroke="url(#routeGlow)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 0" />
        <circle cx={P0[0]} cy={P0[1]} r="6" fill="#fff" /><circle cx={P3[0]} cy={P3[1]} r="6" fill="#fff" />
      </Box>
      {trip && (
        <Box sx={{ position: 'absolute', left: `${(tx / 340) * 100}%`, top: `${(ty / 200) * 100}%`, transform: 'translate(-50%, -50%)', width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: 'primary.main', boxShadow: '0 0 0 6px rgba(129,140,248,.35)' }}>
          <LocalShippingIcon sx={{ fontSize: 22 }} />
        </Box>
      )}
      <Box sx={{ position: 'absolute', left: 14, top: 14, px: 1.25, py: 0.4, borderRadius: 99, bgcolor: '#fff', color: '#0f172a', fontSize: 13, fontWeight: 850 }}>{trip?.destination || L('Destination')}</Box>
      <Box sx={{ position: 'absolute', right: 14, bottom: 14, px: 1.25, py: 0.4, borderRadius: 99, bgcolor: '#fff', color: '#0f172a', fontSize: 13, fontWeight: 850 }}>{trip?.origin || L('Start')}</Box>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ position: 'absolute', right: 14, top: 14, px: 1.1, py: 0.4, borderRadius: 99, bgcolor: 'rgba(255,255,255,.92)', color: '#0f172a' }}>
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: location?.at ? '#16a34a' : '#94a3b8' }} />
        <Typography sx={{ fontSize: 12, fontWeight: 800 }}>{location?.at ? `${L('Last seen')} ${ago(location.at)}` : L('No location yet')}</Typography>
      </Stack>
      {location?.label && (
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ position: 'absolute', left: 14, bottom: 14, maxWidth: '55%', color: 'rgba(255,255,255,.9)' }}>
          <LocationOnIcon sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: 12.5, fontWeight: 700 }} noWrap>{location.label}</Typography>
        </Stack>
      )}
      {!trip && <Typography sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 700, opacity: 0.85 }}>{L('No active trip')}</Typography>}
    </Box>
  );
}

const DOC_OK = new Set(['VALID', 'COMPLIANT']);

/**
 * @param name           the driver's name (first word is used to greet)
 * @param trip           the active trip (with milestones), or null
 * @param vehicle        { id, registrationNumber, imageUrl, make, model }
 * @param trailerReg     the hooked trailer's number
 * @param readiness      { status, eligible, score }
 * @param completedCount completed trips on this truck
 * @param tripHistory    completed trips, for the on-time rate
 * @param driverCompliance the driver's compliance record ({ compliancePercent, items[] }) or null
 * @param location       { label, at } last reported location
 */
export default function DriverDashboardTop({ L, C, name, trip, vehicle, trailerReg, readiness, completedCount, tripHistory, driverCompliance, location, crossBorder, onOpenTrip, onTruck360, onUploadPhoto, onUpdateLocation, onReport, onSos }) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const firstName = first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
  const rate = onTimeRate(tripHistory);
  const { steps, current } = tripSteps(trip, crossBorder);
  const docs = (driverCompliance?.items || []).filter((i) => i.required || i.document).slice(0, 5);
  const compliance = driverCompliance?.compliancePercent ?? null;
  const ready = !readiness ? null : !readiness.eligible ? ['#dc2626', L('Not ready')] : readiness.status === 'READY' ? ['#16a34a', L('Operational')] : ['#d97706', L('Ready with warnings')];

  return (
    <Box sx={{ mb: 2 }}>
      {/* ── Greeting ── */}
      <Box sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 800, color: 'text.secondary' }}>{L('Driver Portal')}</Typography>
        <Typography component="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15 }}>{L(greetingFor(new Date().getHours()))}{firstName ? `, ${firstName}` : ''} 👋</Typography>
        <Typography sx={{ fontSize: 14.5, color: 'text.secondary', mt: 0.25 }}>{L('Drive safe, stay compliant and keep your trip on schedule.')}</Typography>
      </Box>

      {/* ── Four figures ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0,1fr))' } }}>
        <Figure filled icon={RouteIcon} label={L('Active Trip')} value={trip ? 1 : 0} sub={trip ? trip.number : L('No active trip')} onClick={trip ? onOpenTrip : undefined} />
        <Figure icon={CheckIcon} color="#16a34a" label={L('Completed Trips')} value={completedCount ?? 0} />
        <Figure icon={ScheduleIcon} color="#d97706" label={L('On-Time Rate')} value={rate == null ? '—' : `${rate}%`} sub={rate == null ? L('After your first finished trip') : undefined} />
        <Figure icon={ShieldIcon} color="#4f46e5" label={L('Compliance')} value={compliance == null ? '—' : `${compliance}%`} />
      </Box>

      {/* ── Current trip and its route ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1.9fr) minmax(0,1fr)' } }}>
        <Card icon={RouteIcon} title={L('Current Trip')} action={trip && (
          <Stack direction="row" spacing={1} alignItems="center">
            <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12.5, fontWeight: 800, color: '#15803d', bgcolor: alpha('#16a34a', 0.12) }}>{C(trip.status)}</Box>
            <ButtonBase onClick={onOpenTrip} sx={{ px: 1.25, py: 0.4, borderRadius: 99, border: '1px solid', borderColor: 'divider', fontSize: 12.5, fontWeight: 800, color: 'primary.main' }}>{L('Trip')} #{trip.number}</ButtonBase>
          </Stack>
        )}>
          {!trip ? (
            <Typography sx={{ color: 'text.secondary', py: 3, textAlign: 'center' }}>{L('No active trip. Keep the truck ready and wait for the next allocation.')}</Typography>
          ) : (
            <>
              <Typography sx={{ fontSize: 22, fontWeight: 900, mb: 1.5 }}>{trip.origin || '—'} → {trip.destination || '—'}</Typography>
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0,1fr))' }, mb: 2.25 }}>
                {[[EventIcon, L('Started'), day(trip.actualDeparture || trip.milestones?.dispatchAt)], [FlagIcon, 'ETA', day(trip.expectedArrival)], [Inventory2Icon, L('Cargo'), [trip.cargoDescription || trip.cargoCategory, trip.loadedTonnes ? `${trip.loadedTonnes} t` : null].filter(Boolean).join(' · ') || '—']].map(([Icon, label, value]) => (
                  <Stack key={label} direction="row" spacing={1} alignItems="flex-start">
                    <Icon sx={{ color: 'primary.main', mt: 0.25 }} />
                    <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{label}</Typography><Typography sx={{ fontSize: 14, fontWeight: 750 }} noWrap title={value}>{value}</Typography></Box>
                  </Stack>
                ))}
              </Box>
              {/* Steps, the truck at the current one */}
              <Stack direction="row" alignItems="flex-start" sx={{ overflowX: 'auto', pb: 0.5 }}>
                {steps.map((s, i) => {
                  const done = i < current; const here = i === current;
                  return (
                    <Stack key={s.key} direction="row" alignItems="flex-start" sx={{ flex: i === steps.length - 1 ? '0 0 auto' : 1, minWidth: 90 }}>
                      <Stack alignItems="center" spacing={0.5} sx={{ minWidth: 86 }}>
                        <Box sx={{ height: 24, color: 'primary.main', visibility: here ? 'visible' : 'hidden' }}><LocalShippingIcon /></Box>
                        <Box sx={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: done ? 'primary.main' : 'background.paper', border: '3px solid', borderColor: done || here ? 'primary.main' : 'divider', color: '#fff' }}>{done && <CheckIcon sx={{ fontSize: 14 }} />}</Box>
                        <Typography sx={{ fontSize: 12.5, fontWeight: here || done ? 800 : 650, color: here ? 'primary.main' : done ? 'text.primary' : 'text.secondary', textAlign: 'center' }}>{L(s.label)}</Typography>
                        <Typography sx={{ fontSize: 11, color: 'text.secondary', textAlign: 'center' }}>{s.at ? dateOnly(s.at) : s.place || ''}</Typography>
                      </Stack>
                      {i < steps.length - 1 && <Box sx={{ flex: 1, height: 3, mt: '35px', borderRadius: 99, bgcolor: i < current ? 'primary.main' : 'divider' }} />}
                    </Stack>
                  );
                })}
              </Stack>
            </>
          )}
        </Card>
        <RouteCard trip={trip} progress={steps.length ? current / steps.length : 0} location={location} L={L} />
      </Box>

      {/* ── My vehicle · My compliance · Quick actions ── */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'minmax(0,1fr) minmax(0,1.1fr) minmax(0,0.9fr)' } }}>
        <Card icon={LocalShippingIcon} title={L('My Vehicle')} action={onUploadPhoto && (
          <ButtonBase component="label" sx={{ px: 1.1, py: 0.35, borderRadius: 99, border: '1px solid', borderColor: 'divider', fontSize: 12, fontWeight: 800, color: 'primary.main', gap: 0.5 }}>
            <PhotoIcon sx={{ fontSize: 15 }} />{vehicle?.imageUrl ? L('Photo') : L('Add photo')}
            <input hidden type="file" accept="image/*" onChange={(e) => onUploadPhoto(e.target.files?.[0])} />
          </ButtonBase>
        )}>
          <ButtonBase onClick={onTruck360} sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.75, textAlign: 'left', borderRadius: '14px' }}>
            <Box sx={{ width: 140, height: 96, flexShrink: 0, borderRadius: '14px', overflow: 'hidden', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
              <Box component="img" src={vehicle?.imageUrl || HOWO_PICTURE} alt="" sx={vehicle?.imageUrl ? { width: '100%', height: '100%', objectFit: 'cover' } : { width: '92%', objectFit: 'contain' }} />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 20, fontWeight: 900 }}>{vehicle?.registrationNumber}</Typography>
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{L('Trailer')}: {trailerReg || L('not hooked')}</Typography>
              {ready && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 1, px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12.5, fontWeight: 800, color: ready[0], bgcolor: alpha(ready[0], 0.12) }}><CheckIcon sx={{ fontSize: 15 }} />{ready[1]}</Box>}
            </Box>
            <ChevronRightIcon sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        </Card>

        <Card icon={ShieldIcon} title={L('My Compliance')}>
          {!docs.length ? <Typography sx={{ color: 'text.secondary', fontSize: 13.5 }}>{L('No driver documents are tracked yet.')}</Typography> : (
            <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
              {docs.map((d) => {
                const ok = DOC_OK.has(d.status); const soon = d.status === 'EXPIRING';
                const Icon = ok ? CheckCircleIcon : soon ? WarningIcon : ErrorIcon;
                const color = ok ? '#16a34a' : soon ? '#d97706' : '#dc2626';
                const until = d.document?.expiryDate ? dateOnly(d.document.expiryDate) : null;
                return (
                  <Stack key={d.kind} direction="row" spacing={1.25} alignItems="center" sx={{ py: 0.9 }}>
                    <Icon sx={{ color, fontSize: 22 }} />
                    <Typography sx={{ flex: 1, fontSize: 14, fontWeight: 750 }} noWrap>{d.label}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: ok ? 'text.secondary' : color, fontWeight: ok ? 500 : 800 }} noWrap>
                      {until ? `${ok || soon ? L('Valid until') : L('Expired')} ${until}` : C(d.status)}
                    </Typography>
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Card>

        <Card icon={ScheduleIcon} title={L('Quick Actions')}>
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
            {[[LocationOnIcon, L('Update Location'), onUpdateLocation, '#4f46e5'], [ReportProblemIcon, L('Report Issue'), onReport, '#4f46e5'], [SosIcon, L('Emergency SOS'), onSos, '#dc2626']].map(([Icon, label, fn, color]) => (
              <ButtonBase key={label} onClick={fn} sx={{ flexDirection: 'column', gap: 0.75, py: 2, px: 0.5, borderRadius: '16px', textAlign: 'center', color, bgcolor: alpha(color, color === '#dc2626' ? 0.1 : 0.07), '&:hover': { bgcolor: alpha(color, 0.15) } }}>
                <Icon sx={{ fontSize: 30 }} />
                <Typography sx={{ fontSize: 13, fontWeight: 800, lineHeight: 1.2 }}>{label}</Typography>
              </ButtonBase>
            ))}
          </Box>
        </Card>
      </Box>
    </Box>
  );
}
