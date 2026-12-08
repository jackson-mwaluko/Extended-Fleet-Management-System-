import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import dayjs from 'dayjs';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useMaintenance, formatMaintenanceWindow } from '../../context/MaintenanceContext.jsx';
import { SettingsSection, settingsPanelGrey } from './_ui.jsx';

const toLocalInput = (iso) => (iso ? dayjs(iso).format('YYYY-MM-DDTHH:mm') : '');
const toIso = (local) => (local ? new Date(local).toISOString() : null);
const ALL = '__all__';
const EMPTY = { module: '', companyId: ALL, enabled: true, startsAt: '', endsAt: '', message: '' };

/**
 * Super Admin: put one module ("Compliance"), one company, or one module in
 * one company under maintenance, now or on a schedule, while everything else
 * keeps working.
 */
export default function ScopedMaintenanceSettings() {
  const { toast } = useToast();
  const { refresh } = useMaintenance();
  const [data, setData] = useState({ entries: [], companies: [], modules: [] });
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await api.get('/settings/maintenance/scoped');
      setData(res.data.data);
    } catch { /* section stays empty; the toast handler reports the error */ }
  };
  useEffect(() => { load(); }, []);

  const companyName = (id) => (id ? data.companies.find((c) => c.id === id)?.name || 'A removed company' : 'All companies');
  const moduleName = (key) => (key ? data.modules.find((m) => m.key === key)?.label || key : 'Every module');

  const store = async (entries, done) => {
    setSaving(true);
    try {
      const res = await api.put('/settings/maintenance/scoped', {
        entries: entries.map(({ active, upcoming, ...entry }) => entry),
      });
      setData(res.data.data);
      await refresh();
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the maintenance window.');
      return false;
    } finally { setSaving(false); }
  };

  const add = async () => {
    const entry = {
      module: form.module || null,
      companyId: form.companyId === ALL ? null : form.companyId,
      enabled: form.enabled,
      message: form.message,
      startsAt: toIso(form.startsAt),
      endsAt: toIso(form.endsAt),
    };
    const scope = `${moduleName(entry.module)} · ${companyName(entry.companyId)}`;
    const ok = await store([...data.entries, entry], form.enabled ? `Maintenance is on for ${scope}.` : `Maintenance scheduled for ${scope}.`);
    if (ok) setForm(EMPTY);
  };

  const end = (id) => store(data.entries.filter((entry) => entry.id !== id), 'Maintenance ended. That part of FleetOps is open again.');

  const noScope = !form.module && form.companyId === ALL;
  const needsStart = !form.enabled && !form.startsAt;

  return (
    <SettingsSection
      title="Module or company maintenance"
      subtitle="Close one module, or one company, while everyone else keeps working. Super Admin can still open everything."
      icon={ViewModuleIcon}
      accent="warning"
      action={<Chip size="small" color={data.entries.some((e) => e.active) ? 'error' : 'default'} label={`${data.entries.filter((e) => e.active).length} on now`} />}
    >
      {data.entries.length > 0 ? (
        <Stack spacing={1} sx={{ mb: 2.5 }}>
          {data.entries.map((entry, i) => (
            <Box
              key={entry.id || i}
              sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: entry.active ? 'error.light' : 'divider', display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Box sx={{ flex: 1, minWidth: 220 }}>
                <Typography fontWeight={800}>{moduleName(entry.module)} · {companyName(entry.companyId)}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  {entry.active
                    ? `On now${entry.endsAt ? ` · expected back by ${dayjs(entry.endsAt).format('ddd D MMM, HH:mm')}` : ' · until you end it'}`
                    : `Scheduled ${formatMaintenanceWindow(entry.startsAt, entry.endsAt)}`}
                  {entry.message ? ` · "${entry.message}"` : ''}
                </Typography>
              </Box>
              <Chip size="small" color={entry.active ? 'error' : 'warning'} label={entry.active ? 'Active' : 'Scheduled'} />
              <Button size="small" variant="outlined" onClick={() => end(entry.id)} disabled={saving}>
                {entry.active ? 'End now' : 'Cancel'}
              </Button>
            </Box>
          ))}
        </Stack>
      ) : (
        <Alert severity="info" sx={{ mb: 2.5 }}>No module or company is under maintenance.</Alert>
      )}

      <Box sx={{ p: 1.75, borderRadius: 2.5, bgcolor: (t) => settingsPanelGrey(t) }}>
        <Typography fontWeight={800} sx={{ mb: 1.5 }}>Add maintenance</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField
              select fullWidth size="small" label="Module"
              value={form.module} onChange={(e) => setForm((f) => ({ ...f, module: e.target.value }))}
              helperText={form.module ? 'Only this module closes.' : 'Every module closes for the company picked.'}
            >
              <MenuItem value="">Every module (whole company)</MenuItem>
              {data.modules.map((m) => <MenuItem key={m.key} value={m.key}>{m.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              select fullWidth size="small" label="Company"
              value={form.companyId} onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value }))}
              helperText={form.companyId === ALL ? 'Every company.' : 'Other companies keep working.'}
            >
              <MenuItem value={ALL}>All companies</MenuItem>
              {data.companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}>
            <FormControlLabel
              control={<Switch color="error" checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} />}
              label={form.enabled ? 'On now — stays on until you end it (or the end time)' : 'Scheduled — starts and ends by itself'}
            />
          </Grid>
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
              placeholder="e.g. Compliance is being upgraded. Fleet, Workshop and SHEQ are working as normal."
              value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
              inputProps={{ maxLength: 500 }}
            />
          </Grid>
        </Grid>
        {noScope && (
          <Alert severity="warning" sx={{ mt: 2 }}>Pick a module or a company. To close everything for everyone, use System maintenance above.</Alert>
        )}
        <Button
          sx={{ mt: 2 }} variant="contained" color={form.enabled ? 'error' : 'primary'}
          onClick={add} disabled={saving || noScope || needsStart}
        >
          {saving ? 'Saving…' : form.enabled ? 'Turn on maintenance' : 'Schedule maintenance'}
        </Button>
      </Box>
    </SettingsSection>
  );
}
