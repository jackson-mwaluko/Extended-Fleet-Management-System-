import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, ButtonBase, Grid, Typography, Button, Stack, InputAdornment,
  TextField, FormControlLabel, Switch, Alert, IconButton,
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
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import SendIcon from '@mui/icons-material/SendRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import TruckPartPicker from '../../components/fleet/TruckPartPicker.jsx';
import { componentByCode } from '../../components/fleet/truckComponents.js';
import { isModuleEnabled, moduleForServiceArea } from '../../utils/moduleAccess.js';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';

const AREAS = [
  { code: 'ICT', en: 'ICT / Systems', sw: 'TEHAMA / Mifumo', icon: ComputerIcon, color: 'info', hex: '#0891b2', hint: 'Computers, the system, network, phones' },
  { code: 'SAFETY', en: 'Safety', sw: 'Usalama', icon: HealthAndSafetyIcon, color: 'error', hex: '#dc2626', hint: 'Accidents, near misses, unsafe acts' },
  { code: 'HEALTH', en: 'Health', sw: 'Afya', icon: LocalHospitalIcon, color: 'success', hex: '#16a34a', hint: 'Injury, illness, fatigue, first aid' },
  { code: 'ENVIRONMENT', en: 'Environment', sw: 'Mazingira', icon: EnergySavingsLeafIcon, color: 'success', hex: '#059669', hint: 'Spills, leaks, waste, pollution' },
  { code: 'QUALITY', en: 'Quality', sw: 'Ubora', icon: VerifiedIcon, color: 'primary', hex: '#4f46e5', hint: 'Damaged cargo, complaints, wrong work' },
  { code: 'SECURITY', en: 'Security', sw: 'Ulinzi', icon: ShieldIcon, color: 'warning', hex: '#d97706', hint: 'Theft, break-ins, threats' },
  { code: 'FLEET', en: 'Trip / Road', sw: 'Safari / Barabara', icon: LocalShippingIcon, color: 'secondary', hex: '#db2777', hint: 'Delays, roads, borders, police' },
  { code: 'WORKSHOP', en: 'Workshop / Vehicle Repair', sw: 'Karakana / Matengenezo ya Gari', icon: BuildIcon, color: 'warning', hex: '#ea580c', hint: 'Breakdowns, tyres, faults on a truck' },
  { code: 'FACILITIES', en: 'Office / Facilities', sw: 'Ofisi / Majengo', icon: ApartmentIcon, color: 'primary', hex: '#7c3aed', hint: 'Buildings, power, water, furniture' },
];
const SHEQ_AREAS = ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'];
const MAX_FILE_MB = 10;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const ALLOWED_FILE_RE = /\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|txt|csv|zip)$/i;
const LEVEL_HEX = { success: '#16a34a', info: '#0891b2', warning: '#f59e0b', error: '#dc2626' };
const SEVERITY_COLOR = { MINOR: 'success', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };
const URGENCY_COLOR = { LOW: 'success', MEDIUM: 'info', HIGH: 'warning', CRITICAL: 'error' };

const softCard = {
  borderRadius: '18px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const fieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: '12px', transition: 'background-color .18s ease, box-shadow .18s ease' },
  '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': { borderColor: (t) => alpha(t.palette.primary.main, 0.4) },
};

/** Four levels side by side, each in its colour: one click, no menu. */
function LevelPicker({ label, value, options, colours, onChange, name }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary', mb: 0.6 }}>{label}</Typography>
      <Box role="radiogroup" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.6 }}>
        {options.map((o) => {
          const hex = LEVEL_HEX[colours[o]];
          const on = value === o;
          return (
            <ButtonBase key={o} role="radio" aria-checked={on} onClick={() => onChange(o)}
              sx={{ py: 0.85, px: 0.5, borderRadius: '10px', fontSize: 12.5, fontWeight: 800, border: '1.5px solid', gap: 0.5,
                borderColor: on ? hex : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? hex : 'background.paper',
                transition: 'background-color .15s, border-color .15s', '&:hover': { borderColor: hex } }}>
              {!on && <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: hex, flexShrink: 0 }} />}
              {name(o)}
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}

/** Where the report is: area → category → details, each done step showing what was picked and taking you back to it. */
function Steps({ step, items, onGo }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1, mb: 2 }}>
      {items.map((item, i) => {
        const done = i < step;
        const current = i === step;
        return (
          <ButtonBase key={item.title} disabled={!done} onClick={() => onGo(i)}
            sx={{ justifyContent: 'flex-start', gap: 1, px: 1.25, py: 1, borderRadius: '14px', textAlign: 'left', minWidth: 0, border: '1.5px solid',
              borderColor: current ? 'primary.main' : done ? (t) => alpha(t.palette.primary.main, 0.3) : 'divider',
              bgcolor: current ? (t) => alpha(t.palette.primary.main, 0.06) : 'background.paper' }}>
            <Box sx={{ width: 28, height: 28, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 850,
              color: done || current ? '#fff' : 'text.secondary', bgcolor: done ? '#16a34a' : current ? 'primary.main' : (t) => alpha(t.palette.text.primary, 0.08) }}>
              {done ? <CheckIcon sx={{ fontSize: 17 }} /> : i + 1}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 11, fontWeight: 750, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.06em', lineHeight: 1.2 }}>{item.title}</Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 800, lineHeight: 1.3 }} noWrap title={item.value}>{item.value || item.placeholder}</Typography>
            </Box>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function FormSection({ icon: Icon, title, subtitle, color = 'primary', children }) {
  return (
    <Box sx={{
      p: { xs: 2, sm: 2.25 }, borderRadius: '18px', border: '1px solid',
      borderColor: (t) => alpha(t.palette.divider, 0.8),
      bgcolor: 'background.paper',
      boxShadow: (t) => `0 10px 26px -22px ${alpha(t.palette.common.black, 0.45)}`,
    }}>
      <Stack direction="row" spacing={1.1} alignItems="center" sx={{ mb: subtitle ? 0.35 : 1.75 }}>
        <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.13), flexShrink: 0 }}>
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
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 1.25, py: 0.9, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
      {preview
        ? <Box component="img" src={preview} alt={file.name} sx={{ width: 52, height: 52, objectFit: 'cover', borderRadius: '10px', border: '1px solid', borderColor: 'divider' }} />
        : <Box sx={{ width: 52, height: 52, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><InsertDriveFileIcon fontSize="small" /></Box>}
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
  // One or more categories: one report is sent for each, to its own team, with the same details.
  const [chosen, setChosen] = useState([]);
  const cat = chosen[0] || null;
  const toggleCat = (c) => setChosen((list) => (list.some((x) => x.code === c.code) ? list.filter((x) => x.code !== c.code) : [...list, c]));
  const [form, setForm] = useState({ description: '', location: '', severity: 'MINOR', urgency: 'MEDIUM', isAnonymous: false, eventAt: '', immediateAction: '', immediateRiskControlled: false, anyoneInjured: false, firstAidGiven: false, medicalTreatment: false, lostTimeCase: false, lostDays: '', fatalityCount: 0, propertyDamaged: false, environmentAffected: false, workStopped: false, emergencyResponse: false, thirdPartyInvolved: false, thirdPartyDetails: '', witnessDetails: '', policeRef: '', regulatorNotified: false, regulatorReference: '', estimatedLoss: '' });
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [catQuery, setCatQuery] = useState('');
  const descriptionRef = useRef(null);
  const vehicleRef = useRef(null);
  const label = (o) => (lang === 'sw' ? o.sw || o.en : o.en);
  const queryVehicleId = searchParams.get('vehicleId') || '';
  const relatedTripId = searchParams.get('tripId') || '';
  // The part of the truck this is about — picked on the 3D truck, or passed in
  // from the truck page as ?component=STEER_TYRE_LEFT.
  const [parts, setParts] = useState(() => [componentByCode(searchParams.get('component'))].filter(Boolean));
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
      const targets = chosen.length ? chosen : [null];
      const numbers = [];
      let failed = 0;
      for (const c of targets) {
        const { data } = await api.post('/sheq/reports', {
          serviceArea: area.code, categoryCode: c?.code, categoryLabel: c ? label({ en: c.labelEn, sw: c.labelSw }) : undefined,
          ...form,
          relatedVehicleId: relatedVehicleId || undefined, relatedTripId: relatedTripId || undefined,
          vehicleInvolved: relatedVehicleId ? true : form.vehicleInvolved,
          components: parts.map((x) => ({ code: x.code, name: x.name, section: x.section })),
        }, { _silent: true });
        numbers.push(data.data.reportNumber);
        // Photos and documents go with every report, so each team sees the evidence.
        for (const file of files) {
          const fd = new FormData();
          fd.append('file', file);
          try {
            await api.post(`/sheq/reports/${data.data.id}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
          } catch { failed += 1; }
        }
      }
      const done = `${t('fleet.msg.saved', 'Submitted')} — ${numbers.join(', ')}`;
      if (failed) toast.error(`${done}, but ${failed} file upload(s) failed`);
      else toast.success(done);
      nav('/issues/my');
    } catch (e) { toast.error(e.response?.data?.message || t('fleet.msg.error', 'Error')); } finally { setSaving(false); }
  };

  const supportingAreas = chosen.flatMap((c) => (Array.isArray(c.supportingAreas) ? c.supportingAreas : []));
  const isSheq = area && (SHEQ_AREAS.includes(area.code) || supportingAreas.some((a) => SHEQ_AREAS.includes(a)));

  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', px: { xs: 0.5, sm: 0 }, '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* ── Title ── */}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#dc2626', bgcolor: alpha('#dc2626', 0.1) }}><ReportProblemIcon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{L('Report an Issue')}</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{isDriver ? L('Report issues only for operational modules enabled for your company.') : L('Only issue areas enabled for the focused company are shown here.')}</Typography>
        </Box>
      </Stack>

      <Steps
        step={step}
        onGo={(i) => setStep(i)}
        items={[
          { title: L('Area'), value: area ? label(area) : '', placeholder: L('What is it about?') },
          { title: chosen.length > 1 ? `${L('Categories')} · ${chosen.length}` : L('Category'), value: chosen.map((c) => label({ en: c.labelEn, sw: c.labelSw })).join(', '), placeholder: L('What kind of issue?') },
          { title: L('Details'), value: '', placeholder: L('What happened') },
        ]}
      />

      {step === 0 && (
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
          {visibleAreas.map((a) => (
            <ButtonBase
              key={a.code}
              onClick={() => { setArea(a); setChosen([]); setCatQuery(''); setVehicleId(''); setStep(1); }}
              sx={{ ...softCard, justifyContent: 'flex-start', gap: 1.4, p: 1.6, textAlign: 'left', bgcolor: 'background.paper', transition: '.18s ease',
                '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(a.hex, 0.55), boxShadow: `0 16px 30px -20px ${alpha(a.hex, 0.7)}` } }}
            >
              <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: a.hex, bgcolor: alpha(a.hex, 0.12) }}><a.icon /></Box>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{label(a)}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap title={a.hint}>{a.hint}</Typography>
              </Box>
              <ChevronRightIcon sx={{ color: 'text.disabled' }} />
            </ButtonBase>
          ))}
        </Box>
      )}

      {step === 1 && area && (
        <Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
            <Button startIcon={<ArrowBackIcon fontSize="small" />} onClick={() => setStep(0)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750, alignSelf: 'flex-start' }}>{L('Change area')}</Button>
            {cats.length > 8 && (
              <TextField size="small" placeholder={L('Search categories')} value={catQuery} onChange={(e) => setCatQuery(e.target.value)} sx={{ width: { xs: '100%', sm: 280 } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
            )}
          </Stack>
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {cats.filter((c) => !catQuery.trim() || `${c.labelEn} ${c.labelSw || ''}`.toLowerCase().includes(catQuery.trim().toLowerCase())).map((c) => {
              const selected = chosen.some((x) => x.code === c.code);
              return (
                <ButtonBase key={c.code} role="checkbox" aria-checked={selected} onClick={() => toggleCat(c)}
                  sx={{ justifyContent: 'flex-start', gap: 1.1, px: 1.5, py: 1.25, borderRadius: '14px', textAlign: 'left', border: '1.5px solid', bgcolor: selected ? alpha(area.hex, 0.07) : 'background.paper',
                    borderColor: selected ? area.hex : 'divider', boxShadow: selected ? `0 10px 22px -18px ${area.hex}` : 'none', transition: '.15s ease', '&:hover': { borderColor: alpha(area.hex, 0.6) } }}>
                  {/* A tick box: several can be chosen, one report goes to each team. */}
                  <Box sx={{ width: 20, height: 20, borderRadius: '6px', flexShrink: 0, display: 'grid', placeItems: 'center', border: '2px solid', borderColor: selected ? area.hex : 'divider', bgcolor: selected ? area.hex : 'transparent', color: '#fff', transition: '.15s ease' }}>
                    {selected && <CheckIcon sx={{ fontSize: 15 }} />}
                  </Box>
                  <Typography sx={{ fontSize: 13.5, fontWeight: selected ? 850 : 750, flex: 1, minWidth: 0 }}>{label({ en: c.labelEn, sw: c.labelSw })}</Typography>
                  {c.workshopPending && <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: 999, fontSize: 11.5, fontWeight: 800, color: '#ea580c', bgcolor: alpha('#ea580c', 0.12) }}>{L('Workshop')}</Box>}
                </ButtonBase>
              );
            })}
          </Box>
          {cats.length > 0 && (
            <Box sx={{ position: 'sticky', bottom: 12, zIndex: 2, mt: 1.75, p: 1.25, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.background.paper, 0.92), backdropFilter: 'blur(10px)', boxShadow: (t) => `0 18px 40px -24px ${alpha(t.palette.common.black, 0.5)}` }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
                  {chosen.length
                    ? <><b style={{ color: 'inherit' }}>{chosen.length}</b> {chosen.length === 1 ? L('category chosen') : L('categories chosen — one report goes to each team')}</>
                    : L('Tick everything that applies — you can choose more than one.')}
                </Typography>
                <Button variant="contained" disableElevation endIcon={<ChevronRightIcon />} disabled={!chosen.length} onClick={() => setStep(2)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40, px: 2.5 }}>
                  {L('Continue')}
                </Button>
              </Stack>
            </Box>
          )}
          {!cats.length && <Alert severity="info" sx={{ borderRadius: '14px' }}>{L('No categories configured for this area.')}</Alert>}
        </Box>
      )}

      {step === 2 && area && (
        <Box>
          <Button startIcon={<ArrowBackIcon fontSize="small" />} onClick={() => setStep(1)} sx={{ mb: 1.5, borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>{L('Change category')}</Button>
          <Stack spacing={2.25}>
            {Object.keys(errors).length > 0 && (
              <Alert severity="error" sx={{ borderRadius: '14px' }}>
                <Typography variant="body2" fontWeight={800}>{L('Please correct the highlighted field(s):')}</Typography>
                {Object.values(errors).map((message) => <Typography key={message} variant="body2">• {message}</Typography>)}
              </Alert>
            )}
            <Alert severity="info" icon={<ImageIcon />} sx={{ borderRadius: '14px' }}>
              {relatedVehicleId && <><strong>{L('Truck-linked report.')}</strong> {L('This issue will remain connected to the assigned vehicle')}{relatedTripId ? ` ${L('and current trip')}` : ''}.<br /></>}
              {chosen.length > 1
                ? <>{chosen.length} {L('reports will be sent')}: {chosen.map((c, i) => <span key={c.code}>{i ? ', ' : ''}<strong>{label({ en: c.labelEn, sw: c.labelSw })}</strong> → {C(c.responsibleArea || area.code)}</span>)}.</>
                : <>{L('Responsible department')}: <strong>{C(cat?.responsibleArea || area.code)} {L('Team')}</strong></>}
              {chosen.some((c) => c.workshopPending) && area.code !== 'WORKSHOP' ? ` ${L('Linked to the Workshop queue.')}` : chosen.length > 1 ? '' : '.'}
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
                  <Alert severity="warning" sx={{ borderRadius: '14px' }}>{L('No trucks are currently assigned to you. Contact Fleet if this issue concerns a specific truck.')}</Alert>
                )}
              </FormSection>
            )}

            {['FLEET', 'WORKSHOP'].includes(area.code) && (
              <FormSection icon={BuildIcon} title={L('Which part of the truck?')} color="secondary">
                <TruckPartPicker
                  multiple
                  value={parts}
                  onChange={setParts}
                  vehicleId={relatedVehicleId || null}
                  truckNumber={selectedVehicle?.registrationNumber}
                  trailerNumber={selectedVehicle ? selectedVehicle.trailerRegistrationNumber || null : undefined}
                  L={L}
                />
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
                  <LevelPicker label={L('Severity')} value={form.severity} options={['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL']} colours={SEVERITY_COLOR} name={C} onChange={(v) => setForm((f) => ({ ...f, severity: v }))} />
                  <LevelPicker label={L('Urgency')} value={form.urgency} options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']} colours={URGENCY_COLOR} name={C} onChange={(v) => setForm((f) => ({ ...f, urgency: v }))} />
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
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} fullWidth sx={{ borderRadius: '14px', py: 1.6, borderStyle: 'dashed', borderWidth: '1.5px', textTransform: 'none', fontWeight: 750, '&:hover': { borderStyle: 'dashed', borderWidth: '1.5px' } }}>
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
              position: 'sticky', bottom: 12, zIndex: 2,
              p: { xs: 1.5, sm: 1.75 }, borderRadius: '18px', border: '1px solid',
              borderColor: (t) => alpha(t.palette.divider, 0.8), bgcolor: (t) => alpha(t.palette.background.paper, 0.92), backdropFilter: 'blur(10px)',
              boxShadow: (t) => `0 18px 40px -24px ${alpha(t.palette.common.black, 0.5)}`,
            }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
                <FormControlLabel control={<Switch checked={form.isAnonymous} onChange={(e) => setForm((f) => ({ ...f, isAnonymous: e.target.checked }))} />} label={L('Report anonymously')} />
                <Button
                  size="large" variant="contained" disableElevation disabled={saving} onClick={submit} endIcon={<SendIcon />}
                  sx={{
                    borderRadius: '12px', fontWeight: 800, textTransform: 'none', py: 1.1, px: 3.5,
                    background: (t) => `linear-gradient(120deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`,
                    boxShadow: (t) => `0 14px 28px -14px ${alpha(t.palette.primary.main, 0.65)}`,
                    transition: '.2s ease',
                    '&:hover': { boxShadow: (t) => `0 18px 32px -12px ${alpha(t.palette.primary.main, 0.75)}`, transform: 'translateY(-1px)' },
                  }}
                >
                  {saving ? '…' : (L('Submit Report'))}
                </Button>
              </Stack>
              {form.isAnonymous && <Alert severity="info" sx={{ borderRadius: '14px', mt: 1.5 }}>{L("Your name won't be attached, but the report still belongs to your company.")}</Alert>}
            </Box>
          </Stack>
        </Box>
      )}
    </Box>
  );
}
