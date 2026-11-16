import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, Stack, Alert, Slider, Grid, Chip, Tooltip, Switch,
  FormControlLabel, MenuItem, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import SyncAltIcon from '@mui/icons-material/SyncAltOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import TextFieldsIcon from '@mui/icons-material/TextFieldsOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import ComputerIcon from '@mui/icons-material/ComputerOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import DeleteForeverIcon from '@mui/icons-material/DeleteForeverOutlined';
import QueryStatsIcon from '@mui/icons-material/QueryStatsOutlined';
import CurrencyExchangeIcon from '@mui/icons-material/CurrencyExchangeOutlined';
import SlideshowIcon from '@mui/icons-material/SlideshowOutlined';
import { CurrencySettingsBody } from '../components/common/CurrencyPreference.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { useColorMode } from '../context/ColorModeContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import FleetSettings from './fleet/FleetSettings.jsx';
import MaintenanceSettings from './settings/MaintenanceSettings.jsx';
import FleetAccess from './fleet/FleetAccess.jsx';
import RolePermissionMatrix from './fleet/RolePermissionMatrix.jsx';
import DataManagement from './settings/DataManagement.jsx';
import { useFleetPermissions } from '../utils/fleetPermissions.js';
import { DEFAULT_ROTATION_SECONDS, loadRotation, publishRotation } from '../utils/dashboardRotation.js';
import { MODULE_KEYS, MODULE_META } from '../utils/moduleAccess.js';
import { Deck } from '../components/dashboard/commandUi.jsx';
import { PageTitle } from '../components/dashboard/FigureTile.jsx';
import SettingsSuggestIcon from '@mui/icons-material/SettingsSuggestOutlined';
import {
  SettingsSection, SettingsTabShell, SettingsIconBadge, settingsPageSx, settingsPanelGrey,
} from './settings/_ui.jsx';

const MODULE_ICONS = {
  fleet: LocalShippingIcon,
  compliance: VerifiedIcon,
  workshop: BuildIcon,
  sheq: HealthAndSafetyIcon,
  ict: ComputerIcon,
  governance: GavelIcon,
  finance: QueryStatsIcon,
  fx: CurrencyExchangeIcon,
};

const PRESETS = [
  { key: 'transport', label: 'Transport suite' },
  { key: 'ict', label: 'ICT only' },
  { key: 'full', label: 'Full enterprise' },
];

export default function Settings() {
  const { toast } = useToast();
  const { prefs, setPrefs, companyBrand, setAppBrand } = useColorMode();
  const { user, hasRole, moduleVisibility, refreshModuleVisibility } = useAuth();
  const { can: canFleet, loading: fleetPermsLoading } = useFleetPermissions();
  const [params, setParams] = useSearchParams();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  // Exact-role check on purpose: hasRole() is rank-based, and SHEQ_MANAGER,
  // HR_MANAGER, FINANCE_MANAGER and GENERAL_MANAGER all share ICT_ADMIN's rank
  // tier. Company branding/management is an ICT-admin concern, not a rank
  // threshold, so this card must not show up for every same-rank role.
  const isIctAdmin = isSuperAdmin || user?.role === 'ICT_ADMIN';
  const fleetAdmin = isSuperAdmin || canFleet('fleet.configuration.manage');
  const tabs = useMemo(() => [
    { key: 'general', label: 'General & Appearance', icon: SettingsOutlinedIcon },
    ...(fleetAdmin ? [
      { key: 'fleet-settings', label: 'Fleet Settings', icon: LocalShippingIcon },
      { key: 'fleet-access', label: 'Fleet Access', icon: AdminPanelSettingsIcon },
      { key: 'role-matrix', label: 'Role Permission Matrix', icon: GavelIcon },
    ] : []),
    ...(isSuperAdmin ? [{ key: 'data-management', label: 'Data Management', icon: DeleteForeverIcon }] : []),
  ], [fleetAdmin, fleetPermsLoading, isSuperAdmin]);
  const requestedTab = params.get('tab') || 'general';
  const activeTab = tabs.some((x) => x.key === requestedTab) ? requestedTab : 'general';
  const changeTab = (_e, value) => {
    const next = new URLSearchParams(params);
    if (value === 'general') next.delete('tab');
    else next.set('tab', value);
    setParams(next, { replace: true });
  };

  const [maxPerUser, setMaxPerUser] = useState('');
  const [appBrandForm, setAppBrandForm] = useState({ primary: '', secondary: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingAppBrand, setSavingAppBrand] = useState(false);
  const [savingModules, setSavingModules] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [moduleCompanyId, setModuleCompanyId] = useState('GLOBAL');
  const [moduleScopeLabel, setModuleScopeLabel] = useState('Group default');
  const [moduleFlags, setModuleFlags] = useState(() => Object.fromEntries(MODULE_KEYS.map((key) => [key, moduleVisibility?.[key] !== false])));
  const [integrations, setIntegrations] = useState(null);
  const [savingIntegration, setSavingIntegration] = useState(false);

  useEffect(() => {
    if (!isSuperAdmin) { setLoading(false); return; }
    Promise.all([
      api.get('/settings', { params: { companyId: 'GLOBAL' } }),
      api.get('/companies', { _silent: true }),
    ]).then(([settingsRes, companiesRes]) => {
      const data = settingsRes.data?.data || {};
      setMaxPerUser(String(data.assignment?.maxPerUser ?? 5));
      setAppBrandForm({ primary: data.appBrand?.primary || '', secondary: data.appBrand?.secondary || '' });
      setModuleFlags(Object.fromEntries(MODULE_KEYS.map((key) => [key, data.modules?.[key] !== false])));
      setIntegrations(data.integrations || null);
      setCompanies(companiesRes.data?.data || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [isSuperAdmin]);

  const loadModuleScope = async (companyId) => {
    setModuleCompanyId(companyId);
    try {
      const { data } = await api.get('/settings', { params: { companyId } });
      const payload = data?.data || {};
      setModuleFlags(Object.fromEntries(MODULE_KEYS.map((key) => [key, payload.modules?.[key] !== false])));
      setModuleScopeLabel(payload.moduleScope?.company?.name || 'Group default');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load module subscription.');
    }
  };

  const applyPreset = (preset) => {
    const allOff = Object.fromEntries(MODULE_KEYS.map((key) => [key, false]));
    const presets = {
      full: Object.fromEntries(MODULE_KEYS.map((key) => [key, true])),
      transport: { ...allOff, fleet: true, compliance: true, workshop: true, sheq: true, ict: true, finance: true, fx: true },
      ict: { ...allOff, ict: true, governance: true },
    };
    setModuleFlags(presets[preset] || moduleFlags);
  };

  const saveModules = async () => {
    setSavingModules(true);
    try {
      await api.patch('/settings/module-visibility', { ...moduleFlags, companyId: moduleCompanyId });
      await refreshModuleVisibility();
      toast.success(`${moduleScopeLabel} module subscription updated.`);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update module visibility.');
    } finally { setSavingModules(false); }
  };

  const setHrIntegration = async (enabled) => {
    const previous = integrations;
    // Reflect the switch straight away, then put it back if the server refuses.
    setIntegrations((v) => ({ ...v, hrPayroll: { ...v?.hrPayroll, enabled } }));
    setSavingIntegration(true);
    try {
      const { data } = await api.patch('/settings/integrations', { hrPayrollEnabled: enabled });
      setIntegrations(data?.data || null);
      toast.success(enabled ? 'HR/Payroll integration turned on.' : 'HR/Payroll integration turned off.');
    } catch (e) {
      setIntegrations(previous);
      toast.error(e.response?.data?.message || 'Could not change the HR/Payroll integration.');
    } finally { setSavingIntegration(false); }
  };

  const save = async () => {
    const n = Number(maxPerUser);
    if (!Number.isFinite(n) || n < 1 || n > 999) { toast.error('Enter a number between 1 and 999.'); return; }
    setSaving(true);
    try {
      await api.patch('/settings/assignment', { maxPerUser: n });
      toast.success('Assignment capacity updated.');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save.');
    } finally { setSaving(false); }
  };

  // The app-wide default colour. Only Super Admin can change it (enforced
  // server-side too — this button is a UI convenience, not the real gate);
  // everyone else just sees the effect of whatever is saved here, unless the
  // company they're focused on has its own branding, which still wins.
  const saveAppBrand = async () => {
    setSavingAppBrand(true);
    try {
      const payload = { primary: appBrandForm.primary || null, secondary: appBrandForm.secondary || null };
      await api.patch('/settings/app-brand', payload);
      setAppBrand(payload.primary || payload.secondary ? { primary: payload.primary || undefined, secondary: payload.secondary || undefined } : null);
      toast.success('App colour updated for everyone.');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update the app colour.');
    } finally { setSavingAppBrand(false); }
  };
  const resetAppBrand = async () => {
    setSavingAppBrand(true);
    try {
      await api.patch('/settings/app-brand', { primary: null, secondary: null });
      setAppBrandForm({ primary: '', secondary: '' });
      setAppBrand(null);
      toast.success('App colour reset to system defaults.');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not reset the app colour.');
    } finally { setSavingAppBrand(false); }
  };

  const enabledModuleCount = MODULE_KEYS.filter((k) => moduleFlags[k] !== false).length;

  return (
    <Box sx={settingsPageSx}>
      <Deck label="System Settings">
      <PageTitle icon={SettingsSuggestIcon} title="System Settings" lede="Modules, appearance, integrations and fleet administration." />

      <SettingsTabShell tabs={tabs} value={activeTab} onChange={changeTab} />

      {activeTab === 'general' && (
        <Stack spacing={2.5}>
          {loading && isSuperAdmin && (
            <Alert severity="info" sx={{ borderRadius: '12px' }}>Loading settings…</Alert>
          )}
          {isSuperAdmin && (
            <SettingsSection
              title="Enterprise module subscriptions"
              subtitle={`${enabledModuleCount} of ${MODULE_KEYS.length} modules enabled · ${moduleScopeLabel}`}
              icon={TuneIcon}
              action={<Chip size="small" color="primary" label="Super Admin" />}
            >
              <Grid container spacing={2} alignItems="center" sx={{ mb: 2 }}>
                <Grid item xs={12} md={4}>
                  <TextField select fullWidth size="small" label="Configure for" value={moduleCompanyId} onChange={(e) => loadModuleScope(e.target.value)}>
                    <MenuItem value="GLOBAL">Group default</MenuItem>
                    {companies.map((company) => <MenuItem key={company.id} value={company.id}>{company.name}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} md={8}>
                  <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary', alignSelf: 'center', mr: 0.25 }}>Quick set:</Typography>
                    {PRESETS.map((p) => (
                      <Button key={p.key} size="small" variant="outlined" onClick={() => applyPreset(p.key)} sx={{ height: 34 }}>{p.label}</Button>
                    ))}
                  </Stack>
                </Grid>
              </Grid>

              <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>
                Disabling a module removes its navigation and blocks API access for that company. Super Admin always retains control access.
              </Alert>

              <Grid container spacing={1.5}>
                {MODULE_KEYS.map((key) => {
                  const meta = MODULE_META[key];
                  const enabled = moduleFlags[key] !== false;
                  const ModIcon = MODULE_ICONS[key] || TuneIcon;
                  return (
                    <Grid item xs={12} sm={6} lg={3} key={key}>
                      {/* The whole card is the switch: name and what it covers, on or off at a glance. */}
                      <Box component="label" sx={{
                        display: 'block', cursor: 'pointer', p: 1.5, height: '100%', boxSizing: 'border-box', borderRadius: '16px', border: '1.5px solid',
                        borderColor: (t) => (enabled ? alpha(t.palette.primary.main, 0.45) : t.palette.divider),
                        bgcolor: (t) => (enabled ? alpha(t.palette.primary.main, 0.04) : settingsPanelGrey(t)),
                        opacity: enabled ? 1 : 0.75, transition: 'border-color .15s, background-color .15s, opacity .15s',
                        '&:hover': { borderColor: 'primary.main', opacity: 1 },
                      }}>
                        <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="space-between">
                          <SettingsIconBadge icon={ModIcon} color={enabled ? 'primary' : 'muted'} size={38} />
                          <Switch checked={enabled} onChange={(e) => setModuleFlags((v) => ({ ...v, [key]: e.target.checked }))} inputProps={{ 'aria-label': `${meta.label} module` }} />
                        </Stack>
                        <Typography sx={{ fontWeight: 850, fontSize: 14.5, mt: 1.1, lineHeight: 1.25 }}>{meta.label}</Typography>
                        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4, lineHeight: 1.45 }}>{meta.description}</Typography>
                        <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mt: 1 }}>
                          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: enabled ? 'success.main' : 'text.disabled' }} />
                          <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: enabled ? 'success.main' : 'text.disabled' }}>{enabled ? 'On' : 'Off'}</Typography>
                        </Stack>
                      </Box>
                    </Grid>
                  );
                })}
              </Grid>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} sx={{ mt: 2.25 }}>
                <Button variant="contained" onClick={saveModules} disabled={savingModules}>
                  {savingModules ? 'Saving…' : 'Save module subscription'}
                </Button>
              </Stack>
            </SettingsSection>
          )}

          {isSuperAdmin && <MaintenanceSettings />}

          {isSuperAdmin && (
            <SettingsSection
              title="HR & Payroll integration"
              subtitle="Driver exchange with the external HR/Payroll system."
              icon={SyncAltIcon}
              accent="secondary"
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>
                    Driver and payroll exchange
                  </Typography>
                  <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 560 }}>
                    When on, Fleet pushes driver records, truck and trailer assignments and payable days to HR,
                    and drivers can see their payslips, leave and loans. When off, Fleet keeps working on its
                    own and every outbound HR call is skipped.
                  </Typography>
                </Box>
                <FormControlLabel
                  sx={{ m: 0, flexShrink: 0 }}
                  labelPlacement="start"
                  label={
                    <Typography sx={{ fontWeight: 700, fontSize: 13.5, mr: 1 }}>
                      {integrations?.hrPayroll?.enabled ? 'On' : 'Off'}
                    </Typography>
                  }
                  control={
                    <Switch
                      checked={Boolean(integrations?.hrPayroll?.enabled)}
                      disabled={loading || savingIntegration || !integrations}
                      onChange={(e) => setHrIntegration(e.target.checked)}
                      inputProps={{ 'aria-label': 'Turn the HR and Payroll integration on or off' }}
                    />
                  }
                />
              </Stack>

              {integrations?.hrPayroll?.enabled && !integrations?.hrPayroll?.configured && (
                <Alert severity="warning" sx={{ mt: 2, borderRadius: '12px' }}>
                  The switch is on, but this server has no <b>FLEET_HR_API_URL</b> or <b>FLEET_HR_SERVICE_KEY</b>,
                  so calls to HR will still fail. Set both environment variables and restart the backend.
                </Alert>
              )}
              {integrations && !integrations.hrPayroll?.enabled && (
                <Alert severity="info" sx={{ mt: 2, borderRadius: '12px' }}>
                  Fleet is running standalone. Driver records stay in Fleet, and the driver app shows pay, leave and loans as not linked.
                </Alert>
              )}
            </SettingsSection>
          )}

          <Grid container spacing={2.5}>
            {isSuperAdmin && (
              <Grid item xs={12} md={6}>
                <SettingsSection title="Asset assignment capacity" subtitle="Maximum assets one person can hold at once." icon={TuneIcon}>
                  <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>
                    At the limit, assign dialogs show <b>Full</b>. Only Super Admin can override per assignment.
                  </Alert>
                  <Stack direction="row" spacing={1.5} alignItems="flex-start">
                    <TextField type="number" size="small" label="Max assets per person" value={loading ? '' : maxPerUser}
                      onChange={(e) => setMaxPerUser(e.target.value)} inputProps={{ min: 1, max: 999 }} sx={{ width: 200 }} disabled={loading} />
                    <Button variant="contained" onClick={save} disabled={saving || loading}>{saving ? 'Saving…' : 'Save'}</Button>
                  </Stack>
                </SettingsSection>
              </Grid>
            )}

            {isSuperAdmin && (
              <Grid item xs={12} md={6}>
                <SettingsSection title="Dashboard truck rotation" subtitle="How often the truck on each dashboard card changes to another." icon={SlideshowIcon}>
                  <DashboardRotationSettings />
                </SettingsSection>
              </Grid>
            )}

            {user?.canChooseCurrency && moduleVisibility?.fx !== false && (
              <Grid item xs={12} md={6}>
                <SettingsSection title="Revenue currency" subtitle="Show revenue in USD or TZS using your exchange rate." icon={PaymentsIcon}>
                  <CurrencySettingsBody />
                </SettingsSection>
              </Grid>
            )}

            <Grid item xs={12} md={6}>
              <SettingsSection title="Text size" subtitle="Scales headings and body text app-wide." icon={TextFieldsIcon} accent="secondary">
                <Box sx={{ px: 0.5 }}>
                  <Slider
                    value={prefs.fontScale || 1}
                    onChange={(_e, v) => setPrefs({ fontScale: v })}
                    min={0.4} max={1.3} step={0.05}
                    marks={[
                      { value: 0.7, label: 'Small' },
                      { value: 1, label: 'Default' },
                      { value: 1.15, label: 'Large' },
                    ]}
                    valueLabelDisplay="auto"
                    valueLabelFormat={(v) => `${Math.round(v * 100)}%`}
                  />
                </Box>
                <Typography sx={{ mt: 1.5 }}>Preview — body text at your chosen size.</Typography>
                <Typography variant="h6" sx={{ mt: 0.35 }}>And this is a heading.</Typography>
                <Button size="small" variant="outlined" sx={{ mt: 1.25 }} onClick={() => setPrefs({ fontScale: 1 })}>Reset to default</Button>
              </SettingsSection>
            </Grid>

            {isSuperAdmin && (
              <Grid item xs={12} md={6}>
                <SettingsSection
                  title="App colour"
                  subtitle="The default colour every user sees, app-wide."
                  icon={PaletteIcon}
                  action={<Chip size="small" color="primary" label="Super Admin" />}
                >
                  <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>
                    This is the whole app's default colour. Only Super Admin can change it — everyone else just sees it, unless the company they're focused on has its own branding (set under Company Branding below), which still overrides it for that company.
                  </Alert>
                  {companyBrand && (
                    <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px' }}>
                      A company is in focus — switch to <Chip size="small" label="All companies" sx={{ mx: 0.5 }} /> to preview this.
                    </Alert>
                  )}
                  <Grid container spacing={2}>
                    <Grid item xs={6}><ColorPick label="Primary" value={appBrandForm.primary || '#6366f1'} onChange={(v) => setAppBrandForm((s) => ({ ...s, primary: v }))} /></Grid>
                    <Grid item xs={6}><ColorPick label="Secondary" value={appBrandForm.secondary || '#f472b6'} onChange={(v) => setAppBrandForm((s) => ({ ...s, secondary: v }))} /></Grid>
                  </Grid>
                  <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
                    <Button variant="contained" onClick={saveAppBrand} disabled={savingAppBrand}>
                      {savingAppBrand ? 'Saving…' : 'Save for everyone'}
                    </Button>
                    <Button size="small" variant="outlined" onClick={resetAppBrand} disabled={savingAppBrand}>Reset to system defaults</Button>
                  </Stack>
                </SettingsSection>
              </Grid>
            )}

            {isIctAdmin && (
              <Grid item xs={12}>
                <CompanyBrandingCard />
              </Grid>
            )}
          </Grid>

          {!isIctAdmin && (
            <Alert severity="info" sx={{ borderRadius: '12px' }}>
              Additional governance settings are available to Super Admin and ICT Administrator roles.
            </Alert>
          )}
        </Stack>
      )}

      {activeTab === 'fleet-settings' && (fleetAdmin || fleetPermsLoading) && (
        fleetPermsLoading && !fleetAdmin
          ? <Alert severity="info" sx={{ borderRadius: '12px' }}>Loading fleet settings…</Alert>
          : fleetAdmin ? <FleetSettings embedded /> : null
      )}
      {activeTab === 'fleet-access' && (fleetAdmin || fleetPermsLoading) && (
        fleetPermsLoading && !fleetAdmin
          ? <Alert severity="info" sx={{ borderRadius: '12px' }}>Loading fleet access…</Alert>
          : fleetAdmin ? <FleetAccess embedded /> : null
      )}
      {activeTab === 'role-matrix' && (fleetAdmin || fleetPermsLoading) && (
        fleetPermsLoading && !fleetAdmin
          ? <Alert severity="info" sx={{ borderRadius: '12px' }}>Loading role permission matrix…</Alert>
          : fleetAdmin ? <RolePermissionMatrix embedded /> : null
      )}
      {activeTab === 'data-management' && isSuperAdmin && <DataManagement />}
      </Deck>
    </Box>
  );
}

function CompanyBrandingCard() {
  const { toast } = useToast();
  const { setCompanyBrand } = useColorMode();
  const { refreshUser } = useAuth();
  const [companies, setCompanies] = useState([]);
  const [selId, setSelId] = useState('');
  const [brand, setBrand] = useState({ brandPrimary: '', brandSecondary: '', brandAccent: '' });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let acting = null;
    try { acting = localStorage.getItem('fleetops.actingCompany'); } catch { /* ignore */ }
    api.get('/companies', { _silent: true })
      .then(({ data }) => {
        const list = data.data || [];
        setCompanies(list);
        const preferred = acting && acting !== 'ALL' && list.find((c) => c.id === acting) ? acting : (list[0]?.id || '');
        setSelId(preferred);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const co = companies.find((c) => c.id === selId);
    if (co) setBrand({ brandPrimary: co.brandPrimary || '', brandSecondary: co.brandSecondary || '', brandAccent: co.brandAccent || '' });
  }, [selId, companies]);

  const selected = companies.find((c) => c.id === selId);
  const actingId = (() => { try { return localStorage.getItem('fleetops.actingCompany'); } catch { return null; } })();
  const isFocused = actingId && actingId === selId;

  const save = async () => {
    if (!selId) return;
    setSaving(true);
    try {
      await api.patch(`/companies/${selId}`, {
        brandPrimary: brand.brandPrimary || null,
        brandSecondary: brand.brandSecondary || null,
        brandAccent: brand.brandAccent || null,
      }, { _silent: true });
      setCompanies((list) => list.map((c) => (c.id === selId ? { ...c, ...brand } : c)));
      toast.success('Company branding updated.');
      if (isFocused) {
        setCompanyBrand(brand.brandPrimary || brand.brandSecondary
          ? { primary: brand.brandPrimary || undefined, secondary: brand.brandSecondary || undefined }
          : null);
      }
      try { await refreshUser(); window.dispatchEvent(new Event('fleetops:acting-company-changed')); } catch { /* ignore */ }
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save branding.');
    } finally { setSaving(false); }
  };

  return (
    <SettingsSection title="Company branding" subtitle="Per-company colours for focused view and public asset pages." icon={PaletteIcon}>
      {loading ? (
        <Typography variant="body2" color="text.secondary">Loading companies…</Typography>
      ) : companies.length === 0 ? (
        <Alert severity="info" sx={{ borderRadius: '12px' }}>No companies available.</Alert>
      ) : (
        <>
          <TextField select fullWidth size="small" label="Company" value={selId} onChange={(e) => setSelId(e.target.value)} sx={{ mb: 2 }}>
            {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}{c.shortName ? ` (${c.shortName})` : ''}</MenuItem>)}
          </TextField>
          {isFocused && <Alert severity="success" sx={{ mb: 2, borderRadius: '12px' }}>This company is in focus — changes apply live across the app.</Alert>}
          <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
            {['brandPrimary', 'brandSecondary', 'brandAccent'].map((k) => (
              <Box key={k} sx={{ flex: 1, height: 44, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: brand[k] || 'action.hover', display: 'grid', placeItems: 'center' }}>
                <Typography variant="caption" sx={{ color: '#fff', textShadow: '0 1px 2px rgba(0,0,0,0.4)', fontWeight: 700 }}>{k.replace('brand', '')}</Typography>
              </Box>
            ))}
          </Stack>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={4}><ColorPick label="Primary" value={brand.brandPrimary || '#6366f1'} onChange={(v) => setBrand({ ...brand, brandPrimary: v })} /></Grid>
            <Grid item xs={12} sm={4}><ColorPick label="Secondary" value={brand.brandSecondary || '#f472b6'} onChange={(v) => setBrand({ ...brand, brandSecondary: v })} /></Grid>
            <Grid item xs={12} sm={4}><ColorPick label="Accent" value={brand.brandAccent || '#38bdf8'} onChange={(v) => setBrand({ ...brand, brandAccent: v })} /></Grid>
          </Grid>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save branding'}</Button>
            <Button variant="outlined" onClick={() => setBrand({ brandPrimary: '', brandSecondary: '', brandAccent: '' })} disabled={saving}>Clear</Button>
          </Stack>
          {selected && (
            <Typography variant="caption" color="text.disabled" sx={{ mt: 1.5, display: 'block' }}>
              Editing <b>{selected.name}</b>. Public asset pages use these colours.
            </Typography>
          )}
        </>
      )}
    </SettingsSection>
  );
}

const PRESET_COLORS = [
  '#6366f1', '#4f46e5', '#7c3aed', '#a855f7', '#d946ef', '#ec4899',
  '#f472b6', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16',
  '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#38bdf8', '#3b82f6',
  '#2563eb', '#1e3a8a', '#0f172a', '#334155', '#64748b', '#78716c',
];

function ColorPick({ label, value, onChange }) {
  const current = (value || '').toLowerCase();
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: 0.5, mt: 0.5, mb: 1 }}>
        {PRESET_COLORS.map((c) => {
          const selected = current === c.toLowerCase();
          return (
            <Tooltip key={c} title={c} arrow>
              <Box onClick={() => onChange(c)}
                sx={{
                  width: '100%', aspectRatio: '1', borderRadius: '50%', cursor: 'pointer', bgcolor: c,
                  transition: 'transform .12s',
                  boxShadow: selected ? (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 4px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,0.12)',
                  transform: selected ? 'scale(1.15)' : 'none', '&:hover': { transform: 'scale(1.15)' },
                }} />
            </Tooltip>
          );
        })}
      </Box>
      <Stack direction="row" spacing={1} alignItems="center">
        <Box component="input" type="color" value={/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value || '') ? value : '#6366f1'} onChange={(e) => onChange(e.target.value)}
          sx={{ width: 42, height: 38, p: 0, border: '1px solid', borderColor: 'divider', borderRadius: 1.5, cursor: 'pointer', bgcolor: 'transparent', flexShrink: 0 }} />
        <TextField size="small" value={value} onChange={(e) => onChange(e.target.value)} sx={{ flex: 1 }} inputProps={{ style: { fontFamily: 'monospace' } }} />
      </Stack>
    </Box>
  );
}

/*
 * Seconds between trucks on each dashboard card. The Fleet card also appears
 * on the Transport Coordinator and General Manager dashboards. 0 = the card
 * stays on one truck until someone presses "Another →".
 */
const ROTATION_FIELDS = [
  ['fleet', 'Fleet dashboard', 'Also on the TC and GM dashboards'],
  ['compliance', 'Compliance dashboard', 'Truck / trailer compliance card'],
  ['sheq', 'SHEQ dashboard', 'Operational safety status card'],
  ['cargo', 'Cargo dashboard', 'Current loading operation card'],
];

function DashboardRotationSettings() {
  const { toast } = useToast();
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    loadRotation({ fresh: true }).then((times) => setForm(Object.fromEntries(ROTATION_FIELDS.map(([key]) => [key, String(times[key] ?? DEFAULT_ROTATION_SECONDS)]))));
  }, []);
  const invalid = (value) => {
    const n = Number(value);
    return !(Number.isInteger(n) && (n === 0 || (n >= 3 && n <= 300)));
  };
  const save = async () => {
    if (ROTATION_FIELDS.some(([key]) => invalid(form[key]))) { toast.error('Use 0 (stay on one truck) or 3 to 300 seconds'); return; }
    setSaving(true);
    try {
      const body = Object.fromEntries(ROTATION_FIELDS.map(([key]) => [key, Number(form[key])]));
      const { data } = await api.patch('/settings/dashboard-rotation', body);
      publishRotation(data.data);
      toast.success('Dashboard rotation saved');
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };
  return (
    <Stack spacing={1.5}>
      {ROTATION_FIELDS.map(([key, label, hint]) => (
        <TextField
          key={key} size="small" type="number" label={`${label} — seconds`} disabled={!form}
          value={form ? form[key] : ''}
          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          error={!!form && invalid(form[key])}
          helperText={form && invalid(form[key]) ? '0, or 3 to 300' : hint}
          inputProps={{ min: 0, max: 300 }}
        />
      ))}
      <Typography variant="caption" color="text.secondary">0 keeps the card on one truck until someone presses “Another →”.</Typography>
      <Box><Button variant="contained" onClick={save} disabled={!form || saving}>{saving ? 'Saving…' : 'Save'}</Button></Box>
    </Stack>
  );
}
