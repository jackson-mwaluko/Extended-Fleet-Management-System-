/*
 * Journeys → Clients: who the fleet carries for, and how much.
 *
 * Top: five figures — clients, active ones (a trip in the last 30 days), trips
 * this month, trips under way, and the busiest client. Then the clients, each
 * with their trips (total, under way, last), beside the client picked: their
 * contact details, their trips by status and the latest few.
 *
 * Reads the client register (/fleet/cargo/clients) and the trips
 * (/fleet/trips), and counts each client's trips here. Adding, editing,
 * importing and removing clients work exactly as in the cargo register.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, DialogContent, Grid, IconButton, InputAdornment, MenuItem, Pagination, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle, fieldIcon } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/SearchRounded';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import TagIcon from '@mui/icons-material/TagRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import BulkTools from '../common/BulkTools.jsx';
import { Glass, useDeck } from '../dashboard/commandUi.jsx';
import { normalizeMasterText, requireCompanyId } from '../../pages/fleet/cargo/_shared.js';
import CargoDeleteDialog from '../../pages/fleet/cargo/CargoDeleteDialog.jsx';
import { tripGroup } from './TripsBoard.jsx';

const DAY = 864e5;
const fmtDay = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const empty = { name: '', code: '', phone: '', email: '' };
const PALETTE = ['#4f46e5', '#0891b2', '#16a34a', '#f59e0b', '#db2777', '#7c3aed', '#2563eb', '#dc2626'];
/** A client's initials and colour, the same every time for the same name. */
export function avatarOf(name = '') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  const hash = [...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return { initials, color: PALETTE[hash % PALETTE.length] };
}

/** Each client with their trips counted: total, under way, completed, the last one. */
export function clientStats(clients = [], trips = [], now = Date.now()) {
  const byClient = new Map();
  for (const t of trips) {
    if (!t.clientId) continue;
    if (!byClient.has(t.clientId)) byClient.set(t.clientId, []);
    byClient.get(t.clientId).push(t);
  }
  return clients.map((c) => {
    const list = (byClient.get(c.id) || []).slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const last = list[0]?.createdAt || null;
    const recent = last && now - new Date(last).getTime() <= 30 * DAY;
    return {
      ...c,
      trips: list,
      total: list.length,
      active: list.filter((t) => ['ACTIVE', 'DELAYED'].includes(tripGroup(t.status))).length,
      completed: list.filter((t) => tripGroup(t.status) === 'COMPLETED').length,
      lastTrip: last,
      standing: c.isActive === false ? 'INACTIVE' : !list.length ? 'NEW' : recent ? 'ACTIVE' : 'DORMANT',
    };
  });
}

const STANDING = {
  ACTIVE: { label: 'Active', color: '#16a34a', hint: 'A trip in the last 30 days' },
  DORMANT: { label: 'Dormant', color: '#f59e0b', hint: 'No trip in the last 30 days' },
  NEW: { label: 'New', color: '#2563eb', hint: 'No trips yet' },
  INACTIVE: { label: 'Inactive', color: '#94a3b8', hint: 'Switched off in the register' },
};

/** The clients as CSV (opens in Excel): one row each, with their trip counts. */
export function clientsCsv(rows = []) {
  const cell = (v) => {
    const t = String(v ?? '');
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = ['#', 'Client', 'Code', 'Phone', 'Email', 'Trips', 'Under Way', 'Completed', 'Last Trip', 'Standing'];
  const body = rows.map((r, i) => [i + 1, r.name, r.code, r.phone, r.email, r.total, r.active, r.completed, r.lastTrip ? fmtDay(r.lastTrip) : '', STANDING[r.standing]?.label || r.standing]);
  return [head, ...body].map((line) => line.map(cell).join(',')).join('\r\n');
}

function Avatar({ name, size = 36 }) {
  const a = avatarOf(name);
  return <Box sx={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: size * 0.38, fontWeight: 900, color: a.color, bgcolor: alpha(a.color, 0.14) }}>{a.initials}</Box>;
}

function Kpi({ icon: Icon, color, value, label, sub }) {
  const d = useDeck();
  return (
    <Box sx={{ px: 1.6, py: 1.35, borderRadius: '16px', bgcolor: alpha(color, d.dark ? 0.16 : 0.07), border: '1.5px solid', borderColor: alpha(color, 0.16), minWidth: 0 }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.26 : 0.15) }}><Icon sx={{ fontSize: 23 }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em' }} noWrap title={String(value)}>{value}</Typography>
          <Typography sx={{ fontSize: 13, fontWeight: 650, color: 'text.secondary' }} noWrap>{label}</Typography>
          {sub && <Typography sx={{ fontSize: 11.5, color, fontWeight: 700 }} noWrap>{sub}</Typography>}
        </Box>
      </Stack>
    </Box>
  );
}

const GROUP_COLOUR = { ACTIVE: '#16a34a', COMPLETED: '#2563eb', PLANNED: '#f59e0b', DELAYED: '#dc2626', CANCELLED: '#94a3b8' };

function ClientPanel({ client, onEdit, onOpenTrips }) {
  if (!client) {
    return (
      <Glass sx={{ p: 2.25 }}>
        <Stack alignItems="center" spacing={1} sx={{ py: 4, color: 'text.secondary', textAlign: 'center' }}>
          <BusinessIcon sx={{ fontSize: 40, opacity: 0.5 }} />
          <Typography sx={{ fontWeight: 700 }}>Pick a client to see them here.</Typography>
        </Stack>
      </Glass>
    );
  }
  const s = STANDING[client.standing];
  const groups = ['ACTIVE', 'COMPLETED', 'PLANNED', 'DELAYED'].map((g) => [g, client.trips.filter((t) => tripGroup(t.status) === g).length]);
  return (
    <Glass sx={{ p: 2.25 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Avatar name={client.name} size={52} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1.2 }} noWrap title={client.name}>{client.name}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{client.code ? `Code ${client.code}` : 'No code'}</Typography>
        </Box>
        <Box sx={{ px: 1.1, py: 0.35, borderRadius: 999, fontSize: 12, fontWeight: 800, color: s.color, bgcolor: alpha(s.color, 0.12), flexShrink: 0 }} title={s.hint}>● {s.label}</Box>
      </Stack>
      <Stack spacing={0.75} sx={{ mt: 1.75 }}>
        <Stack direction="row" spacing={1} alignItems="center"><PhoneIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5 }}>{client.phone || 'No phone'}</Typography></Stack>
        <Stack direction="row" spacing={1} alignItems="center"><MailIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5 }} noWrap>{client.email || 'No email'}</Typography></Stack>
      </Stack>

      <Box sx={{ display: 'grid', gap: 1, mt: 2, gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {[['Trips', client.total], ['Under way', client.active], ['Completed', client.completed]].map(([label, n]) => (
          <Box key={label} sx={{ p: 1.1, borderRadius: '12px', textAlign: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
            <Typography sx={{ fontSize: 20, fontWeight: 900 }}>{n}</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{label}</Typography>
          </Box>
        ))}
      </Box>

      <Typography sx={{ fontWeight: 850, fontSize: 15, mt: 2, mb: 0.75 }}>Trips by Status</Typography>
      <Stack spacing={0.75}>
        {groups.map(([g, n]) => (
          <Stack key={g} direction="row" spacing={1} alignItems="center">
            <Typography sx={{ fontSize: 12.5, width: 82 }}>{g.charAt(0) + g.slice(1).toLowerCase()}</Typography>
            <Box sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}>
              <Box sx={{ height: '100%', width: `${client.total ? (n / client.total) * 100 : 0}%`, borderRadius: 99, bgcolor: GROUP_COLOUR[g] }} />
            </Box>
            <Typography sx={{ fontSize: 12.5, fontWeight: 800, width: 24, textAlign: 'right' }}>{n}</Typography>
          </Stack>
        ))}
      </Stack>

      <Typography sx={{ fontWeight: 850, fontSize: 15, mt: 2, mb: 0.75 }}>Recent Trips</Typography>
      {!client.trips.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No trips for this client yet.</Typography> : (
        <Stack spacing={0.5}>
          {client.trips.slice(0, 5).map((t) => (
            <Stack key={t.id} direction="row" spacing={1} alignItems="center" sx={{ py: 0.6, borderBottom: '1px solid', borderColor: (th) => alpha(th.palette.divider, 0.6) }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: 'primary.main' }}>{t.number}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' → ') || '—'} · {fmtDay(t.createdAt)}</Typography>
              </Box>
              <Box sx={{ px: 0.9, py: 0.2, borderRadius: '8px', fontSize: 11.5, fontWeight: 800, color: GROUP_COLOUR[tripGroup(t.status)], bgcolor: alpha(GROUP_COLOUR[tripGroup(t.status)], 0.1), flexShrink: 0 }}>{String(t.status).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</Box>
            </Stack>
          ))}
        </Stack>
      )}
      <Box sx={{ display: 'grid', gap: 1, mt: 2, gridTemplateColumns: onEdit ? '1fr 1fr' : '1fr' }}>
        {onEdit && <Button variant="outlined" startIcon={<EditIcon />} onClick={() => onEdit(client)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '12px' }}>Edit Client</Button>}
        <Button variant="contained" disableElevation startIcon={<RouteIcon />} onClick={() => onOpenTrips(client)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '12px' }}>Their Trips</Button>
      </Box>
    </Glass>
  );
}

/**
 * @param onOpenTrips (client) → the trips page, for this client
 */
export default function ClientsBoard({ onOpenTrips }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const companyId = requireCompanyId();
  const canAdd = can('fleet.trip.create') || can('fleet.cargo.settings') || can('fleet.cargo.master') || can('fleet.cargo.allocate');
  const canEdit = can('fleet.cargo.settings') || can('fleet.cargo.master');
  const canDelete = can('fleet.cargo.settings');
  const [clients, setClients] = useState([]);
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [standing, setStanding] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [pickedId, setPickedId] = useState(null);
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [c, t] = await Promise.all([
      api.get('/fleet/cargo/clients').catch(() => null),
      api.get('/fleet/trips', { _silent: true }).catch(() => null),
    ]);
    setClients(c?.data?.data || []);
    setTrips(t?.data?.data || []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => clientStats(clients, trips).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)), [clients, trips]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!standing || r.standing === standing) && (!q || [r.name, r.code, r.phone, r.email].some((v) => String(v || '').toLowerCase().includes(q))));
  }, [rows, search, standing]);
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * perPage, current * perPage);
  const picked = rows.find((r) => r.id === pickedId) || visible[0] || null;

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const tripsThisMonth = trips.filter((t) => t.clientId && new Date(t.createdAt).getTime() >= monthStart).length;
  const underWay = trips.filter((t) => t.clientId && ['ACTIVE', 'DELAYED'].includes(tripGroup(t.status))).length;
  const activeClients = rows.filter((r) => r.standing === 'ACTIVE').length;
  const top = rows.find((r) => r.total > 0) || null;

  const exportClients = () => {
    const url = URL.createObjectURL(new Blob(['\ufeff' + clientsCsv(visible)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `clients-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${visible.length} client${visible.length === 1 ? '' : 's'}`);
  };

  const openCreate = () => { setEditingId(null); setForm(empty); setDialog(true); };
  const openEdit = (row) => { setEditingId(row.id); setForm({ name: row.name || '', code: row.code || '', phone: row.phone || '', email: row.email || '' }); setDialog(true); };
  const save = async () => {
    if (!companyId) return toast.error('Select a company first');
    if (!form.name.trim()) return toast.error('Client name is required');
    setSaving(true);
    try {
      const payload = { name: normalizeMasterText(form.name), code: form.code ? normalizeMasterText(form.code) : null, phone: form.phone?.trim() || null, email: form.email?.trim() || null };
      if (editingId) { await api.patch(`/fleet/cargo/clients/${editingId}`, payload, { _silent: true }); toast.success('Client updated'); }
      else { await api.post('/fleet/cargo/clients', { companyId, ...payload }, { _silent: true }); toast.success('Client added'); }
      setDialog(false); setEditingId(null); setForm(empty); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setSaving(false); }
  };

  return (
    <Box>
      {/* ── Title ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 48, height: 48, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><GroupsIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Clients</Typography>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>The customers your trips are carried for, and how much each one moves.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportClients} disabled={!visible.length} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>Export</Button>
          {canAdd && <BulkTools label="clients" templateUrl="/fleet/cargo/clients/import/template" importUrl="/fleet/cargo/clients/import" canImport={canEdit} onDone={load} />}
          {canAdd && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>Add Client</Button>}
        </Stack>
      </Stack>

      <Box sx={{ containerType: 'inline-size' }}>
      <Box sx={{
        display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)',
        // The side panel only when the board itself has room for it, whatever the window's width.
        '@container (min-width: 1080px)': { gridTemplateColumns: 'minmax(0, 1fr) 340px' },
        '@container (min-width: 1400px)': { gridTemplateColumns: 'minmax(0, 1fr) 380px' },
      }}
      >
        <Stack spacing={1.75} sx={{ minWidth: 0, containerType: 'inline-size' }}>
          {/* ── Five figures ── */}
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '@container (min-width: 560px)': { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }, '@container (min-width: 760px)': { gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' } }}>
            <Kpi icon={GroupsIcon} color="#4f46e5" value={clients.length} label="Total Clients" />
            <Kpi icon={VerifiedIcon} color="#16a34a" value={activeClients} label="Active Clients" sub="trip in last 30 days" />
            <Kpi icon={RouteIcon} color="#2563eb" value={tripsThisMonth} label="Trips This Month" />
            <Kpi icon={PlayCircleIcon} color="#f59e0b" value={underWay} label="Trips Under Way" />
            <Kpi icon={EmojiEventsIcon} color="#db2777" value={top ? top.total : 0} label="Top Client" sub={top ? top.name : 'No trips yet'} />
          </Box>

          {/* ── The clients ── */}
          <Glass sx={{ overflow: 'hidden' }}>
            <Box sx={{ display: 'grid', gap: 1, p: 1.5, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 2fr) minmax(0, 1fr)' } }}>
              <TextField size="small" placeholder="Search client name, code, phone or email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
              <TextField select size="small" label="Standing" value={standing} onChange={(e) => { setStanding(e.target.value); setPage(1); }} InputProps={{ sx: { borderRadius: '12px' } }}>
                <MenuItem value="">All clients</MenuItem>
                {Object.entries(STANDING).map(([k, v]) => <MenuItem key={k} value={k}>{v.label} — {v.hint.toLowerCase()}</MenuItem>)}
              </TextField>
            </Box>
            <Box sx={{ overflow: 'auto', maxHeight: { xs: 560, md: 'max(440px, calc(100vh - 300px))' } }}>
              <Box component="table" sx={{
                width: '100%', minWidth: 820, borderCollapse: 'collapse',
                '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1.25, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
                '& td': { px: 1.25, py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle', fontSize: 13.5 },
                '& tbody tr': { cursor: 'pointer' }, '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
              }}
              >
                <thead><tr><th style={{ width: 36 }}>#</th><th>Client</th><th>Phone</th><th>Email</th><th>Trips</th><th>Under Way</th><th>Last Trip</th><th>Standing</th><th style={{ width: 80 }} aria-label="Actions" /></tr></thead>
                <tbody>
                  {shown.map((r, i) => {
                    const s = STANDING[r.standing];
                    const on = picked?.id === r.id;
                    return (
                      <Box component="tr" key={r.id} onClick={() => setPickedId(r.id)} aria-selected={on} sx={{ bgcolor: on ? (t) => `${alpha(t.palette.primary.main, 0.07)} !important` : undefined }}>
                        <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(current - 1) * perPage + i + 1}</Typography></td>
                        <td>
                          <Stack direction="row" spacing={1.1} alignItems="center" sx={{ maxWidth: 260 }}>
                            <Avatar name={r.name} />
                            <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap title={r.name}>{r.name}</Typography>{r.code && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{r.code}</Typography>}</Box>
                          </Stack>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.phone || '—'}</td>
                        <td><Typography sx={{ fontSize: 13.5, maxWidth: 200 }} noWrap title={r.email || ''}>{r.email || '—'}</Typography></td>
                        <td><Typography sx={{ fontSize: 14, fontWeight: 850 }}>{r.total}</Typography></td>
                        <td>{r.active ? <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: '#16a34a' }}>{r.active}</Typography> : <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>0</Typography>}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(r.lastTrip)}</td>
                        <td><Box title={s.hint} sx={{ display: 'inline-block', px: 1, py: 0.3, borderRadius: '8px', fontSize: 12.5, fontWeight: 800, color: s.color, bgcolor: alpha(s.color, 0.1) }}>● {s.label}</Box></td>
                        <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                          {canEdit && <Tooltip title="Edit client"><IconButton size="small" aria-label={`Edit ${r.name}`} onClick={() => openEdit(r)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
                          {canDelete && <Tooltip title="Remove client"><IconButton size="small" aria-label={`Remove ${r.name}`} onClick={() => setDeleteTarget(r)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                        </td>
                      </Box>
                    );
                  })}
                  {!shown.length && (
                    <tr><td colSpan={20}>
                      <Stack alignItems="center" spacing={0.75} sx={{ py: 5, color: 'text.secondary', textAlign: 'center' }}>
                        <BusinessIcon sx={{ fontSize: 34, opacity: 0.5 }} />
                        <Typography sx={{ fontWeight: 700 }}>{loading ? 'Loading clients…' : search || standing ? 'No clients match these filters.' : 'No clients yet — add one or import from Excel.'}</Typography>
                        {!loading && !search && !standing && canAdd && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px', mt: 0.5 }}>Add the first client</Button>}
                      </Stack>
                    </td></tr>
                  )}
                </tbody>
              </Box>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Showing {visible.length ? (current - 1) * perPage + 1 : 0} – {Math.min(current * perPage, visible.length)} of {visible.length} clients</Typography>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 84 }}>{[10, 25, 50, 100].map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}</TextField>
                <Pagination count={pages} page={current} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" size="small" />
              </Stack>
            </Stack>
          </Glass>
        </Stack>

        <Box sx={{ minWidth: 0, '@container (min-width: 1080px)': { position: 'sticky', top: 16 } }}>
          <ClientPanel client={picked} onEdit={canEdit ? openEdit : null} onOpenTrips={(c) => onOpenTrips?.(c)} />
        </Box>
      </Box>
      </Box>

      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle icon={editingId ? EditIcon : BusinessIcon} subtitle={editingId ? 'Change the client\u2019s name or contact details.' : 'Add a client you carry cargo for, with how to reach them.'}>
          {editingId ? 'Edit client' : 'New client'}
        </DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}><TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onBlur={(e) => setForm({ ...form, name: normalizeMasterText(e.target.value) })} fullWidth required placeholder="e.g. Insight Freight" InputProps={{ startAdornment: fieldIcon(BusinessIcon) }} /></Grid>
            <Grid item xs={12} sm={6}><TextField label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} fullWidth placeholder="e.g. INS" InputProps={{ startAdornment: fieldIcon(TagIcon) }} /></Grid>
            <Grid item xs={12} sm={6}><TextField label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} fullWidth type="tel" InputProps={{ startAdornment: fieldIcon(PhoneIcon) }} /></Grid>
            <Grid item xs={12}><TextField label="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} fullWidth type="email" InputProps={{ startAdornment: fieldIcon(MailIcon) }} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>

      <CargoDeleteDialog
        open={!!deleteTarget}
        title="Remove client"
        itemLabel={deleteTarget?.name}
        usageEndpoint={deleteTarget ? `/fleet/cargo/clients/${deleteTarget.id}/usage` : null}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => { toast.success('Removed'); load(); }}
      />
    </Box>
  );
}
