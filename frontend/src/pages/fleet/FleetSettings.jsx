import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { SettingsSection, settingsPageSx, settingsPanelGrey } from '../settings/_ui.jsx';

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
  const [effective, setEffective] = useState({ trucks: 50, handovers: 10 });
  const [coordinators, setCoordinators] = useState([]);
  const [selectedCoordinatorId, setSelectedCoordinatorId] = useState('');
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState('');

  useEffect(() => {
    Promise.all([api.get('/companies'), api.get('/fleet/configuration/global')])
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
      toast.success(next ? 'Compliance insurance/cost review stage enabled' : 'Compliance insurance/cost review stage disabled');
    } catch (e) {
      setComplianceReviewEnabled(!next);
      toast.error(e.response?.data?.message || 'Could not update the Compliance review setting');
    } finally { setSavingCompliance(false); }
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
        <Alert severity="info" sx={{ mb: 2, borderRadius: 2.5 }}>
          Capacity values are visible to Fleet management, but only the Super Administrator can change them.
        </Alert>
      )}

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
            <Button variant="contained" sx={{ mt: 2 }} onClick={saveGlobal} disabled={!isSuperAdmin || saving === 'global'}>
              {saving === 'global' ? 'Saving…' : 'Save global defaults'}
            </Button>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} lg={6}>
          <SettingsSection title="Company override" subtitle="Leave blank to inherit global defaults." icon={LocalShippingIcon} dense>
            <Stack spacing={2}>
              <TextField select size="small" label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" type="number" label="Company truck max" value={company.maxTrucksPerCoordinator}
                    onChange={(e) => setCompany((v) => ({ ...v, maxTrucksPerCoordinator: e.target.value }))}
                    helperText={`Effective: ${effective.trucks}`} disabled={!isSuperAdmin} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" type="number" label="Company handover max" value={company.maxHandoverTrucksPerCoordinator}
                    onChange={(e) => setCompany((v) => ({ ...v, maxHandoverTrucksPerCoordinator: e.target.value }))}
                    helperText={`Effective: ${effective.handovers}`} disabled={!isSuperAdmin} />
                </Grid>
              </Grid>
              <Button variant="contained" onClick={saveCompany} disabled={!isSuperAdmin || saving === 'company'}>
                {saving === 'company' ? 'Saving…' : 'Save company limits'}
              </Button>
            </Stack>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} lg={6}>
          <SettingsSection title="Driver imports" subtitle={`For ${companies.find((c) => c.id === companyId)?.name || 'the selected company'} — applies to bulk import and manual driver entry.`} icon={PersonAddIcon} dense>
            <FormControlLabel
              control={<Switch checked={allowExternalDrivers} disabled={!companyId || saving === 'drivers'} onChange={(e) => saveDriverImportSetting(e.target.checked)} />}
              label="Allow external drivers"
            />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              When off, a driver (typed manually or in a Complete Set / bulk-driver spreadsheet) is only linked if they match an existing employee by name or phone — unmatched drivers are skipped with a note. Turn this on to also create a driver record for people who are not employees in this company.
            </Typography>
          </SettingsSection>
        </Grid>

        {isSuperAdmin && (
          <Grid item xs={12} lg={6}>
            <SettingsSection
              title="Compliance insurance review"
              subtitle="Whether SHEQ can route a workshop referral through Compliance for an insurance-vs-company cost decision before Workshop receives the job card."
              icon={GavelIcon}
              dense
            >
              <FormControlLabel
                control={<Switch checked={complianceReviewEnabled} disabled={savingCompliance} onChange={(e) => saveComplianceReviewEnabled(e.target.checked)} />}
                label="Enable Compliance review stage"
              />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                When on, SHEQ chooses per case whether a report needs a Compliance decision — turning this off does not remove the option retroactively from cases already awaiting Compliance.
              </Typography>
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
              <Alert severity="info" sx={{ borderRadius: 2.5 }}>No active Transport Coordinators for the selected company.</Alert>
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
                  <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2.5, bgcolor: (t) => settingsPanelGrey(t) }}>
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
