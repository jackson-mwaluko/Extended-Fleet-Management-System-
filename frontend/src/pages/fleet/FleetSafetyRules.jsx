/*
 * Operations & Safety → Safety Rules: the limits a driver is held to and how
 * much each kind of violation counts against the driver's score. One set for
 * every company (global default), which a company can override.
 */
import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Box, Button, IconButton, InputAdornment, LinearProgress, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import NightsStayIcon from '@mui/icons-material/NightsStayOutlined';
import ScoreboardIcon from '@mui/icons-material/ScoreboardOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';

const WEIGHTS = [
  ['OVERSPEEDING', 'Overspeeding'],
  ['HARSH_BRAKING', 'Harsh braking'],
  ['NIGHT_DRIVING', 'Night driving'],
  ['EXCESSIVE_IDLING', 'Excessive idling'],
  ['CONTINUOUS_DRIVING_24H', 'Continuous driving (24 h)'],
  ['CONTINUOUS_DRIVING_10H', 'Continuous driving (10 h)'],
  ['NO_GO_ZONE', 'No-go zone'],
  ['UNAUTHORIZED_PARKING', 'Unauthorized parking'],
  ['OTHER', 'Other'],
];

/** The limits, grouped the way a manager thinks of them. */
const GROUPS = [
  { title: 'Speed', icon: SpeedIcon, color: '#dc2626', rows: [['maxSpeedKph', 'Max speed', 'km/h', 'Anything faster is overspeeding.']] },
  { title: 'Driving hours', icon: ScheduleIcon, color: '#4f46e5', rows: [
    ['maxContinuousHours', 'Max continuous hours', 'h', 'Driving without a rest break.'],
    ['maxDailyHours', 'Max daily hours', 'h', 'All driving in one day.'],
  ] },
  { title: 'Night driving', icon: NightsStayIcon, color: '#7c3aed', rows: [
    ['nightStartHour', 'Night starts', 'hr', 'Hour of the day, 0–23.'],
    ['nightEndHour', 'Night ends', 'hr', 'Hour of the day, 0–23.'],
    ['allowedNightMinutes', 'Allowed night minutes', 'min', 'Night driving tolerated before it counts.'],
  ] },
  { title: 'Idling and score', icon: ScoreboardIcon, color: '#0891b2', rows: [
    ['maxIdleMinutes', 'Max idle', 'min', 'Engine on, truck still.'],
    ['scoreBase', 'Score base', 'pts', 'A driver starts here; violations take points off.'],
  ] },
];
const FIELDS = GROUPS.flatMap((g) => g.rows.map(([key]) => key));
const hour = (h) => `${String(Number(h) || 0).padStart(2, '0')}:00`;

/** What to save: the numbers and the weights, nothing else. */
export function rulesPayload(form, scope) {
  return {
    companyId: scope === 'GLOBAL' ? null : scope,
    ...Object.fromEntries(FIELDS.map((k) => [k, Number(form[k])])),
    weights: form.weights,
  };
}

function NumberField({ value, onChange, unit, label, width = 128 }) {
  return (
    <TextField
      size="small" type="number" value={value ?? ''} onChange={onChange}
      sx={{ width, flexShrink: 0 }}
      inputProps={{ 'aria-label': label, style: { textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' } }}
      InputProps={{ sx: { borderRadius: '10px' }, endAdornment: unit ? <InputAdornment position="end"><Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'text.secondary' }}>{unit}</Typography></InputAdornment> : undefined }}
    />
  );
}

function SectionHead({ icon: Icon, color, title, aside }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
      <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon sx={{ fontSize: 18 }} /></Box>
      <Typography sx={{ fontWeight: 850, fontSize: 14 }}>{title}</Typography>
      <Box sx={{ flex: 1 }} />
      {aside}
    </Stack>
  );
}

export default function FleetSafetyRules() {
  const { toast } = useToast();
  const { hasRole } = useAuth();
  const isSuper = hasRole('SUPER_ADMIN');
  const [companies, setCompanies] = useState([]);
  const [scope, setScope] = useState('GLOBAL'); // GLOBAL or a companyId
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [effective, setEffective] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => { api.get('/companies', { params: { view: 'switcher' }, _silent: true }).then((r) => setCompanies(r.data.data || [])).catch(() => {}); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = scope !== 'GLOBAL' ? { companyId: scope } : {};
      const r = await api.get('/fleet/safety-rules', { params, _silent: true });
      const { rules, effective: eff, defaults } = r.data.data;
      const existing = rules.find((x) => (scope === 'GLOBAL' ? x.companyId == null : x.companyId === scope));
      const next = { ...defaults, ...(existing || {}), weights: { ...defaults.weights, ...(existing?.weights || {}) } };
      setForm(next); setSaved(next);
      setEffective(eff);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load rules'); }
    finally { setLoading(false); }
  }, [scope, toast]);
  useEffect(() => { load(); }, [load]);

  const dirty = useMemo(() => !!form && !!saved && JSON.stringify(rulesPayload(form, scope)) !== JSON.stringify(rulesPayload(saved, scope)), [form, saved, scope]);
  const maxWeight = useMemo(() => Math.max(1, ...WEIGHTS.map(([t]) => Number(form?.weights?.[t]) || 0)), [form]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setWeight = (t, v) => setForm((f) => ({ ...f, weights: { ...f.weights, [t]: Number(v) } }));

  const save = async () => {
    setSaving(true);
    try {
      await api.put('/fleet/safety-rules', rulesPayload(form, scope), { _silent: true });
      toast.success('Safety rules saved'); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const globalLocked = scope === 'GLOBAL' && !isSuper;
  const canSave = !saving && !globalLocked && dirty;
  const scopeName = scope === 'GLOBAL' ? 'Global default' : companies.find((c) => c.id === scope)?.name || 'Company';

  return (
    <Box sx={pageSx}>
      <Deck label="Safety rules">
        <PageTitle icon={TuneIcon} title="Safety Rules" lede="The limits drivers are held to, and how much each violation counts against their score.">
          <TextField
            select size="small" label="Scope" value={scope} onChange={(e) => setScope(e.target.value)} disabled={!isSuper && scope === 'GLOBAL' && !companies.length}
            sx={{ width: { xs: '100%', sm: 240 } }} InputProps={{ sx: { borderRadius: '12px' } }}
          >
            <MenuItem value="GLOBAL">Global default</MenuItem>
            {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          {effective?.source && <Tooltip title="Where the rules in force for this scope come from"><span><SoftPill label={`In force: ${String(effective.source).toLowerCase()}`} color="#0891b2" /></span></Tooltip>}
          <Tooltip title="Reload"><span><IconButton aria-label="Reload rules" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
          <Button variant="contained" disableElevation startIcon={<SaveIcon />} onClick={save} disabled={!canSave} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>
            {saving ? 'Saving…' : scope === 'GLOBAL' ? 'Save global' : 'Save company'}
          </Button>
        </PageTitle>

        {(globalLocked || dirty) && (
          <Glass sx={{ px: 2, py: 1.25, mb: 1.75, borderColor: alpha(globalLocked ? '#64748b' : '#f59e0b', 0.4) }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <ShieldIcon sx={{ fontSize: 18, color: globalLocked ? '#64748b' : '#f59e0b' }} />
              <Typography sx={{ fontSize: 13, fontWeight: 650 }}>
                {globalLocked
                  ? 'Only a Super Admin can change the global default. Pick a company under Scope to set its own rules.'
                  : `You have unsaved changes to ${scopeName}.`}
              </Typography>
              {dirty && !globalLocked && <Button size="small" onClick={() => setForm(saved)} sx={{ ml: 'auto', textTransform: 'none', fontWeight: 750 }}>Discard</Button>}
            </Stack>
          </Glass>
        )}

        {!form ? (
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}><Skeleton variant="rounded" height={420} sx={{ borderRadius: '22px' }} /><Skeleton variant="rounded" height={420} sx={{ borderRadius: '22px' }} /></Box>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) minmax(0, 1fr)' }, alignItems: 'start' }}>
            {/* ── Limits ── */}
            <Glass sx={{ p: 2 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Limits</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.5 }}>Crossing one of these records a violation.</Typography>
              <Stack spacing={1.25}>
                {GROUPS.map((g) => (
                  <Box key={g.title} sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), bgcolor: alpha(g.color, 0.03) }}>
                    <SectionHead icon={g.icon} color={g.color} title={g.title}
                      aside={g.title === 'Night driving' ? <Typography sx={{ fontSize: 12, fontWeight: 750, color: g.color }}>{hour(form.nightStartHour)} → {hour(form.nightEndHour)}</Typography> : null} />
                    {g.rows.map(([key, label, unit, hint]) => (
                      <Stack key={key} direction="row" alignItems="center" spacing={1.5} sx={{ py: 0.6 }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{label}</Typography>
                          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{hint}</Typography>
                        </Box>
                        <NumberField label={label} unit={unit} value={form[key]} onChange={(e) => set(key, e.target.value)} />
                      </Stack>
                    ))}
                  </Box>
                ))}
              </Stack>
            </Glass>

            {/* ── Weights ── */}
            <Glass sx={{ p: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <GavelIcon sx={{ color: '#f59e0b' }} />
                <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Violation weights</Typography>
              </Stack>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.5 }}>Points taken off the driver's score for each violation. The bar compares them.</Typography>
              <Stack spacing={0.5}>
                {WEIGHTS.map(([type, label]) => {
                  const w = Number(form.weights?.[type]) || 0;
                  const colour = w >= maxWeight * 0.75 ? '#dc2626' : w >= maxWeight * 0.4 ? '#f59e0b' : '#16a34a';
                  return (
                    <Stack key={type} direction="row" alignItems="center" spacing={1.5} sx={{ py: 0.75, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), '&:last-of-type': { borderBottom: 0 } }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{label}</Typography>
                        <LinearProgress variant="determinate" value={(w / maxWeight) * 100} sx={{ mt: 0.6, height: 6, borderRadius: 99, bgcolor: alpha(colour, 0.12), '& .MuiLinearProgress-bar': { bgcolor: colour, borderRadius: 99 } }} />
                      </Box>
                      <NumberField label={`${label} weight`} unit="pts" value={form.weights?.[type] ?? 0} onChange={(e) => setWeight(type, e.target.value)} width={112} />
                    </Stack>
                  );
                })}
              </Stack>
            </Glass>
          </Box>
        )}
      </Deck>
    </Box>
  );
}
