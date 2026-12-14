import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Chip, Stack, Button, DialogContent, TextField, MenuItem, Alert, CircularProgress, Divider, Grid, Avatar, Paper, IconButton, Tooltip, InputAdornment, ButtonBase,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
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
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import ApartmentIcon from '@mui/icons-material/ApartmentRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCarOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import HeadsetMicIcon from '@mui/icons-material/HeadsetMicOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import BoltIcon from '@mui/icons-material/BoltRounded';
import QrCodeIcon from '@mui/icons-material/QrCode2Rounded';
import ViewInArIcon from '@mui/icons-material/ViewWeekOutlined';
import { alpha } from '@mui/material/styles';
import FleetOpsMark from '../../components/common/FleetOpsMark.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';

const CATEGORIES = ['ACCIDENT', 'DANGEROUS_DRIVING', 'BREAKDOWN', 'UNSAFE_CONDITION', 'ABANDONED_TRUCK', 'CARGO_PROBLEM', 'ENVIRONMENTAL', 'OTHER'];
const pretty = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s);

// Company-level fallbacks so the public verification page always looks complete,
// even before an operator fills in these details in Company settings. Any value
// present on the company record always takes precedence over these defaults.
const BRAND_FALLBACK = {
  email: 'info@ssngroup.africa',
  website: 'https://www.ssngroup.africa',
  facebookUrl: 'https://www.facebook.com/ssngroupltd/',
  instagramUrl: 'https://www.instagram.com/ssngroupltd/',
  // Shown when company telephone is not configured — operators should set telephone in Company settings.
  emergencyPhone: '+255 754 000 000',
};

const phoneDigits = (value) => String(value || '').replace(/\D/g, '');
const phoneValid = (value) => phoneDigits(value).length >= 7;

export default function FleetQrPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth() ?? {};
  const [data, setData] = useState(null);
  const [priv, setPriv] = useState(null);        // authenticated-only detail
  const [privLocked, setPrivLocked] = useState(false); // signed in but no fleet access
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState(false);
  const [form, setForm] = useState({ category: 'BREAKDOWN', description: '', reporterName: '', reporterPhone: '', gpsLat: null, gpsLng: null });
  const [photos, setPhotos] = useState([]);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [reference, setReference] = useState(null);
  const [tab, setTab] = useState('overview');
  const cameraInputRef = useRef(null);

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

  const openReport = () => {
    setFormError('');
    setPhotos([]);
    setForm({
      category: 'BREAKDOWN',
      description: '',
      reporterName: user ? [user.firstName, user.lastName].filter(Boolean).join(' ') : '',
      reporterPhone: user?.phone || user?.employee?.personalPhone || '',
      gpsLat: null,
      gpsLng: null,
    });
    setReport(true);
  };

  const uploadPhoto = async (file) => {
    if (!file || !/^image\//i.test(file.type || '')) throw new Error('Please choose a photo (PNG or JPG)');
    const body = new FormData();
    body.append('file', file);
    const { data: r } = await api.post(`/public/fleet/qr/${token}/emergency-photo`, body);
    return r.data;
  };

  const handlePhotoPick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFormError('');
    try {
      const uploaded = await uploadPhoto(file);
      setPhotos((current) => [...current, { url: uploaded.url, name: uploaded.fileName || file.name }]);
    } catch (e) {
      setFormError(e.response?.data?.message || e.message || 'Could not upload photo');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const hasLocation = form.gpsLat != null && form.gpsLng != null;

  const shareLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setFormError('GPS is not available on this device.');
      return;
    }
    setLocating(true);
    setFormError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setForm((current) => ({
          ...current,
          gpsLat: position.coords.latitude,
          gpsLng: position.coords.longitude,
        }));
        setLocating(false);
      },
      () => {
        setLocating(false);
        setFormError('Could not get location. Enable GPS and tap Share location again.');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  }, []);

  useEffect(() => {
    if (!report || hasLocation) return;
    shareLocation();
  }, [report, hasLocation, shareLocation]);

  const submit = async () => {
    setFormError('');
    if (!form.description || form.description.trim().length < 5) {
      setFormError('Briefly describe what happened.');
      return;
    }
    if (!phoneValid(form.reporterPhone)) {
      setFormError('Enter your phone number.');
      return;
    }
    if (!hasLocation) {
      setFormError('Share your location before submitting.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        category: form.category,
        description: form.description.trim(),
        reporterPhone: form.reporterPhone.trim(),
        reporterName: user ? undefined : (form.reporterName.trim() || undefined),
        reporterUserId: user?.id || undefined,
        gpsLat: form.gpsLat,
        gpsLng: form.gpsLng,
        photoKeys: photos.map((p) => p.url),
      };
      const { data: r } = await api.post(`/public/fleet/qr/${token}/emergency`, payload);
      setReference(r.data?.reference);
      setReport(false);
      setPhotos([]);
    } catch (e) { setFormError(e.response?.data?.message || 'Could not submit report'); }
    finally { setSubmitting(false); }
  };

  const openPrivate = () => {
    const destination = `/fleet/qr-details/${encodeURIComponent(token)}`;
    if (user) navigate(destination);
    else navigate('/login', { state: { from: destination } });
  };

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', bgcolor: '#f1f0fb' }}><CircularProgress /></Box>;
  if (error && !data) return <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh', p: 3, bgcolor: '#f1f0fb' }}><Alert severity="error">{error}</Alert></Box>;

  const brand = data.company || {};
  // FleetOps purple unless the company set its own colours.
  const primary = brand.brandPrimary || '#5b3df5';
  const deep = brand.brandSecondary || '#21137a';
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
  const emergencyPhone = brand.phone || BRAND_FALLBACK.emergencyPhone;
  const canSubmit = form.description.trim().length >= 5 && phoneValid(form.reporterPhone) && hasLocation && !submitting && !uploadingPhoto;
  const satelliteMapSrc = form.gpsLat != null && form.gpsLng != null
    ? `https://maps.google.com/maps?q=${form.gpsLat},${form.gpsLng}&t=k&z=18&output=embed`
    : null;

  // Authenticated detail, flattened for display. Present only when signed in AND
  // the user has Fleet access to this vehicle's company.
  const pv = priv?.vehicle || null;
  const pTrailer = priv?.trailer || null;
  const pDriver = priv?.driver || null;
  const pTrip = priv?.activeTrip || null;
  const driverName = pDriver?.displayName || pDriver?.operationalName
    || [pDriver?.employee?.firstName, pDriver?.employee?.middleName, pDriver?.employee?.lastName].filter(Boolean).join(' ')
    || pDriver?.externalName || null;
  const driverPhone = pDriver?.operationalPhone || pDriver?.employee?.personalPhone || pDriver?.externalPhone || null;
  const cargoWeight = pTrip?.cargoWeight != null ? `${Number(pTrip.cargoWeight).toLocaleString()} kg` : null;
  const showAuthDetail = !!user && !!priv;
  const vehicleId = pv?.id || null;
  const goStaff = (path) => navigate(path);

  const statusOk = ['AVAILABLE', 'ASSIGNED', 'IN_USE', 'ON_TRIP', 'IN_TRANSIT'].includes(String(data.operationalStatus || '').toUpperCase());
  const compliance = String(data.complianceStatus || '').toUpperCase();
  const compTone = compliance === 'VALID' ? '#16a34a' : compliance === 'EXPIRING_SOON' ? '#d97706' : compliance ? '#dc2626' : '#64748b';
  const safety = String(data.lastSafetyStatus || '').toUpperCase();
  const safetyTone = !safety || safety === 'UNKNOWN' ? '#f59e0b' : ['PASS', 'PASSED', 'SAFE', 'OK', 'GOOD'].includes(safety) ? '#16a34a' : '#dc2626';
  const initials = user ? [user.firstName, user.lastName].filter(Boolean).map((w) => w[0]).join('').toUpperCase() || 'ME' : '';
  const picture = data.photoUrl || (isTrailer ? TRAILER_PICTURE : TRACTOR_PICTURE);

  const TABS = [
    ['overview', 'Overview', GridViewIcon], ['trips', 'Trips & Cargo', RouteIcon], ['compliance', 'Compliance', SecurityIcon],
    ['workshop', 'Workshop & Fuel', BuildIcon], ['staff', 'Staff & Assignment', PeopleIcon], ['documents', 'Documents', FolderIcon], ['history', 'History', HistoryIcon],
  ];
  const card = { borderRadius: '22px', bgcolor: '#fff', border: '1px solid', borderColor: alpha(primary, 0.1), boxShadow: `0 16px 36px -30px ${alpha(deep, 0.6)}` };

  // What a staff-only tab shows to someone who may not see it.
  const locked = (
    <Box sx={{ ...card, p: { xs: 2.5, sm: 3 }, textAlign: 'center' }}>
      <Box sx={{ width: 56, height: 56, mx: 'auto', mb: 1.5, borderRadius: '16px', display: 'grid', placeItems: 'center', color: primary, bgcolor: alpha(primary, 0.1) }}><LockIcon /></Box>
      <Typography sx={{ fontSize: 17, fontWeight: 900 }}>For authorised staff</Typography>
      <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.5, mb: 2 }}>
        {privLocked ? 'You are signed in but do not have Fleet access to this vehicle.' : 'Sign in to see trips, cargo, the driver, compliance documents, workshop, fuel and history.'}
      </Typography>
      {!privLocked && <Button variant="contained" disableElevation startIcon={<LoginIcon />} onClick={openPrivate} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 3, bgcolor: primary, '&:hover': { bgcolor: deep } }}>{user ? 'Open operational record' : 'Sign in to unlock'}</Button>}
    </Box>
  );
  const fullRecord = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ ...card, p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 50, height: 50, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${primary}, ${deep})` }}><LayersIcon /></Box>
        <Box><Typography sx={{ fontSize: 17, fontWeight: 900 }}>Full operational record</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Open the complete operational record for compliance, fuel, safety and trip history.</Typography></Box>
      </Stack>
      <Button variant="contained" disableElevation startIcon={<VisibilityIcon />} endIcon={<ArrowForwardIcon />} onClick={openPrivate}
        sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 2.5, py: 1.1, flexShrink: 0, background: `linear-gradient(135deg, ${primary}, ${deep})` }}>View full operational record</Button>
    </Stack>
  );
  const tripCard = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ ...card, p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ width: 50, height: 50, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${primary}, ${deep})` }}><Icon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Current trip & cargo</Typography>
          {pTrip ? (
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              {[pTrip.number, pretty(pTrip.status), [pTrip.origin, pTrip.destination].filter(Boolean).join(' → '), pTrip.cargoDescription || pretty(pTrip.cargoCategory), cargoWeight, pTrip.containerNumber].filter(Boolean).join(' · ')}
            </Typography>
          ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No active trip for this {isTrailer ? 'trailer' : 'truck'} right now.</Typography>}
        </Box>
      </Stack>
      {!pTrip && !isTrailer && vehicleId && <Button variant="outlined" startIcon={<RouteIcon />} onClick={() => goStaff(`/fleet/trips?new=1&vehicleId=${vehicleId}`)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, flexShrink: 0, color: primary, borderColor: alpha(primary, 0.35) }}>Create trip</Button>}
    </Stack>
  );

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f1f0fb', pb: { xs: 11, sm: 4 }, overflowX: 'hidden' }}>
      <Box sx={{ maxWidth: 1100, mx: 'auto', px: { xs: 0, sm: 2.5 }, py: { xs: 0, sm: 3 } }}>
        <Box sx={{ borderRadius: { xs: 0, sm: '30px' }, overflow: 'hidden', bgcolor: '#f7f6fe', boxShadow: { sm: `0 30px 70px -40px ${alpha(deep, 0.7)}` } }}>
          {/* Hero */}
          <Box sx={{ position: 'relative', overflow: 'hidden', color: '#fff', background: `linear-gradient(115deg, ${deep} 0%, ${primary} 70%, ${alpha(primary, 0.85)} 100%)`, minHeight: { xs: 200, sm: 170 } }}>
            <Box sx={{ position: 'absolute', right: -120, bottom: -160, width: 520, height: 260, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.08)' }} />
            <Box sx={{ position: 'absolute', right: 40, top: -120, width: 300, height: 300, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.05)' }} />
            <Box component="img" src={picture} alt={data.registrationNumber}
              sx={{ position: 'absolute', pointerEvents: 'none', right: { xs: -24, sm: 36 }, bottom: { xs: 6, sm: 6 }, width: { xs: 180, sm: 240 }, maxHeight: { xs: 105, sm: 140 }, objectFit: data.photoUrl ? 'cover' : 'contain', borderRadius: data.photoUrl ? '18px' : 0, filter: 'drop-shadow(0 18px 22px rgba(0,0,0,.35))', opacity: { xs: 0.9, sm: 1 } }} />
            <Box sx={{ position: 'relative', px: { xs: 2, sm: 3 }, pt: { xs: 1.5, sm: 1.75 }, pb: { xs: 2, sm: 2.25 } }}>
              <Stack direction="row" alignItems="center" spacing={1.5}>
                <IconButton aria-label="Back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} sx={{ color: '#fff' }}><ArrowBackIcon /></IconButton>
                {brand.logoUrl
                  ? <Box component="img" src={brand.logoUrl} alt="" sx={{ width: 34, height: 34, borderRadius: '9px', bgcolor: '#fff', p: '3px', objectFit: 'contain' }} />
                  : <ApartmentIcon />}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 900, lineHeight: 1.2 }} noWrap>{brand.name || 'Fleet operator'}</Typography>
                  <Typography sx={{ fontSize: 13, opacity: 0.8 }} noWrap>{brand.city || address || 'Verified fleet vehicle'}</Typography>
                </Box>
                {user ? (
                  <Tooltip title="Log out">
                    <Button onClick={doLogout} endIcon={<LogoutIcon sx={{ fontSize: '18px !important' }} />} sx={{ color: '#fff', textTransform: 'none', fontWeight: 800, minWidth: 0, borderRadius: 99, pl: 0.5, pr: 1.25, bgcolor: 'rgba(255,255,255,.12)', '&:hover': { bgcolor: 'rgba(255,255,255,.22)' } }}>
                      <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: '#fff', color: primary, fontSize: 13, fontWeight: 900, mr: 0.75 }}>{initials}</Box>
                    </Button>
                  </Tooltip>
                ) : (
                  <Button onClick={openPrivate} startIcon={<LoginIcon />} sx={{ color: '#fff', textTransform: 'none', fontWeight: 800, borderRadius: 99, px: 1.75, bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.24)' } }}>Sign in</Button>
                )}
              </Stack>
              <Box sx={{ mt: { xs: 1.25, sm: 1.25 }, pr: { sm: 32 } }}>
                <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '.14em', opacity: 0.85 }}>{isTrailer ? 'TRAILER' : 'TRUCK'} REGISTRATION</Typography>
                <Typography sx={{ fontSize: { xs: 30, sm: 36 }, fontWeight: 950, lineHeight: 1.05, letterSpacing: '.01em' }}>{data.registrationNumber}</Typography>
                <Stack direction="row" spacing={0.9} flexWrap="wrap" useFlexGap sx={{ mt: 1.1, maxWidth: { xs: '64%', sm: 'none' } }}>
                  <HeroPill bg="#fff" color="#0f172a" icon={<CheckCircleIcon sx={{ fontSize: 17, color: statusOk ? '#16a34a' : '#d97706' }} />} label={pretty(data.operationalStatus) || 'Unknown'} />
                  {data.complianceStatus && <HeroPill bg={compTone} color="#fff" icon={<VerifiedIcon sx={{ fontSize: 16 }} />} label={`Compliance: ${pretty(data.complianceStatus)}`} />}
                  <HeroPill bg="rgba(255,255,255,.16)" color="#fff" icon={<SecurityIcon sx={{ fontSize: 16 }} />} label={`Safety: ${pretty(data.lastSafetyStatus) || 'Unknown'}`} />
                  {showAuthDetail && !isTrailer && (pTrailer?.id
                    ? <ButtonBase onClick={() => goStaff(`/fleet/trailers/${pTrailer.id}`)} aria-label={`Open trailer ${pTrailer.registrationNumber}`} sx={{ borderRadius: 99 }}><HeroPill bg="#fff" color="#0f172a" icon={<ViewInArIcon sx={{ fontSize: 17, color: primary }} />} label={`Trailer: ${pTrailer.registrationNumber}`} /></ButtonBase>
                    : <HeroPill bg="#fff" color="#0f172a" icon={<ViewInArIcon sx={{ fontSize: 17, color: primary }} />} label={pTrailer ? `Trailer: ${pTrailer.registrationNumber}` : 'No trailer hooked'} />)}
                  {showAuthDetail && <HeroPill bg="rgba(255,255,255,.16)" color="#fff" icon={<VisibilityIcon sx={{ fontSize: 16 }} />} label="Staff view" />}
                </Stack>
              </Box>
            </Box>
          </Box>

          <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2, pb: 3 }}>
            {/* Pill tabs */}
            <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5, mb: 2 }}>
              {TABS.map(([v, label, TabIcon]) => {
                const on = tab === v;
                return (
                  <Button key={v} startIcon={<TabIcon />} onClick={() => setTab(v)} aria-pressed={on}
                    sx={{ flexShrink: 0, borderRadius: 99, px: 1.6, py: 0.85, textTransform: 'none', fontWeight: 850, fontSize: 13, color: on ? '#fff' : '#1e1b4b', bgcolor: on ? primary : '#fff', border: '1px solid', borderColor: on ? primary : alpha(primary, 0.12), boxShadow: on ? `0 10px 22px -12px ${primary}` : 'none', '&:hover': { bgcolor: on ? deep : alpha(primary, 0.05) } }}>
                    {label}
                  </Button>
                );
              })}
            </Stack>

            {reference && <Alert severity="success" sx={{ mb: 2, borderRadius: '14px' }}>Report submitted successfully. Reference: <b>{reference}</b>. The response team has been alerted.</Alert>}
            {error && <Alert severity="warning" sx={{ mb: 2, borderRadius: '14px' }}>{error}</Alert>}

            {/* Emergency banner */}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ p: { xs: 2, sm: 2.25 }, mb: 2.5, borderRadius: '22px', bgcolor: '#fff1f1', border: '1px solid #fbd0d0' }}>
              <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ width: 52, height: 52, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff', bgcolor: '#dc2626', boxShadow: '0 10px 20px -10px #dc2626' }}><PhoneInTalkIcon /></Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 900, letterSpacing: '.14em', color: '#dc2626' }}>24/7 EMERGENCY CONTACT</Typography>
                  <Typography sx={{ fontSize: { xs: 20, sm: 23 }, fontWeight: 950, lineHeight: 1.15 }}>{emergencyPhone || 'Contact number not set'}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Accident, breakdown, unsafe driving or cargo concern — call {brand.name || 'the operator'} straight away.</Typography>
                </Box>
              </Stack>
              <Stack direction="row" spacing={1.25} sx={{ flexShrink: 0, pl: { sm: 2.5 }, borderLeft: { sm: '1px solid #f3c6c6' } }}>
                {emergencyPhone && <Button variant="contained" disableElevation startIcon={<PhoneIcon />} href={`tel:${emergencyPhone}`} sx={{ flex: { xs: 1, sm: 'none' }, borderRadius: '12px', textTransform: 'none', fontWeight: 900, px: 2.25, py: 1.1, bgcolor: '#dc2626', '&:hover': { bgcolor: '#b91c1c' } }}>Call for help</Button>}
                <Button variant="outlined" startIcon={<ReportProblemIcon />} onClick={openReport} sx={{ flex: { xs: 1, sm: 'none' }, borderRadius: '12px', textTransform: 'none', fontWeight: 900, px: 2.25, py: 1.1, color: '#dc2626', borderColor: '#dc2626', borderWidth: 1.5, bgcolor: '#fff', '&:hover': { borderWidth: 1.5, borderColor: '#b91c1c', bgcolor: '#fff5f5' } }}>Report issue</Button>
              </Stack>
            </Stack>

            {tab === 'overview' && (
              <Grid container spacing={{ xs: 1.5, sm: 2.5 }}>
                <Grid item xs={12} md={7.2}>
                  <SectionTitle icon={Icon} colour={primary}>{isTrailer ? 'Trailer photo' : 'Truck photo'}</SectionTitle>
                  <Box sx={{ position: 'relative', borderRadius: '20px', overflow: 'hidden', mb: 2.5, boxShadow: `0 18px 34px -26px ${alpha(deep, 0.7)}`, bgcolor: data.photoUrl ? '#000' : alpha(primary, 0.06) }}>
                    <Box component="img" src={picture} alt={data.registrationNumber} sx={{ display: 'block', width: '100%', height: { xs: 200, sm: 250 }, objectFit: data.photoUrl ? 'cover' : 'contain', p: data.photoUrl ? 0 : 3 }} />
                    {showAuthDetail && vehicleId && !isTrailer && (
                      <Button size="small" startIcon={<PhotoCameraIcon />} onClick={() => goStaff(`/fleet/vehicles/${vehicleId}`)}
                        sx={{ position: 'absolute', right: 12, top: 12, borderRadius: '10px', textTransform: 'none', fontWeight: 850, color: primary, bgcolor: 'rgba(255,255,255,.95)', '&:hover': { bgcolor: '#fff' } }}>Edit photo</Button>
                    )}
                    {!data.photoUrl && <Typography sx={{ position: 'absolute', left: 14, bottom: 10, fontSize: 12, color: 'text.secondary' }}>No photo on file yet</Typography>}
                  </Box>

                  <SectionTitle icon={DirectionsCarIcon} colour={primary}>Verified vehicle details</SectionTitle>
                  <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
                    <Grid item xs={12} sm={4}><Fact icon={Icon} colour={primary} label="Make / model" value={data.makeModel} /></Grid>
                    <Grid item xs={12} sm={4}><Fact icon={PaletteIcon} colour={primary} label="Year / colour" value={[data.year, pretty(data.colour)].filter(Boolean).join(' · ')} /></Grid>
                    <Grid item xs={12} sm={4}><Fact icon={SecurityIcon} colour={primary} label="Compliance" chip={data.complianceStatus ? { label: pretty(data.complianceStatus), tone: compTone } : null} /></Grid>
                    <Grid item xs={12} sm={6}><Fact icon={HealthAndSafetyIcon} colour={primary} label="Last safety status" chip={{ label: pretty(data.lastSafetyStatus) || 'Unknown', tone: safetyTone }} /></Grid>
                  </Grid>

                  {showAuthDetail && (
                    <>
                      <SectionTitle icon={PeopleIcon} colour={primary}>Staff & operational details</SectionTitle>
                      <StaffGrid pv={pv} pTrailer={pTrailer} pDriver={pDriver} driverName={driverName} driverPhone={driverPhone} primary={primary} />
                    </>
                  )}
                </Grid>

                <Grid item xs={12} md={4.8}>
                  <Stack spacing={2}>
                    <Box sx={{ ...card, p: 2.25 }}>
                      <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 1.75 }}>
                        <HeadsetMicIcon sx={{ color: primary, mt: 0.25 }} />
                        <Box><Typography sx={{ fontSize: 16, fontWeight: 900 }}>Contact the operator</Typography>
                          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Verified company contacts for any non-urgent question about this vehicle.</Typography></Box>
                      </Stack>
                      <Stack spacing={1}>
                        {emergencyPhone && <Button fullWidth variant="contained" disableElevation startIcon={<PhoneIcon />} href={`tel:${emergencyPhone}`} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, py: 1.1, background: `linear-gradient(135deg, ${primary}, ${deep})` }}>Call {emergencyPhone}</Button>}
                        <Button fullWidth variant="outlined" startIcon={<EmailIcon />} href={`mailto:${email}`} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, py: 1, color: '#1e1b4b', borderColor: alpha(primary, 0.2) }}>{email}</Button>
                        <Button fullWidth variant="outlined" startIcon={<LanguageIcon />} endIcon={<OpenInNewIcon sx={{ fontSize: '16px !important' }} />} href={normaliseWebsite(website)} target="_blank" rel="noopener" sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, py: 1, color: primary, borderColor: alpha(primary, 0.2) }}>Visit company website</Button>
                      </Stack>
                    </Box>

                    <Box sx={{ ...card, p: 2.25, position: 'relative', overflow: 'hidden', background: `linear-gradient(160deg, #fff 55%, ${alpha(primary, 0.1)} 100%)` }}>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', color: primary, bgcolor: alpha(primary, 0.1), overflow: 'hidden' }}>
                          {brand.logoUrl ? <Box component="img" src={brand.logoUrl} alt="" sx={{ width: '100%', height: '100%', objectFit: 'contain', p: '4px' }} /> : <ApartmentIcon />}
                        </Box>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: 17, fontWeight: 900 }} noWrap>{brand.name || 'Company'}</Typography>
                          {(address || brand.city) && <Stack direction="row" spacing={0.4} alignItems="center"><LocationOnIcon sx={{ fontSize: 15, color: 'text.secondary' }} /><Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{address || brand.city}</Typography></Stack>}
                        </Box>
                      </Stack>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: primary, mt: 2, mb: 1 }}>Follow us</Typography>
                      <Stack direction="row" spacing={1}>
                        <SocialButton href={facebookUrl} label="Facebook" color="#1877f2" icon={FacebookIcon} />
                        <SocialButton href={instagramUrl} label="Instagram" color="#e1306c" icon={InstagramIcon} />
                        {linkedinUrl && <SocialButton href={linkedinUrl} label="LinkedIn" color="#0a66c2" icon={LinkedInIcon} />}
                        <SocialButton href={`mailto:${email}`} label="Email" color="#8b5cf6" icon={EmailIcon} external={false} />
                      </Stack>
                    </Box>

                    {showAuthDetail && vehicleId && !isTrailer && (
                      <Box sx={{ ...card, p: 2.25 }}>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}><BoltIcon sx={{ color: primary }} /><Typography sx={{ fontSize: 16, fontWeight: 900 }}>Quick actions</Typography></Stack>
                        <Grid container spacing={1.25}>
                          {[
                            ['Create trip', RouteIcon, '#7c3aed', `/fleet/trips?new=1&vehicleId=${vehicleId}`],
                            ['Assign driver', PeopleIcon, '#2563eb', `/fleet/vehicles/${vehicleId}?tab=assignments`],
                            ['Hook trailer', RvHookupIcon, '#16a34a', `/fleet/vehicles/${vehicleId}?tab=assignments`],
                            ['Log workshop', BuildIcon, '#ea580c', '/workshop/issues'],
                          ].map(([label, QIcon, tone, path]) => (
                            <Grid item xs={6} key={label}>
                              <ButtonBase onClick={() => goStaff(path)} sx={{ width: '100%', flexDirection: 'column', gap: 0.75, py: 2, borderRadius: '16px', bgcolor: alpha(tone, 0.1), border: '1px solid', borderColor: alpha(tone, 0.18), '&:hover': { bgcolor: alpha(tone, 0.16) } }}>
                                <QIcon sx={{ color: tone, fontSize: 28 }} />
                                <Typography sx={{ fontSize: 13.5, fontWeight: 850, color: '#1e1b4b' }}>{label}</Typography>
                              </ButtonBase>
                            </Grid>
                          ))}
                        </Grid>
                      </Box>
                    )}
                  </Stack>
                </Grid>

                <Grid item xs={12}>
                  <Stack spacing={2}>
                    {showAuthDetail && tripCard}
                    {showAuthDetail ? fullRecord : locked}
                  </Stack>
                </Grid>
              </Grid>
            )}

            {tab === 'trips' && (showAuthDetail ? <Stack spacing={2}>{tripCard}{fullRecord}</Stack> : locked)}
            {tab === 'compliance' && (
              <Stack spacing={2}>
                <Grid container spacing={1.5}>
                  <Grid item xs={12} sm={6}><Fact icon={SecurityIcon} colour={primary} label="Compliance" chip={data.complianceStatus ? { label: pretty(data.complianceStatus), tone: compTone } : { label: 'Not recorded', tone: '#64748b' }} /></Grid>
                  <Grid item xs={12} sm={6}><Fact icon={HealthAndSafetyIcon} colour={primary} label="Last safety status" chip={{ label: pretty(data.lastSafetyStatus) || 'Unknown', tone: safetyTone }} /></Grid>
                </Grid>
                {showAuthDetail ? fullRecord : locked}
              </Stack>
            )}
            {tab === 'staff' && (showAuthDetail ? <Stack spacing={2}><StaffGrid pv={pv} pTrailer={pTrailer} pDriver={pDriver} driverName={driverName} driverPhone={driverPhone} primary={primary} />{fullRecord}</Stack> : locked)}
            {['workshop', 'documents', 'history'].includes(tab) && (showAuthDetail ? fullRecord : locked)}

            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mt: 3, px: 0.5 }}>
              <Stack direction="row" spacing={0.75} alignItems="center"><FleetOpsMark size={20} /><Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 700 }}>Powered by FleetOps Smart Fleet QR</Typography></Stack>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}><VerifiedIcon sx={{ fontSize: 13, verticalAlign: 'middle', mr: 0.4 }} />Live details from the company fleet register</Typography>
            </Stack>
          </Box>
        </Box>
      </Box>

      {/* Mobile-only sticky action bar: call + report always within thumb reach. */}
      <Box sx={{ display: { xs: 'flex', sm: 'none' }, gap: 1, position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 30, p: 1.2, bgcolor: 'rgba(255,255,255,.94)', backdropFilter: 'blur(10px)', borderTop: '1px solid rgba(15,23,42,.08)' }}>
        {emergencyPhone && <Button fullWidth variant="contained" disableElevation startIcon={<PhoneInTalkIcon />} href={`tel:${emergencyPhone}`} sx={{ borderRadius: '12px', textTransform: 'none', bgcolor: '#dc2626', fontWeight: 900, '&:hover': { bgcolor: '#b91c1c' } }}>Call for help</Button>}
        <Button fullWidth variant="outlined" color="error" startIcon={<ReportProblemIcon />} onClick={openReport} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 900 }}>Report</Button>
      </Box>

      <Dialog open={report} onClose={() => !submitting && setReport(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ fontWeight: 900, pb: 0.5, lineHeight: 1.2 }}>
          Report — {data.registrationNumber}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, fontWeight: 600 }}>
            Urgent? Call <Box component="a" href={`tel:${emergencyPhone}`} sx={{ color: '#b91c1c', fontWeight: 800, textDecoration: 'none' }}>{emergencyPhone}</Box>
          </Typography>
        </DialogTitle>
        <DialogContent dividers sx={{ px: 2.25, py: 2 }}>
          <Stack spacing={2}>
            {formError && <Alert severity="error" sx={{ py: 0.25 }}>{formError}</Alert>}

            <TextField select fullWidth label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
            </TextField>

            <TextField
              fullWidth
              label="What happened?"
              placeholder="Short description of the issue"
              multiline
              minRows={3}
              required
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />

            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5, borderWidth: 2, borderColor: phoneValid(form.reporterPhone) ? 'success.light' : 'divider' }}>
              <Typography variant="overline" sx={{ letterSpacing: '.12em', fontWeight: 800, color: 'text.secondary' }}>Your details</Typography>
              <TextField
                fullWidth
                sx={{ mt: 1 }}
                label="Phone number"
                required
                type="tel"
                inputMode="tel"
                placeholder="e.g. 0672225284"
                value={form.reporterPhone}
                onChange={(e) => setForm((f) => ({ ...f, reporterPhone: e.target.value }))}
                error={!!form.reporterPhone && !phoneValid(form.reporterPhone)}
                InputProps={{ startAdornment: <InputAdornment position="start"><PhoneIcon fontSize="small" /></InputAdornment> }}
              />
              {!user ? (
                <TextField
                  fullWidth
                  sx={{ mt: 1.5 }}
                  label="Your name"
                  placeholder="Optional"
                  value={form.reporterName}
                  onChange={(e) => setForm((f) => ({ ...f, reporterName: e.target.value }))}
                />
              ) : (
                <Typography variant="body2" sx={{ mt: 1.25, fontWeight: 700 }}>{form.reporterName || 'Staff user'}</Typography>
              )}
            </Paper>

            <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5, borderWidth: 2, borderColor: hasLocation ? 'success.light' : 'warning.light' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: hasLocation ? 1 : 0 }}>
                <Typography variant="overline" sx={{ letterSpacing: '.12em', fontWeight: 800, color: 'text.secondary' }}>Location</Typography>
                <Chip size="small" color={hasLocation ? 'success' : 'warning'} label={hasLocation ? 'Ready' : 'Required'} />
              </Stack>
              {!hasLocation ? (
                <Button fullWidth variant="contained" color="warning" startIcon={<MyLocationIcon />} onClick={shareLocation} disabled={locating} sx={{ mt: 1, fontWeight: 800 }}>
                  {locating ? 'Getting GPS…' : 'Share my location'}
                </Button>
              ) : (
                <>
                  <Box sx={{ mt: 0.5, borderRadius: 2, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                    <Box component="iframe" title="Your location" src={satelliteMapSrc} sx={{ display: 'block', width: '100%', height: 160, border: 0 }} loading="lazy" />
                  </Box>
                  <Button size="small" sx={{ mt: 1 }} startIcon={<MyLocationIcon />} onClick={shareLocation} disabled={locating}>
                    {locating ? 'Updating…' : 'Update location'}
                  </Button>
                </>
              )}
            </Paper>

            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" startIcon={<PhotoCameraIcon />} disabled={uploadingPhoto || photos.length >= 3} onClick={() => cameraInputRef.current?.click()}>
                {uploadingPhoto ? 'Uploading…' : 'Add photo'}
              </Button>
              {photos.map((photo) => (
                <Box key={photo.url} sx={{ position: 'relative', width: 52, height: 52, borderRadius: 1.5, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
                  <Box component="img" src={photo.url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <IconButton size="small" onClick={() => setPhotos((current) => current.filter((p) => p.url !== photo.url))} sx={{ position: 'absolute', inset: 0, borderRadius: 0, bgcolor: 'rgba(0,0,0,.35)', color: '#fff', opacity: 0, '&:hover': { opacity: 1 } }}>
                    <DeleteOutlineIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </Box>
              ))}
            </Stack>
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={handlePhotoPick} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2.25, py: 1.75 }}>
          <Button onClick={() => setReport(false)} disabled={submitting}>Cancel</Button>
          <Button color="error" variant="contained" fullWidth disabled={!canSubmit} onClick={submit} sx={{ maxWidth: 220, fontWeight: 800 }}>
            {submitting ? 'Sending…' : 'Submit report'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function HeroPill({ bg, color, icon, label }) {
  return (
    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 99, bgcolor: bg, color, border: '1px solid rgba(255,255,255,.25)' }}>
      {icon}<Typography sx={{ fontSize: 13, fontWeight: 850, whiteSpace: 'nowrap' }}>{label}</Typography>
    </Stack>
  );
}

function SectionTitle({ icon: Icon, colour, children }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25 }}>
      <Icon sx={{ color: colour, fontSize: 21 }} />
      <Typography sx={{ fontSize: 15.5, fontWeight: 900 }}>{children}</Typography>
    </Stack>
  );
}

/** One fact: an icon, a small label and the value (or a coloured pill). */
function Fact({ icon: Icon, colour, label, value, chip, mono }) {
  return (
    <Stack direction="row" spacing={1.4} alignItems="center" sx={{ height: '100%', p: 1.5, borderRadius: '16px', bgcolor: '#fff', border: '1px solid', borderColor: alpha(colour, 0.12), boxShadow: `0 10px 24px -22px ${alpha(colour, 0.8)}` }}>
      <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.08) }}><Icon sx={{ fontSize: 20 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 650 }}>{label}</Typography>
        {chip
          ? <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.25, px: 1, py: 0.2, borderRadius: 99, display: 'inline-flex', bgcolor: alpha(chip.tone, 0.12) }}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: chip.tone }} /><Typography sx={{ fontSize: 12.5, fontWeight: 850, color: chip.tone }}>{chip.label}</Typography>
            </Stack>
          : <Typography sx={{ fontSize: 14, fontWeight: 850, color: value ? 'text.primary' : 'text.secondary', fontFamily: mono ? 'monospace' : undefined }} noWrap>{value || 'Not recorded'}</Typography>}
      </Box>
    </Stack>
  );
}

/** Staff-only operational detail: chassis, owner, trailer, driver. */
function StaffGrid({ pv, pTrailer, pDriver, driverName, driverPhone, primary }) {
  return (
    <Grid container spacing={1.5}>
      <Grid item xs={12} sm={6}><Fact icon={QrCodeIcon} colour={primary} label="Chassis number" value={pv?.chassisNumber} mono /></Grid>
      <Grid item xs={12} sm={6}><Fact icon={ApartmentIcon} colour={primary} label="Registered owner" value={pv?.ownerName} /></Grid>
      <Grid item xs={12} sm={6}><Fact icon={LayersIcon} colour={primary} label="Ownership type" value={pretty(pv?.ownershipType)} /></Grid>
      <Grid item xs={12} sm={6}><Fact icon={ViewInArIcon} colour={primary} label="Hooked trailer" value={pTrailer ? `${pTrailer.registrationNumber}${pTrailer.trailerType ? ` · ${pretty(pTrailer.trailerType)}` : ''}` : 'No trailer hooked'} /></Grid>
      <Grid item xs={12} sm={6}><Fact icon={PersonIcon} colour={primary} label="Assigned driver" value={driverName || 'Not assigned'} /></Grid>
      <Grid item xs={12} sm={6}><Fact icon={PhoneIcon} colour={primary} label="Driver phone" value={driverPhone} /></Grid>
      {pDriver?.licenceNumber && <Grid item xs={12} sm={6}><Fact icon={BadgeIcon} colour={primary} label="Driver licence" value={pDriver.licenceNumber} mono /></Grid>}
    </Grid>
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
