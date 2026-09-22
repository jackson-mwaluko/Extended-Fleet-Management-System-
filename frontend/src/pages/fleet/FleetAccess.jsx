import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Chip, Grid, MenuItem, Stack, TextField, Typography,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Alert,
} from '@mui/material';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import VpnKeyIcon from '@mui/icons-material/VpnKeyOutlined';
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
  const [usersLoading, setUsersLoading] = useState(true);
  const searchTimer = useRef(null);

  const loadGrants = (userId) => api.get('/fleet/grants', { params: userId ? { userId } : {} }).then((r) => setGrants(r.data?.data || [])).catch(() => setGrants([]));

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
    </Box>
  );
}
