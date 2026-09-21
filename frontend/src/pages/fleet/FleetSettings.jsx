import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer,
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
import { SettingsSection, settingsPageSx, settingsTableSx, settingsPanelGrey } from '../settings/_ui.jsx';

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
            subtitle="Per-coordinator workload and handover ceilings. Blank inherits company/global rules."
            icon={SwapHorizIcon}
            action={<Chip icon={<SwapHorizIcon />} size="small" label={`${coordinators.length} TC${coordinators.length === 1 ? '' : 's'}`} variant="outlined" />}
            dense
          >
            {!coordinators.length ? (
              <Alert severity="info" sx={{ borderRadius: 2.5 }}>No active Transport Coordinators for the selected company.</Alert>
            ) : (
              <TableContainer sx={{ maxHeight: 480, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
                <Table stickyHeader size="small" sx={settingsTableSx}>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ minWidth: 200 }}>Transport Coordinator</TableCell>
                      <TableCell sx={{ minWidth: 120 }}>In use</TableCell>
                      <TableCell sx={{ minWidth: 130 }}>Truck limit</TableCell>
                      <TableCell sx={{ minWidth: 130 }}>Handover limit</TableCell>
                      <TableCell align="right" sx={{ width: 96 }}>Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {coordinators.map((row) => {
                      const draft = drafts[row.id] || { maxTrucks: '', maxHandoverTrucks: '' };
                      return (
                        <TableRow key={row.id} hover>
                          <TableCell>
                            <Typography fontWeight={800} variant="body2">{row.name}</Typography>
                            <Typography variant="caption" color="text.secondary">{row.employeeNo || '—'}</Typography>
                            <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                              <Chip size="small" variant="outlined" label={`Truck ${sourceLabel(row.truckLimitSource)}`} />
                              <Chip size="small" variant="outlined" label={`Handover ${sourceLabel(row.handoverLimitSource)}`} />
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <Typography variant="caption" display="block">Truck {row.assigned}/{row.max}</Typography>
                            <Typography variant="caption" display="block">Handover {row.handoverReserved}/{row.handoverMax}</Typography>
                          </TableCell>
                          <TableCell>
                            <TextField fullWidth size="small" type="number" value={draft.maxTrucks}
                              onChange={(e) => setDrafts((all) => ({ ...all, [row.id]: { ...draft, maxTrucks: e.target.value } }))}
                              helperText={`Blank = ${effective.trucks}`} disabled={!isSuperAdmin} />
                          </TableCell>
                          <TableCell>
                            <TextField fullWidth size="small" type="number" value={draft.maxHandoverTrucks}
                              onChange={(e) => setDrafts((all) => ({ ...all, [row.id]: { ...draft, maxHandoverTrucks: e.target.value } }))}
                              helperText={`Blank = ${effective.handovers}`} disabled={!isSuperAdmin} />
                          </TableCell>
                          <TableCell align="right">
                            <Button size="small" variant="outlined" onClick={() => saveCoordinator(row)} disabled={!isSuperAdmin || saving === row.id}>
                              {saving === row.id ? '…' : 'Save'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </SettingsSection>
        </Grid>
      </Grid>
    </Box>
  );
}
