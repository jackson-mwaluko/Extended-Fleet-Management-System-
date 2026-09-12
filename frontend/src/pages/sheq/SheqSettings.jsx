import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Grid, InputAdornment, Stack, Switch, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SettingsSuggestIcon from '@mui/icons-material/SettingsSuggestOutlined';
import RuleIcon from '@mui/icons-material/RuleOutlined';
import LocalPoliceIcon from '@mui/icons-material/LocalPoliceOutlined';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNewOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { SheqShell, sheqChipSx } from './_ui.jsx';

const DEFAULTS = { autoRoadPatrol: true, autoEmergencyReports: true, autoHighRiskTrip: true, safetyScoreThreshold: 60, violationCountThreshold: 5, noGoZoneAlwaysEscalate: true, notifyManagementCritical: true, isActive: true };

// One toggle row: icon + label + short description on the left, switch on the
// right. The whole row tints toward its own colour when active instead of
// every row looking identical regardless of state.
function RuleToggle({ icon: Icon, label, description, color = 'primary', checked, onChange }) {
  const toneColor = (t) => (checked ? t.palette[color].main : t.palette.text.primary);
  return (
    <Stack
      direction="row" alignItems="center" spacing={1.25}
      sx={{
        p: 1.1, borderRadius: 2, border: '1px solid',
        borderColor: (t) => (checked ? alpha(t.palette[color].main, 0.28) : 'divider'),
        bgcolor: (t) => (checked ? alpha(t.palette[color].main, t.palette.mode === 'light' ? 0.06 : 0.12) : alpha(t.palette.text.primary, 0.02)),
        transition: 'background-color .18s ease, border-color .18s ease',
      }}
    >
      <Box sx={{
        width: 34, height: 34, borderRadius: 1.75, display: 'grid', placeItems: 'center', flexShrink: 0,
        color: checked ? `${color}.main` : 'text.disabled',
        bgcolor: (t) => alpha(toneColor(t), checked ? (t.palette.mode === 'light' ? 0.14 : 0.22) : 0.06),
      }}>
        <Icon sx={{ fontSize: 18 }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography fontWeight={750} sx={{ fontSize: 13.5, lineHeight: 1.3 }}>{label}</Typography>
        {description && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35, mt: 0.15 }}>{description}</Typography>}
      </Box>
      <Switch size="small" color={color} checked={!!checked} onChange={onChange} />
    </Stack>
  );
}

function SectionLabel({ children }) {
  return (
    <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.06em" sx={{ display: 'block', mb: 1.1, textTransform: 'uppercase' }}>
      {children}
    </Typography>
  );
}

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

  const active = form.isActive !== false;
  const masterTone = (t) => (active ? t.palette.success.main : t.palette.text.primary);

  return (
    <SheqShell
      icon={SettingsSuggestIcon}
      title="SHEQ Settings"
      action={<Chip size="small" label={`Source · ${source}`} sx={sheqChipSx('default')} />}
    >
      <Stack spacing={1.75}>
        {/* Master switch — everything below only fires while this is on. */}
        <Card sx={{
          overflow: 'hidden', borderRadius: 2, border: '1px solid',
          borderColor: (t) => alpha(masterTone(t), active ? 0.3 : 0.12),
          bgcolor: (t) => alpha(masterTone(t), active ? (t.palette.mode === 'light' ? 0.07 : 0.14) : 0.03),
        }}>
          <CardContent sx={{ p: 1.6, '&:last-child': { pb: 1.6 } }}>
            <Stack direction="row" alignItems="center" spacing={1.4}>
              <Box sx={{
                width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0,
                color: active ? 'success.main' : 'text.disabled',
                bgcolor: (t) => alpha(masterTone(t), active ? (t.palette.mode === 'light' ? 0.15 : 0.24) : 0.07),
              }}>
                <PowerSettingsNewIcon fontSize="small" />
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={850} sx={{ fontSize: 14.5 }}>Fleet → SHEQ automatic escalation rules</Typography>
                <Typography variant="caption" color="text.secondary">
                  {active ? 'Active — Fleet events below can auto-create SHEQ cases.' : 'Off — nothing below will auto-create a SHEQ case until this is switched on.'}
                </Typography>
              </Box>
              <Switch color="success" checked={active} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            </Stack>
          </CardContent>
        </Card>

        <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
          <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
            <SectionLabel>Escalation triggers</SectionLabel>
            <Grid container spacing={1.1}>
              <Grid item xs={12} md={6}>
                <RuleToggle
                  icon={LocalPoliceIcon} color="error" checked={form.autoRoadPatrol}
                  label="Auto-escalate critical Road Patrol findings"
                  description="A critical patrol finding opens a SHEQ case immediately."
                  onChange={(e) => setForm({ ...form, autoRoadPatrol: e.target.checked })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <RuleToggle
                  icon={CrisisAlertIcon} color="error" checked={form.autoEmergencyReports}
                  label="Auto-escalate Fleet / QR emergency reports"
                  description="Emergency reports from the field skip the desk queue."
                  onChange={(e) => setForm({ ...form, autoEmergencyReports: e.target.checked })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <RuleToggle
                  icon={AltRouteIcon} color="warning" checked={form.autoHighRiskTrip}
                  label="Auto-escalate high-risk trip closeouts"
                  description="Trips closed with high-risk indicators are escalated."
                  onChange={(e) => setForm({ ...form, autoHighRiskTrip: e.target.checked })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <RuleToggle
                  icon={BlockIcon} color="error" checked={form.noGoZoneAlwaysEscalate}
                  label="Always escalate no-go-zone violations"
                  description="Ignores the thresholds below — every violation counts."
                  onChange={(e) => setForm({ ...form, noGoZoneAlwaysEscalate: e.target.checked })}
                />
              </Grid>
            </Grid>

            <SectionLabel><Box component="span" sx={{ display: 'block', mt: 2 }}>Thresholds</Box></SectionLabel>
            <Grid container spacing={1.25}>
              <Grid item xs={12} md={6}>
                <TextField
                  fullWidth size="small" type="number" label="Safety score threshold"
                  value={form.safetyScoreThreshold ?? 60} inputProps={{ min: 0, max: 100 }}
                  onChange={(e) => setForm({ ...form, safetyScoreThreshold: Number(e.target.value) })}
                  helperText="Case created when trip score falls below this value."
                  InputProps={{ startAdornment: <InputAdornment position="start"><SpeedIcon fontSize="small" color="action" /></InputAdornment> }}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField
                  fullWidth size="small" type="number" label="Violation count threshold"
                  value={form.violationCountThreshold ?? 5} inputProps={{ min: 1 }}
                  onChange={(e) => setForm({ ...form, violationCountThreshold: Number(e.target.value) })}
                  helperText="Case created when active trip violations reach this count."
                  InputProps={{ startAdornment: <InputAdornment position="start"><WarningAmberIcon fontSize="small" color="action" /></InputAdornment> }}
                />
              </Grid>
            </Grid>

            <SectionLabel><Box component="span" sx={{ display: 'block', mt: 2 }}>Notifications</Box></SectionLabel>
            <RuleToggle
              icon={NotificationsActiveIcon} color="info" checked={form.notifyManagementCritical}
              label="Notify SHEQ/management for critical cases"
              description="Sends an alert the moment a critical case is opened."
              onChange={(e) => setForm({ ...form, notifyManagementCritical: e.target.checked })}
            />

            <Stack direction="row" justifyContent="flex-end" sx={{ mt: 2.25 }}>
              <Button variant="contained" startIcon={<RuleIcon />} disableElevation disabled={saving} onClick={save}>
                {saving ? 'Saving…' : 'Save Rules'}
              </Button>
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </SheqShell>
  );
}
