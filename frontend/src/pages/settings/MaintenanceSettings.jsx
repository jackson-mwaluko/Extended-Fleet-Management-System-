import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, FormControlLabel, Grid, Stack, Switch, TextField, Typography } from '@mui/material';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';
import dayjs from 'dayjs';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useMaintenance, formatMaintenanceWindow } from '../../context/MaintenanceContext.jsx';
import { SettingsSection, settingsPanelGrey } from './_ui.jsx';

const toLocalInput = (iso) => (iso ? dayjs(iso).format('YYYY-MM-DDTHH:mm') : '');
const toIso = (local) => (local ? new Date(local).toISOString() : null);

/**
 * Super Admin: switch maintenance mode on now, or schedule a window that
 * switches on and off by itself. Everyone sees a banner before a scheduled
 * window, and the maintenance screen while it runs.
 */
export default function MaintenanceSettings() {
  const { toast } = useToast();
  const { status, refresh } = useMaintenance();
  const [form, setForm] = useState({ enabled: false, message: '', startsAt: '', endsAt: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!status) return;
    setForm({
      enabled: !!status.manual,
      message: status.customMessage || '',
      startsAt: toLocalInput(status.startsAt),
      endsAt: toLocalInput(status.endsAt),
    });
  }, [status]);

  const save = async (next = form) => {
    setSaving(true);
    try {
      await api.patch('/settings/maintenance', {
        enabled: next.enabled,
        message: next.message,
        startsAt: toIso(next.startsAt),
        endsAt: toIso(next.endsAt),
      });
      await refresh();
      toast.success(next.enabled ? 'Maintenance mode is on. Other users now see the maintenance screen.' : 'Maintenance settings saved.');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save maintenance settings.');
    } finally { setSaving(false); }
  };

  const clearAll = () => {
    const next = { enabled: false, message: '', startsAt: '', endsAt: '' };
    setForm(next);
    save(next);
  };

  const state = status?.active
    ? { label: 'Active now', color: 'error' }
    : status?.upcoming ? { label: 'Scheduled', color: 'warning' } : { label: 'Off', color: 'default' };

  return (
    <SettingsSection
      title="System maintenance"
      subtitle="Take FleetOps offline for everyone except Super Admin, now or on a schedule."
      icon={ConstructionIcon}
      accent="warning"
      action={<Chip size="small" color={state.color} label={state.label} />}
    >
      {status?.upcoming && (
        <Alert severity="warning" sx={{ mb: 2, borderRadius: 2.5 }}>
          Scheduled for <b>{formatMaintenanceWindow(status.startsAt, status.endsAt)}</b>. Users see a banner announcing it until it starts.
        </Alert>
      )}
      {status?.active && (
        <Alert severity="error" sx={{ mb: 2, borderRadius: 2.5 }}>
          Maintenance is running. Everyone except Super Admin sees the maintenance screen and cannot use the web or mobile app.
        </Alert>
      )}

      <Box sx={{ p: 1.75, mb: 2, borderRadius: 2.5, border: '1px solid', borderColor: form.enabled ? 'error.light' : 'divider', bgcolor: (t) => (form.enabled ? 'background.paper' : settingsPanelGrey(t)) }}>
        <FormControlLabel
          sx={{ m: 0, alignItems: 'flex-start' }}
          control={<Switch color="error" checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} />}
          label={(
            <Box>
              <Typography fontWeight={800} lineHeight={1.2}>Maintenance mode on now</Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.35 }}>
                Stays on until you switch it off. Leave it off to use a schedule instead.
              </Typography>
            </Box>
          )}
        />
      </Box>

      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}>
          <TextField
            fullWidth size="small" type="datetime-local" label={form.enabled ? 'Started (optional)' : 'Scheduled start'}
            value={form.startsAt} onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))}
            InputLabelProps={{ shrink: true }}
          />
        </Grid>
        <Grid item xs={12} sm={6}>
          <TextField
            fullWidth size="small" type="datetime-local" label={form.enabled ? 'Expected back by (optional)' : 'Scheduled end'}
            value={form.endsAt} onChange={(e) => setForm((f) => ({ ...f, endsAt: e.target.value }))}
            InputLabelProps={{ shrink: true }}
          />
        </Grid>
        <Grid item xs={12}>
          <TextField
            fullWidth size="small" multiline minRows={2} label="Message to users (optional)"
            placeholder="e.g. We are upgrading the server. Trips recorded offline on mobile will sync afterwards."
            value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
            inputProps={{ maxLength: 500 }}
          />
        </Grid>
      </Grid>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mt: 2.25 }}>
        <Button variant="contained" color={form.enabled ? 'error' : 'primary'} onClick={() => save()} disabled={saving}>
          {saving ? 'Saving…' : form.enabled ? 'Turn on maintenance' : 'Save schedule'}
        </Button>
        {(status?.active || status?.upcoming || status?.manual) && (
          <Button variant="outlined" onClick={clearAll} disabled={saving}>End / cancel maintenance</Button>
        )}
      </Stack>
    </SettingsSection>
  );
}
