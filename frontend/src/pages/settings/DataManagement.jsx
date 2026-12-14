/*
 * Settings → Data Management (Super Admin): remove records in bulk.
 *
 * Pick what to clean, load it, search, tick, delete. Most deletions are soft
 * (hidden, recoverable from the database); compliance documents are purged
 * for good, and say so. A large or permanent delete asks for the word DELETE.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, ButtonBase, Stack, Typography, Button, Checkbox, CircularProgress, Skeleton, TextField, InputAdornment, DialogContent, alpha,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import DeleteForeverIcon from '@mui/icons-material/DeleteForeverOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

export const ENTITIES = [
  { key: 'vehicles', label: 'Trucks', icon: LocalShippingIcon, color: '#3b82f6', nameField: 'registrationNumber', subField: (r) => [r.make, r.model].filter(Boolean).join(' ') || r.status,
    about: 'Removes trucks from the Fleet Register. Their compliance, trips and assignments stay.' },
  { key: 'trailers', label: 'Trailers', icon: RvHookupIcon, color: '#8b5cf6', nameField: 'registrationNumber', subField: (r) => r.trailerType || r.make || '',
    about: 'Removes trailers from the Fleet Register.' },
  { key: 'drivers', label: 'Driver profiles', icon: BadgeIcon, color: '#f59e0b', nameField: (r) => r.operationalName || r.externalName || r.id, subField: (r) => r.opStatus || '',
    about: 'Removes the driver record only. The person\'s user account stays.' },
  { key: 'users', label: 'User accounts', icon: PeopleIcon, color: '#ec4899', nameField: (r) => [r.firstName, r.lastName].filter(Boolean).join(' ') || r.email, subField: (r) => r.role?.replace(/_/g, ' ') || '',
    about: 'Deactivates and hides accounts. Your own account and other Super Admins are protected.' },
  { key: 'compliance', label: 'Compliance documents', icon: VerifiedIcon, color: '#10b981', nameField: (r) => r.typeCode || r.kind || r.id, subField: (r) => [r.ownerType, r.expiryDate ? new Date(r.expiryDate).toLocaleDateString('en-GB') : null].filter(Boolean).join(' · '),
    about: 'Purges document records and their history. This cannot be undone.', permanent: true },
];

const getName = (entity, row) => (typeof entity.nameField === 'function' ? entity.nameField(row) : row[entity.nameField] || row.id);

/** Big or permanent deletes need the word typed, not just a click. */
export const needsTypedConfirm = (entity, count) => Boolean(entity?.permanent) || count >= 10;

function EntityPanel({ entityDef }) {
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const Icon = entityDef.icon;
  const c = entityDef.color;

  const load = useCallback(() => {
    setLoading(true);
    setSelected(new Set());
    api.get(`/data-management/list/${entityDef.key}`, { _silent: true })
      .then((r) => setRows(r.data.data || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [entityDef.key]);
  // A new kind of record: start fresh and load it.
  useEffect(() => { setRows(null); setSelected(new Set()); setQuery(''); load(); }, [entityDef.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return !rows ? [] : q ? rows.filter((r) => `${getName(entityDef, r)} ${entityDef.subField(r)}`.toLowerCase().includes(q)) : rows;
  }, [rows, query, entityDef]);
  const allShown = shown.length > 0 && shown.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected((prev) => { const n = new Set(prev); shown.forEach((r) => (allShown ? n.delete(r.id) : n.add(r.id))); return n; });
  const toggle = (id) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const typedOk = !needsTypedConfirm(entityDef, selected.size) || typed.trim().toUpperCase() === 'DELETE';

  const doDelete = async () => {
    setDeleting(true);
    try {
      const res = await api.post('/data-management/delete', { entity: entityDef.key, ids: [...selected] });
      const count = res.data?.data?.deleted ?? selected.size;
      toast.success(`${count} ${entityDef.label.toLowerCase()} removed`);
      setConfirm(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Box sx={{ borderRadius: '20px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', overflow: 'hidden' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 40, height: 40, borderRadius: '12px', bgcolor: alpha(c, 0.12), display: 'grid', placeItems: 'center', color: c, flexShrink: 0 }}><Icon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{entityDef.label}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{rows ? `${rows.length} record${rows.length === 1 ? '' : 's'}` : 'Loading…'} · {entityDef.about}</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ width: { xs: '100%', md: 220 } }}
            inputProps={{ 'aria-label': `Search ${entityDef.label}` }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 40, flexShrink: 0 }}>Reload</Button>
        </Stack>
      </Stack>

      {loading && !rows ? (
        <Box sx={{ p: 2 }}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} height={44} animation="wave" />)}</Box>
      ) : !rows?.length ? (
        <Typography sx={{ px: 2, py: 4, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>Nothing here.</Typography>
      ) : (
        <>
          <Stack direction="row" alignItems="center" sx={{ px: 1.25, py: 0.5, borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : 'transparent') }}>
            <Checkbox size="small" checked={allShown} indeterminate={!allShown && shown.some((r) => selected.has(r.id))} onChange={toggleAll} inputProps={{ 'aria-label': 'Select all shown' }} />
            <Typography sx={{ fontSize: 12.5, fontWeight: 700, flex: 1 }}>
              {selected.size ? `${selected.size} of ${rows.length} selected` : `Select all ${shown.length}${query.trim() ? ' shown' : ''}`}
            </Typography>
            {selected.size > 0 && <Button size="small" onClick={() => setSelected(new Set())} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear</Button>}
          </Stack>
          <Box sx={{ maxHeight: 380, overflowY: 'auto' }}>
            {shown.map((row) => {
              const checked = selected.has(row.id);
              const sub = entityDef.subField(row);
              return (
                <Stack key={row.id} direction="row" alignItems="center" onClick={() => toggle(row.id)}
                  sx={{ px: 1.25, py: 0.5, cursor: 'pointer', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), bgcolor: checked ? alpha('#dc2626', 0.05) : 'transparent', '&:hover': { bgcolor: checked ? alpha('#dc2626', 0.08) : alpha(c, 0.04) } }}>
                  <Checkbox size="small" checked={checked} onChange={() => toggle(row.id)} onClick={(e) => e.stopPropagation()} inputProps={{ 'aria-label': `Select ${getName(entityDef, row)}` }} />
                  <Box sx={{ flex: 1, minWidth: 0, ml: 0.5 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{getName(entityDef, row)}</Typography>
                    {sub && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{sub}</Typography>}
                  </Box>
                </Stack>
              );
            })}
            {!shown.length && <Typography sx={{ py: 3, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>Nothing matches.</Typography>}
          </Box>
          {/* What will happen, and the button, stay under the list. */}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ px: 2, py: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontSize: 12.5, color: entityDef.permanent ? 'error.main' : 'text.secondary', fontWeight: entityDef.permanent ? 750 : 500 }}>
              {entityDef.permanent ? 'Permanent: these records are purged and cannot be recovered.' : 'Soft delete: hidden everywhere, recoverable from the database.'}
            </Typography>
            <Button variant="contained" color="error" disableElevation startIcon={<DeleteForeverIcon />} disabled={!selected.size} onClick={() => { setTyped(''); setConfirm(true); }}
              sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>
              {selected.size ? `Delete ${selected.size === rows.length ? 'all ' : ''}${selected.size}` : 'Delete'}
            </Button>
          </Stack>
        </>
      )}

      <Dialog open={confirm} onClose={() => !deleting && setConfirm(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: '#dc2626', bgcolor: alpha('#dc2626', 0.1) }}><DeleteForeverIcon /></Box>
          Delete {selected.size} {entityDef.label.toLowerCase()}?
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
            {entityDef.permanent
              ? 'These compliance records and their history are purged for good. This cannot be undone.'
              : 'They disappear everywhere in the system straight away, for every user. They can be recovered from the database if needed.'}
            {entityDef.key === 'users' && ' Other Super Admins and your own account are skipped.'}
          </Typography>
          {needsTypedConfirm(entityDef, selected.size) && (
            <TextField fullWidth size="small" autoFocus sx={{ mt: 2 }} label='Type DELETE to confirm' value={typed} onChange={(e) => setTyped(e.target.value)} InputProps={{ sx: { borderRadius: '12px' } }} />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirm(false)} disabled={deleting} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" color="error" disableElevation onClick={doDelete} disabled={deleting || !typedOk}
            startIcon={deleting ? <CircularProgress size={14} color="inherit" /> : <DeleteForeverIcon />} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>
            {deleting ? 'Deleting…' : `Delete ${selected.size}`}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default function DataManagement() {
  const [active, setActive] = useState(null);
  const entity = ENTITIES.find((e) => e.key === active) || null;
  return (
    <Stack spacing={1.75}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ p: 1.75, borderRadius: '18px', border: '1.5px solid', borderColor: alpha('#dc2626', 0.3), bgcolor: alpha('#dc2626', 0.05) }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#dc2626', bgcolor: alpha('#dc2626', 0.12) }}><WarningAmberIcon /></Box>
        <Box>
          <Typography sx={{ fontWeight: 850, fontSize: 15, color: '#b91c1c' }}>Danger zone · Super Admin only</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25 }}>
            Deleting here affects every user straight away. Trucks, trailers, drivers and users are hidden and recoverable from the database; <b>compliance documents are purged for good</b>.
          </Typography>
        </Box>
      </Stack>

      {/* Pick what to clean */}
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, minmax(0,1fr))' } }} role="tablist" aria-label="What to clean">
        {ENTITIES.map((e) => {
          const on = active === e.key;
          const Icon = e.icon;
          return (
            <ButtonBase key={e.key} role="tab" aria-selected={on} onClick={() => setActive(on ? null : e.key)}
              sx={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0.75, p: 1.5, borderRadius: '16px', textAlign: 'left', border: '1.5px solid', borderColor: on ? e.color : 'divider', bgcolor: on ? alpha(e.color, 0.07) : 'background.paper', boxShadow: on ? `0 12px 24px -18px ${e.color}` : 'none', transition: '.15s ease', '&:hover': { borderColor: alpha(e.color, 0.6) } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ width: '100%' }}>
                <Box sx={{ width: 38, height: 38, borderRadius: '11px', display: 'grid', placeItems: 'center', color: on ? '#fff' : e.color, bgcolor: on ? e.color : alpha(e.color, 0.12) }}><Icon fontSize="small" /></Box>
                <Box component="span" sx={{ px: 0.8, py: 0.2, borderRadius: 99, fontSize: 10.5, fontWeight: 800, color: e.permanent ? '#dc2626' : 'text.secondary', bgcolor: alpha(e.permanent ? '#dc2626' : '#64748b', 0.1) }}>{e.permanent ? 'Permanent' : 'Soft delete'}</Box>
              </Stack>
              <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{e.label}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.4 }}>{e.about}</Typography>
            </ButtonBase>
          );
        })}
      </Box>

      {entity ? <EntityPanel key={entity.key} entityDef={entity} /> : (
        <Typography sx={{ py: 3, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>Pick what to clean above. Its records load here to search and tick.</Typography>
      )}
    </Stack>
  );
}
