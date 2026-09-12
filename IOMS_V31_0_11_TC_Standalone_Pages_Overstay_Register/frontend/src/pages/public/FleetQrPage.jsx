import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Chip, Stack, Button, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, MenuItem, Alert, CircularProgress, Divider,
  Grid, Avatar, Paper, IconButton, Tooltip,
} from '@mui/material';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import PhoneInTalkIcon from '@mui/icons-material/PhoneInTalk';
import EmailIcon from '@mui/icons-material/EmailOutlined';
import LanguageIcon from '@mui/icons-material/LanguageOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import LoginIcon from '@mui/icons-material/LoginOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import SecurityIcon from '@mui/icons-material/SecurityOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocationOutlined';
import FacebookIcon from '@mui/icons-material/Facebook';
import InstagramIcon from '@mui/icons-material/Instagram';
import LinkedInIcon from '@mui/icons-material/LinkedIn';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';

const CATEGORIES = ['ACCIDENT', 'DANGEROUS_DRIVING', 'BREAKDOWN', 'UNSAFE_CONDITION', 'ABANDONED_TRUCK', 'CARGO_PROBLEM', 'ENVIRONMENTAL', 'OTHER'];
const pretty = (s) => (s ? String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : s);

// Company-level fallbacks so the public verification page always looks complete,
// even before an operator fills in these details in Company settings. Any value
// present on the company record always takes precedence over these defaults.
const BRAND_FALLBACK = {
  email: 'info@ssngroup.africa',
  website: 'https://www.ssngroup.africa',
  facebookUrl: 'https://www.facebook.com/ssngroupltd/',
  instagramUrl: 'https://www.instagram.com/ssngroupltd/',
};

export default function FleetQrPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [data, setData] = useState(null);
  const [priv, setPriv] = useState(null);        // authenticated-only detail
  const [privLocked, setPrivLocked] = useState(false); // signed in but no fleet access
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState(false);
  const [form, setForm] = useState({ category: 'BREAKDOWN', description: '', reporterName: '', reporterPhone: '', gpsLat: null, gpsLng: null });
  const [submitting, setSubmitting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [reference, setReference] = useState(null);

  useEffect(() => {
    api.get(`/public/fleet/qr/${token}`)
      .then((r) => setData(r.data?.data || null))
      .catch((e) => setError(e.response?.data?.message || 'QR code not recognised'))
      .finally(() => setLoading(false));
  }, [token]);

  // Sensitive operational detail (chassis, owner, trailer, driver, cargo, trip)
  // is fetched separately and ONLY when a user is signed in. A signed-in user
  // without Fleet access to this company simply sees the public view.
  useEffect(() => {
    if (!user) { setPriv(null); setPrivLocked(false); return; }
    let alive = true;
    api.get(`/fleet/qr/scan/${token}`, { _silent: true })
      .then((r) => { if (alive) { setPriv(r.data?.data || null); setPrivLocked(false); } })
      .catch(() => { if (alive) { setPriv(null); setPrivLocked(true); } });
    return () => { alive = false; };
  }, [user, token]);

  const doLogout = async () => { try { await logout(); } catch { /* ignore */ } setPriv(null); setPrivLocked(false); };

  const submit = async () => {
    if (!form.description || form.description.trim().length < 5) return;
    setSubmitting(true);
    try {
      const { data: r } = await api.post(`/public/fleet/qr/${token}/emergency`, form);
      setReference(r.data?.reference); setReport(false);
    } catch (e) { setError(e.response?.data?.message || 'Could not submit report'); }
    finally { setSubmitting(false); }
  };

  const shareLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setForm((current) => ({ ...current, gpsLat: position.coords.latitude, gpsLng: position.coords.longitude }));
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const openPrivate = () => {
    const destination = `/fleet/qr-details/${encodeURIComponent(token)}`;
    if (user) navigate(destination);
    else navigate('/login', { state: { from: destination } });
  };

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', bgcolor: '#edf3f8' }}><CircularProgress /></Box>;
  if (error && !data) return <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', p: 3, bgcolor: '#edf3f8' }}><Alert severity="error">{error}</Alert></Box>;

  const brand = data.company || {};
  const primary = brand.brandPrimary || '#0f4c81';
  const secondary = brand.brandSecondary || '#15324d';
  const accent = brand.brandAccent || '#f59e0b';
  const complianceColor = data.complianceStatus === 'VALID' ? 'success' : data.complianceStatus === 'EXPIRING_SOON' ? 'warning' : 'default';
  const isTrailer = data.entityType === 'TRAILER';
  const Icon = isTrailer ? RvHookupIcon : LocalShippingIcon;
  const address = [brand.addressLine1, brand.addressLine2, brand.street, brand.city, brand.country].filter(Boolean).join(', ');

  // Contact + social details, preferring live company data and falling back to
  // the company defaults so roadside helpers always have a way to reach the operator.
  const email = brand.email || BRAND_FALLBACK.email;
  const website = brand.website || BRAND_FALLBACK.website;
  const facebookUrl = brand.facebookUrl || BRAND_FALLBACK.facebookUrl;
  const instagramUrl = brand.instagramUrl || BRAND_FALLBACK.instagramUrl;
  const linkedinUrl = brand.linkedinUrl || null;
  const emergencyPhone = brand.phone || null;

  // Authenticated detail, flattened for display. Present only when signed in AND
  // the user has Fleet access to this vehicle's company.
  const pv = priv?.vehicle || null;
  const pTrailer = priv?.trailer || null;
  const pDriver = priv?.driver || null;
  const pTrip = priv?.activeTrip || null;
  const driverName = pDriver?.displayName || pDriver?.operationalName
    || [pDriver?.employee?.firstName, pDriver?.employee?.middleName, pDriver?.employee?.lastName].filter(Boolean).join(' ')
    || pDriver?.externalName || null;
  const driverPhone = pDriver?.operationalPhone || pDriver?.employee?.personalPhone || null;
  const cargoWeight = pTrip?.cargoWeight != null ? `${Number(pTrip.cargoWeight).toLocaleString()} kg` : null;
  const showAuthDetail = !!user && !!priv;

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#eaf0f5', position: 'relative', overflow: 'hidden', pb: { xs: 11, sm: 4 } }}>
      <Box sx={{ position: 'absolute', inset: 0, background: `radial-gradient(circle at 15% 10%, ${primary}26, transparent 35%), radial-gradient(circle at 90% 20%, ${accent}24, transparent 30%)` }} />

      {/* Sticky top emergency strip — the first thing a roadside helper sees. */}
      <Box sx={{ position: 'sticky', top: 0, zIndex: 20, background: 'linear-gradient(90deg, #b91c1c, #dc2626)', color: '#fff', boxShadow: '0 6px 18px rgba(185,28,28,.35)' }}>
        <Box sx={{ maxWidth: 1040, mx: 'auto', px: { xs: 1.5, sm: 3 }, py: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
            <ReportProblemIcon fontSize="small" />
            <Typography variant="body2" fontWeight={800} noWrap>Roadside emergency? Contact the fleet operator now.</Typography>
          </Stack>
          {emergencyPhone && (
            <Button size="small" href={`tel:${emergencyPhone}`} startIcon={<PhoneInTalkIcon />} sx={{ bgcolor: '#fff', color: '#b91c1c', fontWeight: 900, flexShrink: 0, '&:hover': { bgcolor: '#fee2e2' } }}>Call now</Button>
          )}
        </Box>
      </Box>

      <Box sx={{ position: 'relative', maxWidth: 1040, mx: 'auto', px: { xs: 1.5, sm: 3 }, py: { xs: 2, sm: 4 } }}>
        <Card sx={{ borderRadius: { xs: 3, sm: 4 }, overflow: 'hidden', boxShadow: '0 20px 60px rgba(15,23,42,.14)', border: '1px solid rgba(255,255,255,.75)' }}>
          <Box sx={{ position: 'relative', color: '#fff', background: `linear-gradient(120deg, ${secondary} 0%, ${primary} 72%, ${accent} 150%)`, overflow: 'hidden' }}>
            {data.photoUrl && (
              <Box component="img" src={data.photoUrl} alt={data.registrationNumber} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.22, mixBlendMode: 'luminosity' }} />
            )}
            <Box sx={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, rgba(8,22,38,.9), rgba(8,22,38,.45) 70%, rgba(8,22,38,.15))' }} />
            <Box sx={{ position: 'relative', p: { xs: 2, sm: 2.75 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                  <Avatar src={brand.logoUrl || undefined} variant="rounded" sx={{ width: 40, height: 40, bgcolor: '#fff', color: primary, p: brand.logoUrl ? 0.5 : 0, '& img': { objectFit: 'contain' } }}>
                    {!brand.logoUrl && <BusinessIcon fontSize="small" />}
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle2" fontWeight={900} noWrap>{brand.name || 'Fleet Operator'}</Typography>
                    <Typography variant="caption" sx={{ opacity: 0.75 }} noWrap>{address || 'Verified fleet vehicle'}</Typography>
                  </Box>
                </Stack>
                {/* Login / logout control lives right on the page. */}
                {user ? (
                  <Button size="small" variant="text" startIcon={<LogoutIcon />} onClick={doLogout} sx={{ color: '#fff', flexShrink: 0, bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.24)' } }}>Log out</Button>
                ) : (
                  <Button size="small" variant="text" startIcon={<LoginIcon />} onClick={openPrivate} sx={{ color: '#fff', flexShrink: 0, bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.24)' } }}>Sign in</Button>
                )}
              </Stack>

              <Box sx={{ mt: 2 }}>
                <Typography variant="overline" sx={{ letterSpacing: '.16em', opacity: 0.7, fontSize: 10 }}>{isTrailer ? 'TRAILER' : 'TRUCK'} REGISTRATION</Typography>
                <Typography sx={{ fontSize: { xs: 30, sm: 40 }, lineHeight: 1.05, fontWeight: 950, letterSpacing: '.01em' }}>{data.registrationNumber}</Typography>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                  <Chip size="small" icon={<Icon />} label={pretty(data.operationalStatus)} sx={{ bgcolor: '#fff', color: '#0f172a', fontWeight: 800 }} />
                  {data.complianceStatus && <Chip size="small" icon={<SecurityIcon />} color={complianceColor} label={`Compliance: ${pretty(data.complianceStatus)}`} sx={{ fontWeight: 700 }} />}
                  {data.lastSafetyStatus && <Chip size="small" label={`Safety: ${pretty(data.lastSafetyStatus)}`} sx={{ bgcolor: 'rgba(255,255,255,.16)', color: '#fff' }} />}
                  {showAuthDetail && <Chip size="small" icon={<VerifiedIcon />} label="Staff view" sx={{ bgcolor: 'rgba(255,255,255,.16)', color: '#fff', fontWeight: 700 }} />}
                </Stack>
              </Box>
            </Box>
          </Box>

          <CardContent sx={{ p: { xs: 2, sm: 4 } }}>
            {reference && <Alert severity="success" sx={{ mb: 2 }}>Report submitted successfully. Reference: <b>{reference}</b>. The response team has been alerted.</Alert>}
            {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

            {/* Prominent emergency contact banner — big, obvious, roadside-first. */}
            <Paper elevation={0} sx={{ mb: 3, p: { xs: 2, sm: 2.5 }, borderRadius: 4, background: 'linear-gradient(135deg, #fef2f2, #fff)', border: '1px solid #fecaca' }}>
              <Grid container spacing={2} alignItems="center">
                <Grid item xs={12} sm>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Avatar sx={{ bgcolor: '#dc2626', width: 46, height: 46 }}><PhoneInTalkIcon /></Avatar>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="overline" sx={{ color: '#b91c1c', letterSpacing: '.14em', fontWeight: 800 }}>24/7 Emergency contact</Typography>
                      <Typography variant="h6" fontWeight={950} sx={{ lineHeight: 1.1 }}>{emergencyPhone || 'Contact number not set'}</Typography>
                      <Typography variant="caption" color="text.secondary">Accident, breakdown, unsafe driving or cargo concern — call {brand.name || 'the operator'} straight away.</Typography>
                    </Box>
                  </Stack>
                </Grid>
                <Grid item xs={12} sm="auto">
                  <Stack direction={{ xs: 'row', sm: 'column' }} spacing={1} sx={{ width: { xs: '100%', sm: 'auto' } }}>
                    {emergencyPhone && <Button fullWidth size="large" variant="contained" startIcon={<PhoneIcon />} href={`tel:${emergencyPhone}`} sx={{ bgcolor: '#dc2626', fontWeight: 900, '&:hover': { bgcolor: '#b91c1c' } }}>Call for help</Button>}
                    <Button fullWidth size="large" variant="outlined" color="error" startIcon={<ReportProblemIcon />} onClick={() => setReport(true)}>Report issue</Button>
                  </Stack>
                </Grid>
              </Grid>
            </Paper>

            <Grid container spacing={2.2}>
              <Grid item xs={12} md={7}>
                {/* Clear truck photo card so the vehicle can be visually confirmed. */}
                <Typography variant="overline" color="text.secondary">{isTrailer ? 'Trailer photo' : 'Truck photo'}</Typography>
                <Paper variant="outlined" sx={{ mt: 0.5, mb: 2, borderRadius: 3.5, overflow: 'hidden', borderColor: `${primary}30` }}>
                  {data.photoUrl ? (
                    <Box component="img" src={data.photoUrl} alt={data.registrationNumber} sx={{ display: 'block', width: '100%', height: { xs: 200, sm: 260 }, objectFit: 'cover' }} />
                  ) : (
                    <Box sx={{ height: { xs: 160, sm: 200 }, display: 'grid', placeItems: 'center', color: 'text.disabled', bgcolor: 'action.hover' }}>
                      <Stack alignItems="center" spacing={0.5}><ImageIcon fontSize="large" /><Typography variant="caption">No photo on file yet</Typography></Stack>
                    </Box>
                  )}
                </Paper>

                <Typography variant="overline" color="text.secondary">Verified vehicle details</Typography>
                <Grid container spacing={1.4} sx={{ mt: 0.1 }}>
                  <Grid item xs={12} sm={6}><DetailCard icon={Icon} label="Make / model" value={data.makeModel || 'Not recorded'} /></Grid>
                  <Grid item xs={12} sm={6}><DetailCard icon={PaletteIcon} label="Year / colour" value={[data.year, pretty(data.colour)].filter(Boolean).join(' · ') || 'Not recorded'} /></Grid>
                  <Grid item xs={12} sm={6}><DetailCard icon={SecurityIcon} label="Compliance" value={pretty(data.complianceStatus) || 'Not recorded'} /></Grid>
                  <Grid item xs={12} sm={6}><DetailCard icon={VerifiedIcon} label="Last safety status" value={pretty(data.lastSafetyStatus) || 'Unknown'} /></Grid>
                </Grid>

                {/* Authenticated-only operational detail: chassis, owner, trailer,
                    driver and the live trip / cargo. Hidden entirely for the public. */}
                {showAuthDetail && (
                  <Box sx={{ mt: 2.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <VerifiedIcon fontSize="small" sx={{ color: primary }} />
                      <Typography variant="overline" sx={{ color: primary, fontWeight: 800 }}>Staff-only operational detail</Typography>
                    </Stack>
                    <Grid container spacing={1.4}>
                      <Grid item xs={12} sm={6}><DetailCard icon={BadgeIcon} label="Chassis number" value={pv?.chassisNumber || 'Not recorded'} mono /></Grid>
                      <Grid item xs={12} sm={6}><DetailCard icon={BusinessIcon} label="Registered owner" value={pv?.ownerName || 'Not recorded'} /></Grid>
                      <Grid item xs={12} sm={6}><DetailCard icon={BusinessIcon} label="Ownership type" value={pretty(pv?.ownershipType) || 'Not recorded'} /></Grid>
                      <Grid item xs={12} sm={6}><DetailCard icon={RvHookupIcon} label="Hooked trailer" value={pTrailer ? `${pTrailer.registrationNumber}${pTrailer.trailerType ? ` · ${pretty(pTrailer.trailerType)}` : ''}` : 'No trailer hooked'} /></Grid>
                      <Grid item xs={12} sm={6}><DetailCard icon={PersonIcon} label="Assigned driver" value={driverName || 'Not assigned'} /></Grid>
                      <Grid item xs={12} sm={6}><DetailCard icon={PhoneIcon} label="Driver phone" value={driverPhone || 'Not recorded'} /></Grid>
                      {pDriver?.licenceNumber && <Grid item xs={12} sm={6}><DetailCard icon={BadgeIcon} label="Driver licence" value={pDriver.licenceNumber} mono /></Grid>}
                    </Grid>

                    {/* Live trip & cargo */}
                    <Paper variant="outlined" sx={{ mt: 1.6, p: 2, borderRadius: 3, borderColor: `${primary}35`, background: `linear-gradient(135deg, ${primary}0d, transparent)` }}>
                      <Stack direction="row" spacing={1.2} alignItems="center" sx={{ mb: pTrip ? 1 : 0 }}>
                        <Avatar sx={{ bgcolor: primary, width: 34, height: 34 }}><PlaceIcon fontSize="small" /></Avatar>
                        <Typography variant="subtitle2" fontWeight={900}>Current trip & cargo</Typography>
                      </Stack>
                      {pTrip ? (
                        <Grid container spacing={1.2}>
                          <Grid item xs={12} sm={6}><MiniKV label="Trip number" value={pTrip.number} /></Grid>
                          <Grid item xs={12} sm={6}><MiniKV label="Status" value={pretty(pTrip.status)} /></Grid>
                          <Grid item xs={12} sm={6}><MiniKV label="Route" value={[pTrip.origin, pTrip.destination].filter(Boolean).join(' → ') || 'Not recorded'} /></Grid>
                          <Grid item xs={12} sm={6}><MiniKV label="Cargo" value={pTrip.cargoDescription || pretty(pTrip.cargoCategory) || 'Not recorded'} /></Grid>
                          {cargoWeight && <Grid item xs={12} sm={6}><MiniKV label="Cargo weight" value={cargoWeight} /></Grid>}
                          {pTrip.containerNumber && <Grid item xs={12} sm={6}><MiniKV label="Container" value={pTrip.containerNumber} /></Grid>}
                        </Grid>
                      ) : (
                        <Typography variant="body2" color="text.secondary">No active trip for this truck right now.</Typography>
                      )}
                    </Paper>
                  </Box>
                )}
              </Grid>

              <Grid item xs={12} md={5}>
                <Card variant="outlined" sx={{ borderRadius: 3.5, borderColor: `${primary}35`, mb: 2 }}>
                  <CardContent>
                    <Typography variant="subtitle1" fontWeight={900}>Contact the operator</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Verified company contacts for any non-urgent question about this vehicle.</Typography>
                    <Stack spacing={1}>
                      {emergencyPhone && <Button fullWidth variant="contained" startIcon={<PhoneIcon />} href={`tel:${emergencyPhone}`} sx={{ bgcolor: primary }}>Call {emergencyPhone}</Button>}
                      <Button fullWidth variant="outlined" startIcon={<EmailIcon />} href={`mailto:${email}`}>{email}</Button>
                      <Button fullWidth variant="text" startIcon={<LanguageIcon />} href={normaliseWebsite(website)} target="_blank" rel="noopener">Visit company website</Button>
                    </Stack>
                  </CardContent>
                </Card>

                <Card variant="outlined" sx={{ borderRadius: 3.5, borderColor: `${primary}22`, background: `linear-gradient(150deg, ${primary}0a, transparent)` }}>
                  <CardContent>
                    <Typography variant="subtitle1" fontWeight={900}>{brand.name || 'Company'}</Typography>
                    {address && <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1 }}><LocationOnIcon fontSize="small" color="action" /><Typography variant="body2" color="text.secondary">{address}</Typography></Stack>}
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, mb: 1 }}>Follow us</Typography>
                    <Stack direction="row" spacing={1}>
                      <SocialButton href={facebookUrl} label="Facebook" color="#1877f2" icon={FacebookIcon} />
                      <SocialButton href={instagramUrl} label="Instagram" color="#e1306c" icon={InstagramIcon} />
                      {linkedinUrl && <SocialButton href={linkedinUrl} label="LinkedIn" color="#0a66c2" icon={LinkedInIcon} />}
                      <SocialButton href={`mailto:${email}`} label="Email" color={primary} icon={EmailIcon} external={false} />
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>

            <Divider sx={{ my: 3 }} />
            {showAuthDetail ? (
              <Paper elevation={0} sx={{ borderRadius: 4, p: { xs: 2, sm: 2.5 }, background: `linear-gradient(135deg, ${primary}0f, transparent)`, border: `1px solid ${primary}22` }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Stack direction="row" spacing={1.4} alignItems="center">
                    <Avatar sx={{ bgcolor: primary, width: 40, height: 40 }}><VerifiedIcon /></Avatar>
                    <Box>
                      <Typography variant="subtitle1" fontWeight={900} sx={{ lineHeight: 1.1 }}>You are viewing staff detail</Typography>
                      <Typography variant="caption" color="text.secondary">Open the full operational record for compliance, fuel, safety and trip history.</Typography>
                    </Box>
                  </Stack>
                  <Button variant="contained" startIcon={<HistoryIcon />} onClick={openPrivate} sx={{ bgcolor: primary, fontWeight: 800, flexShrink: 0 }}>Full operational record</Button>
                </Stack>
              </Paper>
            ) : (
            /* Sleek locked panel — teases the protected operational detail and
                sends the visitor to sign in to unlock it. */
            <Paper elevation={0} sx={{ position: 'relative', overflow: 'hidden', borderRadius: 4, p: { xs: 2.5, sm: 3 }, color: '#fff', background: `linear-gradient(130deg, ${secondary}, ${primary})` }}>
              <Box sx={{ position: 'absolute', inset: 0, opacity: 0.12, background: `radial-gradient(circle at 85% 15%, ${accent}, transparent 45%)` }} />
              <Stack direction="row" spacing={1.4} alignItems="center" sx={{ position: 'relative', mb: 1.5 }}>
                <Avatar sx={{ bgcolor: 'rgba(255,255,255,.18)', width: 44, height: 44 }}><LockIcon /></Avatar>
                <Box>
                  <Typography variant="h6" fontWeight={900} sx={{ lineHeight: 1.1 }}>See the full operational record</Typography>
                  <Typography variant="caption" sx={{ opacity: 0.85 }}>
                    {privLocked ? 'You are signed in but do not have Fleet access to this vehicle.' : 'Chassis, trailer, driver, cargo and trip detail are available to authorised staff after sign-in.'}
                  </Typography>
                </Box>
              </Stack>
              <Grid container spacing={1} sx={{ position: 'relative', mb: 2 }}>
                {[
                  { icon: BadgeIcon, label: 'Chassis & owner' },
                  { icon: RvHookupIcon, label: 'Trailer number' },
                  { icon: PersonIcon, label: 'Assigned driver' },
                  { icon: Inventory2Icon, label: 'Cargo & weight' },
                  { icon: PlaceIcon, label: 'Origin & destination' },
                  { icon: HistoryIcon, label: 'Service & safety history' },
                ].map((it) => (
                  <Grid item xs={6} sm={4} key={it.label}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: 2, bgcolor: 'rgba(255,255,255,.10)' }}>
                      <it.icon sx={{ fontSize: 18, opacity: 0.9 }} />
                      <Typography variant="caption" fontWeight={700} sx={{ opacity: 0.95 }}>{it.label}</Typography>
                    </Stack>
                  </Grid>
                ))}
              </Grid>
              {!privLocked && (
                <Button variant="contained" size="large" fullWidth startIcon={<LoginIcon />} onClick={openPrivate} sx={{ position: 'relative', bgcolor: '#fff', color: primary, fontWeight: 900, '&:hover': { bgcolor: '#f1f5f9' } }}>
                  {user ? 'Open operational record' : 'Sign in to unlock full details'}
                </Button>
              )}
            </Paper>
            )}
          </CardContent>
        </Card>

        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ mt: 2, px: 1 }}>
          <Typography variant="caption" color="text.secondary">Powered by MS Smart Fleet QR</Typography>
          <Typography variant="caption" color="text.secondary"><VerifiedIcon sx={{ fontSize: 13, verticalAlign: 'middle', mr: .4 }} />Live details retrieved from the company fleet register</Typography>
        </Stack>
      </Box>

      {/* Mobile-only sticky action bar: call + report always within thumb reach. */}
      <Box sx={{ display: { xs: 'flex', sm: 'none' }, gap: 1, position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 30, p: 1.2, bgcolor: 'rgba(255,255,255,.92)', backdropFilter: 'blur(10px)', borderTop: '1px solid rgba(15,23,42,.08)' }}>
        {emergencyPhone && <Button fullWidth variant="contained" startIcon={<PhoneInTalkIcon />} href={`tel:${emergencyPhone}`} sx={{ bgcolor: '#dc2626', fontWeight: 900, '&:hover': { bgcolor: '#b91c1c' } }}>Call for help</Button>}
        <Button fullWidth variant="outlined" color="error" startIcon={<ReportProblemIcon />} onClick={() => setReport(true)}>Report</Button>
      </Box>

      <Dialog open={report} onClose={() => setReport(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 900 }}>Report an issue — {data.registrationNumber}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info">This report will automatically include the truck number and its current assigned driver, trailer and trip for the response team.</Alert>
            <TextField select size="small" label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField>
            <TextField size="small" label="What did you see?" multiline minRows={4} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            <Grid container spacing={1.5}>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Your name (optional)" value={form.reporterName} onChange={(e) => setForm((f) => ({ ...f, reporterName: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Your phone (optional)" value={form.reporterPhone} onChange={(e) => setForm((f) => ({ ...f, reporterPhone: e.target.value }))} /></Grid>
            </Grid>
            <Button variant="outlined" startIcon={<MyLocationIcon />} onClick={shareLocation} disabled={locating}>{locating ? 'Getting location…' : form.gpsLat ? 'Location added' : 'Add my current location'}</Button>
            {form.gpsLat && <Typography variant="caption" color="success.main"><LocationOnIcon sx={{ fontSize: 14, verticalAlign: 'middle' }} /> GPS location attached</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setReport(false)}>Cancel</Button><Button color="error" variant="contained" disabled={submitting || form.description.trim().length < 5} onClick={submit}>{submitting ? 'Sending…' : 'Submit emergency report'}</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

function DetailCard({ icon: Icon, label, value, mono }) {
  return <Paper variant="outlined" sx={{ p: 1.6, borderRadius: 3, height: '100%' }}><Stack direction="row" spacing={1.2} alignItems="center"><Avatar variant="rounded" sx={{ width: 38, height: 38, bgcolor: 'action.hover', color: 'primary.main' }}><Icon fontSize="small" /></Avatar><Box sx={{ minWidth: 0 }}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={850} noWrap sx={{ fontFamily: mono ? 'monospace' : undefined }}>{value}</Typography></Box></Stack></Paper>;
}

function MiniKV({ label, value }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={800} sx={{ wordBreak: 'break-word' }}>{value || '—'}</Typography>
    </Box>
  );
}

function SocialButton({ href, label, color, icon: Icon, external = true }) {
  if (!href) return null;
  return (
    <Tooltip title={label}>
      <IconButton
        component="a"
        href={external ? normaliseWebsite(href) : href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener' : undefined}
        aria-label={label}
        sx={{ color: '#fff', bgcolor: color, width: 42, height: 42, '&:hover': { bgcolor: color, filter: 'brightness(.92)' } }}
      >
        <Icon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

function normaliseWebsite(value) {
  const text = String(value || '');
  return /^https?:\/\//i.test(text) ? text : `https://${text}`;
}
