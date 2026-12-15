/*
 * Settings → QR codes and mobile app (Super Admin):
 *   • the colours of the truck / trailer QR labels, and of the app-download QR
 *     and card — each with a live preview; empty = the app colour
 *   • where "Get the mobile app" shows: the sidebar card on or off, and for
 *     which roles (none picked = everyone)
 * Saved with PATCH /api/settings/qr-and-app; every page picks it up at once.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, FormControlLabel, Grid, Stack, Switch, TextField, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import QrCodeIcon from '@mui/icons-material/QrCode2Rounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import BrandQr from '../common/BrandQr.jsx';
import { SettingsSection } from '../../pages/settings/_ui.jsx';
import { qrColours, setQrAndApp, useQrAndApp } from '../../utils/qrAndApp.js';

const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PRESETS = ['#6366f1', '#4f46e5', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#0f172a'];
const ROLES = [
  ['DRIVER', 'Driver'], ['TRANSPORT_COORDINATOR', 'Transport Coordinator'], ['TRANSPORT_MANAGER', 'Transport Manager'], ['OPERATIONS_MANAGER', 'Operations Manager'],
  ['COMPLIANCE_OFFICER', 'Compliance Officer'], ['COMPLIANCE_MANAGER', 'Compliance Manager'], ['WORKSHOP_MANAGER', 'Workshop Manager'], ['SHEQ_OFFICER', 'SHEQ Officer'],
  ['SHEQ_MANAGER', 'SHEQ Manager'], ['PROCUREMENT_MANAGER', 'Procurement Manager'], ['PROCUREMENT_OFFICER', 'Procurement Officer'], ['PROCUREMENT_TRAINEE', 'Procurement Trainee'], ['FUEL_MANAGER', 'Fuel Manager'], ['FUEL_OFFICER', 'Fuel Officer'], ['FUEL_ASSISTANT', 'Fuel Assistant'], ['HR_MANAGER', 'HR Manager'], ['FINANCE_MANAGER', 'Finance Manager'], ['GENERAL_MANAGER', 'General Manager'],
  ['GCEO', 'Group CEO'], ['GCFO', 'Group CFO'], ['ICT_ADMIN', 'ICT Administrator'], ['SUPER_ADMIN', 'Super Admin'], ['EMPLOYEE', 'Employee'],
];

function Colour({ label, value, fallback, onChange }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
      <Stack direction="row" spacing={0.5} sx={{ mb: 0.75, flexWrap: 'wrap' }} useFlexGap>
        {PRESETS.map((c) => (
          <Box key={c} role="button" aria-label={`${label} ${c}`} onClick={() => onChange(c)}
            sx={{ width: 20, height: 20, borderRadius: '50%', cursor: 'pointer', bgcolor: c, boxShadow: (value || '').toLowerCase() === c ? (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 4px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,.12)' }} />
        ))}
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center">
        <Box component="input" type="color" value={HEX.test(value || '') ? value : fallback} onChange={(e) => onChange(e.target.value)}
          sx={{ width: 40, height: 36, p: 0, border: '1px solid', borderColor: 'divider', borderRadius: '10px', cursor: 'pointer', bgcolor: 'transparent', flexShrink: 0 }} />
        <TextField size="small" placeholder="App colour" value={value || ''} onChange={(e) => onChange(e.target.value)} inputProps={{ style: { fontFamily: 'monospace' } }} sx={{ flex: 1 }} />
      </Stack>
    </Box>
  );
}

function ColourPair({ title, hint, value, onChange, preview }) {
  const theme = useTheme();
  const c = qrColours(value, theme);
  return (
    <Box sx={{ p: 2, borderRadius: '16px', border: '1px solid', borderColor: 'divider', height: '100%' }}>
      <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{title}</Typography>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.5 }}>{hint}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
        <Stack spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
          <Colour label="Main colour" value={value.primary} fallback={c.a} onChange={(v) => onChange({ ...value, primary: v })} />
          <Colour label="Second colour (the gradient ends here)" value={value.secondary} fallback={c.b} onChange={(v) => onChange({ ...value, secondary: v })} />
          <Button size="small" onClick={() => onChange({ primary: '', secondary: '' })} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 800 }}>Use the app colour</Button>
        </Stack>
        <Box sx={{ p: 1.25, borderRadius: '18px', background: `linear-gradient(140deg, ${alpha(c.a, 0.16)}, ${alpha(c.b, 0.06)})`, alignSelf: 'center' }}>
          <Box sx={{ p: 1, borderRadius: '14px', bgcolor: '#fff' }}><BrandQr value={preview} size={150} label={`${title} preview`} colours={c} /></Box>
        </Box>
      </Stack>
    </Box>
  );
}

export default function QrAndAppSettings() {
  const { toast } = useToast();
  const current = useQrAndApp();
  const [form, setForm] = useState(current);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(current); }, [current]);

  const bad = ['fleetQr', 'appQr'].some((p) => ['primary', 'secondary'].some((k) => form[p]?.[k] && !HEX.test(form[p][k])));
  const roles = form.appDownload?.roles || [];
  const toggleRole = (r) => setForm((f) => ({ ...f, appDownload: { ...f.appDownload, roles: roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r] } }));

  const save = async () => {
    setSaving(true);
    try {
      const clean = (p) => ({ primary: p?.primary || null, secondary: p?.secondary || null });
      const { data } = await api.patch('/settings/qr-and-app', { fleetQr: clean(form.fleetQr), appQr: clean(form.appQr), appDownload: form.appDownload });
      setQrAndApp(data.data);
      toast.success('QR codes and app download saved for everyone');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  return (
    <SettingsSection title="QR codes and mobile app" subtitle="The colours of the QR codes, and where the app download shows." icon={QrCodeIcon} action={<Chip size="small" color="primary" label="Super Admin" />}>
      <Grid container spacing={2}>
        <Grid item xs={12} lg={6}>
          <ColourPair title="Truck and trailer QR labels" hint="The permanent QR printed on trucks and trailers." value={form.fleetQr} onChange={(v) => setForm((f) => ({ ...f, fleetQr: v }))} preview="https://fleetops.example/q/preview" />
        </Grid>
        <Grid item xs={12} lg={6}>
          <ColourPair title="App download QR and card" hint="The QR to download the Android app, and the sidebar card." value={form.appQr} onChange={(v) => setForm((f) => ({ ...f, appQr: v }))} preview="https://fleetops.example/app" />
        </Grid>
        <Grid item xs={12}>
          <Box sx={{ p: 2, borderRadius: '16px', border: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>Where the app download shows</Typography>
            <FormControlLabel
              control={<Switch checked={form.appDownload?.sidebar !== false} onChange={(e) => setForm((f) => ({ ...f, appDownload: { ...f.appDownload, sidebar: e.target.checked } }))} />}
              label={<Box><Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>"Get the mobile app" card at the bottom of the sidebar</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Off: nobody sees the card. The download link itself keeps working.</Typography></Box>}
              sx={{ mt: 1, alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }}
            />
            {form.appDownload?.sidebar !== false && (
              <Box sx={{ mt: 1.5 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.75 }}>Show it to {roles.length ? `${roles.length} role${roles.length === 1 ? '' : 's'}` : 'everyone'}</Typography>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                  {ROLES.map(([r, label]) => {
                    const on = roles.includes(r);
                    return <Chip key={r} label={label} onClick={() => toggleRole(r)} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} sx={{ fontWeight: 750 }} />;
                  })}
                </Stack>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>Pick none to show it to everyone. Pick some to show it only to them (for example Drivers and Transport Coordinators).</Typography>
              </Box>
            )}
          </Box>
        </Grid>
      </Grid>
      {bad && <Alert severity="warning" sx={{ mt: 2, borderRadius: '12px' }}>A colour must look like #6366f1, or be left empty for the app colour.</Alert>}
      <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
        <Button variant="contained" disableElevation onClick={save} disabled={saving || bad} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 850 }}>{saving ? 'Saving…' : 'Save for everyone'}</Button>
        <Button variant="outlined" onClick={() => setForm(current)} disabled={saving} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>Undo changes</Button>
      </Stack>
    </SettingsSection>
  );
}
