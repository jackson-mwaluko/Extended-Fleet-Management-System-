/*
 * Truck bookings — the Booking Officer's dashboard and list.
 *
 * Figures on top (active, free now, free this week, confirmed, not ready,
 * clients), then the bookings in the client's sheet format: Transporter, Horse
 * Reg, Trailer, Driver Name, Phone Number, Driving Licence, Passport No., Type
 * of Trailer, Weight (KG), ETA, Current Location — plus client and status.
 * New booking, bulk upload and the Excel sheet sit in the title bar.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, DialogContent, IconButton, InputAdornment, ListItemIcon, ListItemText, Menu, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import TodayIcon from '@mui/icons-material/TodayOutlined';
import DateRangeIcon from '@mui/icons-material/DateRangeOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import GppBadIcon from '@mui/icons-material/GppBadOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import EditIcon from '@mui/icons-material/EditOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import SyncIcon from '@mui/icons-material/SyncRounded';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import ViewToggle, { useViewMode } from '../../components/common/ViewToggle.jsx';
import { AssetPicture, DriverAvatar } from '../../components/fleet/AssetVisuals.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { pageSx } from './_ui.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { BookingImportDialog, NewBookingDialog, dayInput, dayToIso, downloadFrom } from '../../components/fleet/BookingDialogs.jsx';

const STATUS_COLOUR = { BOOKED: '#4f46e5', CONFIRMED: '#16a34a', ALLOCATED: '#0891b2', COMPLETED: '#64748b', CANCELLED: '#dc2626' };
const STATUS_WORD = { ALLOCATED: 'Allocated' };
const FILTERS = [['ACTIVE', 'Active'], ['BOOKED', 'Booked'], ['CONFIRMED', 'Confirmed'], ['ALLOCATED', 'Allocated'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled'], ['', 'All']];
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
/** "23-Nov-26", the sheet's own date style. Exported for the tests. */
export const etaText = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-') : '—');
const kg = (n) => (n == null ? '—' : `${Number(n).toLocaleString('en-US')}kg`);

const card = { borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };

function Section({ icon: Icon, colour, title, sub, action, children }) {
  return (
    <Box sx={{ ...card, p: 2 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 20 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{title}</Typography>
          {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** Green when the truck is free today, blue within a week, grey later. */
const etaTone = (eta) => {
  if (!eta) return '#16a34a';
  const days = (new Date(eta) - Date.now()) / 86400000;
  return days <= 0.5 ? '#16a34a' : days <= 7 ? '#0891b2' : '#64748b';
};

function ComplianceChip({ c }) {
  if (c?.ready === false || c?.issues?.length) {
    const tip = (c.issues?.length ? c.issues : (c.blockers || []).map((b) => b.message || `${b.ownerType} ${b.kind}`)).join(' · ');
    const n = c.issues?.length || c.blockers?.length || 0;
    return <Tooltip title={tip}><span><SoftPill label={`${n || ''} issue${n === 1 ? '' : 's'}`} color="#dc2626" /></span></Tooltip>;
  }
  return c?.ready ? <SoftPill label="Docs valid" color="#16a34a" /> : <SoftPill label="Not checked" color="#64748b" />;
}

/** One booking as a card: truck, client, driver, TC, ETA, place and compliance. */
function BookingCard({ b, canManage, onMenu, onEdit }) {
  const colour = STATUS_COLOUR[b.status] || '#64748b';
  const tone = etaTone(b.eta);
  const live = ['BOOKED', 'CONFIRMED', 'ALLOCATED'].includes(b.status);
  return (
    <Box sx={{ p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.1, opacity: live ? 1 : 0.75 }}>
      <Stack direction="row" spacing={1.1} alignItems="center">
        <AssetPicture kind="TRUCK" photoUrl={b.truckPhotoUrl} height={44} sx={{ width: 70, borderRadius: '11px' }} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 900, lineHeight: 1.2 }} noWrap>{b.horseReg}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{b.trailerReg ? `Trailer ${b.trailerReg}` : 'No trailer'}{b.trailerType ? ` · ${String(b.trailerType).toUpperCase()}` : ''}{b.weightKg ? ` · ${kg(b.weightKg)}` : ''}</Typography>
        </Box>
        <SoftPill label={STATUS_WORD[b.status] || pretty(b.status)} color={colour} />
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: 1, py: 0.6, borderRadius: '11px', bgcolor: alpha('#7c3aed', 0.06) }}>
        <BusinessIcon sx={{ fontSize: 16, color: '#7c3aed' }} />
        <Typography sx={{ fontSize: 12.5, fontWeight: 850, flex: 1, minWidth: 0 }} noWrap>{b.clientName || 'No client'}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{b.number}</Typography>
      </Stack>
      <Stack direction="row" spacing={1.1} alignItems="center">
        <DriverAvatar photoUrl={b.driverPhotoUrl} size={38} ring={alpha('#4f46e5', 0.45)} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 850 }} noWrap>{b.driverName || 'No driver'}</Typography>
          {b.driverPhone
            ? <Stack direction="row" spacing={0.4} alignItems="center"><PhoneIcon sx={{ fontSize: 13, color: 'text.secondary' }} /><Typography component="a" href={`tel:${b.driverPhone}`} sx={{ fontSize: 11.5, color: 'text.secondary', textDecoration: 'none' }}>{b.driverPhone}</Typography></Stack>
            : <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>No phone</Typography>}
        </Box>
      </Stack>
      {b.tripNumber && (
        <Stack direction="row" spacing={0.75} alignItems="center" component="a" href={`/fleet/trips?shipment=${b.tripId}`} sx={{ px: 1, py: 0.5, borderRadius: '10px', bgcolor: alpha('#0891b2', 0.08), textDecoration: 'none' }}>
          <RouteIcon sx={{ fontSize: 16, color: '#0891b2' }} />
          <Typography sx={{ fontSize: 12, fontWeight: 800, color: '#0e7490' }} noWrap>Allocated · {b.tripNumber}</Typography>
        </Stack>
      )}
      {!b.tripNumber && b.waitingFor && (
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: 1, py: 0.5, borderRadius: '10px', bgcolor: alpha('#d97706', 0.09) }}>
          <RouteIcon sx={{ fontSize: 16, color: '#b45309' }} />
          <Typography sx={{ fontSize: 12, fontWeight: 800, color: '#b45309' }} noWrap>Allocated when {b.waitingFor} closes</Typography>
        </Stack>
      )}
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
        <SupportAgentIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
        <Typography sx={{ fontSize: 12, color: 'text.secondary', minWidth: 0 }} noWrap>TC <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>{b.tcName || 'not assigned'}</Box></Typography>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.75 }}>
        <Box sx={{ p: 0.75, borderRadius: '10px', bgcolor: alpha(tone, 0.08) }}>
          <Typography sx={{ fontSize: 10.5, fontWeight: 750, color: 'text.secondary' }}>ETA (free)</Typography>
          <Typography sx={{ fontSize: 13, fontWeight: 900, color: tone }}>{etaText(b.eta)}</Typography>
        </Box>
        <Box sx={{ p: 0.75, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04), minWidth: 0 }}>
          <Typography sx={{ fontSize: 10.5, fontWeight: 750, color: 'text.secondary' }}>Current location</Typography>
          <Typography sx={{ fontSize: 12.5, fontWeight: 850 }} noWrap title={b.currentLocation || ''}>{b.currentLocation || '—'}</Typography>
        </Box>
      </Box>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <ComplianceChip c={b.compliance} />
        <Box sx={{ flex: 1 }} />
        {canManage && live && <Button size="small" variant="outlined" startIcon={<EditIcon sx={{ fontSize: 15 }} />} onClick={onEdit} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 30, borderColor: 'divider', color: 'text.primary' }}>Edit</Button>}
        {canManage && <IconButton size="small" aria-label={`Actions for ${b.number}`} onClick={onMenu}><MoreVertIcon fontSize="small" /></IconButton>}
      </Stack>
    </Box>
  );
}

function EditBookingDialog({ booking, onClose, onSaved }) {
  const { toast } = useToast();
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (booking) setForm({ eta: dayInput(booking.eta), currentLocation: booking.currentLocation || '', trailerType: booking.trailerType || '', weightKg: booking.weightKg ?? '', notes: booking.notes || '' });
  }, [booking]);
  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/fleet/bookings/${booking.id}`, { ...form, eta: dayToIso(form.eta) }, { _silent: true });
      toast.success(`${booking.number} updated`);
      onSaved(); onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={Boolean(booking)} onClose={() => !saving && onClose()} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{booking?.number} · {booking?.horseReg}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.75}>
          <TextField size="small" type="date" label="ETA — free of its current route" InputLabelProps={{ shrink: true }} value={form.eta || ''} onChange={(e) => setForm({ ...form, eta: e.target.value })} />
          <TextField size="small" label="Current location" value={form.currentLocation || ''} onChange={(e) => setForm({ ...form, currentLocation: e.target.value })} />
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" fullWidth label="Type of trailer" value={form.trailerType || ''} onChange={(e) => setForm({ ...form, trailerType: e.target.value })} />
            <TextField size="small" fullWidth type="number" label="Weight (KG)" value={form.weightKg ?? ''} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} />
          </Stack>
          <TextField size="small" label="Note" value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function Bookings() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canManage = can('fleet.booking.manage');
  const [data, setData] = useState({ rows: [], summary: {} });
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('ACTIVE');
  const [show, setShow] = useState('ALL');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [menu, setMenu] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useViewMode('truckBookings');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: r } = await api.get('/fleet/bookings', { params: { status: status || undefined }, _silent: true });
      setData(r.data || { rows: [], summary: {} });
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load bookings'); }
    finally { setLoading(false); }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const s = data.summary || {};
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const endToday = new Date(); endToday.setHours(23, 59, 59, 999);
    const weekEnd = new Date(Date.now() + 7 * 86400000);
    return data.rows.filter((r) => {
      if (show === 'FREE_NOW' && !(!r.eta || new Date(r.eta) <= endToday)) return false;
      if (show === 'FREE_WEEK' && !(r.eta && new Date(r.eta) > endToday && new Date(r.eta) <= weekEnd)) return false;
      if (show === 'NOT_READY' && r.compliance?.ready !== false) return false;
      if (!q) return true;
      return [r.number, r.clientName, r.horseReg, r.trailerReg, r.driverName, r.driverPhone, r.licenceNumber, r.passportNumber, r.currentLocation].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [data.rows, search, show]);

  const setRowStatus = async (row, next, reason) => {
    setBusy(true);
    try {
      if (next === 'CANCELLED') await api.post(`/fleet/bookings/${row.id}/cancel`, { reason }, { _silent: true });
      else await api.patch(`/fleet/bookings/${row.id}`, { status: next, reason }, { _silent: true });
      toast.success(`${row.number} ${next === 'CANCELLED' ? 'cancelled' : pretty(next).toLowerCase()}`);
      setCancelling(null);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not change the booking'); }
    finally { setBusy(false); }
  };
  const refreshRow = async (row) => {
    try { await api.patch(`/fleet/bookings/${row.id}`, { refresh: true }, { _silent: true }); toast.success(`${row.number}: trailer, driver and compliance refreshed`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not refresh'); }
  };
  const exportSheet = () => downloadFrom('/fleet/bookings/export', `truck-bookings-${new Date().toISOString().slice(0, 10)}.xlsx`, { status: status || 'ALL', ids: rows.length && rows.length < data.rows.length ? rows.map((r) => r.id).join(',') : undefined })
    .catch(() => toast.error('Could not download the sheet'));

  const columns = [
    { field: 'number', headerName: 'Booking', width: 150, renderCell: ({ row }) => <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 13.5, fontWeight: 850, lineHeight: 1.3 }}>{row.number}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }} noWrap>{row.clientName || 'No client'}</Typography></Box> },
    { field: 'transporter', headerName: 'Transporter', width: 140 },
    { field: 'horseReg', headerName: 'Horse Reg', width: 110, renderCell: (p) => <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{p.value}</Typography> },
    { field: 'trailerReg', headerName: 'Trailer', width: 105 },
    { field: 'driverName', headerName: 'Driver Name', minWidth: 200, flex: 1 },
    { field: 'driverPhone', headerName: 'Phone Number', width: 145 },
    { field: 'licenceNumber', headerName: 'Driving Licence', width: 130 },
    { field: 'passportNumber', headerName: 'Passport No.', width: 120 },
    { field: 'trailerType', headerName: 'Type of Trailer', width: 125, valueFormatter: (v) => (v ? String(v).toUpperCase() : '—') },
    { field: 'weightKg', headerName: 'Weight (KG)', width: 110, valueFormatter: (v) => kg(v) },
    { field: 'eta', headerName: 'ETA', width: 100, valueFormatter: (v) => etaText(v) },
    { field: 'currentLocation', headerName: 'Current Location', width: 150 },
    { field: 'tcName', headerName: 'TC', width: 150, valueFormatter: (v) => v || '—' },
    { field: 'compliance', headerName: 'Compliance', width: 125, sortable: false, renderCell: (p) => <ComplianceChip c={p.value} /> },
    { field: 'status', headerName: 'Status', width: 120, renderCell: (p) => <SoftPill label={STATUS_WORD[p.value] || pretty(p.value)} color={STATUS_COLOUR[p.value] || '#64748b'} /> },
    { field: 'tripNumber', headerName: 'Trip', width: 150, valueFormatter: (v) => v || '—' },
    ...(canManage ? [{ field: 'actions', headerName: '', width: 56, sortable: false, filterable: false, renderCell: ({ row }) => <IconButton size="small" aria-label={`Actions for ${row.number}`} onClick={(e) => { e.stopPropagation(); setMenu({ anchor: e.currentTarget, row }); }}><MoreVertIcon fontSize="small" /></IconButton> }] : []),
  ];

  const pick = (k) => () => setShow((v) => (v === k ? 'ALL' : k));
  const row = menu?.row;
  const active = row && ['BOOKED', 'CONFIRMED'].includes(row.status);
  const headBtn = { borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap' };
  const activeRows = data.rows.filter((r) => ['BOOKED', 'CONFIRMED', 'ALLOCATED'].includes(r.status));
  const freeSoon = [...activeRows].sort((a, b) => new Date(a.eta || 0) - new Date(b.eta || 0)).slice(0, 7);
  const byClient = Object.entries(activeRows.reduce((m, r) => { const k = r.clientName || 'No client'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const most = byClient[0]?.[1] || 1;
  const first = loading && !data.rows.length;

  return <Box sx={pageSx}>
    <PageTitle icon={EventAvailableIcon} title="Truck Bookings" lede="Trucks booked for clients at a glance — one truck per booking, with its trailer, driver, TC and compliance.">
      <ViewToggle value={view} onChange={setView} />
      <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Refresh</Button>
      <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportSheet} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Booking sheet</Button>
      {canManage && <Button variant="outlined" startIcon={<UploadIcon />} onClick={() => setImporting(true)} sx={{ ...headBtn, borderColor: 'divider', color: 'text.primary' }}>Bulk upload</Button>}
      {canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ ...headBtn, color: '#fff' }}>New booking</Button>}
    </PageTitle>

    {/* ── Figures, one row ── */}
    <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' } }}>
      <FigureTile icon={EventAvailableIcon} color="#4f46e5" value={loading ? null : s.active} label="Active bookings" hint={`Booked, confirmed or allocated${s.allocated ? ` · ${s.allocated} already a shipment` : ''}`} active={show === 'ALL' && status === 'ACTIVE'} onClick={() => { setShow('ALL'); setStatus('ACTIVE'); }} />
      <FigureTile icon={TodayIcon} color="#16a34a" value={loading ? null : s.freeNow} label="Free today" hint="ETA today or already free" active={show === 'FREE_NOW'} onClick={pick('FREE_NOW')} />
      <FigureTile icon={DateRangeIcon} color="#0891b2" value={loading ? null : s.freeThisWeek} label="Free this week" hint="ETA in the next 7 days" active={show === 'FREE_WEEK'} onClick={pick('FREE_WEEK')} />
      <FigureTile icon={VerifiedIcon} color="#0d9488" value={loading ? null : s.confirmed} label="Confirmed" hint="Confirmed by the client" active={status === 'CONFIRMED'} onClick={() => { setShow('ALL'); setStatus((v) => (v === 'CONFIRMED' ? 'ACTIVE' : 'CONFIRMED')); }} />
      <FigureTile icon={GppBadIcon} color="#dc2626" value={loading ? null : s.notReady} label="Compliance issues" hint="Truck, trailer or driver documents not valid" active={show === 'NOT_READY'} onClick={pick('NOT_READY')} />
      <FigureTile icon={BusinessIcon} color="#7c3aed" value={loading ? null : s.clients} label="Clients" hint="Clients with an active booking" />
    </Box>

    <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1fr) 320px' }, alignItems: 'start' }}>
      {/* ── The bookings ── */}
      <Section icon={EventAvailableIcon} colour="#4f46e5" title="Bookings" sub={`Showing ${rows.length} of ${data.rows.length}`}
        action={<Box component="span" sx={{ px: 1.2, py: 0.3, borderRadius: 99, fontSize: 13, fontWeight: 900, color: '#fff', bgcolor: '#4f46e5' }}>{rows.length}</Box>}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <TextField size="small" placeholder="Search booking, client, truck, trailer, driver, licence, passport or place…" value={search} onChange={(e) => setSearch(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, endAdornment: search ? <InputAdornment position="end"><IconButton size="small" aria-label="Clear search" onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton></InputAdornment> : null, sx: { borderRadius: '12px' } }}
            sx={{ flex: '1 1 300px', minWidth: 220 }} />
          <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto', flexShrink: 0 }} role="group" aria-label="Status">
            {FILTERS.map(([key, label]) => {
              const on = status === key;
              return <ButtonBase key={key || 'all'} onClick={() => setStatus(key)} aria-pressed={on} sx={{ flexShrink: 0, px: 1.2, py: 0.7, borderRadius: '10px', fontSize: 12.5, fontWeight: 750, border: '1px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper' }}>{label}</ButtonBase>;
            })}
          </Stack>
        </Stack>
        {first ? <Skeleton variant="rounded" height={220} /> : !rows.length ? (
          <Stack alignItems="center" spacing={1} sx={{ py: 5, textAlign: 'center' }}>
            <EventAvailableIcon sx={{ fontSize: 38, color: 'text.disabled' }} />
            <Typography sx={{ fontWeight: 900 }}>No bookings here yet</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{canManage ? 'Book a truck for a client, or upload the booking sheet.' : 'Bookings made for clients show here.'}</Typography>
            {canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ ...headBtn, mt: 1 }}>Book a truck</Button>}
          </Stack>
        ) : view === 'list' ? (
          <Box sx={{ height: 600, mx: -2, mb: -2 }}>
            <DataGrid rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick rowHeight={58} columnHeaderHeight={44}
              pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
              sx={{
                border: 0, borderTop: '1px solid', borderColor: 'divider', borderRadius: 0,
                '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader, & .MuiDataGrid-filler': { bgcolor: (t) => (t.palette.mode === 'light' ? alpha('#ef4444', 0.08) : t.palette.background.paper) },
                '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12.5, fontWeight: 850, color: (t) => (t.palette.mode === 'light' ? '#b91c1c' : 'text.secondary') },
                '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center', fontSize: 13 },
              }} />
          </Box>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))' }}>
            {rows.map((b) => <BookingCard key={b.id} b={b} canManage={canManage} onMenu={(e) => setMenu({ anchor: e.currentTarget, row: b })} onEdit={() => setEditing(b)} />)}
          </Box>
        )}
      </Section>

      <Stack spacing={1.75}>
        {/* ── Free soon ── */}
        <Section icon={TodayIcon} colour="#16a34a" title="Free soon" sub="Booked trucks by ETA">
          {first ? <Skeleton variant="rounded" height={140} /> : !freeSoon.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No active bookings.</Typography> : (
            <Stack spacing={0.75}>
              {freeSoon.map((b) => {
                const tone = etaTone(b.eta);
                return (
                  <Stack key={b.id} direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                    <AssetPicture kind="TRUCK" photoUrl={b.truckPhotoUrl} height={34} sx={{ width: 54, borderRadius: '9px' }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 850 }} noWrap>{b.horseReg} · {b.clientName || 'No client'}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{b.currentLocation || 'Place not set'}{b.tcName ? ` · TC ${b.tcName}` : ''}</Typography>
                    </Box>
                    <Box component="span" sx={{ px: 0.8, py: 0.2, borderRadius: 99, fontSize: 11, fontWeight: 850, flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.12) }}>{etaText(b.eta)}</Box>
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Section>

        {/* ── By client ── */}
        <Section icon={BusinessIcon} colour="#7c3aed" title="By client" sub="Active bookings per client">
          {first ? <Skeleton variant="rounded" height={120} /> : !byClient.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No clients with an active booking.</Typography> : (
            <Stack spacing={1}>
              {byClient.map(([name, n]) => (
                <Box key={name}>
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.4 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 800 }} noWrap>{name}</Typography>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 900, color: '#7c3aed' }}>{n} truck{n === 1 ? '' : 's'}</Typography>
                  </Stack>
                  <Box sx={{ height: 6, borderRadius: 99, bgcolor: alpha('#7c3aed', 0.12), overflow: 'hidden' }}><Box sx={{ width: `${(n / most) * 100}%`, height: '100%', bgcolor: '#7c3aed', borderRadius: 99 }} /></Box>
                </Box>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>
    </Box>

    <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
      {active && <MenuItem onClick={() => { setEditing(row); setMenu(null); }}><ListItemIcon><EditIcon fontSize="small" /></ListItemIcon><ListItemText>Change ETA, place or weight</ListItemText></MenuItem>}
      {active && <MenuItem onClick={() => { refreshRow(row); setMenu(null); }}><ListItemIcon><SyncIcon fontSize="small" /></ListItemIcon><ListItemText>Refresh trailer, driver and compliance</ListItemText></MenuItem>}
      {row?.status === 'BOOKED' && <MenuItem disabled={busy} onClick={() => { setRowStatus(row, 'CONFIRMED'); setMenu(null); }}><ListItemIcon><CheckIcon fontSize="small" /></ListItemIcon><ListItemText>Mark confirmed by the client</ListItemText></MenuItem>}
      {row?.tripId && <MenuItem onClick={() => { setMenu(null); window.location.assign(`/fleet/trips?shipment=${row.tripId}`); }}><ListItemIcon><RouteIcon fontSize="small" /></ListItemIcon><ListItemText>Open shipment {row.tripNumber}</ListItemText></MenuItem>}
      {(active || row?.status === 'ALLOCATED') && <MenuItem disabled={busy} onClick={() => { setRowStatus(row, 'COMPLETED'); setMenu(null); }}><ListItemIcon><DoneAllIcon fontSize="small" /></ListItemIcon><ListItemText>Mark completed</ListItemText></MenuItem>}
      {(active || row?.status === 'ALLOCATED') && <MenuItem onClick={() => { setCancelling(row); setMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><BlockIcon fontSize="small" color="error" /></ListItemIcon><ListItemText>Cancel booking</ListItemText></MenuItem>}
      {!active && <MenuItem disabled><ListItemText>{pretty(row?.status)}{row?.cancelReason ? ` — ${row.cancelReason}` : ''}</ListItemText></MenuItem>}
    </Menu>

    <NewBookingDialog open={creating} onClose={() => setCreating(false)} onSaved={load} />
    <BookingImportDialog open={importing} onClose={() => setImporting(false)} onDone={load} />
    <EditBookingDialog booking={editing} onClose={() => setEditing(null)} onSaved={load} />
    <ReasonDialog open={Boolean(cancelling)} title={`Cancel ${cancelling?.number || ''}`} description={`The truck's TC and driver are told. The truck can then be booked again.${cancelling?.status === 'ALLOCATED' && cancelling?.tripNumber ? ` Its shipment ${cancelling.tripNumber} is cancelled too (before loading only).` : ''}`} label="Why is it cancelled?" minLength={5} confirmLabel="Cancel booking" loading={busy}
      onConfirm={(reason) => setRowStatus(cancelling, 'CANCELLED', reason)} onCancel={() => setCancelling(null)} />
  </Box>;
}
