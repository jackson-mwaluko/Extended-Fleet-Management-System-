import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Stack, Button, Checkbox, Tooltip, Alert, Switch, FormControlLabel, Chip,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer,
  Dialog, DialogTitle, DialogContent, DialogActions,
} from '@mui/material';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import SyncIcon from '@mui/icons-material/SyncOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { SettingsSection, settingsPageSx, settingsTableSx, settingsPanelGrey } from '../settings/_ui.jsx';

// The roles you actually asked about, shown by default; every other role that
// has a Fleet bundle (workshop/fuel/tracking/compliance/exec tiers, etc.) is
// available behind "Show all roles" so this stays scannable day to day.
const CORE_ROLES = ['DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'COMPLIANCE_MANAGER', 'CUSTOM_ASSIGNABLE'];

export default function RolePermissionMatrix({ embedded = false } = {}) {
  const { toast } = useToast();
  const [permissions, setPermissions] = useState([]);
  const [roles, setRoles] = useState([]);
  const [matrix, setMatrix] = useState({});
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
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
      if (!byCategory.has(p.category)) byCategory.set(p.category, []);
      byCategory.get(p.category).push(p);
    }
    return Array.from(byCategory.entries());
  }, [permissions]);

  const visibleRoles = useMemo(() => {
    if (showAll) return roles;
    return CORE_ROLES.filter((r) => roles.includes(r));
  }, [roles, showAll]);

  const isChecked = (role, key) => (matrix[role] || []).includes(key);

  const applyToggle = async (role, key, wasChecked) => {
    setMatrix((m) => ({
      ...m,
      [role]: wasChecked ? (m[role] || []).filter((k) => k !== key) : [...(m[role] || []), key],
    }));
    try {
      await api.put('/fleet/permissions/role-matrix', { role, permission: key, enabled: !wasChecked });
    } catch (e) {
      // Revert on failure.
      setMatrix((m) => ({
        ...m,
        [role]: wasChecked ? [...(m[role] || []), key] : (m[role] || []).filter((k) => k !== key),
      }));
      toast.error(e.response?.data?.message || 'Could not update that permission');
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
      toast.success(`Updated ${data?.data?.usersUpdated ?? 0} ${pretty(role)} user(s)`);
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
        title="Fleet permissions by role"
        subtitle="Tick what each role can see and do. Changes apply to every new user of that role immediately; use Sync to also update existing users."
        icon={GavelIcon}
        action={(
          <FormControlLabel
            control={<Switch size="small" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />}
            label="Show all roles"
          />
        )}
        dense
      >
        {loading ? (
          <Alert severity="info" sx={{ borderRadius: 2.5 }}>Loading…</Alert>
        ) : (
          <TableContainer sx={{ maxHeight: 640, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
            <Table stickyHeader size="small" sx={settingsTableSx}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, minWidth: 260, bgcolor: (t) => settingsPanelGrey(t) }}>
                    Permission
                  </TableCell>
                  {visibleRoles.map((role) => (
                    <TableCell key={role} align="center" sx={{ minWidth: 96 }}>
                      <Stack alignItems="center" spacing={0.25}>
                        <Typography variant="caption" fontWeight={800}>{pretty(role)}</Typography>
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
                            <Typography variant="body2">{p.description}</Typography>
                          </Tooltip>
                        </TableCell>
                        {visibleRoles.map((role) => (
                          <TableCell key={role} align="center">
                            <Checkbox
                              size="small"
                              checked={isChecked(role, p.key)}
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
            This changes what new users of this role get immediately. Anyone who already holds it keeps it until you press Sync for this role.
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
              {!!syncPreview.revokedPermissions?.length && (
                <Box>
                  <Typography variant="body2" fontWeight={800} color="error.main">Will be removed:</Typography>
                  <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                    {syncPreview.revokedPermissions.map((k) => <Typography key={k} variant="caption" color="text.secondary">• {permLabel(k)}</Typography>)}
                  </Stack>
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
            color={syncPreview?.revokedPermissions?.length ? 'error' : 'primary'}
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
