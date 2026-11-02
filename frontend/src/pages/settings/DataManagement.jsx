import { useState, useEffect, useCallback } from 'react';
import {
  Box, Stack, Typography, Button, Checkbox, Alert, Chip, CircularProgress,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
  alpha, LinearProgress, Tooltip,
} from '@mui/material';
import DeleteForeverIcon from '@mui/icons-material/DeleteForeverOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { SettingsSection } from './_ui.jsx';

const ENTITIES = [
  { key: 'vehicles',   label: 'Trucks',              icon: LocalShippingIcon, color: '#3b82f6', nameField: 'registrationNumber', subField: (r) => [r.make, r.model].filter(Boolean).join(' ') || r.status },
  { key: 'trailers',   label: 'Trailers',             icon: RvHookupIcon,     color: '#8b5cf6', nameField: 'registrationNumber', subField: (r) => r.trailerType || r.make || '' },
  { key: 'drivers',    label: 'Drivers',              icon: BadgeIcon,        color: '#f59e0b', nameField: (r) => r.operationalName || r.externalName || r.id, subField: (r) => r.opStatus || '' },
  { key: 'users',      label: 'Users',                icon: PeopleIcon,       color: '#ec4899', nameField: (r) => [r.firstName, r.lastName].filter(Boolean).join(' ') || r.email, subField: (r) => r.role?.replace(/_/g, ' ') || '' },
  { key: 'compliance', label: 'Compliance documents', icon: VerifiedIcon,     color: '#10b981', nameField: (r) => r.typeCode || r.kind || r.id, subField: (r) => [r.ownerType, r.expiryDate ? new Date(r.expiryDate).toLocaleDateString('en-GB') : null].filter(Boolean).join(' · ') },
];

function getName(entity, row) {
  return typeof entity.nameField === 'function' ? entity.nameField(row) : row[entity.nameField] || row.id;
}

function EntityPanel({ entityDef, companyId }) {
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const Icon = entityDef.icon;

  const load = useCallback(() => {
    setLoading(true);
    setSelected(new Set());
    api.get(`/data-management/list/${entityDef.key}`, { params: companyId ? { companyId } : {}, _silent: true })
      .then((r) => setRows(r.data.data || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [entityDef.key, companyId]);

  // Reset when companyId changes
  useEffect(() => { setRows(null); setSelected(new Set()); }, [entityDef.key, companyId]);

  const allSelected = rows?.length > 0 && selected.size === rows.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const toggle = (id) => setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const doDelete = async () => {
    setDeleting(true);
    try {
      const res = await api.post('/data-management/delete', { entity: entityDef.key, ids: [...selected] });
      const count = res.data?.data?.deleted ?? selected.size;
      toast.success(`${count} ${entityDef.label} removed`);
      setConfirm(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 3, overflow: 'hidden' }}>
      {/* Header */}
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: 2.5, py: 1.75, borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(entityDef.color, t.palette.mode === 'dark' ? 0.12 : 0.06) }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', bgcolor: alpha(entityDef.color, 0.15), display: 'grid', placeItems: 'center', color: entityDef.color }}>
          <Icon fontSize="small" />
        </Box>
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={700} fontSize={14}>{entityDef.label}</Typography>
          {rows !== null && <Typography variant="caption" color="text.secondary">{rows.length} record{rows.length !== 1 ? 's' : ''} loaded</Typography>}
        </Box>
        {rows === null ? (
          <Button size="small" variant="outlined" onClick={load} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>Load</Button>
        ) : (
          <Stack direction="row" spacing={1} alignItems="center">
            {selected.size > 0 && (
              <Button size="small" variant="contained" color="error" startIcon={<DeleteForeverIcon />}
                onClick={() => setConfirm(true)}
                sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>
                Delete {selected.size === rows.length ? 'all' : selected.size}
              </Button>
            )}
            <Button size="small" variant="text" onClick={load} sx={{ borderRadius: 2, textTransform: 'none', color: 'text.secondary' }}>Reload</Button>
          </Stack>
        )}
      </Stack>

      {/* Loading */}
      {loading && <LinearProgress />}

      {/* List */}
      {rows !== null && !loading && (
        <>
          {rows.length === 0 ? (
            <Typography sx={{ px: 2.5, py: 2, color: 'text.secondary', fontSize: 13 }}>Nothing to show.</Typography>
          ) : (
            <>
              {/* Select-all bar */}
              <Stack direction="row" alignItems="center" sx={{ px: 1.5, py: 0.5, borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'action.hover' }}>
                <Checkbox size="small" checked={allSelected} indeterminate={selected.size > 0 && !allSelected} onChange={toggleAll} sx={{ p: 0.5 }} />
                <Typography fontSize={12} fontWeight={600} sx={{ flex: 1, ml: 0.5 }}>
                  {selected.size > 0 ? `${selected.size} of ${rows.length} selected` : `Select all ${rows.length}`}
                </Typography>
                {selected.size > 0 && (
                  <Chip label={`${selected.size} selected`} size="small" color="error" sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />
                )}
              </Stack>

              {/* Rows */}
              <Box sx={{ maxHeight: 320, overflowY: 'auto' }}>
                {rows.map((row) => {
                  const checked = selected.has(row.id);
                  const name = getName(entityDef, row);
                  const sub = entityDef.subField(row);
                  return (
                    <Stack key={row.id} direction="row" alignItems="center"
                      onClick={() => toggle(row.id)}
                      sx={{ px: 1.5, py: 0.65, cursor: 'pointer', bgcolor: checked ? alpha(entityDef.color, 0.07) : 'transparent', '&:hover': { bgcolor: checked ? alpha(entityDef.color, 0.1) : 'action.hover' }, borderBottom: '1px solid', borderColor: 'divider', transition: 'background .12s' }}>
                      <Checkbox size="small" checked={checked} onChange={() => toggle(row.id)} onClick={(e) => e.stopPropagation()} sx={{ p: 0.5 }} />
                      <Box sx={{ flex: 1, minWidth: 0, ml: 1 }}>
                        <Typography fontSize={13} fontWeight={600} noWrap>{name}</Typography>
                        {sub && <Typography fontSize={11.5} color="text.secondary" noWrap>{sub}</Typography>}
                      </Box>
                    </Stack>
                  );
                })}
              </Box>
            </>
          )}
        </>
      )}

      {/* Confirm dialog */}
      <Dialog open={confirm} onClose={() => !deleting && setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, color: 'error.main' }}>
          <DeleteForeverIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
          Delete {selected.size} {entityDef.label}?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            This will soft-delete the selected records. They won't appear anywhere in the system but can be recovered from the database if needed.
            {entityDef.key === 'users' && ' Other Super Admins cannot be deleted.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirm(false)} disabled={deleting} sx={{ textTransform: 'none' }}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete} disabled={deleting} startIcon={deleting ? <CircularProgress size={14} color="inherit" /> : <DeleteForeverIcon />} sx={{ textTransform: 'none', fontWeight: 700 }}>
            {deleting ? 'Deleting…' : `Delete ${selected.size}`}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default function DataManagement() {
  return (
    <Stack spacing={2.5}>
      <Alert severity="error" icon={<DeleteForeverIcon />} sx={{ borderRadius: 2.5, fontWeight: 600 }}>
        Danger zone — Super Admin only. Deletions are soft (records are hidden, not destroyed), but affect all users immediately.
      </Alert>

      <SettingsSection title="Fleet — Trucks" description="Remove trucks from the Fleet Register. Compliance, trips and assignments linked to a truck are not deleted.">
        <EntityPanel entityDef={ENTITIES[0]} />
      </SettingsSection>

      <SettingsSection title="Fleet — Trailers" description="Remove trailers from the Fleet Register.">
        <EntityPanel entityDef={ENTITIES[1]} />
      </SettingsSection>

      <SettingsSection title="Driver profiles" description="Remove driver profiles. The linked user account is not deleted — only the driver record.">
        <EntityPanel entityDef={ENTITIES[2]} />
      </SettingsSection>

      <SettingsSection title="User accounts" description="Deactivate and soft-delete user accounts. Your own account and other Super Admins are protected.">
        <EntityPanel entityDef={ENTITIES[3]} />
      </SettingsSection>

      <SettingsSection title="Compliance documents" description="Permanently remove compliance document records (no soft-delete — compliance history is purged).">
        <EntityPanel entityDef={ENTITIES[4]} />
      </SettingsSection>
    </Stack>
  );
}
