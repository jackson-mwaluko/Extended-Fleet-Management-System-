import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Chip, Grid, MenuItem, Stack, TextField, Typography,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Alert,
  Checkbox, FormControlLabel, Divider, Accordion, AccordionSummary, AccordionDetails,
} from '@mui/material';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import VpnKeyIcon from '@mui/icons-material/VpnKeyOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { SearchableUserSelect } from '../../components/fleet/SearchableUserSelect.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { SettingsSection, settingsPageSx, settingsTableSx, settingsPanelGrey } from '../settings/_ui.jsx';

const SPECIAL_CARGO_DUTIES = {
  LOADING_OFFICER: 'Can see every allocated truck in the selected company and record loading.',
  OFFLOADING_OFFICER: 'Can see every loaded or in-transit truck in the selected company and record offloading.',
};

export default function FleetAccess({ embedded = false } = {}) {
  const { toast } = useToast();
  const [catalog, setCatalog] = useState({ permissions: [], bundles: {} });
  const [users, setUsers] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [grants, setGrants] = useState([]);
  const [form, setForm] = useState({ userId: '', bundle: '', companyId: '' });
  const [branches, setBranches] = useState([]);
  const [delegations, setDelegations] = useState([]);
  const [delegation, setDelegation] = useState({ companyId: '', branchId: '', canLoad: true, canOffload: false, effectiveFrom: '', effectiveTo: '', reason: '' });
  const [simulation, setSimulation] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [usersLoading, setUsersLoading] = useState(true);
  const searchTimer = useRef(null);

  const loadGrants = (userId) => api.get('/fleet/grants', { params: userId ? { userId } : {} }).then((r) => setGrants(r.data?.data || [])).catch(() => setGrants([]));
  const loadDelegations = (userId) => api.get('/fleet/delegations', { params: userId ? { userId } : {} }).then((r) => setDelegations(r.data?.data || [])).catch(() => setDelegations([]));

  const loadUsers = useCallback(async (search) => {
    setUsersLoading(true);
    try {
      const q = search?.trim();
      const { data } = await api.get('/users', { params: q ? { search: q } : undefined, _silent: true });
      setUsers(data.data || data.rows || []);
    } catch {
      setUsers([]);
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const handleUserSearch = useCallback((query) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => loadUsers(query), 280);
  }, [loadUsers]);

  useEffect(() => {
    api.get('/fleet/permissions/catalog').then((r) => setCatalog(r.data?.data || { permissions: [], bundles: {} })).catch(() => {});
    loadUsers();
    api.get('/companies').then((r) => setCompanies(r.data?.data || [])).catch(() => setCompanies([]));
    loadGrants();
  }, [loadUsers]);

  const selectedUser = useMemo(() => users.find((u) => u.id === form.userId) || null, [users, form.userId]);
  const bundleNames = useMemo(() => {
    const names = Object.keys(catalog.bundles || {});
    const special = Object.keys(SPECIAL_CARGO_DUTIES).filter((name) => names.includes(name));
    return [...special, ...names.filter((name) => !special.includes(name))];
  }, [catalog.bundles]);

  const activeGrants = grants.filter((g) => g.isActive);

  const assign = async () => {
    if (!form.userId || !form.bundle) return toast.error('Pick a user and a role bundle');
    try {
      await api.post('/fleet/grants', { userId: form.userId, bundle: form.bundle, companyId: form.companyId || null });
      toast.success('Access granted');
      loadGrants(form.userId);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not grant access'); }
  };

  const revoke = async (id) => {
    try {
      await api.delete(`/fleet/grants/${id}`);
      toast.success('Revoked');
      loadGrants(form.userId);
    } catch {
      toast.error('Could not revoke');
    }
  };

  const loadBranches = async (companyId) => {
    setBranches([]);
    if (!companyId) return;
    try { const { data } = await api.get('/fleet/delegations/branches', { params: { companyId }, _silent: true }); setBranches(data?.data || []); } catch { setBranches([]); }
  };

  const delegate = async () => {
    if (!form.userId) return toast.error('Pick a user first');
    try {
      await api.post('/fleet/delegations', { ...delegation, userId: form.userId, branchId: delegation.branchId || null });
      toast.success('Temporary cargo access granted');
      setDelegation((value) => ({ ...value, reason: '' }));
      loadDelegations(form.userId);
      setSimulation(null);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not grant temporary access'); }
  };

  const revokeDelegation = async (id) => {
    const reason = window.prompt('Why is this delegated access being revoked?');
    if (!reason?.trim()) return;
    try { await api.post(`/fleet/delegations/${id}/revoke`, { reason }); toast.success('Delegated access revoked'); loadDelegations(form.userId); setSimulation(null); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not revoke delegated access'); }
  };

  const simulate = async () => {
    if (!form.userId) return toast.error('Pick a user to preview');
    setSimulating(true);
    try {
      const { data } = await api.post('/fleet/permissions/simulate', { userId: form.userId, role: form.bundle || selectedUser?.role, companyId: form.companyId || null, branchId: delegation.branchId || null }, { _silent: true });
      setSimulation(data?.data || null);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not build permission preview'); }
    finally { setSimulating(false); }
  };

  return (
    <Box sx={embedded ? settingsPageSx : { ...pageSx, ...settingsPageSx }}>
      {!embedded && (
        <Typography variant="h6" fontWeight={900} sx={{ mb: 2 }}>Fleet access grants</Typography>
      )}

      <Grid container spacing={2.5}>
        <Grid item xs={12} md={5}>
          <SettingsSection title="Assign role or cargo duty" subtitle="Choose a person, what they may do, and the company scope." icon={VpnKeyIcon} dense>
            <Stack spacing={2}>
              <SearchableUserSelect
                users={users}
                value={form.userId}
                onChange={(userId) => {
                  setForm((f) => ({ ...f, userId }));
                  loadGrants(userId);
                  loadDelegations(userId);
                  setSimulation(null);
                }}
                onSearch={handleUserSearch}
                loading={usersLoading}
                label="User"
                placeholder="Search by name, email, role, or company…"
                helperText="Type to search — matches name, email, job title, and company"
              />
              <TextField select size="small" label="Role or special duty" value={form.bundle} onChange={(e) => setForm((f) => ({ ...f, bundle: e.target.value }))}>
                <MenuItem value="">— Select bundle —</MenuItem>
                {bundleNames.map((b) => (
                  <MenuItem key={b} value={b}>
                    {pretty(b)}{SPECIAL_CARGO_DUTIES[b] ? ' — all company trucks' : ` (${catalog.bundles[b].length} permissions)`}
                  </MenuItem>
                ))}
              </TextField>
              {SPECIAL_CARGO_DUTIES[form.bundle] && (
                <Alert severity="info" sx={{ borderRadius: 2.5 }}>
                  {SPECIAL_CARGO_DUTIES[form.bundle]} This works even when the person is a Transport Coordinator.
                </Alert>
              )}
              <TextField select size="small" label="Company scope" value={form.companyId} onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value }))}>
                <MenuItem value="">All companies (group)</MenuItem>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
              <Button variant="contained" onClick={assign} disabled={!form.userId || !form.bundle}>Grant access</Button>
              <Button variant="outlined" startIcon={<VisibilityIcon />} onClick={simulate} disabled={!form.userId || simulating}>{simulating ? 'Building preview…' : 'Preview effective access'}</Button>
            </Stack>
            {form.bundle && (
              <Box sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: (t) => settingsPanelGrey(t), border: 1, borderColor: 'divider' }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>Permissions in this bundle</Typography>
                <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {(catalog.bundles[form.bundle] || []).map((p) => <Chip key={p} size="small" variant="outlined" label={p} />)}
                </Box>
              </Box>
            )}
          </SettingsSection>
        </Grid>

        <Grid item xs={12} md={7}>
          <SettingsSection
            title="Current grants"
            subtitle={selectedUser ? `${selectedUser.firstName} ${selectedUser.lastName}` : 'All active grants'}
            icon={AdminPanelSettingsIcon}
            action={<Chip size="small" label={`${activeGrants.length} active`} color="primary" variant="outlined" />}
            dense
          >
            {!activeGrants.length ? (
              <Alert severity="info" sx={{ borderRadius: 2.5 }}>No active grants{form.userId ? ' for this user' : ''}.</Alert>
            ) : (
              <TableContainer sx={{ maxHeight: 420, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
                <Table stickyHeader size="small" sx={settingsTableSx}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Permission</TableCell>
                      <TableCell sx={{ width: 120 }}>Scope</TableCell>
                      <TableCell align="right" sx={{ width: 96 }}>Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {activeGrants.map((g) => (
                      <TableRow key={g.id} hover>
                        <TableCell><Typography variant="caption" sx={{ fontFamily: 'monospace' }}>{g.permission}</Typography></TableCell>
                        <TableCell>{g.companyId ? <Chip size="small" label="Company" /> : <Chip size="small" color="primary" label="Group" />}</TableCell>
                        <TableCell align="right">
                          <Button size="small" color="error" variant="outlined" onClick={() => revoke(g.id)}>Revoke</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </SettingsSection>
        </Grid>
      </Grid>

      <Grid container spacing={2.5} sx={{ mt: 0.25 }}>
        <Grid item xs={12} md={5}>
          <SettingsSection title="Temporary loading / offloading access" subtitle="Grant a dated duty for one company or branch. It expires automatically." icon={ScheduleIcon} dense>
            <Stack spacing={1.6}>
              <TextField select size="small" label="Company *" value={delegation.companyId} onChange={(e) => { const companyId = e.target.value; setDelegation((d) => ({ ...d, companyId, branchId: '' })); loadBranches(companyId); }}>
                <MenuItem value="">— Select company —</MenuItem>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Branch scope" value={delegation.branchId} disabled={!delegation.companyId} onChange={(e) => setDelegation((d) => ({ ...d, branchId: e.target.value }))}>
                <MenuItem value="">All branches in company</MenuItem>
                {branches.map((branch) => <MenuItem key={branch.id} value={branch.id}>{branch.name}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={1}>
                <FormControlLabel control={<Checkbox checked={delegation.canLoad} onChange={(e) => setDelegation((d) => ({ ...d, canLoad: e.target.checked }))} />} label="Loading" />
                <FormControlLabel control={<Checkbox checked={delegation.canOffload} onChange={(e) => setDelegation((d) => ({ ...d, canOffload: e.target.checked }))} />} label="Offloading" />
              </Stack>
              <TextField size="small" type="datetime-local" label="Starts *" InputLabelProps={{ shrink: true }} value={delegation.effectiveFrom} onChange={(e) => setDelegation((d) => ({ ...d, effectiveFrom: e.target.value }))} />
              <TextField size="small" type="datetime-local" label="Expires *" InputLabelProps={{ shrink: true }} value={delegation.effectiveTo} onChange={(e) => setDelegation((d) => ({ ...d, effectiveTo: e.target.value }))} />
              <TextField size="small" multiline minRows={2} label="Reason for access *" value={delegation.reason} onChange={(e) => setDelegation((d) => ({ ...d, reason: e.target.value }))} />
              <Button variant="contained" onClick={delegate} disabled={!form.userId || !delegation.companyId || !delegation.effectiveFrom || !delegation.effectiveTo || !delegation.reason.trim() || (!delegation.canLoad && !delegation.canOffload)}>Grant temporary access</Button>
            </Stack>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} md={7}>
          <SettingsSection title="Delegated access & audit history" subtitle="Scheduled, active, expired and revoked responsibilities remain visible." icon={AdminPanelSettingsIcon} dense>
            {!delegations.length ? <Alert severity="info" sx={{ borderRadius: 2.5 }}>No delegated cargo access{form.userId ? ' for this user' : ''}.</Alert> : (
              <Stack spacing={1}>
                {delegations.map((item) => (
                  <Accordion key={item.id} disableGutters elevation={0} sx={{ border: 1, borderColor: 'divider', borderRadius: '12px !important', '&:before': { display: 'none' } }}>
                    <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ width: '100%' }}>
                        <Chip size="small" color={item.status === 'ACTIVE' ? 'success' : item.status === 'SCHEDULED' ? 'info' : 'default'} label={item.status} />
                        <Typography fontWeight={800}>{[item.canLoad && 'Loading', item.canOffload && 'Offloading'].filter(Boolean).join(' + ')}</Typography>
                        <Typography variant="caption" color="text.secondary">{new Date(item.effectiveFrom).toLocaleString()} → {new Date(item.effectiveTo).toLocaleString()}</Typography>
                      </Stack>
                    </AccordionSummary>
                    <AccordionDetails>
                      <Typography variant="body2"><b>Reason:</b> {item.reason}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">Granted by {item.grantedBy ? `${item.grantedBy.firstName || ''} ${item.grantedBy.lastName || ''}`.trim() || item.grantedBy.email : item.grantedById}</Typography>
                      {item.status === 'ACTIVE' || item.status === 'SCHEDULED' ? <Button size="small" color="error" sx={{ mt: 1 }} onClick={() => revokeDelegation(item.id)}>Revoke now</Button> : null}
                      <Divider sx={{ my: 1.5 }} />
                      <Typography variant="caption" fontWeight={800}>Full audit history</Typography>
                      {(item.history || []).map((event) => <Typography key={event.id} variant="caption" display="block" color="text.secondary">{new Date(event.createdAt).toLocaleString()} · {event.action} · {event.actor ? `${event.actor.firstName || ''} ${event.actor.lastName || ''}`.trim() || event.actor.email : event.actorId || 'System'}{event.reason ? ` · ${event.reason}` : ''}</Typography>)}
                    </AccordionDetails>
                  </Accordion>
                ))}
              </Stack>
            )}
          </SettingsSection>
        </Grid>
      </Grid>

      {simulation && (
        <Box sx={{ mt: 2.5 }}>
          <SettingsSection title="Permission simulator" subtitle={`Preview for ${simulation.user?.firstName || ''} ${simulation.user?.lastName || ''} as ${pretty(simulation.proposedRole)}`} icon={VisibilityIcon} dense>
            <Alert severity="info" sx={{ mb: 2, borderRadius: 2.5 }}>This is a read-only preview. No role or access has been saved.</Alert>
            <Grid container spacing={2}>
              <Grid item xs={12} md={4}><Typography fontWeight={850}>Visible modules</Typography><Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: .6 }}>{(simulation.modules || []).map((m) => <Chip key={m} size="small" color="primary" variant="outlined" label={m} />)}</Box></Grid>
              <Grid item xs={12} md={4}><Typography fontWeight={850}>Buttons / actions</Typography><Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{simulation.buttons?.length || 0} allowed actions</Typography><Box sx={{ mt: .5, maxHeight: 150, overflow: 'auto' }}>{(simulation.buttons || []).map((b) => <Typography key={b.key} variant="caption" display="block">• {b.label}</Typography>)}</Box></Grid>
              <Grid item xs={12} md={4}><Typography fontWeight={850}>Records in scope</Typography><Stack spacing={.5} sx={{ mt: 1 }}><Typography variant="body2">Companies: {simulation.scope?.companies?.length || 0}</Typography><Typography variant="body2">Branches: {simulation.scope?.branches?.length || 0}</Typography><Typography variant="body2">Trucks: {simulation.scope?.trucks?.count || 0}</Typography><Typography variant="body2">Trips: {simulation.scope?.records?.trips || 0}</Typography><Typography variant="body2">Cargo movements: {simulation.scope?.records?.cargoMovements || 0}</Typography></Stack></Grid>
            </Grid>
            {!!simulation.scope?.trucks?.samples?.length && <><Divider sx={{ my: 2 }} /><Typography fontWeight={850}>Example visible trucks</Typography><Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: .7 }}>{simulation.scope.trucks.samples.map((truck) => <Chip key={truck.id} size="small" label={`${truck.registrationNumber} · ${pretty(truck.status)}`} />)}</Box></>}
          </SettingsSection>
        </Box>
      )}
    </Box>
  );
}
