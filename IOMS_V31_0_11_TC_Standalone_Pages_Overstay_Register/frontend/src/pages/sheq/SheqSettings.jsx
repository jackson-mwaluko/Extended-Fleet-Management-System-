import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Divider, FormControlLabel, Grid, Stack, Switch, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SettingsSuggestIcon from '@mui/icons-material/SettingsSuggestOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { SheqShell, sheqActionBtnSx } from './_ui.jsx';

const DEFAULTS = { autoRoadPatrol: true, autoEmergencyReports: true, autoHighRiskTrip: true, safetyScoreThreshold: 60, violationCountThreshold: 5, noGoZoneAlwaysEscalate: true, notifyManagementCritical: true, isActive: true };

const switchRow = {
  m: 0, py: 0.85, px: 1, borderRadius: 1, justifyContent: 'space-between', width: '100%',
  border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.015),
  '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
  '& .MuiFormControlLabel-label': { fontWeight: 600, fontSize: 13 },
};

export default function SheqSettings() {
  const { toast } = useToast();
  const [form, setForm] = useState(DEFAULTS);
  const [source, setSource] = useState('DEFAULT');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { const r = await api.get('/sheq/settings/fleet-escalation'); setForm({ ...DEFAULTS, ...(r.data.data || {}) }); setSource(r.data.data?.source || 'DEFAULT'); }
    catch { setForm(DEFAULTS); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    try { const r = await api.put('/sheq/settings/fleet-escalation', form, { _silent: true }); setForm({ ...form, ...(r.data.data || {}) }); toast.success('SHEQ Fleet escalation rules saved'); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save settings'); }
    finally { setSaving(false); }
  };

  return (
    <SheqShell
      icon={SettingsSuggestIcon}
      title="SHEQ Settings"
      action={<Chip size="small" label={`Source · ${source}`} sx={{ fontWeight: 700, borderRadius: '4px' }} />}
    >
      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
          <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.06em" sx={{ display: 'block', mb: 1, textTransform: 'uppercase' }}>
            Fleet → SHEQ automatic escalation
          </Typography>

          <Grid container spacing={1.25}>
            <Grid item xs={12} md={6}>
              <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={!!form.autoRoadPatrol} onChange={(e) => setForm({ ...form, autoRoadPatrol: e.target.checked })} />} label="Auto-escalate critical Road Patrol findings" />
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={!!form.autoEmergencyReports} onChange={(e) => setForm({ ...form, autoEmergencyReports: e.target.checked })} />} label="Auto-escalate Fleet / QR emergency reports" />
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={!!form.autoHighRiskTrip} onChange={(e) => setForm({ ...form, autoHighRiskTrip: e.target.checked })} />} label="Auto-escalate high-risk trip closeouts" />
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={!!form.noGoZoneAlwaysEscalate} onChange={(e) => setForm({ ...form, noGoZoneAlwaysEscalate: e.target.checked })} />} label="Always escalate no-go-zone violations" />
            </Grid>
          </Grid>

          <Divider sx={{ my: 1.5 }} />

          <Grid container spacing={1.25}>
            <Grid item xs={12} md={6}>
              <TextField fullWidth size="small" type="number" label="Safety score threshold" value={form.safetyScoreThreshold ?? 60} inputProps={{ min: 0, max: 100 }} onChange={(e) => setForm({ ...form, safetyScoreThreshold: Number(e.target.value) })} helperText="Case created when trip score falls below this value." />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField fullWidth size="small" type="number" label="Violation count threshold" value={form.violationCountThreshold ?? 5} inputProps={{ min: 1 }} onChange={(e) => setForm({ ...form, violationCountThreshold: Number(e.target.value) })} helperText="Case created when active trip violations reach this count." />
            </Grid>
          </Grid>

          <Divider sx={{ my: 1.5 }} />

          <Stack spacing={0.75}>
            <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={!!form.notifyManagementCritical} onChange={(e) => setForm({ ...form, notifyManagementCritical: e.target.checked })} />} label="Notify SHEQ/management for critical cases" />
            <FormControlLabel sx={switchRow} labelPlacement="start" control={<Switch size="small" checked={form.isActive !== false} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />} label="Rules active" />
          </Stack>

          <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1.5 }}>
            <Button variant="contained" disableElevation disabled={saving} onClick={save} sx={sheqActionBtnSx}>{saving ? 'Saving…' : 'Save Rules'}</Button>
          </Stack>
        </CardContent>
      </Card>
    </SheqShell>
  );
}
