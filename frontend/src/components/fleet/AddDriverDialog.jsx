/*
 * Add driver: a four-step form.
 *   1 Driver details  — who they are (an employee, or an external driver), photo.
 *   2 Documents       — Local or Transit work; driving licence and passport, each
 *                       with its number, expiry and a scanned file.
 *   3 Assignment      — a truck (its trailer and TC fill in), or the reserve pool.
 *   4 Review          — everything on one page before saving.
 * The Driver ID (DRV-0001 …) is given by the system when the driver is saved.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Avatar, Box, Button, Chip, CircularProgress, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutlineRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import WcIcon from '@mui/icons-material/WcOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import AddPhotoIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import NewDriverTruck, { assignmentNeeds, tcName } from './NewDriverTruck.jsx';

export const WORK = [['LOCAL', 'Local'], ['CROSS_BORDER', 'Transit']];
const STEPS = ['Driver details', 'Documents', 'Assignment', 'Review'];
const NATIONALITIES = ['Tanzanian', 'Kenyan', 'Ugandan', 'Rwandan', 'Burundian', 'Zambian', 'Malawian', 'Congolese (DRC)', 'Mozambican', 'Other'];
const GENDERS = [['MALE', 'Male'], ['FEMALE', 'Female']];

/** +255 numbers: 0754… or 754… become +255754…; a number with + is kept. Exported for the tests. */
export function normalisePhone(v) {
  const s = String(v || '').replace(/[\s-]/g, '');
  if (!s) return '';
  if (s.startsWith('+')) return s;
  if (s.startsWith('255')) return `+${s}`;
  return `+255${s.replace(/^0/, '')}`;
}
const phoneDigits = (v) => String(v || '').replace(/\D/g, '');

/** Why a step can't move on yet, or null. Exported for the tests. */
export function stepProblem(step, { form, vehicles, dup = {}, passportProblem = null }) {
  if (step === 0) {
    if (form.employeeId) return null;
    if (form.asEmployee) return 'Pick the employee';
    if (!String(form.externalName || '').trim()) return 'Type the driver\'s full name, or pick an employee';
    if (phoneDigits(form.externalPhone).length < 9) return 'Type the driver\'s phone number';
    return null;
  }
  if (step === 1) {
    if (!String(form.licenceNumber || '').trim()) return 'Type the driving licence number';
    if (dup.licence) return dup.licence;
    if (dup.passport) return dup.passport;
    if (passportProblem) return passportProblem;
    return null;
  }
  if (step === 2) {
    const need = assignmentNeeds(form, vehicles);
    if (form.hasTruck && !need.truck) return 'Pick the truck, or turn off "This driver has a truck"';
    if (need.driverReason && String(form.assignmentReason || '').trim().length < 5) return 'Say why the current driver is coming off the truck';
    if (need.tcReason && String(form.tcReason || '').trim().length < 5) return 'Say why the truck is changing TC';
  }
  return null;
}
/** Kept for older callers: the first problem across all steps. */
export function missingText(ctx) {
  for (let i = 0; i < 3; i += 1) { const p = stepProblem(i, ctx); if (p) return p; }
  return null;
}

const iconField = (Icon) => ({ startAdornment: <InputAdornment position="start"><Icon sx={{ fontSize: 20, color: 'primary.main' }} /></InputAdornment> });

function Label({ children, required, optional }) {
  return (
    <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.6 }}>
      {children}{required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}{optional && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}> (optional)</Box>}
    </Typography>
  );
}

async function uploadFile(file, url) {
  const fd = new FormData(); fd.append('file', file);
  const { data } = await api.post(url, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
  return { url: data.data.url, key: data.data.key, name: data.data.fileName || file.name };
}

/** One scanned file for a document: upload, show, remove. */
export function FileSlot({ value, onChange, label }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('The file is over 10 MB'); return; }
    setBusy(true); setError('');
    try { onChange(await uploadFile(file, '/fleet/uploads')); } catch (err) { setError(err.response?.data?.message || 'Could not upload the file'); } finally { setBusy(false); }
  };
  return (
    <Box>
      <input ref={input} type="file" hidden accept="image/*,application/pdf" onChange={pick} />
      {value ? (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.4), bgcolor: (t) => alpha(t.palette.success.main, 0.06) }}>
          <FileIcon sx={{ color: 'success.main' }} />
          <Typography component="a" href={value.url} target="_blank" rel="noreferrer" sx={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 750, color: 'text.primary', textDecoration: 'none' }} noWrap>{value.name}</Typography>
          <Button size="small" onClick={() => input.current?.click()} sx={{ textTransform: 'none', fontWeight: 800 }}>Replace</Button>
          <IconButton size="small" aria-label={`Remove ${label} file`} onClick={() => onChange(null)}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      ) : (
        <Button fullWidth onClick={() => input.current?.click()} disabled={busy} startIcon={busy ? <CircularProgress size={16} /> : <UploadIcon />}
          sx={{ py: 1.4, borderRadius: '12px', border: '1.5px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.45), bgcolor: (t) => alpha(t.palette.primary.main, 0.04), textTransform: 'none', fontWeight: 800 }}>
          {busy ? 'Uploading…' : `Upload ${label} (PDF or photo)`}
        </Button>
      )}
      {error && <Typography sx={{ fontSize: 12, color: 'error.main', mt: 0.5 }}>{error}</Typography>}
    </Box>
  );
}

function PhotoSlot({ form, set }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('The photo is over 5 MB'); return; }
    setBusy(true); setError('');
    try { const up = await uploadFile(file, '/fleet/uploads/driver-photo'); set({ profilePhotoUrl: up.url, profilePhotoKey: up.key }); }
    catch (err) { setError(err.response?.data?.message || 'Could not upload the photo'); } finally { setBusy(false); }
  };
  return (
    <Stack alignItems="center" spacing={1.25} sx={{ textAlign: 'center', py: 1 }}>
      <input ref={input} type="file" hidden accept="image/*" onChange={pick} />
      <Box onClick={() => input.current?.click()} sx={{ width: 120, height: 120, borderRadius: '50%', cursor: 'pointer', display: 'grid', placeItems: 'center', overflow: 'hidden', border: '2px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.45), bgcolor: (t) => alpha(t.palette.primary.main, 0.07) }}>
        {busy ? <CircularProgress size={28} /> : form.profilePhotoUrl ? <Box component="img" src={form.profilePhotoUrl} alt="Driver" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <AddPhotoIcon sx={{ fontSize: 44, color: 'primary.main' }} />}
      </Box>
      <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>Driver photo</Typography>
      <Typography sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 190 }}>A clear passport-style photo (JPG or PNG, up to 5 MB)</Typography>
      <Button size="small" variant="outlined" startIcon={<UploadIcon />} onClick={() => input.current?.click()} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{form.profilePhotoUrl ? 'Change photo' : 'Choose photo'}</Button>
      {error && <Typography sx={{ fontSize: 12, color: 'error.main' }}>{error}</Typography>}
    </Stack>
  );
}

function DocCard({ title, icon: Icon, colour, hint, children }) {
  return (
    <Box sx={{ p: 2, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', height: '100%' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Box><Typography sx={{ fontSize: 15, fontWeight: 900 }}>{title}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{hint}</Typography></Box>
      </Stack>
      <Stack spacing={1.5}>{children}</Stack>
    </Box>
  );
}

function ReviewBlock({ title, onEdit, rows }) {
  return (
    <Box sx={{ p: 2, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{title}</Typography>
        <Button size="small" onClick={onEdit} sx={{ textTransform: 'none', fontWeight: 800 }}>Edit</Button>
      </Stack>
      <Grid container spacing={1}>
        {rows.filter(([, v]) => v !== undefined).map(([k, v]) => (
          <Grid item xs={12} sm={6} key={k}>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{k}</Typography>
            <Typography sx={{ fontSize: 13.5, fontWeight: 750, wordBreak: 'break-word' }}>{v || '—'}</Typography>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

export default function AddDriverDialog({
  open, onClose, form, setForm, employees, vehicles, trailers, coordinators, isTc, me, myCoordinatorId,
  canChangeTc, canCreateTruck, onTruckCreated, dup = {}, passportProblem, saving, onSave,
}) {
  const [step, setStep] = useState(0);
  const [nextCode, setNextCode] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setStep(0); setTried(false);
    api.get('/fleet/drivers/next-code', { _silent: true }).then((r) => setNextCode(r.data?.data?.code || '')).catch(() => setNextCode(''));
  }, [open]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const ctx = { form, vehicles, dup, passportProblem };
  const problem = step < 3 ? stepProblem(step, ctx) : missingText(ctx);
  const employee = employees.find((e) => e.id === form.employeeId) || null;
  const { truck } = assignmentNeeds(form, vehicles);
  const tc = coordinators.find((c) => c.id === form.coordinatorId) || truck?.coordinator || null;
  const isTransit = form.category === 'CROSS_BORDER';
  const name = employee ? `${employee.firstName} ${employee.lastName}` : form.externalName;

  const go = (to) => {
    if (to > step) {
      for (let i = step; i < to; i += 1) { if (stepProblem(i, ctx)) { setStep(i); setTried(true); return; } }
    }
    setTried(false); setStep(to);
  };
  const next = () => { if (problem) { setTried(true); return; } go(step + 1); };

  const panel = (
    <Box sx={{ display: { xs: 'none', md: 'flex' }, flexDirection: 'column', width: 270, flexShrink: 0, p: 3.5, color: '#fff', position: 'relative', overflow: 'hidden',
      background: (t) => `linear-gradient(165deg, ${t.palette.primary.main} 0%, ${t.palette.primary.dark} 100%)` }}>
      <Stack direction="row" spacing={1} alignItems="center"><LocalShippingIcon /><Typography sx={{ fontSize: 18, fontWeight: 900 }}>FleetOps</Typography></Stack>
      <Typography sx={{ fontSize: 26, fontWeight: 900, mt: 4, lineHeight: 1.15 }}>Add driver</Typography>
      <Typography sx={{ fontSize: 13.5, opacity: 0.85, mt: 1 }}>Create a new driver profile and assign them to the fleet.</Typography>
      {/* the ID card picture */}
      <Box sx={{ position: 'relative', mt: 6, alignSelf: 'center' }}>
        <Box sx={{ width: 150, height: 104, borderRadius: '16px', bgcolor: 'rgba(255,255,255,.2)', border: '1px solid rgba(255,255,255,.35)', p: 1.75, display: 'flex', gap: 1.5, transform: 'rotate(-6deg)', boxShadow: '0 20px 40px -20px rgba(0,0,0,.45)' }}>
          <Box sx={{ width: 46, height: 60, borderRadius: '10px', bgcolor: 'rgba(255,255,255,.35)', display: 'grid', placeItems: 'center' }}><PersonIcon sx={{ fontSize: 34, color: '#fff' }} /></Box>
          <Stack spacing={1} sx={{ flex: 1, pt: 0.75 }}>{[1, 0.7, 0.85].map((w) => <Box key={w} sx={{ height: 7, width: `${w * 100}%`, borderRadius: 4, bgcolor: 'rgba(255,255,255,.45)' }} />)}</Stack>
        </Box>
        <Box sx={{ position: 'absolute', right: -14, bottom: -16, width: 44, height: 44, borderRadius: '50%', bgcolor: '#16a34a', border: '3px solid #fff', display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 900 }}>+</Box>
      </Box>
      <Box sx={{ flex: 1 }} />
      <Stack spacing={1.1} sx={{ position: 'relative' }}>
        {STEPS.map((s, i) => (
          <Stack key={s} direction="row" spacing={1} alignItems="center" sx={{ opacity: i === step ? 1 : 0.65 }}>
            <Box sx={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, bgcolor: i < step ? '#16a34a' : 'rgba(255,255,255,.22)' }}>{i < step ? <CheckIcon sx={{ fontSize: 15 }} /> : i + 1}</Box>
            <Typography sx={{ fontSize: 13, fontWeight: i === step ? 850 : 650 }}>{s}</Typography>
          </Stack>
        ))}
      </Stack>
      <Box sx={{ position: 'absolute', left: -60, bottom: -90, width: 360, height: 200, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.07)' }} />
    </Box>
  );

  const stepper = (
    <Stack direction="row" spacing={0.75} sx={{ p: 0.6, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), overflowX: 'auto' }}>
      {STEPS.map((s, i) => {
        const active = i === step; const done = i < step;
        return (
          <Button key={s} onClick={() => go(i)} sx={{ flex: 1, minWidth: 'max-content', justifyContent: 'flex-start', gap: 1, px: 1.25, py: 0.75, borderRadius: '11px', textTransform: 'none', color: active ? 'primary.main' : 'text.secondary', bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.12) : 'transparent', fontWeight: active ? 850 : 700, fontSize: 13.5 }}>
            <Box component="span" sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12.5, fontWeight: 900, color: active || done ? '#fff' : 'text.secondary', bgcolor: done ? 'success.main' : active ? 'primary.main' : (t) => alpha(t.palette.text.primary, 0.08) }}>{done ? <CheckIcon sx={{ fontSize: 16 }} /> : i + 1}</Box>
            {s}
          </Button>
        );
      })}
    </Stack>
  );

  const heads = [
    ['Driver details', 'Basic personal and contact information.'],
    ['Documents', 'Driving licence and passport, with a scan of each.'],
    ['Assignment', 'Put the driver on a truck, or send them to the reserve pool.'],
    ['Review', 'Check everything before saving.'],
  ];

  return (
    <Dialog open={open} onClose={onClose} maxWidth={false} PaperProps={{ sx: { width: 'min(1080px, calc(100% - 24px))', maxHeight: 'calc(100% - 24px)', borderRadius: '26px', overflow: 'hidden', display: 'flex', flexDirection: 'row' } }}>
      {panel}
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: { xs: 2, md: 3.5 }, pt: 2.5, pb: 1.5 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>{stepper}</Box>
          <IconButton onClick={onClose} aria-label="Close"><CloseIcon /></IconButton>
        </Stack>
        <Box sx={{ px: { xs: 2, md: 3.5 }, pb: 2, overflowY: 'auto', flex: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
          <Typography sx={{ fontSize: 22, fontWeight: 900, mt: 1 }}>{heads[step][0]}</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2.5 }}>{heads[step][1]}</Typography>

          {step === 0 && (
            <Grid container spacing={3}>
              <Grid item xs={12} md={8.4}>
                <Stack spacing={2}>
                  <ToggleButtonGroup exclusive size="small" value={form.employeeId || form.asEmployee ? 'EMP' : 'EXT'} onChange={(_e, v) => v && set(v === 'EMP' ? { asEmployee: true } : { asEmployee: false, employeeId: '' })}
                    sx={{ alignSelf: 'flex-start', '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 800, px: 2, borderRadius: '10px' } }}>
                    <ToggleButton value="EXT">New / external driver</ToggleButton>
                    <ToggleButton value="EMP">An employee already in HR</ToggleButton>
                  </ToggleButtonGroup>
                  <Grid container spacing={2}>
                    {form.employeeId || form.asEmployee ? (
                      <Grid item xs={12} sm={6}>
                        <Label required>Employee</Label>
                        <TextField select fullWidth size="small" value={employees.some((e) => e.id === form.employeeId) ? form.employeeId : ''} onChange={(e) => set({ employeeId: e.target.value })} InputProps={iconField(PersonIcon)} SelectProps={{ displayEmpty: true }}>
                          <MenuItem value="" disabled>Pick the employee</MenuItem>
                          {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeNo})</MenuItem>)}
                        </TextField>
                      </Grid>
                    ) : (
                      <>
                        <Grid item xs={12} sm={6}><Label required>Full name</Label><TextField fullWidth size="small" placeholder="e.g. Sija Hashim Abdallah" value={form.externalName} onChange={(e) => set({ externalName: e.target.value })} InputProps={iconField(PersonIcon)} error={tried && !String(form.externalName || '').trim()} /></Grid>
                      </>
                    )}
                    <Grid item xs={12} sm={6}>
                      <Label>Driver ID</Label>
                      <TextField fullWidth size="small" value={nextCode ? `${nextCode} (given on save)` : 'Given automatically on save'} InputProps={{ ...iconField(BadgeIcon), readOnly: true }} sx={{ '& .MuiOutlinedInput-root': { bgcolor: (t) => alpha(t.palette.text.primary, 0.04) } }} helperText={employee ? `Employee no. ${employee.employeeNo}` : ' '} />
                    </Grid>
                    {!(form.employeeId || form.asEmployee) && (
                      <>
                        <Grid item xs={12} sm={6}>
                          <Label required>Phone number</Label>
                          <TextField fullWidth size="small" placeholder="7XX XXX XXX" value={form.externalPhone || ''} onChange={(e) => set({ externalPhone: e.target.value })} error={tried && phoneDigits(form.externalPhone).length < 9}
                            InputProps={{ startAdornment: <InputAdornment position="start"><PhoneIcon sx={{ fontSize: 20, color: 'primary.main', mr: 0.75 }} /><Typography sx={{ fontSize: 14, fontWeight: 800 }}>+255</Typography></InputAdornment> }} />
                        </Grid>
                        <Grid item xs={12} sm={6}><Label optional>Email</Label><TextField fullWidth size="small" type="email" placeholder="e.g. name@company.africa" value={form.email || ''} onChange={(e) => set({ email: e.target.value })} InputProps={iconField(MailIcon)} /></Grid>
                        <Grid item xs={12} sm={6}><Label optional>Date of birth</Label><TextField fullWidth size="small" type="date" value={form.dateOfBirth || ''} onChange={(e) => set({ dateOfBirth: e.target.value })} InputProps={iconField(CalendarIcon)} /></Grid>
                        <Grid item xs={12} sm={6}>
                          <Label optional>Gender</Label>
                          <TextField select fullWidth size="small" value={form.gender || ''} onChange={(e) => set({ gender: e.target.value })} InputProps={iconField(WcIcon)} SelectProps={{ displayEmpty: true }}>
                            <MenuItem value="">Select gender</MenuItem>
                            {GENDERS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
                          </TextField>
                        </Grid>
                      </>
                    )}
                    <Grid item xs={12} sm={6}>
                      <Label>Nationality</Label>
                      <TextField select fullWidth size="small" value={form.nationality || 'Tanzanian'} onChange={(e) => set({ nationality: e.target.value })} InputProps={iconField(FlagIcon)}>
                        {NATIONALITIES.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
                      </TextField>
                    </Grid>
                    <Grid item xs={12} sm={6}><Label optional>Licence class</Label><TextField fullWidth size="small" placeholder="e.g. C, CE" value={form.licenceClass || ''} onChange={(e) => set({ licenceClass: e.target.value })} InputProps={iconField(CardIcon)} /></Grid>
                  </Grid>
                </Stack>
              </Grid>
              <Grid item xs={12} md={3.6} sx={{ borderLeft: { md: '1px solid' }, borderColor: { md: 'divider' } }}>
                <PhotoSlot form={form} set={set} />
              </Grid>
            </Grid>
          )}

          {step === 1 && (
            <Stack spacing={2}>
              <Box>
                <Label>Work</Label>
                <ToggleButtonGroup exclusive size="small" value={WORK.some(([v]) => v === form.category) ? form.category : 'LOCAL'} onChange={(_e, v) => v && set({ category: v })} sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 800, px: 2.5, borderRadius: '10px' } }}>
                  {WORK.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
                </ToggleButtonGroup>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{isTransit ? 'Transit drivers cross borders: a valid passport is required.' : 'Local work: the passport is optional.'}</Typography>
              </Box>
              <Grid container spacing={2}>
                <Grid item xs={12} md={6}>
                  <DocCard title="Driving licence" icon={CardIcon} colour="#2563eb" hint="Required for every driver">
                    <Box><Label required>Licence number</Label><TextField fullWidth size="small" value={form.licenceNumber} onChange={(e) => set({ licenceNumber: e.target.value })} error={!!dup.licence || (tried && !String(form.licenceNumber || '').trim())} helperText={dup.licence || ' '} /></Box>
                    <Box><Label optional>Expiry date</Label><TextField fullWidth size="small" type="date" value={form.licenceExpiry || ''} onChange={(e) => set({ licenceExpiry: e.target.value })} /></Box>
                    <FileSlot label="licence" value={form.licenceFile} onChange={(v) => set({ licenceFile: v })} />
                  </DocCard>
                </Grid>
                <Grid item xs={12} md={6}>
                  <DocCard title="Passport" icon={BadgeIcon} colour="#7c3aed" hint={isTransit ? 'Required for transit' : 'Optional for local work'}>
                    <Box><Label required={isTransit} optional={!isTransit}>Passport number</Label><TextField fullWidth size="small" value={form.passportNumber || ''} onChange={(e) => set({ passportNumber: e.target.value })} error={!!dup.passport || (!!passportProblem && !String(form.passportNumber || '').trim())} helperText={dup.passport || ' '} /></Box>
                    <Box><Label required={isTransit} optional={!isTransit}>Expiry date</Label><TextField fullWidth size="small" type="date" value={form.passportExpiry || ''} onChange={(e) => set({ passportExpiry: e.target.value })} error={!!passportProblem && !!String(form.passportNumber || '').trim()} helperText={passportProblem && String(form.passportNumber || '').trim() ? passportProblem : ' '} /></Box>
                    <FileSlot label="passport" value={form.passportFile} onChange={(v) => set({ passportFile: v })} />
                  </DocCard>
                </Grid>
              </Grid>
            </Stack>
          )}

          {step === 2 && (
            <Grid container spacing={2}>
              <NewDriverTruck form={form} setForm={setForm} vehicles={vehicles} trailers={trailers} coordinators={coordinators} isTc={isTc} me={me}
                myCoordinatorId={myCoordinatorId} canChangeTc={canChangeTc} canCreateTruck={canCreateTruck} onTruckCreated={onTruckCreated} />
            </Grid>
          )}

          {step === 3 && (
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2, borderRadius: '16px', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
                <Avatar src={form.profilePhotoUrl || undefined} sx={{ width: 64, height: 64, fontWeight: 900 }}>{String(name || '?').slice(0, 1)}</Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 18, fontWeight: 900 }} noWrap>{name || 'New driver'}</Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    <Chip size="small" label={nextCode || 'Driver ID on save'} sx={{ fontWeight: 800 }} />
                    <Chip size="small" color="primary" variant="outlined" label={WORK.find(([v]) => v === form.category)?.[1] || 'Local'} sx={{ fontWeight: 800 }} />
                    <Chip size="small" color={form.hasTruck ? 'success' : 'default'} label={form.hasTruck ? (truck ? `On ${truck.registrationNumber}` : 'Truck not picked') : 'Reserve pool'} sx={{ fontWeight: 800 }} />
                  </Stack>
                </Box>
              </Stack>
              <ReviewBlock title="Driver details" onEdit={() => go(0)} rows={[
                ['Name', name], ['Employee no.', employee ? employee.employeeNo : undefined],
                ['Phone', employee ? undefined : normalisePhone(form.externalPhone)], ['Email', employee ? undefined : form.email],
                ['Date of birth', employee ? undefined : fmt(form.dateOfBirth)], ['Gender', employee ? undefined : GENDERS.find(([v]) => v === form.gender)?.[1]],
                ['Nationality', form.nationality || 'Tanzanian'], ['Licence class', form.licenceClass],
              ]} />
              <ReviewBlock title="Documents" onEdit={() => go(1)} rows={[
                ['Licence number', form.licenceNumber], ['Licence expiry', fmt(form.licenceExpiry)], ['Licence scan', form.licenceFile ? form.licenceFile.name : 'Not added'],
                ['Passport number', form.passportNumber], ['Passport expiry', fmt(form.passportExpiry)], ['Passport scan', form.passportFile ? form.passportFile.name : 'Not added'],
              ]} />
              <ReviewBlock title="Assignment" onEdit={() => go(2)} rows={form.hasTruck ? [
                ['Truck', truck?.registrationNumber], ['Trailer', (trailers.find((t) => t.id === form.trailerId) || truck?.hookedTrailer)?.registrationNumber || 'None'],
                ['Transport coordinator', tc ? tcName(tc) : 'None yet'], ['Current driver coming off', truck?.assignedDriver ? `${truck.assignedDriver.name}: ${form.assignmentReason || ''}` : undefined],
                ['TC change reason', form.tcReason || undefined],
              ] : [['Where', 'Reserve pool: no truck and no TC yet. Any Transport Coordinator can pick them.']]} />
            </Stack>
          )}
        </Box>

        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: { xs: 2, md: 3.5 }, py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: tried && problem ? 'error.main' : 'text.secondary' }}>
            {tried && problem ? problem : `Step ${step + 1} of ${STEPS.length}`}
          </Typography>
          {step === 0
            ? <Button onClick={onClose} variant="outlined" sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 3, borderColor: 'divider', color: 'text.primary' }}>Cancel</Button>
            : <Button onClick={() => go(step - 1)} startIcon={<ArrowBackIcon />} variant="outlined" sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 2.5, borderColor: 'divider', color: 'text.primary' }}>Back</Button>}
          {step < 3
            ? <Button variant="contained" disableElevation endIcon={<ArrowForwardIcon />} onClick={next} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 3.5, py: 1, background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>Next</Button>
            : <Button variant="contained" disableElevation disabled={saving || !!problem} onClick={onSave} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <CheckIcon />} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 3.5, py: 1, background: (t) => (saving || problem ? undefined : `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`) }}>
                {saving ? 'Saving…' : form.hasTruck && truck ? `Save and put on ${truck.registrationNumber}` : 'Save driver'}
              </Button>}
        </Stack>
      </Stack>
    </Dialog>
  );
}
