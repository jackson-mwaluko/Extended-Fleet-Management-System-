import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Stack, TextField, MenuItem, Button, Chip, InputAdornment,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import { api } from '../../api/client.js';

import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';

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

const THRESHOLDS = [
  ['maxSpeedKph', 'Max speed', 'km/h'],
  ['maxContinuousHours', 'Max continuous hours', 'h'],
  ['maxDailyHours', 'Max daily hours', 'h'],
  ['nightStartHour', 'Night start', 'hr'],
  ['nightEndHour', 'Night end', 'hr'],
  ['allowedNightMinutes', 'Allowed night minutes', 'min'],
  ['maxIdleMinutes', 'Max idle', 'min'],
  ['scoreBase', 'Score base', 'pts'],
];

function RuleRow({ label, unit, value, onChange, last }) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={2}
      sx={{
        py: 1.15,
        borderBottom: last ? 0 : '1px solid',
        borderColor: (t) => alpha(t.palette.divider, 0.7),
      }}
    >
      <Typography fontWeight={700} sx={{ flex: 1, minWidth: 0, lineHeight: 1.35 }}>{label}</Typography>
      <TextField
        size="small"
        type="number"
        value={value ?? ''}
        onChange={onChange}
        sx={{ width: 132, flexShrink: 0 }}
        slotProps={{
          htmlInput: { style: { textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' } },
          input: unit ? { endAdornment: <InputAdornment position="end"><Typography variant="caption" fontWeight={800} color="text.secondary">{unit}</Typography></InputAdornment> } : undefined,
        }}
      />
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
  const [effective, setEffective] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.get('/companies', { _silent: true }).then((r) => setCompanies(r.data.data || [])).catch(() => {}); }, []);

  const load = useCallback(async () => {
    try {
      const params = scope !== 'GLOBAL' ? { companyId: scope } : {};
      const r = await api.get('/fleet/safety-rules', { params, _silent: true });
      const { rules, effective: eff, defaults } = r.data.data;
      const existing = rules.find((x) => (scope === 'GLOBAL' ? x.companyId == null : x.companyId === scope));
      setForm({ ...defaults, ...(existing || {}), weights: { ...defaults.weights, ...(existing?.weights || {}) } });
      setEffective(eff);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load rules'); }
  }, [scope, toast]);
  useEffect(() => { load(); }, [load]);

  if (!form) return <Box sx={{ p: 4 }}><Typography color="text.secondary">Loading…</Typography></Box>;

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setWeight = (t, v) => setForm((f) => ({ ...f, weights: { ...f.weights, [t]: Number(v) } }));

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        companyId: scope === 'GLOBAL' ? null : scope,
        maxSpeedKph: Number(form.maxSpeedKph), maxContinuousHours: Number(form.maxContinuousHours), maxDailyHours: Number(form.maxDailyHours),
        nightStartHour: Number(form.nightStartHour), nightEndHour: Number(form.nightEndHour), allowedNightMinutes: Number(form.allowedNightMinutes),
        maxIdleMinutes: Number(form.maxIdleMinutes), scoreBase: Number(form.scoreBase), weights: form.weights,
      };
      await api.put('/fleet/safety-rules', payload, { _silent: true });
      toast.success('Safety rules saved'); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const canSave = !saving && !(scope === 'GLOBAL' && !isSuper);

  return (
    <Box sx={pageSx}>
      <PageHero
        title="Safety Rules"
        icon={TuneIcon}
        action={<Button variant="contained" onClick={save} disabled={!canSave}>{saving ? 'Saving…' : scope === 'GLOBAL' ? 'Save global' : 'Save company'}</Button>}
      />

      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <TextField select size="small" label="Scope" value={scope} onChange={(e) => setScope(e.target.value)} sx={{ minWidth: 280 }} disabled={!isSuper && scope === 'GLOBAL'}>
            <MenuItem value="GLOBAL">Global default</MenuItem>
            {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          {effective && <Chip icon={<ShieldIcon />} label={effective.source} color="info" variant="outlined" />}
          {scope === 'GLOBAL' && !isSuper && (
            <Typography variant="body2" color="text.secondary">Super Admin only for global. Set a company override instead.</Typography>
          )}
        </Stack>
      </Card>

      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent sx={{ px: 2.25, py: 2 }}>
              <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 0.5 }}>Thresholds</Typography>
              {THRESHOLDS.map(([key, label, unit], i) => (
                <RuleRow
                  key={key}
                  label={label}
                  unit={unit}
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  last={i === THRESHOLDS.length - 1}
                />
              ))}
            </CardContent>
          </Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent sx={{ px: 2.25, py: 2 }}>
              <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 0.5 }}>Violation weights</Typography>
              {WEIGHTS.map(([type, label], i) => (
                <RuleRow
                  key={type}
                  label={label}
                  value={form.weights?.[type] ?? 0}
                  onChange={(e) => setWeight(type, e.target.value)}
                  last={i === WEIGHTS.length - 1}
                />
              ))}
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}
