/*
 * Settings → Fleet Access, top half: give a person a role, and see and revoke
 * the roles people hold.
 *
 *   RolePicker        roles as cards (special duties first). A role the person
 *                     already holds for that scope is greyed with "Has it".
 *   PersonAccessCard  one person: their roles as rows, each with Revoke; any
 *                     single permissions not from a role below; Revoke all.
 *   RevokeDialog      says what goes, asks why, then revokes.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Collapse, DialogContent, IconButton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import LockIcon from '@mui/icons-material/LockOutlined';
import UploadIcon from '@mui/icons-material/UploadOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';

export const SPECIAL_DUTIES = {
  LOADING_OFFICER: { icon: UploadIcon, colour: '#2563eb', short: 'Sees every allocated truck and records loading.' },
  OFFLOADING_OFFICER: { icon: DownloadIcon, colour: '#7c3aed', short: 'Sees every loaded truck and records offloading.' },
  FLEET_ASSET_OFFICER: { icon: LocalShippingIcon, colour: '#0891b2', short: 'Adds trucks and trailers, bulk upload, Fleet Register.' },
  DRIVER_POOL_OFFICER: { icon: GroupsIcon, colour: '#0d9488', short: 'Adds drivers, logins and the reserve pool.' },
  BOOKING_OFFICER: { icon: EventAvailableIcon, colour: '#db2777', short: 'Books trucks for clients, bulk upload and the booking sheet.' },
};

/** "DRIVER_POOL_OFFICER" -> "Driver Pool Officer". */
export const roleLabel = (b) => String(b || '').toLowerCase().split('_').map((w) => (w === 'sheq' || w === 'ict' || w === 'tc' ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
const roleLook = (b) => SPECIAL_DUTIES[b] || { icon: BadgeIcon, colour: '#475569' };
const scopeLabel = (a) => (a.companyId ? a.companyName || 'One company' : 'All companies');
const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
export const fullName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email : 'Unknown user');

/**
 * Why a role cannot be given to this person for this scope, or null. Mirrors
 * the server's check. `held` = the person's assignments of every role.
 * Exported for the tests.
 */
export function roleBlocked(held, bundle, companyId) {
  const same = held.filter((a) => a.bundle === bundle);
  const scope = companyId || null;
  const exact = same.find((a) => (a.companyId || null) === scope);
  if (exact) return `Has it · ${scopeLabel(exact)}`;
  if (scope && same.some((a) => !a.companyId)) return 'Has it · All companies';
  if (!scope && same.some((a) => a.companyId)) return `Has it · ${same.map(scopeLabel).join(', ')}`;
  return null;
}

/**
 * People with access: their roles, and the single permissions no role of
 * theirs explains. Most access first. Exported for the tests.
 */
export function peopleWithAccess(grants, assignments, bundles = {}, catalogPermissions = []) {
  const meta = new Map(catalogPermissions.map((p) => [p.key, p]));
  const people = new Map();
  const personOf = (userId, user) => {
    if (!people.has(userId)) people.set(userId, { userId, user: user || null, roles: [], extras: [], permissionCount: 0 });
    const p = people.get(userId);
    if (!p.user && user) p.user = user;
    return p;
  };
  for (const a of assignments) personOf(a.userId, a.user).roles.push(a);
  for (const g of grants.filter((x) => x.isActive)) {
    const p = personOf(g.userId, g.user);
    p.permissionCount += 1;
    const fromRole = p.roles.some((a) => (a.companyId || null) === (g.companyId || null) && (bundles[a.bundle] || []).includes(g.permission));
    if (!fromRole) p.extras.push({ ...g, description: meta.get(g.permission)?.description || null, category: meta.get(g.permission)?.category || 'Other' });
  }
  return [...people.values()].filter((p) => p.roles.length || p.extras.length)
    .sort((a, b) => b.roles.length - a.roles.length || b.permissionCount - a.permissionCount || fullName(a.user).localeCompare(fullName(b.user)));
}

/** Roles as cards; held ones greyed out and not clickable. */
export function RolePicker({ bundleNames, bundles, value, onChange, held, companyId, disabled }) {
  const groups = [
    ['Special duties', bundleNames.filter((b) => SPECIAL_DUTIES[b])],
    ['Full roles', bundleNames.filter((b) => !SPECIAL_DUTIES[b])],
  ];
  return (
    <Stack spacing={1.5}>
      {groups.map(([title, names]) => !!names.length && (
        <Box key={title}>
          <Typography sx={{ fontSize: 11.5, fontWeight: 850, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>{title}</Typography>
          <Box sx={{ display: 'grid', gap: 0.9, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {names.map((b) => {
              const look = roleLook(b);
              const Icon = look.icon;
              const blocked = held ? roleBlocked(held, b, companyId) : null;
              const on = value === b;
              return (
                <ButtonBase key={b} disabled={disabled || !!blocked} onClick={() => onChange(on ? '' : b)} aria-pressed={on}
                  sx={{
                    justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1.1, p: 1.1, textAlign: 'left', borderRadius: '14px', border: '1.5px solid',
                    borderColor: on ? look.colour : 'divider', bgcolor: on ? alpha(look.colour, 0.07) : 'background.paper',
                    opacity: blocked ? 0.55 : disabled ? 0.7 : 1, transition: 'border-color .15s, background-color .15s',
                    '&:hover': { borderColor: blocked ? 'divider' : look.colour },
                  }}>
                  <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color: look.colour, bgcolor: alpha(look.colour, 0.12) }}><Icon sx={{ fontSize: 19 }} /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 850, lineHeight: 1.25 }}>{roleLabel(b)}</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }}>
                      {blocked || look.short || `${(bundles[b] || []).length} permissions`}
                    </Typography>
                  </Box>
                  {blocked ? <LockIcon sx={{ fontSize: 17, color: 'text.disabled', mt: 0.25 }} />
                    : on ? <CheckCircleIcon sx={{ fontSize: 19, color: look.colour, mt: 0.25 }} /> : null}
                </ButtonBase>
              );
            })}
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

/** One person: roles first, then any single permissions; revoke each, or everything. */
export function PersonAccessCard({ person, onRevokeRole, onRevokePermission, onRevokeAll, defaultOpen = false, selected = false }) {
  const [showExtras, setShowExtras] = useState(defaultOpen);
  const name = fullName(person.user);
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <Box sx={{ borderRadius: '18px', border: '1px solid', borderColor: selected ? 'primary.main' : 'divider', bgcolor: 'background.paper', p: 1.5, boxShadow: '0 14px 30px -28px rgba(15,23,42,.6)' }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 14, fontWeight: 900, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{initials}</Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 900 }} noWrap>{name}</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>
            {[person.user?.role && roleLabel(person.user.role), `${person.roles.length} ${person.roles.length === 1 ? 'role' : 'roles'}`, `${person.permissionCount} permissions`].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Tooltip title="Take every extra fleet access off this person">
          <Button size="small" color="error" startIcon={<PersonOffIcon sx={{ fontSize: 16 }} />} onClick={() => onRevokeAll(person)}
            sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>Revoke all</Button>
        </Tooltip>
      </Stack>

      {!!person.roles.length && (
        <Stack spacing={0.75} sx={{ mt: 1.25 }}>
          {person.roles.map((a) => {
            const look = roleLook(a.bundle);
            const Icon = look.icon;
            const partial = a.activeCount < a.permissionCount;
            return (
              <Stack key={a.id} direction="row" spacing={1.1} alignItems="center" sx={{ p: 1, borderRadius: '13px', bgcolor: alpha(look.colour, 0.06), border: '1px solid', borderColor: alpha(look.colour, 0.2) }}>
                <Box sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color: look.colour, bgcolor: alpha(look.colour, 0.14) }}><Icon sx={{ fontSize: 18 }} /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{roleLabel(a.bundle)}</Typography>
                    <Box component="span" sx={{ px: 0.8, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 800, flexShrink: 0, color: a.companyId ? 'text.secondary' : 'primary.main', bgcolor: (t) => alpha(a.companyId ? t.palette.text.primary : t.palette.primary.main, 0.08) }}>{scopeLabel(a)}</Box>
                  </Stack>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>
                    {partial ? `${a.activeCount} of ${a.permissionCount} permissions` : `${a.permissionCount} permissions`}{a.assignedBy ? ` · by ${a.assignedBy}` : ''}{a.assignedAt ? ` · ${date(a.assignedAt)}` : ''}
                  </Typography>
                </Box>
                <Button size="small" variant="outlined" color="error" onClick={() => onRevokeRole(person, a)} aria-label={`Revoke ${roleLabel(a.bundle)} from ${name}`}
                  sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, height: 30, flexShrink: 0, bgcolor: 'background.paper' }}>Revoke</Button>
              </Stack>
            );
          })}
        </Stack>
      )}

      {!!person.extras.length && (
        <Box sx={{ mt: 1 }}>
          <ButtonBase onClick={() => setShowExtras((v) => !v)} aria-expanded={showExtras} sx={{ width: '100%', justifyContent: 'flex-start', gap: 0.5, px: 0.5, py: 0.5, borderRadius: '8px' }}>
            <ExpandMoreIcon sx={{ fontSize: 18, color: 'text.secondary', transform: showExtras ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
            <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary' }}>{person.extras.length} single {person.extras.length === 1 ? 'permission' : 'permissions'} not from a role</Typography>
          </ButtonBase>
          <Collapse in={showExtras} unmountOnExit>
            <Stack spacing={0.25} sx={{ mt: 0.5 }}>
              {person.extras.map((g) => (
                <Stack key={g.id} direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.5, borderRadius: '10px', '&:hover': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 700 }} noWrap title={g.description || g.permission}>{g.description || g.permission}</Typography>
                    <Typography sx={{ fontSize: 10.5, color: 'text.disabled', fontFamily: 'ui-monospace, monospace' }} noWrap>{g.permission} · {g.companyId ? g.companyName || 'One company' : 'All companies'}</Typography>
                  </Box>
                  <Tooltip title="Revoke this permission">
                    <IconButton size="small" aria-label={`Revoke ${g.permission} from ${name}`} onClick={() => onRevokePermission(person, g)} sx={{ color: 'error.main' }}><RemoveCircleOutlineIcon fontSize="small" /></IconButton>
                  </Tooltip>
                </Stack>
              ))}
            </Stack>
          </Collapse>
        </Box>
      )}
    </Box>
  );
}

/**
 * Revoke a role, one permission, or everything: says what goes, asks why.
 * `target` = { kind: 'role'|'permission'|'all', person, assignment?, grant?, count }
 */
export function RevokeDialog({ target, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const open = !!target;
  const name = target ? fullName(target.person.user) : '';
  const what = !target ? '' : target.kind === 'role' ? roleLabel(target.assignment.bundle)
    : target.kind === 'permission' ? (target.grant.description || target.grant.permission) : 'all extra fleet access';
  const detail = !target ? '' : target.kind === 'role'
    ? `${name} loses the ${roleLabel(target.assignment.bundle)} role (${scopeLabel(target.assignment)}). Permissions that another of their roles still gives stay.`
    : target.kind === 'permission' ? `${name} loses this one permission (${target.grant.companyId ? target.grant.companyName || 'one company' : 'all companies'}).`
      : `${name} loses every role and extra permission here: ${target.person.roles.length} roles, ${target.person.permissionCount} permissions. Their own job role stays.`;
  const submit = async () => {
    setBusy(true);
    try { await onConfirm(reason.trim()); setReason(''); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : () => { setReason(''); onClose(); }} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
      <DialogContent sx={{ pt: 3 }}>
        <Stack alignItems="center" spacing={1} sx={{ textAlign: 'center', mb: 2 }}>
          <Box sx={{ width: 54, height: 54, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'error.main', bgcolor: (t) => alpha(t.palette.error.main, 0.1) }}><WarningIcon sx={{ fontSize: 30 }} /></Box>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Revoke {what}?</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{detail}</Typography>
        </Stack>
        {target?.kind === 'all' && <Alert severity="warning" sx={{ mb: 1.5, borderRadius: 2 }}>This cannot be undone here. Give the roles again if needed.</Alert>}
        <TextField autoFocus fullWidth multiline minRows={2} label="Why? *" value={reason} onChange={(e) => setReason(e.target.value)}
          helperText="Kept in the audit log" inputProps={{ maxLength: 300 }} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={() => { setReason(''); onClose(); }} disabled={busy} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
        <Button variant="contained" color="error" disableElevation disabled={busy || reason.trim().length < 3} onClick={submit}
          sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 850, px: 2.5 }}>{busy ? 'Revoking…' : target?.kind === 'all' ? 'Revoke everything' : 'Revoke'}</Button>
      </DialogActions>
    </Dialog>
  );
}
