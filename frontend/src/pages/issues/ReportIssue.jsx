import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, CardActionArea, Grid, Typography, Stepper, Step, StepLabel, Button, Stack,
  TextField, MenuItem, FormControlLabel, Switch, Chip, Alert, IconButton,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import CloseIcon from '@mui/icons-material/Close';
import ComputerIcon from '@mui/icons-material/ComputerOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import LocalHospitalIcon from '@mui/icons-material/LocalHospitalOutlined';
import EnergySavingsLeafIcon from '@mui/icons-material/EnergySavingsLeafOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import ApartmentIcon from '@mui/icons-material/ApartmentOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { isModuleEnabled, moduleForServiceArea } from '../../utils/moduleAccess.js';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';

const AREAS = [
  { code: 'ICT', en: 'ICT / Systems', sw: 'TEHAMA / Mifumo', icon: ComputerIcon, color: 'info' },
  { code: 'SAFETY', en: 'Safety', sw: 'Usalama', icon: HealthAndSafetyIcon, color: 'error' },
  { code: 'HEALTH', en: 'Health', sw: 'Afya', icon: LocalHospitalIcon, color: 'success' },
  { code: 'ENVIRONMENT', en: 'Environment', sw: 'Mazingira', icon: EnergySavingsLeafIcon, color: 'success' },
  { code: 'QUALITY', en: 'Quality', sw: 'Ubora', icon: VerifiedIcon, color: 'primary' },
  { code: 'SECURITY', en: 'Security', sw: 'Ulinzi', icon: ShieldIcon, color: 'warning' },
  { code: 'FLEET', en: 'Trip / Road', sw: 'Safari / Barabara', icon: LocalShippingIcon, color: 'secondary' },
  { code: 'WORKSHOP', en: 'Workshop / Vehicle Repair', sw: 'Karakana / Matengenezo ya Gari', icon: BuildIcon, color: 'warning' },
  { code: 'FACILITIES', en: 'Office / Facilities', sw: 'Ofisi / Majengo', icon: ApartmentIcon, color: 'primary' },
];
const SHEQ_AREAS = ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'];
const MAX_FILE_MB = 10;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const ALLOWED_FILE_RE = /\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|txt|csv|zip)$/i;
const SEVERITY_COLOR = { MINOR: 'success', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };
const URGENCY_COLOR = { LOW: 'success', MEDIUM: 'info', HIGH: 'warning', CRITICAL: 'error' };

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const fieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: 2.5, transition: 'background-color .18s ease, box-shadow .18s ease' },
  '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': { borderColor: (t) => alpha(t.palette.primary.main, 0.4) },
};

function Dot({ color }) {
  return <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: `${color}.main`, flexShrink: 0, display: 'inline-block' }} />;
}

function FormSection({ icon: Icon, title, subtitle, color = 'primary', children }) {
  return (
    <Box sx={{
      p: { xs: 2, sm: 2.5 }, borderRadius: 3.5, border: '1px solid',
      borderColor: (t) => alpha(t.palette.divider, 0.65),
      bgcolor: (t) => alpha(t.palette.text.primary, 0.015),
    }}>
      <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: subtitle ? 0.35 : 1.75 }}>
        <Box sx={{ width: 32, height: 32, borderRadius: 2, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.13), flexShrink: 0 }}>
          <Icon sx={{ fontSize: 18 }} />
        </Box>
        <Typography variant="subtitle2" fontWeight={900}>{title}</Typography>
      </Stack>
      {subtitle && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.75 }}>{subtitle}</Typography>}
      {children}
    </Box>
  );
}

function SelectedFile({ file, onRemove }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!file.type?.startsWith('image/')) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 1.25, py: 0.9, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
      {preview
        ? <Box component="img" src={preview} alt={file.name} sx={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 2, border: '1px solid', borderColor: 'divider' }} />
        : <Box sx={{ width: 52, height: 52, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><InsertDriveFileIcon fontSize="small" /></Box>}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" noWrap fontWeight={700}>{file.name}</Typography>
        <Typography variant="caption" color="text.secondary">{(file.size / 1024 / 1024).toFixed(file.size > 1024 * 1024 ? 1 : 2)} MB</Typography>
      </Box>
      <IconButton size="small" aria-label={`Remove ${file.name}`} onClick={onRemove}><CloseIcon fontSize="small" /></IconButton>
    </Stack>
  );
}

export default function ReportIssue() {
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, moduleVisibility } = useAuth();
  const { toast } = useToast();
  const { lang, t } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, String(code || '').replace(/_/g, ' '));
  const [step, setStep] = useState(0);
  const [area, setArea] = useState(null);
  const [cats, setCats] = useState([]);
  const [cat, setCat] = useState(null);
  const [form, setForm] = useState({ description: '', location: '', severity: 'MINOR', urgency: 'MEDIUM', isAnonymous: false, eventAt: '', immediateAction: '', immediateRiskControlled: false, anyoneInjured: false, firstAidGiven: false, medicalTreatment: false, lostTimeCase: false, lostDays: '', fatalityCount: 0, propertyDamaged: false, environmentAffected: false, workStopped: false, emergencyResponse: false, thirdPartyInvolved: false, thirdPartyDetails: '', witnessDetails: '', policeRef: '', regulatorNotified: false, regulatorReference: '', estimatedLoss: '' });
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const descriptionRef = useRef(null);
  const vehicleRef = useRef(null);
  const label = (o) => (lang === 'sw' ? o.sw || o.en : o.en);
  const queryVehicleId = searchParams.get('vehicleId') || '';
  const relatedTripId = searchParams.get('tripId') || '';
  const isDriver = user?.role === 'DRIVER';
  const [vehicleId, setVehicleId] = useState('');
  const [vehicles, setVehicles] = useState([]);
  const needsVehiclePicker = !isDriver && !queryVehicleId && area && ['FLEET', 'WORKSHOP'].includes(area.code);
  const relatedVehicleId = queryVehicleId || vehicleId;
  const selectedVehicle = vehicles.find((v) => v.id === vehicleId) || null;
  const subscribedAreas = AREAS.filter((item) => isModuleEnabled(moduleVisibility, moduleForServiceArea(item.code)));
  const visibleAreas = isDriver
    ? subscribedAreas.filter((item) => ['WORKSHOP', 'FLEET', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'SECURITY'].includes(item.code))
    : subscribedAreas;

  useEffect(() => {
    const requestedArea = searchParams.get('serviceArea');
    if (!requestedArea) return;
    const selected = visibleAreas.find((item) => item.code === requestedArea.toUpperCase());
    if (selected) {
      setArea(selected);
      setStep(1);
    }
  }, [searchParams, isDriver, moduleVisibility]); // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = (e) => {
    const chosen = Array.from(e.target.files || []);
    e.target.value = '';
    const accepted = [];
    for (const file of chosen) {
      if (!ALLOWED_FILE_RE.test(file.name)) { toast.error(`${file.name}: ${L('unsupported file type')}`); continue; }
      if (file.size > MAX_FILE_BYTES) { toast.error(`${file.name}: ${L('file is larger than')} ${MAX_FILE_MB} MB`); continue; }
      accepted.push(file);
    }
    setFiles((prev) => [...prev, ...accepted].slice(0, 10));
  };
  const removeFile = (idx) => setFiles((prev) => prev.filter((_, i) => i !== idx));

  const clearError = (field) => setErrors((current) => {
    if (!current[field]) return current;
    const next = { ...current };
    delete next[field];
    return next;
  });

  const showValidationErrors = (nextErrors) => {
    setErrors(nextErrors);
    const firstField = Object.keys(nextErrors)[0];
    const target = firstField === 'vehicleId' ? vehicleRef.current : descriptionRef.current;
    requestAnimationFrame(() => {
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      target?.focus?.();
    });
    const messages = Object.values(nextErrors);
    toast.error(messages.length === 1 ? messages[0] : `Please correct ${messages.length} fields: ${messages.join(' ')}`);
  };

  useEffect(() => {
    if (!area) return;
    api.get('/sheq/categories', { params: { area: area.code, ...(user?.role === 'DRIVER' ? { driver: 1 } : {}) } }).then(({ data }) => setCats(data.data || [])).catch(() => setCats([]));
  }, [area, user?.role]);

  useEffect(() => {
    if (!needsVehiclePicker) { setVehicles([]); return; }
    let cancelled = false;
    api.get('/fleet/my-fleet/vehicles-lite', { _silent: true })
      .then(({ data }) => { if (!cancelled) setVehicles(data.data || []); })
      .catch(() => { if (!cancelled) setVehicles([]); });
    return () => { cancelled = true; };
  }, [needsVehiclePicker]);

  const submit = async () => {
    const nextErrors = {};
    const descriptionLength = form.description.trim().length;
    if (!descriptionLength) nextErrors.description = `${L('What happened?')} ${L('is required.')}`;
    else if (descriptionLength < 5) nextErrors.description = `${L('What happened?')} ${L('must be at least 5 characters.')} (${descriptionLength}/5)`;
    if (needsVehiclePicker && vehicles.length && !vehicleId) nextErrors.vehicleId = `${L('Truck')} ${L('is required.')}`;
    if (Object.keys(nextErrors).length) { showValidationErrors(nextErrors); return; }
    setErrors({});
    setSaving(true);
    try {
      const { data } = await api.post('/sheq/reports', {
        serviceArea: area.code, categoryCode: cat?.code, categoryLabel: cat ? label({ en: cat.labelEn, sw: cat.labelSw }) : undefined,
        ...form,
        relatedVehicleId: relatedVehicleId || undefined, relatedTripId: relatedTripId || undefined,
        vehicleInvolved: relatedVehicleId ? true : form.vehicleInvolved,
      }, { _silent: true });

      // Upload any photos / documents right after the report is created — same
      // storage path as legacy ICT issue attachments.
      const reportId = data.data.id;
      let failed = 0;
      for (const file of files) {
        const fd = new FormData();
        fd.append('file', file);
        try {
          await api.post(`/sheq/reports/${reportId}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        } catch { failed += 1; }
      }

      if (failed) toast.error(`${t('fleet.msg.saved', 'Submitted')} — ${data.data.reportNumber}, but ${failed} file(s) failed to upload`);
      else toast.success(`${t('fleet.msg.saved', 'Submitted')} — ${data.data.reportNumber}`);
      nav('/issues/my');
    } catch (e) { toast.error(e.response?.data?.message || t('fleet.msg.error', 'Error')); } finally { setSaving(false); }
  };

  const supportingAreas = Array.isArray(cat?.supportingAreas) ? cat.supportingAreas : [];
  const isSheq = area && (SHEQ_AREAS.includes(area.code) || supportingAreas.some((a) => SHEQ_AREAS.includes(a)));

  return (
    <Box sx={{ maxWidth: 820, mx: 'auto', '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction="row" spacing={1.75} alignItems="center">
            <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)' }}><ReportProblemIcon /></Box>
            <Box>
              <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{L('Report an Issue')}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25 }}>{isDriver ? L('Report issues only for operational modules enabled for your company.') : L('Only issue areas enabled for the focused company are shown here.')}</Typography>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Stepper activeStep={step} sx={{ mb: 3, '& .MuiStepIcon-root': { fontSize: 28 }, '& .MuiStepLabel-label': { fontWeight: 700 } }}>
        <Step><StepLabel>{L('Area')}</StepLabel></Step>
        <Step><StepLabel>{L('Category')}</StepLabel></Step>
        <Step><StepLabel>{L('Details')}</StepLabel></Step>
      </Stepper>

      {step === 0 && (
        <Grid container spacing={2}>
          {visibleAreas.map((a) => (
            <Grid item xs={6} sm={4} md={3} key={a.code}>
              <Card sx={{ ...softCard, height: '100%', transition: '.22s ease', '&:hover': { transform: 'translateY(-4px)', borderColor: (t) => alpha(t.palette[a.color].main, 0.5), boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette[a.color].main, 0.6)}` } }}>
                <CardActionArea sx={{ p: 2, height: '100%', borderRadius: 4 }} onClick={() => { setArea(a); setCat(null); setVehicleId(''); setStep(1); }}>
                  <Stack alignItems="center" spacing={1.25} sx={{ py: 1 }}>
                    <Box sx={{ width: 56, height: 56, borderRadius: 3, display: 'grid', placeItems: 'center', color: `${a.color}.main`, bgcolor: (t) => alpha(t.palette[a.color].main, 0.14) }}><a.icon /></Box>
                    <Typography variant="subtitle2" fontWeight={800} textAlign="center">{label(a)}</Typography>
                  </Stack>
                </CardActionArea>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      {step === 1 && area && (
        <Box>
          <Button startIcon={<ArrowBackIcon fontSize="small" />} onClick={() => setStep(0)} sx={{ mb: 1.5, borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>{label(area)}</Button>
          <Grid container spacing={1.5}>
            {cats.map((c) => {
              const selected = cat?.code === c.code;
              return (
                <Grid item xs={12} sm={6} key={c.code}>
                  <Card sx={{ ...softCard, borderColor: (t) => selected ? t.palette.primary.main : alpha(t.palette.divider, 0.7), bgcolor: (t) => selected ? alpha(t.palette.primary.main, 0.06) : undefined, transition: '.2s ease', '&:hover': { borderColor: 'primary.main', transform: 'translateY(-2px)' } }}>
                    <CardActionArea sx={{ p: 1.9, borderRadius: 4 }} onClick={() => { setCat(c); setStep(2); }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                        <Typography variant="body2" fontWeight={700}>{label({ en: c.labelEn, sw: c.labelSw })}</Typography>
                        {c.workshopPending && <Chip size="small" label={L('Workshop')} sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.warning.main, 0.15), color: 'warning.main' }} />}
                      </Stack>
                    </CardActionArea>
                  </Card>
                </Grid>
              );
            })}
            {!cats.length && <Grid item xs={12}><Alert severity="info" sx={{ borderRadius: 3 }}>{L('No categories configured for this area.')}</Alert></Grid>}
          </Grid>
        </Box>
      )}

      {step === 2 && area && (
        <Box>
          <Button startIcon={<ArrowBackIcon fontSize="small" />} onClick={() => setStep(1)} sx={{ mb: 2, borderRadius: 2, textTransform: 'none', fontWeight: 700 }}>{cat ? label({ en: cat.labelEn, sw: cat.labelSw }) : label(area)}</Button>
          <Stack spacing={2.25}>
            {Object.keys(errors).length > 0 && (
              <Alert severity="error" sx={{ borderRadius: 3 }}>
                <Typography variant="body2" fontWeight={800}>{L('Please correct the highlighted field(s):')}</Typography>
                {Object.values(errors).map((message) => <Typography key={message} variant="body2">• {message}</Typography>)}
              </Alert>
            )}
            <Alert severity="info" icon={<ImageIcon />} sx={{ borderRadius: 3 }}>
              {relatedVehicleId && <><strong>{L('Truck-linked report.')}</strong> {L('This issue will remain connected to the assigned vehicle')}{relatedTripId ? ` ${L('and current trip')}` : ''}.<br /></>}
              {L('Responsible department')}: <strong>{C(cat?.responsibleArea || area.code)} {L('Team')}</strong>
              {cat?.workshopPending && area.code !== 'WORKSHOP' ? ` ${L('and linked to the Workshop queue.')}` : '.'}
            </Alert>

            {needsVehiclePicker && (
              <FormSection icon={LocalShippingIcon} title={L('Vehicle')} color="secondary">
                {vehicles.length > 0 ? (
                  <SearchableTruckSelect
                    vehicles={vehicles}
                    value={vehicleId}
                    onChange={(value) => { setVehicleId(value); clearError('vehicleId'); }}
                    label={L('Truck')}
                    required
                    error={!!errors.vehicleId}
                    inputRef={vehicleRef}
                    sx={fieldSx}
                    placeholder={L('Type to search…')}
                    helperText={errors.vehicleId || (selectedVehicle ? (selectedVehicle.trailerRegistrationNumber ? `${L('Trailer')}: ${selectedVehicle.trailerRegistrationNumber}` : L('No trailer currently attached')) : L('Select the truck this issue is about'))}
                  />
                ) : (
                  <Alert severity="warning" sx={{ borderRadius: 3 }}>{L('No trucks are currently assigned to you. Contact Fleet if this issue concerns a specific truck.')}</Alert>
                )}
              </FormSection>
            )}

            <FormSection icon={ReportProblemIcon} title={L('What happened')}>
              <Stack spacing={2}>
                <TextField
                  sx={fieldSx}
                  label={L('What happened?')}
                  multiline
                  minRows={3}
                  required
                  inputRef={descriptionRef}
                  error={!!errors.description}
                  helperText={errors.description || `${form.description.trim().length}/5 ${L('minimum characters')}`}
                  value={form.description}
                  onChange={(e) => { setForm((f) => ({ ...f, description: e.target.value })); clearError('description'); }}
                />
                <TextField sx={fieldSx} label={L('Location')} value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField select fullWidth sx={fieldSx} label={L('Severity')} value={form.severity} onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value }))}>
                    {['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'].map((s) => (
                      <MenuItem key={s} value={s}><Stack direction="row" spacing={1.1} alignItems="center"><Dot color={SEVERITY_COLOR[s]} />{C(s)}</Stack></MenuItem>
                    ))}
                  </TextField>
                  <TextField select fullWidth sx={fieldSx} label={L('Urgency')} value={form.urgency} onChange={(e) => setForm((f) => ({ ...f, urgency: e.target.value }))}>
                    {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => (
                      <MenuItem key={s} value={s}><Stack direction="row" spacing={1.1} alignItems="center"><Dot color={URGENCY_COLOR[s]} />{C(s)}</Stack></MenuItem>
                    ))}
                  </TextField>
                </Stack>
              </Stack>
            </FormSection>

            {isSheq && (
              <FormSection
                icon={HealthAndSafetyIcon} color="error"
                title={L('SHEQ incident details')}
                subtitle={L('Optional at reporting stage. SHEQ can complete and verify these details from its operational desk.')}
              >
                <Grid container spacing={1.5}>
                  <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label={L('Event date / time')} value={form.eventAt} onChange={(e) => setForm((f) => ({ ...f, eventAt: e.target.value }))} /></Grid>
                  <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label={L('Estimated loss (optional)')} value={form.estimatedLoss} onChange={(e) => setForm((f) => ({ ...f, estimatedLoss: e.target.value }))} /></Grid>
                  <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label={L('Immediate action already taken')} value={form.immediateAction} onChange={(e) => setForm((f) => ({ ...f, immediateAction: e.target.value }))} /></Grid>
                  <Grid item xs={12}><Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5 }}>
                    <FormControlLabel control={<Switch checked={!!form.immediateRiskControlled} onChange={(e) => setForm((f) => ({ ...f, immediateRiskControlled: e.target.checked }))} />} label={L('Immediate risk controlled')} />
                    <FormControlLabel control={<Switch checked={!!form.anyoneInjured} onChange={(e) => setForm((f) => ({ ...f, anyoneInjured: e.target.checked }))} />} label={L('Injury')} />
                    <FormControlLabel control={<Switch checked={!!form.propertyDamaged} onChange={(e) => setForm((f) => ({ ...f, propertyDamaged: e.target.checked }))} />} label={L('Property damage')} />
                    <FormControlLabel control={<Switch checked={!!form.environmentAffected} onChange={(e) => setForm((f) => ({ ...f, environmentAffected: e.target.checked }))} />} label={L('Environment affected')} />
                    <FormControlLabel control={<Switch checked={!!form.workStopped} onChange={(e) => setForm((f) => ({ ...f, workStopped: e.target.checked }))} />} label={L('Work stopped')} />
                    <FormControlLabel control={<Switch checked={!!form.emergencyResponse} onChange={(e) => setForm((f) => ({ ...f, emergencyResponse: e.target.checked }))} />} label={L('Emergency response used')} />
                    <FormControlLabel control={<Switch checked={!!form.thirdPartyInvolved} onChange={(e) => setForm((f) => ({ ...f, thirdPartyInvolved: e.target.checked }))} />} label={L('Third party involved')} />
                  </Stack></Grid>
                  {form.anyoneInjured && <>
                    <Grid item xs={12}><Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5 }}><FormControlLabel control={<Switch checked={!!form.firstAidGiven} onChange={(e) => setForm((f) => ({ ...f, firstAidGiven: e.target.checked }))} />} label={L('First aid given')} /><FormControlLabel control={<Switch checked={!!form.medicalTreatment} onChange={(e) => setForm((f) => ({ ...f, medicalTreatment: e.target.checked }))} />} label={L('Medical treatment')} /><FormControlLabel control={<Switch checked={!!form.lostTimeCase} onChange={(e) => setForm((f) => ({ ...f, lostTimeCase: e.target.checked }))} />} label={L('Lost-time case')} /></Stack></Grid>
                    {form.lostTimeCase && <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label={L('Lost days')} value={form.lostDays} onChange={(e) => setForm((f) => ({ ...f, lostDays: e.target.value }))} /></Grid>}
                    <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label={L('Fatalities')} inputProps={{ min: 0 }} value={form.fatalityCount} onChange={(e) => setForm((f) => ({ ...f, fatalityCount: e.target.value }))} /></Grid>
                  </>}
                  {form.thirdPartyInvolved && <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label={L('Third-party details')} value={form.thirdPartyDetails} onChange={(e) => setForm((f) => ({ ...f, thirdPartyDetails: e.target.value }))} /></Grid>}
                  <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label={L('Witness details / statements')} value={form.witnessDetails} onChange={(e) => setForm((f) => ({ ...f, witnessDetails: e.target.value }))} /></Grid>
                  <Grid item xs={12} sm={6}><TextField fullWidth size="small" label={L('Police reference')} value={form.policeRef} onChange={(e) => setForm((f) => ({ ...f, policeRef: e.target.value }))} /></Grid>
                  <Grid item xs={12} sm={6}><FormControlLabel control={<Switch checked={!!form.regulatorNotified} onChange={(e) => setForm((f) => ({ ...f, regulatorNotified: e.target.checked }))} />} label={L('Regulator / authority notified')} /></Grid>
                  {form.regulatorNotified && <Grid item xs={12}><TextField fullWidth size="small" label={L('Regulator / authority reference')} value={form.regulatorReference} onChange={(e) => setForm((f) => ({ ...f, regulatorReference: e.target.value }))} /></Grid>}
                </Grid>
              </FormSection>
            )}

            <FormSection icon={UploadFileIcon} title={L('Attachments')} color="info">
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} fullWidth sx={{ borderRadius: 3, py: 1.4, borderStyle: 'dashed', textTransform: 'none', fontWeight: 700 }}>
                {L('Add images or supporting files (optional)')}
                <input type="file" hidden multiple accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" onChange={addFiles} />
              </Button>
              {files.length > 0 && (
                <Stack spacing={0.75} sx={{ mt: 1.5 }}>
                  {files.map((f, i) => (
                    <SelectedFile key={`${f.name}-${f.lastModified}-${i}`} file={f} onRemove={() => removeFile(i)} />
                  ))}
                </Stack>
              )}
            </FormSection>

            <Box sx={{
              p: { xs: 2, sm: 2.5 }, borderRadius: 3.5, border: '1px solid',
              borderColor: (t) => alpha(t.palette.divider, 0.65), bgcolor: (t) => alpha(t.palette.text.primary, 0.015),
            }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
                <FormControlLabel control={<Switch checked={form.isAnonymous} onChange={(e) => setForm((f) => ({ ...f, isAnonymous: e.target.checked }))} />} label={L('Report anonymously')} />
                <Button
                  size="large" variant="contained" disableElevation disabled={saving} onClick={submit}
                  sx={{
                    borderRadius: 3, fontWeight: 800, textTransform: 'none', py: 1.25, px: 4,
                    background: (t) => `linear-gradient(120deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`,
                    boxShadow: (t) => `0 14px 28px -14px ${alpha(t.palette.primary.main, 0.65)}`,
                    transition: '.2s ease',
                    '&:hover': { boxShadow: (t) => `0 18px 32px -12px ${alpha(t.palette.primary.main, 0.75)}`, transform: 'translateY(-1px)' },
                  }}
                >
                  {saving ? '…' : (L('Submit Report'))}
                </Button>
              </Stack>
              {form.isAnonymous && <Alert severity="info" sx={{ borderRadius: 3, mt: 1.5 }}>{L("Your name won't be attached, but the report still belongs to your company.")}</Alert>}
            </Box>
          </Stack>
        </Box>
      )}
    </Box>
  );
}
