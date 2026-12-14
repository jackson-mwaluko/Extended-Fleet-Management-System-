import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Stack, Button, Checkbox, Tooltip, Alert, Switch, FormControlLabel, Chip, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, DialogContent, TextField, MenuItem, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import SyncIcon from '@mui/icons-material/SyncOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { alpha } from '@mui/material/styles';
import { SettingsSection, settingsPageSx, settingsTableSx, settingsPanelGrey } from '../settings/_ui.jsx';

// The roles you actually asked about, shown by default; every other role that
// has a Fleet bundle (workshop/fuel/tracking/compliance/exec tiers, etc.) is
// available behind "Show all roles" so this stays scannable day to day.
const CORE_ROLES = ['GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER', 'WORKSHOP_MANAGER', 'CUSTOM_ASSIGNABLE'];
const roleLabel = (role) => ({ GCEO: 'GCEO', GCFO: 'GCFO', GENERAL_MANAGER: 'GM' }[role] || pretty(role));
const permissionKind = (key) => /\.(approve|decide|authorize|release|override)$/.test(key) ? 'Approval' : /\.(view|viewlive|report|export)$/.test(key) ? 'View & export' : 'Operate & manage';

export default function RolePermissionMatrix({ embedded = false } = {}) {
  const { toast } = useToast();
  const [permissions, setPermissions] = useState([]);
  const [roles, setRoles] = useState([]);
  const [matrix, setMatrix] = useState({});
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [focus, setFocus] = useState('executive');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [pending, setPending] = useState({});
  const [syncing, setSyncing] = useState('');
  const [previewingRole, setPreviewingRole] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(null); // { role, key, description }
  const [syncPreview, setSyncPreview] = useState(null); // { role, toRevoke, toGrant, affectedUsers }

  const load = () => {
    setLoading(true);
    api.get('/fleet/permissions/role-matrix')
      .then((r) => {
        const data = r.data?.data || {};
        setPermissions(data.permissions || []);
        setRoles(data.roles || []);
        setMatrix(data.matrix || {});
      })
      .catch(() => toast.error('Could not load the role permission matrix'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(() => {
    const byCategory = new Map();
    for (const p of permissions) {
      if (kind !== 'all' && permissionKind(p.key) !== kind) continue;
      if (query && !`${p.description} ${p.key} ${p.category}`.toLowerCase().includes(query.toLowerCase())) continue;
      if (!byCategory.has(p.category)) byCategory.set(p.category, []);
      byCategory.get(p.category).push(p);
    }
    return Array.from(byCategory.entries());
  }, [permissions, query, kind]);

  const visibleRoles = useMemo(() => {
    if (focus === 'executive') return ['GCEO', 'GCFO', 'GENERAL_MANAGER'].filter((r) => roles.includes(r));
    if (focus === 'finance') return ['GCFO', 'FINANCE_MANAGER', 'GCEO', 'GENERAL_MANAGER', 'CUSTOM_ASSIGNABLE'].filter((r) => roles.includes(r));
    if (showAll) return roles;
    return CORE_ROLES.filter((r) => roles.includes(r));
  }, [roles, showAll, focus]);

  const isChecked = (role, key) => (matrix[role] || []).includes(key);

  const applyToggle = async (role, key, wasChecked) => {
    const cell = `${role}:${key}`;
    setPending((p) => ({ ...p, [cell]: true }));
    setMatrix((m) => ({
      ...m,
      [role]: wasChecked ? (m[role] || []).filter((k) => k !== key) : [...(m[role] || []), key],
    }));
    try {
      const { data } = await api.put('/fleet/permissions/role-matrix', { role, permission: key, enabled: !wasChecked });
      const n = data?.data?.usersUpdated ?? 0;
      toast.success(`${wasChecked ? 'Removed from' : 'Given to'} ${pretty(role)}${n ? ` — applied to ${n} ${n === 1 ? 'person' : 'people'} now` : ''}`);
    } catch (e) {
      // Revert on failure.
      setMatrix((m) => ({
        ...m,
        [role]: wasChecked ? [...(m[role] || []), key] : (m[role] || []).filter((k) => k !== key),
      }));
      toast.error(e.response?.data?.message || 'Could not update that permission');
    } finally {
      setPending((p) => ({ ...p, [cell]: false }));
    }
  };

  // Granting fires immediately (no risk); revoking asks first, since it can
  // take something away from people who already hold this role/bundle.
  const toggle = (role, key) => {
    const wasChecked = isChecked(role, key);
    if (!wasChecked) { applyToggle(role, key, false); return; }
    const perm = permissions.find((p) => p.key === key);
    setConfirmRevoke({ role, key, description: perm?.description || key });
  };

  const confirmRevokeNow = async () => {
    if (!confirmRevoke) return;
    const { role, key } = confirmRevoke;
    setConfirmRevoke(null);
    await applyToggle(role, key, true);
  };

  const openSyncPreview = async (role) => {
    setPreviewingRole(role);
    try {
      const { data } = await api.get(`/fleet/permissions/role-matrix/${role}/sync-preview`);
      setSyncPreview({ role, ...data.data });
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not preview this sync');
    } finally {
      setPreviewingRole('');
    }
  };

  const confirmSyncNow = async () => {
    if (!syncPreview) return;
    const { role } = syncPreview;
    setSyncPreview(null);
    setSyncing(role);
    try {
      const { data } = await api.post(`/fleet/permissions/role-matrix/${role}/sync`);
      const stale = data?.data?.staleRevoked || 0;
      toast.success(`Updated ${data?.data?.usersUpdated ?? 0} ${pretty(role)} user(s)${stale ? ` and removed ${stale} permission(s) left over from their old roles` : ''}`);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not sync this role');
    } finally {
      setSyncing('');
    }
  };

  const permLabel = (key) => permissions.find((p) => p.key === key)?.description || key;

  return (
    <Box sx={embedded ? settingsPageSx : { ...pageSx, ...settingsPageSx }}>
      {!embedded && (
        <Typography variant="h6" fontWeight={900} sx={{ mb: 2 }}>Role Permission Matrix</Typography>
      )}
      <SettingsSection
        title="Role access matrix"
        subtitle="Choose what each role can view, operate and approve. Executive module access is managed here alongside Fleet permissions."
        icon={GavelIcon}
        action={(
          <FormControlLabel
            control={<Switch size="small" disabled={focus !== 'all'} checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />}
            label="Show all roles"
          />
        )}
        dense
      >
        <Stack spacing={2} sx={{ mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            {[['GENERAL_MANAGER', 'Company operations', 'Assigned-company operations, safety, workshop and costs. Approval requires an explicit permission.'], ['GCEO', 'Business performance & risk', 'Fleet readiness, delivery performance, control tower and cross-company oversight.'], ['GCFO', 'Costs & financial oversight', 'Fuel, mileage, expenses, fines, insurance review and cargo reporting.']].map(([role, title, detail]) => (
              <Box key={role} sx={{ flex: 1, p: 2, borderRadius: 2, border: 1, borderColor: focus === 'executive' ? 'primary.light' : 'divider', bgcolor: 'background.paper' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography fontWeight={800}>{roleLabel(role)}</Typography>
                  <Chip size="small" variant="outlined" label={`${(matrix[role] || []).length} permissions`} />
                </Stack>
                <Typography variant="body2" fontWeight={700} sx={{ mt: 1 }}>{title}</Typography>
                <Typography variant="caption" color="text.secondary">{detail}</Typography>
              </Box>
            ))}
          </Stack>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
            <ToggleButtonGroup exclusive size="small" value={focus} onChange={(_e, value) => value && setFocus(value)} aria-label="Role focus">
              <ToggleButton value="executive">Leadership</ToggleButton><ToggleButton value="finance">Finance</ToggleButton><ToggleButton value="all">All teams</ToggleButton>
            </ToggleButtonGroup>
            <TextField size="small" label="Search permissions" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ flex: 1 }} />
            <TextField select size="small" label="Access type" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 180 }}>
              {['all', 'View & export', 'Operate & manage', 'Approval'].map((value) => <MenuItem key={value} value={value}>{value === 'all' ? 'All access types' : value}</MenuItem>)}
            </TextField>
          </Stack>
          <Alert severity="info">Executive defaults are for oversight. Approval and operational permissions must be granted separately. Company access still limits which records each person can see. A tick or untick applies at once to everyone who holds that role (they see it after a page refresh). Sync is only needed to re-apply a whole role.</Alert>
        </Stack>
        {loading ? (
          <Alert severity="info" sx={{ borderRadius: 2.5 }}>Loading…</Alert>
        ) : (
          <TableContainer sx={{ maxHeight: 640, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
            <Table stickyHeader size="small" sx={{
              ...settingsTableSx,
              // Solid header and first column, so nothing shows through them when scrolling sideways.
              '& .MuiTableHead-root .MuiTableCell-root': {
                ...settingsTableSx['& .MuiTableHead-root .MuiTableCell-root'],
                bgcolor: 'background.paper',
                backgroundImage: (t) => `linear-gradient(${alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24)}, ${alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24)})`,
              },
              '& .MuiTableHead-root .MuiTableCell-root:first-of-type': { left: 0, zIndex: 4, textAlign: 'left' },
              '& .MuiTableBody-root .MuiTableCell-root:first-of-type': { bgcolor: 'background.paper', backgroundImage: (t) => `linear-gradient(${settingsPanelGrey(t)}, ${settingsPanelGrey(t)})` },
            }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, minWidth: 260, bgcolor: (t) => settingsPanelGrey(t) }}>
                    Permission
                  </TableCell>
                  {visibleRoles.map((role) => (
                    <TableCell key={role} align="center" sx={{ minWidth: 96 }}>
                      <Stack alignItems="center" spacing={0.25}>
                        <Typography variant="caption" fontWeight={800}>{roleLabel(role)}</Typography>
                        <Tooltip title={`Review & apply to existing ${pretty(role)} users`}>
                          <span>
                            <Button
                              size="small" variant="text" onClick={() => openSyncPreview(role)}
                              disabled={syncing === role || previewingRole === role}
                              startIcon={<SyncIcon sx={{ fontSize: 14 }} />}
                              sx={{ minWidth: 0, px: 0.75, fontSize: 11 }}
                            >
                              {previewingRole === role ? '…' : 'Sync'}
                            </Button>
                          </span>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {categories.map(([category, perms]) => (
                  <Fragment key={category}>
                    <TableRow>
                      <TableCell
                        colSpan={visibleRoles.length + 1}
                        sx={{ bgcolor: (t) => settingsPanelGrey(t), fontWeight: 800, position: 'sticky', left: 0 }}
                      >
                        {category}
                      </TableCell>
                    </TableRow>
                    {perms.map((p) => (
                      <TableRow key={p.key} hover>
                        <TableCell sx={{ position: 'sticky', left: 0, zIndex: 1, bgcolor: (t) => settingsPanelGrey(t) }}>
                          <Tooltip title={p.key} placement="right">
                            <Stack spacing={0.5}><Typography variant="body2">{p.description}</Typography><Typography variant="caption" color={permissionKind(p.key) === 'Approval' ? 'warning.main' : 'text.secondary'}>{permissionKind(p.key)}</Typography></Stack>
                          </Tooltip>
                        </TableCell>
                        {visibleRoles.map((role) => (
                          <TableCell key={role} align="center">
                            <Checkbox
                              size="small"
                              checked={isChecked(role, p.key)}
                              disabled={!!pending[`${role}:${p.key}`] || (p.roles && !p.roles.includes(role))}
                              inputProps={{ 'aria-label': `${roleLabel(role)}: ${p.description}` }}
                              onChange={() => toggle(role, p.key)}
                            />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            {!categories.length && <Typography sx={{ p: 3 }} color="text.secondary">No permissions match these filters.</Typography>}
          </TableContainer>
        )}
      </SettingsSection>

      <Dialog open={!!confirmRevoke} onClose={() => setConfirmRevoke(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <WarningAmberIcon color="warning" fontSize="small" /> Remove this permission?
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Remove <b>{confirmRevoke?.description}</b> from <b>{pretty(confirmRevoke?.role || '')}</b>?
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Everyone who holds this role loses it straight away (after their next page refresh). Extra access given to one person on the Fleet Access screen is kept.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRevoke(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmRevokeNow}>Remove</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!syncPreview} onClose={() => setSyncPreview(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <WarningAmberIcon color="warning" fontSize="small" /> Apply {pretty(syncPreview?.role || '')} to existing users?
        </DialogTitle>
        <DialogContent>
          {syncPreview && (
            <Stack spacing={1.5}>
              <Typography variant="body2">
                This will update <b>{syncPreview.affectedUsers?.length || 0}</b> existing {pretty(syncPreview.role)} user(s):
              </Typography>
              {!!syncPreview.affectedUsers?.length && (
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {syncPreview.affectedUsers.map((u) => <Chip key={u.id} size="small" label={u.email} />)}
                </Stack>
              )}
              {!!syncPreview.toRevoke?.length && (
                <Box>
                  <Typography variant="body2" fontWeight={800} color="error.main">Will be removed:</Typography>
                  <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                    {syncPreview.toRevoke.map((k) => <Typography key={k} variant="caption" color="text.secondary">• {permLabel(k)}</Typography>)}
                  </Stack>
                </Box>
              )}
              {!!syncPreview.toGrant?.length && (
                <Box>
                  <Typography variant="body2" fontWeight={800}>Permissions to apply ({syncPreview.toGrant.length})</Typography>
                  <Box sx={{ maxHeight: 180, overflowY: 'auto', mt: 0.5 }}>
                    {syncPreview.toGrant.map((key) => <Typography display="block" key={key} variant="caption" color="text.secondary">{permLabel(key)}</Typography>)}
                  </Box>
                </Box>
              )}
              {!syncPreview.affectedUsers?.length && (
                <Alert severity="info" sx={{ borderRadius: 2 }}>No existing users currently hold this role/bundle — nothing to change.</Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSyncPreview(null)}>Cancel</Button>
          <Button
            color={syncPreview?.toRevoke?.length ? 'error' : 'primary'}
            variant="contained"
            disabled={!syncPreview?.affectedUsers?.length}
            onClick={confirmSyncNow}
          >
            Apply
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
