/*
 * Conduct a driver test, step by step:
 *   1  Driver & setup — the driver (details collected), the test truck, place, modules
 *   2… one step per module — driving, reversing, parking, manoeuvring — each a
 *      DVSA-style fault sheet: driving (minor) / serious / dangerous per item
 *   last  Review — remarks, then the server scores it and the result shows
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Avatar, Box, Button, ButtonBase, Checkbox, Chip, DialogContent, IconButton, LinearProgress, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import LocalParkingIcon from '@mui/icons-material/LocalParkingRounded';
import SyncAltIcon from '@mui/icons-material/SyncAltRounded';
import PersonIcon from '@mui/icons-material/PersonOutline';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import RemoveIcon from '@mui/icons-material/RemoveRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day } from './DriverTestResult.jsx';

const MODULE_ICON = { DRIVING: RouteIcon, REVERSING: UndoIcon, PARKING: LocalParkingIcon, MANOEUVRING: SyncAltIcon };
const MODULE_TONE = { DRIVING: '#4f46e5', REVERSING: '#0891b2', PARKING: '#0d9488', MANOEUVRING: '#7c3aed' };
const ALL_MODULES = ['DRIVING', 'REVERSING', 'PARKING', 'MANOEUVRING'];

/** Anything still to mark before scoring? A fault sheet with no faults is a clean drive. Exported for the tests. */
export function moduleProblem(m, input) {
  if (!m) return null;
  return null;
}

function StepHeader({ module, children }) {
  const Icon = MODULE_ICON[module?.code] || PersonIcon;
  const tone = MODULE_TONE[module?.code] || '#4f46e5';
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
      <Box sx={{ width: 48, height: 48, borderRadius: '14px', display: 'grid', placeItems: 'center', color: tone, bgcolor: alpha(tone, 0.12), flexShrink: 0 }}><Icon /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 19, fontWeight: 950 }}>{module?.label || 'Driver & setup'}</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{children || module?.short}</Typography>
      </Box>
    </Stack>
  );
}

const FAULT = { minor: ['Driving fault', '#d97706'], serious: ['Serious', '#dc2626'], dangerous: ['Dangerous', '#7f1d1d'] };

function Faults({ module, value, onChange }) {
  const faults = value?.faults || {};
  const bump = (code, kind, d) => {
    const cur = faults[code] || {};
    onChange({ ...value, faults: { ...faults, [code]: { ...cur, [kind]: Math.max(0, (cur[kind] || 0) + d) } } });
  };
  const total = (k) => Object.values(faults).reduce((n, f) => n + (f[k] || 0), 0);
  const minor = total('minor'); const serious = total('serious'); const dangerous = total('dangerous');
  const failing = minor > (module.maxMinor ?? 15) || serious > 0 || dangerous > 0;
  return (
    <Box>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        {Object.entries(FAULT).map(([k, [label, tone]]) => <Chip key={k} label={`${label}: ${total(k)}${k === 'minor' ? ` / ${module.maxMinor ?? 15}` : ''}`} sx={{ fontWeight: 900, color: tone, bgcolor: alpha(tone, 0.1) }} />)}
        <Chip label={failing ? 'Currently: fail' : 'Currently: pass'} sx={{ fontWeight: 900, color: '#fff', bgcolor: failing ? '#dc2626' : '#16a34a' }} />
      </Stack>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>Mark each fault as it happens: up to {module.maxMinor ?? 15} driving faults pass; any serious or dangerous fault fails this part.</Typography>
      <Stack spacing={0.75}>
        {module.items.map((it) => {
          const f = faults[it.code] || {};
          return (
            <Stack key={it.code} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ p: 1, borderRadius: '12px', border: '1px solid', borderColor: f.serious || f.dangerous ? alpha('#dc2626', 0.45) : 'divider' }}>
              <Typography sx={{ fontSize: 14, fontWeight: 750, flex: 1 }}>{it.label}</Typography>
              <Stack direction="row" spacing={1}>
                {Object.entries(FAULT).map(([k, [label, tone]]) => (
                  <Stack key={k} direction="row" alignItems="center" sx={{ borderRadius: '10px', border: '1px solid', borderColor: alpha(tone, 0.35), bgcolor: f[k] ? alpha(tone, 0.08) : 'transparent' }}>
                    <IconButton size="small" aria-label={`Remove ${label} on ${it.label}`} onClick={() => bump(it.code, k, -1)} disabled={!f[k]}><RemoveIcon sx={{ fontSize: 16 }} /></IconButton>
                    <Tooltip title={label}><Typography sx={{ fontSize: 13, fontWeight: 900, color: tone, minWidth: 54, textAlign: 'center' }}>{label.split(' ')[0]} {f[k] || 0}</Typography></Tooltip>
                    <IconButton size="small" aria-label={`Add ${label} on ${it.label}`} onClick={() => bump(it.code, k, 1)} sx={{ color: tone }}><AddIcon sx={{ fontSize: 16 }} /></IconButton>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}

export default function DriverTestWizard({ open, onClose, onSaved }) {
  const { toast } = useToast();
  const [tpl, setTpl] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [driver, setDriver] = useState(null);
  const [setup, setSetup] = useState({ vehicleReg: '', location: '', testDate: new Date().toISOString().slice(0, 10) });
  const [chosen, setChosen] = useState(ALL_MODULES);
  const [inputs, setInputs] = useState({});
  const [remarks, setRemarks] = useState('');
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDriver(null); setInputs({}); setRemarks(''); setStep(0); setChosen(ALL_MODULES);
    setSetup({ vehicleReg: '', location: '', testDate: new Date().toISOString().slice(0, 10) });
    api.get('/sheq/driver-tests/template', { _silent: true }).then(({ data }) => setTpl(data.data)).catch(() => toast.error('Could not load the test'));
    api.get('/sheq/driver-tests/drivers', { _silent: true }).then(({ data }) => setDrivers(data.data || [])).catch(() => setDrivers([]));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const modules = useMemo(() => (tpl?.modules || []).filter((m) => chosen.includes(m.code)), [tpl, chosen]);
  const steps = ['SETUP', ...modules.map((m) => m.code), 'REVIEW'];
  const current = steps[step];
  const module = modules.find((m) => m.code === current);
  const problem = current === 'SETUP' ? (!driver ? 'Pick the driver' : !chosen.length ? 'Pick at least one module' : null) : module ? moduleProblem(module, inputs[module.code]) : null;

  const save = async () => {
    for (const m of modules) { const p = moduleProblem(m, inputs[m.code]); if (p) { toast.error(`${m.label}: ${p}`); return; } }
    setSaving(true);
    try {
      const { data } = await api.post('/sheq/driver-tests', {
        driverId: driver.id, vehicleReg: setup.vehicleReg || driver.truck || undefined, location: setup.location || undefined,
        testDate: setup.testDate ? new Date(`${setup.testDate}T${new Date().toTimeString().slice(0, 5)}`).toISOString() : undefined,
        modules: Object.fromEntries(modules.map((m) => [m.code, inputs[m.code] || {}])), remarks,
      }, { _silent: true });
      toast.success(`${data.data.number}: ${driver.name} — ${data.data.result} (${data.data.overallScore}%). TC, Compliance and the driver are told.`);
      onSaved?.(data.data);
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the test'); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      <Box sx={{ px: 3, pt: 2.25, pb: 1.75, color: '#fff', background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark}, ${t.palette.primary.main})` }}>
        <Stack direction="row" alignItems="center" spacing={1.25}>
          <FactCheckIcon sx={{ fontSize: 30 }} />
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontSize: 20, fontWeight: 950 }}>Driver test</Typography>
            <Typography sx={{ fontSize: 13, opacity: 0.9 }}>{driver ? `${driver.name}${driver.licenceNumber ? ` · licence ${driver.licenceNumber}` : ''}` : 'Driving, reversing, parking and manoeuvring'}</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} disabled={saving} sx={{ color: '#fff' }}><CloseIcon /></IconButton>
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ mt: 1.75, overflowX: 'auto' }}>
          {steps.map((s, k) => {
            const m = modules.find((x) => x.code === s);
            const label = s === 'SETUP' ? 'Driver' : s === 'REVIEW' ? 'Review' : m?.label.split(' ')[0];
            const done = k < step;
            return (
              <ButtonBase key={s} onClick={() => (k <= step || !problem) && setStep(k)}
                sx={{ px: 1.25, py: 0.5, borderRadius: 99, fontSize: 12.5, fontWeight: 850, flexShrink: 0, color: k === step ? 'primary.main' : '#fff', bgcolor: k === step ? '#fff' : done ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.12)' }}>
                {done ? '✓ ' : `${k + 1}. `}{label}
              </ButtonBase>
            );
          })}
        </Stack>
      </Box>
      <DialogContent sx={{ px: 3, py: 2.5, minHeight: 420 }}>
        {!tpl ? <LinearProgress /> : current === 'SETUP' ? (
          <Box>
            <StepHeader module={null}>Pick the driver — their licence, truck and TC are collected — and what to test.</StepHeader>
            <Autocomplete options={drivers} value={driver} onChange={(_e, v) => { setDriver(v); if (v?.truck) setSetup((x) => ({ ...x, vehicleReg: x.vehicleReg || v.truck })); }}
              getOptionLabel={(d) => d?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderOption={(props, d) => (
                <li {...props} key={d.id}>
                  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                    <Avatar src={d.photoUrl || undefined} sx={{ width: 32, height: 32 }}>{d.name[0]}</Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 800 }} noWrap>{d.name}</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[d.driverCode, d.licenceNumber && `licence ${d.licenceNumber}`, d.truck].filter(Boolean).join(' · ')}</Typography>
                    </Box>
                    {d.lastTest && <Chip size="small" label={`Last ${Math.round(d.lastTest.overallScore)}% · ${day(d.lastTest.testDate)}`} sx={{ fontWeight: 800 }} />}
                  </Stack>
                </li>
              )}
              renderInput={(p) => <TextField {...p} label="Driver" placeholder="Type a name, licence or driver ID" />} />
            {driver && (
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1.5, p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
                <Avatar src={driver.photoUrl || undefined} sx={{ width: 56, height: 56 }}>{driver.name[0]}</Avatar>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontWeight: 900 }}>{driver.name}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{[driver.driverCode, driver.licenceNumber && `Licence ${driver.licenceNumber}${driver.licenceClass ? ` (class ${driver.licenceClass})` : ''}`, driver.licenceExpiry && `exp ${day(driver.licenceExpiry)}`].filter(Boolean).join(' · ')}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{[driver.phone, driver.truck && `Truck ${driver.truck}`].filter(Boolean).join(' · ')}</Typography>
                </Box>
                {driver.lastTest && <Chip label={`Last test ${Math.round(driver.lastTest.overallScore)}% · ${driver.lastTest.result}`} sx={{ fontWeight: 800 }} />}
              </Stack>
            )}
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, mt: 2 }}>
              <TextField size="small" type="date" label="Test date" InputLabelProps={{ shrink: true }} value={setup.testDate} onChange={(e) => setSetup({ ...setup, testDate: e.target.value })} />
              <TextField size="small" label="Test truck" value={setup.vehicleReg} onChange={(e) => setSetup({ ...setup, vehicleReg: e.target.value })} placeholder="e.g. T101EPN" />
              <TextField size="small" label="Place" value={setup.location} onChange={(e) => setSetup({ ...setup, location: e.target.value })} placeholder="e.g. Dar es Salaam yard" />
            </Box>
            <Typography sx={{ fontSize: 14, fontWeight: 900, mt: 2.25, mb: 1 }}>Modules</Typography>
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              {(tpl.modules || []).map((m) => {
                const Icon = MODULE_ICON[m.code]; const tone = MODULE_TONE[m.code]; const on = chosen.includes(m.code);
                return (
                  <ButtonBase key={m.code} onClick={() => setChosen((c) => (on ? c.filter((x) => x !== m.code) : [...c, m.code]))} aria-pressed={on}
                    sx={{ justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, p: 1.25, borderRadius: '14px', border: '1.5px solid', borderColor: on ? tone : 'divider', bgcolor: on ? alpha(tone, 0.05) : 'transparent' }}>
                    <Checkbox checked={on} tabIndex={-1} sx={{ p: 0, color: tone, '&.Mui-checked': { color: tone } }} />
                    <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: tone, bgcolor: alpha(tone, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 20 }} /></Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 900 }}>{m.label}</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Pass: max {m.maxMinor} driving faults, no serious or dangerous · weight {m.weight}%</Typography>
                    </Box>
                  </ButtonBase>
                );
              })}
            </Box>
          </Box>
        ) : current === 'REVIEW' ? (
          <Box>
            <StepHeader module={null}>Check everything is marked, add remarks, and save. FleetOps scores it and shows the result.</StepHeader>
            <Stack spacing={1}>
              {modules.map((m) => {
                const p = moduleProblem(m, inputs[m.code]);
                const Icon = MODULE_ICON[m.code];
                return (
                  <Stack key={m.code} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: p ? alpha('#d97706', 0.5) : 'divider' }}>
                    <Icon sx={{ color: MODULE_TONE[m.code] }} />
                    <Typography sx={{ fontWeight: 850, flex: 1 }}>{m.label}</Typography>
                    {p ? <Chip size="small" icon={<WarningIcon />} label={p} color="warning" sx={{ fontWeight: 800 }} /> : <Chip size="small" icon={<CheckIcon />} label="Marked" color="success" sx={{ fontWeight: 800 }} />}
                  </Stack>
                );
              })}
            </Stack>
            <TextField fullWidth multiline minRows={3} label="Examiner's remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} sx={{ mt: 2 }} />
            <Alert severity="info" sx={{ mt: 1.5, borderRadius: '12px' }}>The result goes to {driver?.name}'s TC, to Compliance and to the driver.</Alert>
          </Box>
        ) : module && (
          <Box>
            <StepHeader module={module} />
            {module.kind === 'FAULTS' && <Faults module={module} value={inputs[module.code]} onChange={(v) => setInputs((x) => ({ ...x, [module.code]: v }))} />}
            <TextField fullWidth size="small" label="Notes on this module (optional)" value={inputs[module.code]?.notes || ''} onChange={(e) => setInputs((x) => ({ ...x, [module.code]: { ...(x[module.code] || {}), notes: e.target.value } }))} sx={{ mt: 2 }} />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.75, borderTop: '1px solid', borderColor: 'divider' }}>
        {problem && current !== 'REVIEW' && <Typography sx={{ fontSize: 12.5, color: 'warning.main', fontWeight: 700, mr: 'auto' }}>{problem}</Typography>}
        <Button disabled={step === 0 || saving} onClick={() => setStep((n) => n - 1)} sx={{ textTransform: 'none', fontWeight: 800 }}>Back</Button>
        {current === 'REVIEW'
          ? <Button variant="contained" disableElevation onClick={save} disabled={saving} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 900, px: 3 }}>{saving ? 'Scoring…' : 'Save and score'}</Button>
          : <Button variant="contained" disableElevation onClick={() => setStep((n) => n + 1)} disabled={Boolean(problem) && current === 'SETUP'} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 900, px: 3 }}>Next</Button>}
      </DialogActions>
    </Dialog>
  );
}
