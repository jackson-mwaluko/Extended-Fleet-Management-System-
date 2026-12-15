import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Chip, Grid, InputAdornment, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, Alert,
  Checkbox, FormControlLabel, Divider, Accordion, AccordionSummary, AccordionDetails,
} from '@mui/material';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import VpnKeyIcon from '@mui/icons-material/VpnKeyOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { SearchableUserSelect } from '../../components/fleet/SearchableUserSelect.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { SettingsSection, settingsPageSx } from '../settings/_ui.jsx';
import { PersonAccessCard, RevokeDialog, RolePicker, fullName, peopleWithAccess, roleLabel } from '../../components/fleet/access/RoleAccess.jsx';

const SPECIAL_CARGO_DUTIES = {
  LOADING_OFFICER: 'Can see every allocated truck in the selected company and record loading.',
  OFFLOADING_OFFICER: 'Can see every loaded or in-transit truck in the selected company and record offloading.',
  FLEET_ASSET_OFFICER: 'Can add trucks and trailers, one by one or by bulk upload, and sees the Fleet Register (totals, what was added and when). Compliance is told about every new one.',
  DRIVER_POOL_OFFICER: 'Can add drivers, create their logins, and put drivers in or take them out of the reserve pool that every TC can pick from. Usually given to a TC.',
};

/**
 * Active grants as people: who holds access, for which companies, and the
 * permissions grouped by area. Exported for the tests.
 */
export function grantsByPerson(grants, catalogPermissions = []) {
  const meta = new Map(catalogPermissions.map((p) => [p.key, p]));
  const people = new Map();
  for (const g of grants.filter((x) => x.isActive)) {
    const key = g.userId || 'unknown';
    if (!people.has(key)) people.set(key, { userId: g.userId, user: g.user || null, grants: [], scopes: new Set() });
    const person = people.get(key);
    person.grants.push({ ...g, description: meta.get(g.permission)?.description || null, category: meta.get(g.permission)?.category || 'Other' });
    person.scopes.add(g.companyId ? (g.companyName || 'One company') : 'All companies');
  }
  return [...people.values()].map((p) => ({ ...p, scopes: [...p.scopes] })).sort((a, b) => b.grants.length - a.grants.length);
}

export default function FleetAccess({ embedded = false } = {}) {
  const { toast } = useToast();
  const ask = usePrompt();
  const [catalog, setCatalog] = useState({ permissions: [], bundles: {} });
  const [users, setUsers] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [grants, setGrants] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [revoking, setRevoking] = useState(null);
  const [form, setForm] = useState({ userId: '', bundle: '', companyId: '' });
  const [branches, setBranches] = useState([]);
  const [delegations, setDelegations] = useState([]);
  const [delegation, setDelegation] = useState({ companyId: '', branchId: '', canLoad: true, canOffload: false, effectiveFrom: '', effectiveTo: '', reason: '' });
  const [simulation, setSimulation] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [usersLoading, setUsersLoading] = useState(true);
  const searchTimer = useRef(null);

  // Grants and the roles behind them, always for everyone: the selected person is highlighted, not filtered.
  const loadGrants = () => Promise.all([
    api.get('/fleet/grants').then((r) => setGrants(r.data?.data || [])).catch(() => setGrants([])),
    api.get('/fleet/bundle-assignments', { _silent: true }).then((r) => setAssignments(r.data?.data || [])).catch(() => setAssignments([])),
  ]);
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
    api.get('/companies', { params: { view: 'switcher' } }).then((r) => setCompanies(r.data?.data || [])).catch(() => setCompanies([]));
    loadGrants();
  }, [loadUsers]);

  const selectedUser = useMemo(() => users.find((u) => u.id === form.userId) || null, [users, form.userId]);
  const bundleNames = useMemo(() => {
    const names = Object.keys(catalog.bundles || {});
    const special = Object.keys(SPECIAL_CARGO_DUTIES).filter((name) => names.includes(name));
    return [...special, ...names.filter((name) => !special.includes(name))];
  }, [catalog.bundles]);

  const activeGrants = grants.filter((g) => g.isActive);
  const [peopleQuery, setPeopleQuery] = useState('');
  const people = useMemo(() => peopleWithAccess(grants, assignments, catalog.bundles || {}, catalog.permissions || []), [grants, assignments, catalog]);
  const heldBySelected = useMemo(() => assignments.filter((a) => a.userId === form.userId), [assignments, form.userId]);
  const shownPeople = useMemo(() => {
    const q = peopleQuery.trim().toLowerCase();
    let list = q ? people.filter((p) => [fullName(p.user), p.user?.email, p.user?.role, ...p.roles.map((a) => roleLabel(a.bundle)), ...p.extras.map((g) => `${g.permission} ${g.description || ''}`)].join(' ').toLowerCase().includes(q)) : people;
    // The person picked on the left comes first.
    if (form.userId) list = [...list.filter((p) => p.userId === form.userId), ...list.filter((p) => p.userId !== form.userId)];
    return list;
  }, [people, peopleQuery, form.userId]);

  const assign = async () => {
    if (!form.userId || !form.bundle) return toast.error('Pick a person and a role');
    try {
      await api.post('/fleet/grants', { userId: form.userId, bundle: form.bundle, companyId: form.companyId || null });
      toast.success(`${roleLabel(form.bundle)} given to ${selectedUser ? fullName(selectedUser) : 'the person'}`);
      setForm((f) => ({ ...f, bundle: '' }));
      loadGrants();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not grant access'); }
  };

  // Revoke a role, one permission, or everything, after the dialog asks why.
  const confirmRevoke = async (reason) => {
    const t = revoking;
    try {
      if (t.kind === 'role') {
        const { data } = await api.delete(`/fleet/bundle-assignments/${t.assignment.id}`, { data: { reason } });
        toast.success(`${roleLabel(t.assignment.bundle)} revoked${data.data?.kept ? ` · ${data.data.kept} permissions kept by another role` : ''}`);
      } else if (t.kind === 'permission') {
        await api.delete(`/fleet/grants/${t.grant.id}`, { data: { reason } });
        toast.success('Permission revoked');
      } else {
        const { data } = await api.post('/fleet/grants/revoke-all', { userId: t.person.userId, reason });
        toast.success(`All access revoked · ${data.data?.roles || 0} roles, ${data.data?.permissions || 0} permissions`);
      }
      setRevoking(null);
      loadGrants();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not revoke'); }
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
    const reason = await ask({ title: 'Revoke delegated access?', label: 'Why is it being revoked?', required: true, confirmLabel: 'Revoke', tone: 'danger' });
    if (!reason) return;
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
          <SettingsSection title="Give a role" subtitle="Pick a person, the companies, then the role. Roles they already hold are locked." icon={VpnKeyIcon} dense>
            <Stack spacing={2}>
              <SearchableUserSelect
                users={users}
                value={form.userId}
                onChange={(userId) => {
                  setForm((f) => ({ ...f, userId, bundle: '' }));
                  loadDelegations(userId);
                  setSimulation(null);
                }}
                onSearch={handleUserSearch}
                loading={usersLoading}
                label="Person"
                placeholder="Search by name, email, role, or company…"
              />
              {selectedUser && (
                <Box sx={{ p: 1.25, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.18) }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{fullName(selectedUser)}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: heldBySelected.length ? 0.75 : 0 }}>
                    {roleLabel(selectedUser.role)}{heldBySelected.length ? ` · holds ${heldBySelected.length} ${heldBySelected.length === 1 ? 'role' : 'roles'} here` : ' · no extra roles yet'}
                  </Typography>
                  {!!heldBySelected.length && (
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {heldBySelected.map((a) => <Chip key={a.id} size="small" label={`${roleLabel(a.bundle)} · ${a.companyId ? a.companyName || 'One company' : 'All companies'}`} sx={{ fontWeight: 750, bgcolor: 'background.paper' }} />)}
                    </Stack>
                  )}
                </Box>
              )}
              <Box>
                <Typography sx={{ fontSize: 11.5, fontWeight: 850, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>For which companies</Typography>
                <ToggleButtonGroup exclusive fullWidth size="small" value={form.companyId ? 'one' : 'all'}
                  onChange={(_e, v) => v && setForm((f) => ({ ...f, companyId: v === 'all' ? '' : (f.companyId || companies[0]?.id || ''), bundle: '' }))}
                  sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 800, borderRadius: '12px', gap: 0.75 } }}>
                  <ToggleButton value="all"><PublicIcon sx={{ fontSize: 17 }} />All companies</ToggleButton>
                  <ToggleButton value="one"><BusinessIcon sx={{ fontSize: 17 }} />One company</ToggleButton>
                </ToggleButtonGroup>
                {!!form.companyId && (
                  <TextField select fullWidth size="small" label="Company" value={form.companyId} onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value, bundle: '' }))} sx={{ mt: 1 }}>
                    {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                  </TextField>
                )}
              </Box>
              <RolePicker bundleNames={bundleNames} bundles={catalog.bundles || {}} value={form.bundle} onChange={(bundle) => setForm((f) => ({ ...f, bundle }))}
                held={form.userId ? heldBySelected : null} companyId={form.companyId || null} disabled={!form.userId} />
              {SPECIAL_CARGO_DUTIES[form.bundle] && (
                <Alert severity="info" sx={{ borderRadius: 2 }}>{SPECIAL_CARGO_DUTIES[form.bundle]} This works even when the person is a Transport Coordinator.</Alert>
              )}
              {form.bundle && !SPECIAL_CARGO_DUTIES[form.bundle] && (
                <Box sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={800}>{(catalog.bundles[form.bundle] || []).length} permissions in {roleLabel(form.bundle)}</Typography>
                  <Box sx={{ mt: 0.75, display: 'flex', flexWrap: 'wrap', gap: 0.5, maxHeight: 140, overflowY: 'auto' }}>
                    {(catalog.bundles[form.bundle] || []).map((p) => <Chip key={p} size="small" variant="outlined" label={p} />)}
                  </Box>
                </Box>
              )}
              <Stack direction="row" spacing={1}>
                <Button fullWidth variant="contained" disableElevation onClick={assign} disabled={!form.userId || !form.bundle}
                  sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, height: 42 }}>
                  {form.bundle && selectedUser ? `Give ${roleLabel(form.bundle)} to ${selectedUser.firstName || fullName(selectedUser)}` : 'Give role'}
                </Button>
                <Tooltip title="Preview what this person would see">
                  <span><Button variant="outlined" onClick={simulate} disabled={!form.userId || simulating} sx={{ borderRadius: '12px', height: 42, minWidth: 48 }} aria-label="Preview effective access"><VisibilityIcon /></Button></span>
                </Tooltip>
              </Stack>
            </Stack>
          </SettingsSection>
        </Grid>

        <Grid item xs={12} md={7}>
          <SettingsSection
            title="Who has access"
            subtitle="Each person's roles. Revoke a whole role at once, or everything."
            icon={AdminPanelSettingsIcon}
            action={<Chip size="small" label={`${people.length} ${people.length === 1 ? 'person' : 'people'} · ${assignments.length} roles · ${activeGrants.length} permissions`} color="primary" variant="outlined" />}
            dense
          >
            {!people.length ? (
              <Alert severity="info">Nobody has extra fleet access yet.</Alert>
            ) : (
              <>
                {people.length > 3 && (
                  <TextField fullWidth size="small" placeholder="Search a person, a role or a permission…" value={peopleQuery} onChange={(e) => setPeopleQuery(e.target.value)} sx={{ mb: 1.25 }}
                    inputProps={{ 'aria-label': 'Search people with access' }}
                    InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
                )}
                <Stack spacing={1} sx={{ maxHeight: 640, overflowY: 'auto', pr: 0.5, '& > *': { flexShrink: 0 } }}>
                  {shownPeople.map((person) => (
                    <PersonAccessCard key={person.userId || 'unknown'} person={person} selected={person.userId === form.userId}
                      onRevokeRole={(p, assignment) => setRevoking({ kind: 'role', person: p, assignment })}
                      onRevokePermission={(p, grant) => setRevoking({ kind: 'permission', person: p, grant })}
                      onRevokeAll={(p) => setRevoking({ kind: 'all', person: p })} />
                  ))}
                  {!shownPeople.length && <Typography sx={{ py: 3, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>Nobody matches.</Typography>}
                </Stack>
              </>
            )}
          </SettingsSection>
        </Grid>
      </Grid>
      <RevokeDialog target={revoking} onClose={() => setRevoking(null)} onConfirm={confirmRevoke} />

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
            {!delegations.length ? <Alert severity="info" >No delegated cargo access{form.userId ? ' for this user' : ''}.</Alert> : (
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
