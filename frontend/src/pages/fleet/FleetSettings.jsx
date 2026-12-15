import { useCallback, useEffect, useState } from 'react';
import { refreshFleetFeatures } from '../../utils/fleetFeatures.js';
import {
  Alert, Box, Button, Chip, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import TouchAppIcon from '@mui/icons-material/TouchAppOutlined';
import HowToRegIcon from '@mui/icons-material/HowToRegOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { SettingsSection, settingsPageSx, settingsPanelGrey } from '../settings/_ui.jsx';
import { alpha } from '@mui/material/styles';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';

/** A setting that is a switch: what it does, then the switch and whether it is on. */
function ToggleRow({ title, children, checked, disabled, onChange, label }) {
  return (
    <Stack direction="row" spacing={2} alignItems="flex-start" justifyContent="space-between">
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 14 }}>{title}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4, lineHeight: 1.5 }}>{children}</Typography>
      </Box>
      <Stack alignItems="center" spacing={0.25} sx={{ flexShrink: 0 }}>
        <Switch checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} inputProps={{ 'aria-label': label || title }} />
        <Typography sx={{ fontSize: 11, fontWeight: 800, color: checked ? 'success.main' : 'text.disabled' }}>{checked ? 'On' : 'Off'}</Typography>
      </Stack>
    </Stack>
  );
}

/** One step of how a limit is decided: global, then company, then the TC's own. */
function LimitStep({ label, trucks, handovers, active, hint }) {
  return (
    <Box sx={{ flex: 1, minWidth: 140, p: 1.25, borderRadius: '14px', border: '1.5px solid', borderColor: active ? 'primary.main' : 'divider', bgcolor: (t) => (active ? alpha(t.palette.primary.main, 0.06) : 'background.paper') }}>
      <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: active ? 'primary.main' : 'text.secondary', textTransform: 'uppercase', letterSpacing: '.05em' }}>{label}</Typography>
      <Typography sx={{ fontSize: 18, fontWeight: 900, mt: 0.25, fontVariantNumeric: 'tabular-nums' }}>{trucks ?? '—'} <Box component="span" sx={{ fontSize: 12, fontWeight: 650, color: 'text.secondary' }}>trucks</Box></Typography>
      <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }}>{handovers ?? '—'} handover trucks</Typography>
      {hint && <Typography sx={{ fontSize: 11, color: 'text.disabled', mt: 0.4 }}>{hint}</Typography>}
    </Box>
  );
}

const sourceLabel = (value) => ({ COORDINATOR: 'Individual', COMPANY: 'Company', GLOBAL: 'Global' }[value] || 'Inherited');

export default function FleetSettings({ embedded = false } = {}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [companies, setCompanies] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [global, setGlobal] = useState({ maxTrucksPerCoordinator: 50, maxHandoverTrucksPerCoordinator: 40 });
  const [complianceReviewEnabled, setComplianceReviewEnabled] = useState(false);
  const [savingCompliance, setSavingCompliance] = useState(false);
  const [company, setCompany] = useState({ maxTrucksPerCoordinator: '', maxHandoverTrucksPerCoordinator: '' });
  const [allowExternalDrivers, setAllowExternalDrivers] = useState(false);
  // Reserve pool: a TC picks a driver straight away, or requests one for approval.
  const [reservePickMode, setReservePickMode] = useState('PICK');
  const [effective, setEffective] = useState({ trucks: 50, handovers: 10 });
  const [coordinators, setCoordinators] = useState([]);
  const [selectedCoordinatorId, setSelectedCoordinatorId] = useState('');
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState('');

  useEffect(() => {
    Promise.all([api.get('/companies', { params: { view: 'switcher' } }), api.get('/fleet/configuration/global')])
      .then(([c, g]) => {
        const list = c.data?.data || [];
        const values = g.data?.data || {};
        setCompanies(list);
        setCompanyId(list[0]?.id || '');
        setGlobal({
          maxTrucksPerCoordinator: values.maxTrucksPerCoordinator || 50,
          maxHandoverTrucksPerCoordinator: values.maxHandoverTrucksPerCoordinator || 40,
        });
        setComplianceReviewEnabled(!!values.complianceReviewEnabled);
      })
      .catch(() => toast.error('Could not load Fleet capacity settings'));
  }, [toast]);

  const loadCompany = useCallback(async () => {
    if (!companyId) return;
    try {
      const [configRes, capacityRes] = await Promise.all([
        api.get('/fleet/configuration', { params: { companyId } }),
        api.get('/fleet/coordinators/capacity', { params: { companyId } }),
      ]);
      const config = configRes.data?.data || {};
      const rows = capacityRes.data?.data || [];
      setCompany({
        maxTrucksPerCoordinator: config.maxTrucksPerCoordinator ?? '',
        maxHandoverTrucksPerCoordinator: config.maxHandoverTrucksPerCoordinator ?? '',
      });
      setAllowExternalDrivers(!!config.allowExternalDrivers);
      setReservePickMode(config.reservePickMode === 'REQUEST' ? 'REQUEST' : 'PICK');
      setEffective({
        trucks: config.tcCapacity?.effectiveMax || global.maxTrucksPerCoordinator,
        handovers: config.tcCapacity?.effectiveHandoverMax || global.maxHandoverTrucksPerCoordinator,
      });
      setCoordinators(rows);
      setSelectedCoordinatorId((current) => rows.some((row) => row.id === current) ? current : (rows[0]?.id || ''));
      setDrafts(Object.fromEntries(rows.map((row) => [row.id, {
        maxTrucks: row.individualMax ?? '',
        maxHandoverTrucks: row.individualHandoverMax ?? '',
      }])));
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load company Fleet settings');
    }
  }, [companyId, global.maxHandoverTrucksPerCoordinator, global.maxTrucksPerCoordinator, toast]);

  useEffect(() => { loadCompany(); }, [loadCompany]);

  const saveGlobal = async () => {
    setSaving('global');
    try {
      const r = await api.put('/fleet/configuration/global', {
        maxTrucksPerCoordinator: Number(global.maxTrucksPerCoordinator),
        maxHandoverTrucksPerCoordinator: Number(global.maxHandoverTrucksPerCoordinator),
      });
      setGlobal(r.data.data);
      toast.success('Global truck and handover limits updated');
      await loadCompany();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update global limits'); }
    finally { setSaving(''); }
  };

  const saveCompany = async () => {
    setSaving('company');
    try {
      const r = await api.put('/fleet/configuration', {
        companyId,
        maxTrucksPerCoordinator: company.maxTrucksPerCoordinator === '' ? null : Number(company.maxTrucksPerCoordinator),
        maxHandoverTrucksPerCoordinator: company.maxHandoverTrucksPerCoordinator === '' ? null : Number(company.maxHandoverTrucksPerCoordinator),
      });
      setEffective({ trucks: r.data.data.tcCapacity.effectiveMax, handovers: r.data.data.tcCapacity.effectiveHandoverMax });
      toast.success('Company TC capacity limits updated');
      await loadCompany();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update company limits'); }
    finally { setSaving(''); }
  };

  const saveComplianceReviewEnabled = async (next) => {
    setComplianceReviewEnabled(next);
    setSavingCompliance(true);
    try {
      await api.put('/fleet/configuration/global', { complianceReviewEnabled: next });
      refreshFleetFeatures({ complianceReviewEnabled: next });
      toast.success(next ? 'Compliance insurance/cost review stage enabled' : 'Compliance insurance/cost review stage disabled');
    } catch (e) {
      setComplianceReviewEnabled(!next);
      toast.error(e.response?.data?.message || 'Could not update the Compliance review setting');
    } finally { setSavingCompliance(false); }
  };

  const saveReservePickMode = async (next) => {
    if (next === reservePickMode) return;
    const before = reservePickMode;
    setReservePickMode(next);
    setSaving('pool');
    try {
      await api.put('/fleet/configuration', { companyId, reservePickMode: next });
      toast.success(next === 'REQUEST' ? 'TCs now request reserve drivers; a manager approves' : 'TCs now pick reserve drivers straight away');
    } catch (e) {
      setReservePickMode(before);
      toast.error(e.response?.data?.message || 'Could not change the reserve pool setting');
    } finally { setSaving(''); }
  };

  const saveDriverImportSetting = async (next) => {
    setAllowExternalDrivers(next);
    setSaving('drivers');
    try {
      await api.put('/fleet/configuration', { companyId, allowExternalDrivers: next });
      toast.success(next ? 'External driver imports enabled' : 'External driver imports disabled');
    } catch (e) {
      setAllowExternalDrivers(!next);
      toast.error(e.response?.data?.message || 'Could not update driver import setting');
    } finally { setSaving(''); }
  };

  const saveCoordinator = async (row) => {
    setSaving(row.id);
    try {
      const draft = drafts[row.id] || {};
      await api.put(`/fleet/coordinators/${row.id}/capacity`, {
        companyId,
        maxTrucks: draft.maxTrucks === '' ? null : Number(draft.maxTrucks),
        maxHandoverTrucks: draft.maxHandoverTrucks === '' ? null : Number(draft.maxHandoverTrucks),
      });
      toast.success(`${row.name}'s capacity updated`);
      await loadCompany();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update TC capacity'); }
    finally { setSaving(''); }
  };

  const selectedCoordinator = coordinators.find((row) => row.id === selectedCoordinatorId);
  const selectedDraft = selectedCoordinator ? (drafts[selectedCoordinator.id] || { maxTrucks: '', maxHandoverTrucks: '' }) : null;

  return (
    <Box sx={embedded ? settingsPageSx : { ...pageSx, ...settingsPageSx }}>
      {!embedded && (
        <Typography variant="h6" fontWeight={900} sx={{ mb: 2 }}>
          Fleet capacity settings
        </Typography>
      )}

      {!isSuperAdmin && (
        <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>
          Capacity values are visible to Fleet management, but only the Super Administrator can change them.
        </Alert>
      )}

      {/* How a coordinator's limit is decided: the most specific one set wins. */}
      <Box sx={{ mb: 2.5, p: 1.75, borderRadius: '20px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Typography sx={{ fontWeight: 850, fontSize: 15 }}>How a coordinator's truck limit is decided</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1.25 }}>The most specific limit set wins: a TC's own limit, else the company's, else the global default.</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="stretch">
          <LimitStep label="Global default" trucks={global.maxTrucksPerCoordinator} handovers={global.maxHandoverTrucksPerCoordinator} hint="Every company" />
          <Box sx={{ display: { xs: 'none', sm: 'grid' }, placeItems: 'center', color: 'text.disabled' }}><ArrowForwardIcon /></Box>
          <LimitStep label={companies.find((c) => c.id === companyId)?.name || 'Company'} trucks={company.maxTrucksPerCoordinator || null} handovers={company.maxHandoverTrucksPerCoordinator || null} hint={company.maxTrucksPerCoordinator || company.maxHandoverTrucksPerCoordinator ? 'Overrides the global default' : 'Not set — uses the global default'} />
          <Box sx={{ display: { xs: 'none', sm: 'grid' }, placeItems: 'center', color: 'text.disabled' }}><ArrowForwardIcon /></Box>
          <LimitStep label="In force for this company" trucks={effective.trucks} handovers={effective.handovers} active hint="A TC with a personal limit uses that instead" />
        </Stack>
      </Box>

      <Grid container spacing={2.5}>
        <Grid item xs={12} lg={6}>
          <SettingsSection title="Global defaults" subtitle="Fallback limits when no company or TC override exists." icon={TuneIcon} dense>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" type="number" label="Max assigned trucks" value={global.maxTrucksPerCoordinator}
                  onChange={(e) => setGlobal((v) => ({ ...v, maxTrucksPerCoordinator: e.target.value }))} disabled={!isSuperAdmin} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" type="number" label="Max handover trucks" value={global.maxHandoverTrucksPerCoordinator}
                  onChange={(e) => setGlobal((v) => ({ ...v, maxHandoverTrucksPerCoordinator: e.target.value }))} disabled={!isSuperAdmin} />
              </Grid>
            </Grid>
            <Stack direction="row" justifyContent="flex-end" sx={{ mt: 2 }}>
              <Button variant="contained" disableElevation onClick={saveGlobal} disabled={!isSuperAdmin || saving === 'global'}>
                {saving === 'global' ? 'Saving…' : 'Save global defaults'}
              </Button>
            </Stack>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} lg={6}>
          <SettingsSection title="Company override" subtitle="Leave blank to inherit global defaults." icon={LocalShippingIcon} dense>
            <Stack spacing={2}>
              <TextField select size="small" label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
              <Box>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" type="number" label="Company truck max" placeholder={`Global: ${global.maxTrucksPerCoordinator ?? '—'}`} InputLabelProps={{ shrink: true }} value={company.maxTrucksPerCoordinator}
                    onChange={(e) => setCompany((v) => ({ ...v, maxTrucksPerCoordinator: e.target.value }))}
                    helperText={`Effective: ${effective.trucks}`} disabled={!isSuperAdmin} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" type="number" label="Company handover max" placeholder={`Global: ${global.maxHandoverTrucksPerCoordinator ?? '—'}`} InputLabelProps={{ shrink: true }} value={company.maxHandoverTrucksPerCoordinator}
                    onChange={(e) => setCompany((v) => ({ ...v, maxHandoverTrucksPerCoordinator: e.target.value }))}
                    helperText={`Effective: ${effective.handovers}`} disabled={!isSuperAdmin} />
                </Grid>
              </Grid>
              </Box>
              <Stack direction="row" justifyContent="flex-end">
                <Button variant="contained" disableElevation onClick={saveCompany} disabled={!isSuperAdmin || saving === 'company'}>
                  {saving === 'company' ? 'Saving…' : 'Save company limits'}
                </Button>
              </Stack>
            </Stack>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} lg={6}>
          <SettingsSection title="Driver imports" subtitle={`For ${companies.find((c) => c.id === companyId)?.name || 'the selected company'} — applies to bulk import and manual driver entry.`} icon={PersonAddIcon} dense>
            <ToggleRow title="Allow external drivers" checked={allowExternalDrivers} disabled={!companyId || saving === 'drivers'} onChange={saveDriverImportSetting}>
              Off: a driver typed in or imported is only added when they match an existing employee by name or phone; anyone else is skipped with a note.
              On: a driver record is also created for people who are not employees of this company.
            </ToggleRow>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} lg={6}>
          <SettingsSection title="Reserve pool" subtitle={`How a TC gets a reserve driver in ${companies.find((c) => c.id === companyId)?.name || 'the selected company'}. The button on the driver changes to match.`} icon={GroupsIcon} dense>
            <Stack spacing={1.25}>
              {[
                ['PICK', TouchAppIcon, 'Pick', 'The TC picks a reserve driver straight onto one of their trucks.'],
                ['REQUEST', HowToRegIcon, 'Request', 'The TC sends a request. A Transport Manager, Operations Manager or Driver Pool officer approves (the driver goes on at once) or rejects with a reason.'],
              ].map(([value, Icon, title, text]) => {
                const on = reservePickMode === value;
                return (
                  <Box key={value} role="radio" aria-checked={on} tabIndex={0} onClick={() => !saving && companyId && saveReservePickMode(value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') saveReservePickMode(value); }}
                    sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', p: 1.5, borderRadius: '14px', cursor: 'pointer', border: '2px solid', borderColor: on ? 'primary.main' : 'divider', bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.06) : 'background.paper', opacity: saving === 'pool' ? 0.6 : 1 }}>
                    <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: on ? 'primary.contrastText' : 'primary.main', bgcolor: on ? 'primary.main' : (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 20 }} /></Box>
                    <Box>
                      <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{title}{on ? ' · in use' : ''}</Typography>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{text}</Typography>
                    </Box>
                  </Box>
                );
              })}
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Every TC follows this choice. Managers allocate reserve drivers directly, and approve requests together with Driver Pool officers.</Typography>
            </Stack>
          </SettingsSection>
        </Grid>

        {isSuperAdmin && (
          <Grid item xs={12} lg={6}>
            <SettingsSection
              title="Compliance insurance review"
              subtitle="Insurance or company: who pays for a repair, decided before the job card."
              icon={GavelIcon}
              dense
            >
              <ToggleRow title="Compliance review stage" checked={complianceReviewEnabled} disabled={savingCompliance} onChange={saveComplianceReviewEnabled}>
                On: for each case, SHEQ chooses whether Compliance decides if insurance or the company pays before Workshop gets the job card.
                Turning it off leaves cases already waiting for Compliance as they are.
              </ToggleRow>
            </SettingsSection>
          </Grid>
        )}

        <Grid item xs={12}>
          <SettingsSection
            title="Individual TC limits"
            subtitle="Choose a Transport Coordinator to set a personal limit above the normal company or global default."
            icon={SwapHorizIcon}
            action={<Chip icon={<SwapHorizIcon />} size="small" label={`${coordinators.length} TC${coordinators.length === 1 ? '' : 's'}`} variant="outlined" />}
            dense
          >
            {!coordinators.length ? (
              <Alert severity="info" sx={{ borderRadius: '12px' }}>No active Transport Coordinators for the selected company.</Alert>
            ) : (
              <Stack spacing={2}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Choose Transport Coordinator"
                  value={selectedCoordinatorId}
                  onChange={(e) => setSelectedCoordinatorId(e.target.value)}
                >
                  {coordinators.map((row) => (
                    <MenuItem key={row.id} value={row.id}>
                      {row.name}{row.employeeNo ? ` · ${row.employeeNo}` : ''}
                    </MenuItem>
                  ))}
                </TextField>
                {selectedCoordinator && selectedDraft && (
                  <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: '14px', bgcolor: (t) => settingsPanelGrey(t) }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
                      <Box>
                        <Typography fontWeight={900}>{selectedCoordinator.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Currently assigned: {selectedCoordinator.assigned}/{selectedCoordinator.max} trucks · {selectedCoordinator.handoverReserved}/{selectedCoordinator.handoverMax} handovers
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                        <Chip size="small" variant="outlined" label={`Truck limit: ${sourceLabel(selectedCoordinator.truckLimitSource)}`} />
                        <Chip size="small" variant="outlined" label={`Handover limit: ${sourceLabel(selectedCoordinator.handoverLimitSource)}`} />
                      </Stack>
                    </Stack>
                    <Grid container spacing={2} alignItems="flex-start">
                      <Grid item xs={12} sm={5}>
                        <TextField
                          fullWidth size="small" type="number" label="Personal truck limit"
                          value={selectedDraft.maxTrucks}
                          onChange={(e) => setDrafts((all) => ({ ...all, [selectedCoordinator.id]: { ...selectedDraft, maxTrucks: e.target.value } }))}
                          helperText={`Normal limit: ${effective.trucks}. Set a higher number to give this TC extra capacity; blank inherits the normal limit.`}
                          inputProps={{ min: 1, max: 9999 }} disabled={!isSuperAdmin}
                        />
                      </Grid>
                      <Grid item xs={12} sm={5}>
                        <TextField
                          fullWidth size="small" type="number" label="Personal handover limit"
                          value={selectedDraft.maxHandoverTrucks}
                          onChange={(e) => setDrafts((all) => ({ ...all, [selectedCoordinator.id]: { ...selectedDraft, maxHandoverTrucks: e.target.value } }))}
                          helperText={`Normal limit: ${effective.handovers}. Set a higher number for extra handovers; blank inherits the normal limit.`}
                          inputProps={{ min: 1, max: 9999 }} disabled={!isSuperAdmin}
                        />
                      </Grid>
                      <Grid item xs={12} sm={2}>
                        <Button
                          fullWidth variant="contained" sx={{ minHeight: 40 }}
                          onClick={() => saveCoordinator(selectedCoordinator)}
                          disabled={!isSuperAdmin || saving === selectedCoordinator.id}
                        >
                          {saving === selectedCoordinator.id ? 'Saving…' : 'Save limits'}
                        </Button>
                      </Grid>
                    </Grid>
                  </Box>
                )}
              </Stack>
            )}
          </SettingsSection>
        </Grid>
      </Grid>
    </Box>
  );
}
