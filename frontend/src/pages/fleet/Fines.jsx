/*
 * Fines: record a fine, follow it through approval and payment.
 *
 * A banner, five figures that filter, the approval road a fine travels
 * (recorded → OM → GM → Treasury → paid), then each fine as a card with its
 * amount, truck, driver, control number, evidence and, for the right person,
 * approve / reject. "Record fine" opens a short, sectioned form.
 */
import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Avatar, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, Stack, Typography, Alert, Autocomplete, IconButton,
  InputAdornment, Skeleton, TextField, Tooltip, CircularProgress,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFileOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import LocalParkingIcon from '@mui/icons-material/LocalParkingOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import MonitorWeightIcon from '@mui/icons-material/MonitorWeightOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import EventIcon from '@mui/icons-material/EventOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money } from './_shared.js';
import { pageSx } from './_ui.jsx';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';
import { useBrand } from '../../theme/brand.js';

export const CATEGORY = {
  OVERSPEEDING: { label: 'Overspeeding', icon: SpeedIcon, color: '#dc2626' },
  OVERLOADING: { label: 'Overloading', icon: ScaleIcon, color: '#ea580c' },
  PARKING: { label: 'Parking', icon: LocalParkingIcon, color: '#2563eb' },
  DOCUMENTATION: { label: 'Documentation', icon: DescriptionIcon, color: '#0891b2' },
  DANGEROUS_DRIVING: { label: 'Dangerous driving', icon: WarningIcon, color: '#b91c1c' },
  WEIGHBRIDGE: { label: 'Weighbridge', icon: MonitorWeightIcon, color: '#d97706' },
  PERMIT: { label: 'Permit', icon: BadgeIcon, color: '#7c3aed' },
  OTHER: { label: 'Other', icon: GavelIcon, color: '#64748b' },
};
const CATEGORIES = Object.keys(CATEGORY);
const AUTHORITIES = ['Traffic Police', 'TANROADS Weighbridge', 'LATRA', 'TRA', 'City Council', 'Border Authority'];
const PARTIES = [['DRIVER', 'Driver'], ['COMPANY', 'Company'], ['CLIENT', 'Client'], ['OTHER', 'Other']];
// First approval is the Operations Manager's (TMs no longer approve; backend
// financeController FINE_MANAGER_ROLES).
const MANAGER_ROLES = ['OPERATIONS_MANAGER', 'SUPER_ADMIN'];
const GM_ROLES = ['SUPER_ADMIN'];

/** Where a fine is, in words and colour, and how far along its road (0–4). Exported for the tests. */
export const approvalMeta = (s) => ({
  DRAFT: { color: '#64748b', label: 'Draft', step: 0 },
  SUBMITTED: { color: '#d97706', label: 'Awaiting OM approval', step: 1 },
  MANAGER_APPROVED: { color: '#2563eb', label: 'Awaiting GM approval', step: 2 },
  GM_APPROVED: { color: '#7c3aed', label: 'GM approved', step: 3 },
  SENT_TO_TREASURY: { color: '#7c3aed', label: 'Awaiting payment', step: 3 },
  PAID: { color: '#16a34a', label: 'Paid', step: 4 },
  REJECTED: { color: '#dc2626', label: 'Rejected', step: -1 },
}[s] || { color: '#64748b', label: pretty(s), step: 0 });
const ROAD = ['Recorded', 'OM approval', 'GM approval', 'Treasury', 'Paid'];

/** Which tile a fine belongs to. Exported for the tests. */
export const fineGroup = (s) => (['SUBMITTED', 'MANAGER_APPROVED', 'DRAFT'].includes(s) ? 'APPROVAL' : ['GM_APPROVED', 'SENT_TO_TREASURY'].includes(s) ? 'PAYMENT' : s === 'PAID' ? 'PAID' : s === 'REJECTED' ? 'REJECTED' : 'APPROVAL');

const today = () => new Date().toISOString().slice(0, 10);
const emptyForm = () => ({ category: 'OVERSPEEDING', authority: '', reference: '', controlNumber: '', amount: '', fineDate: today(), location: '', driverId: '', vehicleId: '', responsibleParty: 'DRIVER', description: '', attachments: [] });
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };
const short = (n) => { const v = Number(n || 0); if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${Math.round(v / 1e3)}K`; return v.toLocaleString(); };

function Section({ n, title, hint, children }) {
  const B = useBrand();
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.1 }}>
        <Box sx={{ width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12.5, fontWeight: 900, color: '#fff', bgcolor: B.main }}>{n}</Box>
        <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{hint}</Typography>}
      </Stack>
      {children}
    </Box>
  );
}

export default function Fines() {
  const B = useBrand();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);

  const isDriver = user?.role === 'DRIVER';
  const canCreate = can('fleet.fine.create') || can('fleet.fine.manage');
  // Approver visibility is standardised: a person can act on a fine if their
  // role OR an explicit fleet permission puts them on that rung of the ladder.
  const isManager = MANAGER_ROLES.includes(user?.role) || can('fleet.fine.review') || can('fleet.fine.manage');
  const isGm = GM_ROLES.includes(user?.role) || can('fleet.fine.approve');

  const load = useCallback(async () => {
    setRefreshing(true);
    try { const { data } = await api.get('/fleet/fines', { _silent: true }); setRows(data.data || []); } catch { setRows((r) => r || []); }
    finally { setRefreshing(false); }
  }, []);
  useEffect(() => {
    load();
    if (user?.role === 'TRANSPORT_COORDINATOR') {
      api.get('/fleet/my-fleet', { _silent: true }).then((r) => {
        const deskRows = r.data?.data?.rows || [];
        setVehicles(deskRows.map((x) => ({ ...x.vehicle, assignedDriverId: x.driver?.id || null })));
        setDrivers(deskRows.filter((x) => x.driver).map((x) => ({
          id: x.driver.id, displayName: x.driver.displayName, operationalName: x.driver.displayName, assignedVehicle: x.vehicle,
          employee: { firstName: x.driver.displayName, lastName: '', user: null },
        })));
      }).catch(() => { setDrivers([]); setVehicles([]); });
    } else {
      api.get('/fleet/drivers', { _silent: true }).then((r) => setDrivers(r.data.data || [])).catch(() => {});
      api.get('/fleet/vehicles', { _silent: true }).then((r) => setVehicles(r.data.data || [])).catch(() => {});
    }
  }, [load, user?.role]);

  const list = rows || [];
  const driversById = useMemo(() => Object.fromEntries(drivers.map((d) => [d.id, d])), [drivers]);
  const vehiclesById = useMemo(() => Object.fromEntries(vehicles.map((v) => [v.id, v])), [vehicles]);
  const driverLabel = (d) => d?.displayName || d?.externalName || [d?.employee?.firstName, d?.employee?.lastName].filter(Boolean).join(' ') || 'Driver';
  const ownDriver = useMemo(() => drivers.find((d) => d?.employee?.user?.id === user?.id) || null, [drivers, user]);

  const canApproveNow = (r) => ![r.createdById, r.submittedById].includes(user?.id)
    && ((r.approvalStatus === 'SUBMITTED' && isManager)
      || (r.approvalStatus === 'MANAGER_APPROVED' && isGm && r.managerApprovedById !== user?.id));

  const counts = useMemo(() => {
    const c = { ALL: list.length, APPROVAL: 0, PAYMENT: 0, PAID: 0, REJECTED: 0, owed: 0, paidAmount: 0 };
    for (const r of list) {
      const g = fineGroup(r.approvalStatus);
      c[g] += 1;
      if (g === 'APPROVAL' || g === 'PAYMENT') c.owed += Number(r.amount || 0);
      if (g === 'PAID') c.paidAmount += Number(r.amount || 0);
    }
    return c;
  }, [list]);
  const road = ROAD.map((label, i) => ({ label, count: list.filter((r) => approvalMeta(r.approvalStatus).step === i).length }));
  const mineToApprove = list.filter(canApproveNow);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list
      .filter((r) => group === 'ALL' || (group === 'MINE' ? canApproveNow(r) : fineGroup(r.approvalStatus) === group))
      .filter((r) => !q || [
        r.controlNumber, r.authority, r.category, r.amount, r.currency, r.approvalStatus,
        vehiclesById[r.vehicleId]?.registrationNumber, driverLabel(driversById[r.driverId]), r.description,
      ].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => (canApproveNow(b) - canApproveNow(a)) || new Date(b.fineDate || b.createdAt) - new Date(a.fineDate || a.createdAt));
  }, [list, search, group, vehiclesById, driversById]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCreate = () => {
    if (isDriver && ownDriver) setForm({ ...emptyForm(), driverId: ownDriver.id, vehicleId: ownDriver.assignedVehicle?.id || '', responsibleParty: 'DRIVER' });
    else setForm(emptyForm());
    setDialog(true);
  };
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const pickDriver = (driverId) => { const d = driversById[driverId]; setForm((f) => ({ ...f, driverId, vehicleId: d?.assignedVehicle?.id || f.vehicleId })); };
  const pickVehicle = (vehicleId) => { const v = vehiclesById[vehicleId]; setForm((f) => ({ ...f, vehicleId, driverId: v?.assignedDriverId || f.driverId })); };

  const addAttachments = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        const fd = new FormData();
        fd.append('file', file);
        const { data } = await api.post('/fleet/uploads/fine-evidence', fd, { _silent: true, headers: { 'Content-Type': 'multipart/form-data' } });
        const a = data?.data;
        if (a?.key) uploaded.push({ key: a.key, url: a.url, name: a.fileName, mimeType: a.mimeType });
      }
      setForm((f) => ({ ...f, attachments: [...f.attachments, ...uploaded] }));
      if (uploaded.length) toast.success(`${uploaded.length} file${uploaded.length > 1 ? 's' : ''} attached`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload evidence'); }
    finally { setUploading(false); }
  };
  const removeAttachment = (key) => setForm((f) => ({ ...f, attachments: f.attachments.filter((a) => a.key !== key) }));

  const create = async () => {
    setSaving(true);
    try {
      await api.post('/fleet/fines', {
        ...form,
        amount: Number(form.amount),
        driverId: form.driverId || undefined,
        vehicleId: form.vehicleId || undefined,
        attachments: form.attachments,
      }, { _silent: true });
      toast.success('Fine recorded and sent for approval');
      setDialog(false); setForm(emptyForm()); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record fine'); }
    finally { setSaving(false); }
  };

  const act = async (row, action, reason) => {
    setBusyId(row.id);
    try {
      await api.post(`/fleet/fines/${row.id}/transition`, { action, reason }, { _silent: true });
      toast.success(action === 'APPROVE' ? 'Fine approved' : 'Fine rejected');
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
    finally { setBusyId(null); }
  };
  const confirmReject = async (reason) => { const row = rejecting; if (!row) return; setRejecting(null); await act(row, 'REJECT', reason); };

  const fineTitle = user?.role === 'TRANSPORT_COORDINATOR' ? 'My Truck Fines' : 'Fines';
  const pill = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper', color: 'text.primary', boxShadow: '0 8px 18px -12px rgba(30,27,75,.6)', '&:hover': { bgcolor: B.mist } };
  const tiles = [
    ['ALL', 'Total fines', counts.ALL, GavelIcon, B.main, null],
    ['APPROVAL', 'Awaiting approval', counts.APPROVAL, HourglassTopIcon, '#d97706', null],
    ['PAYMENT', 'Awaiting payment', counts.PAYMENT, AccountBalanceIcon, B.mid, null],
    ['PAID', 'Paid', counts.PAID, PaidIcon, '#16a34a', counts.paidAmount ? `TZS ${short(counts.paidAmount)}` : null],
    ['REJECTED', 'Rejected', counts.REJECTED, BlockIcon, '#dc2626', null],
  ];
  const cat = CATEGORY[form.category] || CATEGORY.OTHER;
  const ready = Number(form.amount) > 0 && form.controlNumber.trim();

  const fineCard = (r) => {
    const meta = approvalMeta(r.approvalStatus);
    const c = CATEGORY[r.category] || CATEGORY.OTHER;
    const driver = driversById[r.driverId];
    const vehicle = vehiclesById[r.vehicleId];
    const attachments = Array.isArray(r.attachments) ? r.attachments : [];
    const actionable = canApproveNow(r);
    return (
      <Box key={r.id} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1.5px solid', borderColor: actionable ? alpha('#d97706', 0.55) : 'divider', boxShadow: actionable ? '0 18px 34px -26px #d97706' : '0 16px 34px -30px rgba(49,46,129,.6)', display: 'flex', flexDirection: 'column', gap: 1.4 }}>
        <Stack direction="row" spacing={1.1} alignItems="center">
          <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: c.color, bgcolor: alpha(c.color, 0.1), flexShrink: 0 }}><c.icon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap>{c.label}</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[r.authority, r.fineDate ? new Date(r.fineDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null].filter(Boolean).join(' · ') || 'Authority not recorded'}</Typography>
          </Box>
          <Box component="span" sx={{ px: 1, py: 0.4, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: meta.color, bgcolor: alpha(meta.color, 0.11) }}>{meta.label}</Box>
        </Stack>

        <Typography sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
          <Box component="span" sx={{ fontSize: 14, fontWeight: 800, color: 'text.secondary', mr: 0.75 }}>{r.currency || 'TZS'}</Box>
          {Number(r.amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </Typography>

        {/* the road this fine travels */}
        {meta.step >= 0 ? (
          <Stack direction="row" spacing={0.5}>
            {ROAD.map((label, i) => (
              <Tooltip key={label} title={label}><Box sx={{ flex: 1, height: 6, borderRadius: 99, bgcolor: i < meta.step ? '#16a34a' : i === meta.step ? meta.color : (t) => alpha(t.palette.text.primary, 0.08) }} /></Tooltip>
            ))}
          </Stack>
        ) : r.rejectionReason && <Alert severity="error" sx={{ borderRadius: '12px', py: 0 }}>{r.rejectionReason}</Alert>}

        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0, p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            <LocalShippingIcon sx={{ fontSize: 19, color: B.main }} />
            <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Truck</Typography><Typography sx={{ fontSize: 13, fontWeight: 850 }} noWrap>{vehicle?.registrationNumber || (r.vehicleId ? '—' : 'None')}</Typography></Box>
          </Stack>
          <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0, p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            <Avatar src={driver ? DRIVER_AVATAR : undefined} sx={{ width: 24, height: 24 }}><PersonIcon sx={{ fontSize: 15 }} /></Avatar>
            <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Driver</Typography><Typography sx={{ fontSize: 13, fontWeight: 850 }} noWrap>{driver ? driverLabel(driver) : r.driverId ? '—' : 'Company'}</Typography></Box>
          </Stack>
        </Box>

        <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center">
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Control number</Typography>
            <Typography sx={{ fontSize: 13.5, fontWeight: 800, fontFamily: 'ui-monospace, monospace' }} noWrap>{r.controlNumber || '—'}</Typography>
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Paid by</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{pretty(r.responsibleParty)}</Typography>
          </Box>
        </Stack>

        {(attachments.length > 0 || r.description) && (
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            {attachments.map((a) => (
              <Box key={a.key} component="a" href={a.url} target="_blank" rel="noopener" title={a.name || 'Evidence'}
                sx={{ width: 44, height: 44, borderRadius: '10px', overflow: 'hidden', border: '1px solid', borderColor: 'divider', display: 'grid', placeItems: 'center', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                {/^image\//i.test(a.mimeType || '') ? <Box component="img" src={a.url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <AttachFileIcon fontSize="small" />}
              </Box>
            ))}
            {r.description && <Typography sx={{ fontSize: 12, color: 'text.secondary', flex: 1, minWidth: 120 }} noWrap title={r.description}>{r.description}</Typography>}
          </Stack>
        )}

        {actionable && (
          <Stack direction="row" spacing={1} sx={{ mt: 'auto' }}>
            <Button fullWidth variant="contained" color="success" disableElevation startIcon={busyId === r.id ? <CircularProgress size={14} color="inherit" /> : <CheckCircleIcon />} disabled={busyId === r.id} onClick={() => act(r, 'APPROVE')} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>
              {r.approvalStatus === 'SUBMITTED' ? 'Approve' : 'GM approve'}
            </Button>
            <Button fullWidth variant="outlined" color="error" startIcon={<CancelIcon />} disabled={busyId === r.id} onClick={() => setRejecting(r)} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>Reject</Button>
          </Stack>
        )}
      </Box>
    );
  };

  return (
    <Box sx={pageSx}>
      {/* ── Banner ── */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 }, borderRadius: '24px', color: '#fff', background: `linear-gradient(110deg, ${B.deep} 0%, ${B.main} 38%, ${B.mid} 62%, ${B.light} 100%)`, boxShadow: '0 22px 44px -30px rgba(76,29,149,.8)' }}>
        <Box aria-hidden sx={{ position: 'absolute', inset: 0, background: 'radial-gradient(40% 80% at 60% 120%, rgba(253,224,71,.3), transparent 70%), radial-gradient(60% 90% at 100% 0%, rgba(255,255,255,.18), transparent 60%)' }} />
        <ReceiptLongIcon aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: { md: 260, lg: 300 }, top: -18, fontSize: 170, opacity: 0.12, transform: 'rotate(-12deg)' }} />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ position: 'relative' }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)', flexShrink: 0 }}><GavelIcon sx={{ fontSize: 32 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>{fineTitle}</Typography>
              <Typography sx={{ fontSize: 14.5, opacity: 0.88, mt: 0.25 }}>
                {rows === null ? 'Loading…' : counts.APPROVAL + counts.PAYMENT ? `${counts.APPROVAL + counts.PAYMENT} fine${counts.APPROVAL + counts.PAYMENT === 1 ? '' : 's'} still moving · TZS ${Number(counts.owed).toLocaleString()} outstanding` : 'No fines are waiting for approval or payment.'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Tooltip title="Refresh"><IconButton aria-label="Refresh fines" onClick={load} disabled={refreshing} sx={{ ...pill, px: 0, width: 42 }}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
            {canCreate && <Button startIcon={<AddIcon />} onClick={openCreate} sx={{ ...pill, color: '#fff', bgcolor: B.main, border: '2px solid rgba(255,255,255,.85)', '&:hover': { bgcolor: B.dark } }}>Record fine</Button>}
          </Stack>
        </Stack>
      </Box>

      {/* ── Five figures ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' } }}>
        {tiles.map(([key, label, value, Icon, color, sub]) => {
          const on = group === key;
          return (
            <ButtonBase key={key} onClick={() => setGroup(on && key !== 'ALL' ? 'ALL' : key)} aria-pressed={on}
              sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.5, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: on ? color : alpha(color, 0.15), boxShadow: on ? `0 12px 24px -18px ${color}` : 'none', transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
              <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 27 }} /></Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1.05 }}>{rows === null ? '—' : value}</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{label}</Typography>
                {sub && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{sub}</Typography>}
              </Box>
            </ButtonBase>
          );
        })}
      </Box>

      {/* ── The approval road ── */}
      {list.length > 0 && (
        <Box sx={{ mb: 1.75, p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 15, fontWeight: 850, mb: 1.5 }}>How fines move</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, minmax(0,1fr))', md: 'repeat(5, minmax(0,1fr))' }, gap: 1 }}>
            {road.map((st, i) => (
              <Box key={st.label} sx={{ position: 'relative', p: 1.25, borderRadius: '14px', textAlign: 'center', bgcolor: st.count ? alpha(B.main, 0.07) : (t) => alpha(t.palette.text.primary, 0.025) }}>
                <Typography sx={{ fontSize: 22, fontWeight: 900, color: st.count ? B.main : 'text.disabled' }}>{st.count}</Typography>
                <Typography sx={{ fontSize: 12, fontWeight: 750, color: 'text.secondary' }}>{i + 1}. {st.label}</Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}

      {mineToApprove.length > 0 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.5, px: 2, py: 1.25, borderRadius: '16px', bgcolor: alpha('#d97706', 0.08), border: '1px solid', borderColor: alpha('#d97706', 0.35) }}>
          <Stack direction="row" spacing={1} alignItems="center"><HourglassTopIcon sx={{ color: '#d97706' }} /><Typography sx={{ fontSize: 14, fontWeight: 800 }}>{mineToApprove.length} fine{mineToApprove.length === 1 ? '' : 's'} waiting for your approval</Typography></Stack>
          <Button size="small" onClick={() => setGroup('MINE')} sx={{ textTransform: 'none', fontWeight: 800, color: '#b45309' }}>Show them</Button>
        </Stack>
      )}

      {list.length > 0 && (
        <TextField fullWidth size="small" placeholder="Search amount, control number, truck, driver or authority…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 1.5 }}
          inputProps={{ 'aria-label': 'Search fines' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }} />
      )}

      {rows === null ? (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={300} animation="wave" sx={{ borderRadius: '20px' }} />)}</Box>
      ) : !list.length ? (
        <Stack alignItems="center" spacing={1.25} sx={{ py: 7, px: 2, textAlign: 'center', borderRadius: '22px', bgcolor: 'background.paper', border: '1px dashed', borderColor: 'divider' }}>
          <Box sx={{ width: 70, height: 70, borderRadius: '22px', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1) }}><CheckCircleIcon sx={{ fontSize: 36 }} /></Box>
          <Typography sx={{ fontWeight: 900, fontSize: 19 }}>No fines recorded</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 440 }}>When a truck or driver gets a fine, record it here with its control number. It then goes to the Operations Manager, the GM and Treasury for payment.</Typography>
          {canCreate && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ mt: 0.5, borderRadius: '12px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Record a fine</Button>}
        </Stack>
      ) : !visible.length ? (
        <Typography sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>No fine matches.</Typography>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>{visible.map(fineCard)}</Box>
      )}

      {/* ── Record a fine ── */}
      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
        <Box sx={{ position: 'relative', px: 3, py: 2.25, color: '#fff', background: `linear-gradient(110deg, ${B.deep}, ${B.mid})` }}>
          <IconButton aria-label="Close" onClick={() => setDialog(false)} disabled={saving} sx={{ position: 'absolute', top: 12, right: 12, color: '#fff' }}><CloseIcon /></IconButton>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)' }}><GavelIcon /></Box>
            <Box>
              <Typography sx={{ fontSize: 21, fontWeight: 900 }}>Record a fine</Typography>
              <Typography sx={{ fontSize: 13.5, opacity: 0.85 }}>{isDriver ? 'Your name and truck are filled in. Add the control number, amount and a photo of the ticket.' : 'Pick the truck or the driver; the other fills in from the current assignment.'}</Typography>
            </Box>
          </Stack>
        </Box>
        <DialogContent sx={{ p: { xs: 2, md: 3 } }}>
          <Stack spacing={2.5}>
            <Section n={1} title="What was the fine for?">
              <Box sx={{ display: 'grid', gap: 0.9, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))' } }} role="radiogroup" aria-label="Category">
                {CATEGORIES.map((k) => {
                  const c = CATEGORY[k];
                  const on = form.category === k;
                  return (
                    <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => set({ category: k })}
                      sx={{ flexDirection: 'column', gap: 0.5, py: 1.25, borderRadius: '14px', fontSize: 12.5, fontWeight: 800, border: '1.5px solid', borderColor: on ? c.color : 'divider', color: on ? c.color : 'text.primary', bgcolor: on ? alpha(c.color, 0.07) : 'transparent', transition: 'border-color .15s' }}>
                      <c.icon sx={{ fontSize: 24, color: c.color }} />{c.label}
                    </ButtonBase>
                  );
                })}
              </Box>
            </Section>

            <Section n={2} title="Which truck and driver?">
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <Autocomplete
                  options={vehicles} getOptionLabel={(v) => v?.registrationNumber || ''} isOptionEqualToValue={(o, v) => o.id === v.id}
                  value={vehiclesById[form.vehicleId] || null} onChange={(_e, v) => pickVehicle(v?.id || '')} disabled={isDriver}
                  renderInput={(params) => <TextField {...params} label="Truck" placeholder="Type a registration" sx={fieldSx} InputProps={{ ...params.InputProps, startAdornment: (<><LocalShippingIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: B.main }} />{params.InputProps.startAdornment}</>) }} />}
                  renderOption={(props, v) => <li {...props} key={v.id}><Stack><Typography sx={{ fontWeight: 800, fontSize: 14 }}>{v.registrationNumber}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{[v.make, v.model].filter(Boolean).join(' ') || 'Truck'}</Typography></Stack></li>}
                />
                <Autocomplete
                  options={drivers} getOptionLabel={(d) => driverLabel(d)} isOptionEqualToValue={(o, v) => o.id === v.id}
                  value={driversById[form.driverId] || null} onChange={(_e, d) => pickDriver(d?.id || '')} disabled={isDriver}
                  renderInput={(params) => <TextField {...params} label="Driver" placeholder="Type a name" sx={fieldSx} InputProps={{ ...params.InputProps, startAdornment: (<><PersonIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: B.main }} />{params.InputProps.startAdornment}</>) }} />}
                  renderOption={(props, d) => <li {...props} key={d.id}><Stack><Typography sx={{ fontWeight: 800, fontSize: 14 }}>{driverLabel(d)}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{d.assignedVehicle?.registrationNumber ? `Truck ${d.assignedVehicle.registrationNumber}` : (d.externalName ? 'External driver' : 'No truck assigned')}</Typography></Stack></li>}
                />
              </Box>
            </Section>

            <Section n={3} title="Amount and reference" hint="Control number is used to pay it">
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <TextField label="Amount" type="number" value={form.amount} onChange={(e) => set({ amount: e.target.value })} sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start">TZS</InputAdornment> }} inputProps={{ min: 0 }} />
                <TextField label="Control number" value={form.controlNumber} onChange={(e) => set({ controlNumber: e.target.value })} placeholder="e.g. 991234567890" sx={fieldSx} InputProps={{ sx: { fontFamily: 'ui-monospace, monospace' } }} />
                <TextField label="Notice reference (optional)" value={form.reference} onChange={(e) => set({ reference: e.target.value })} sx={fieldSx} />
                <TextField label="Fine date" type="date" value={form.fineDate} onChange={(e) => set({ fineDate: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ max: today() }} sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start"><EventIcon fontSize="small" /></InputAdornment> }} />
              </Box>
              <Box sx={{ mt: 1.5 }}>
                <TextField fullWidth label="Issued by" value={form.authority} onChange={(e) => set({ authority: e.target.value })} placeholder="e.g. Traffic Police" sx={fieldSx} />
                <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.9 }}>
                  {AUTHORITIES.map((a) => (
                    <ButtonBase key={a} onClick={() => set({ authority: a })} sx={{ px: 1.1, py: 0.45, borderRadius: 99, fontSize: 12, fontWeight: 750, border: '1px solid', borderColor: form.authority === a ? B.main : 'divider', color: form.authority === a ? B.main : 'text.secondary', bgcolor: form.authority === a ? alpha(B.main, 0.07) : 'transparent' }}>{a}</ButtonBase>
                  ))}
                </Stack>
              </Box>
              <TextField fullWidth label="Where, and what happened" value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. Morogoro Road near Kibaha, 72 km/h in a 50 zone" sx={{ ...fieldSx, mt: 1.5 }} InputProps={{ startAdornment: <InputAdornment position="start"><PlaceIcon fontSize="small" /></InputAdornment> }} />
            </Section>

            <Section n={4} title="Who pays?">
              <Stack direction="row" sx={{ p: 0.4, borderRadius: '13px', border: '1px solid', borderColor: 'divider', width: 'fit-content', maxWidth: '100%', overflowX: 'auto' }} role="radiogroup" aria-label="Responsible party">
                {PARTIES.map(([k, l]) => {
                  const on = form.responsibleParty === k;
                  return <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => set({ responsibleParty: k })} sx={{ px: 2, height: 36, borderRadius: '10px', fontSize: 13.5, fontWeight: 800, bgcolor: on ? B.main : 'transparent', color: on ? '#fff' : 'text.primary' }}>{l}</ButtonBase>;
                })}
              </Stack>
            </Section>

            <Section n={5} title="Evidence" hint="optional: a photo of the ticket or weighbridge slip">
              <Box component="label" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.25, p: 2, borderRadius: '16px', border: '2px dashed', borderColor: alpha(B.main, 0.3), bgcolor: alpha(B.main, 0.03), cursor: uploading ? 'default' : 'pointer', '&:hover': { borderColor: B.main } }}>
                {uploading ? <CircularProgress size={22} /> : <CloudUploadIcon sx={{ color: B.main, fontSize: 28 }} />}
                <Box><Typography sx={{ fontSize: 14, fontWeight: 800 }}>{uploading ? 'Uploading…' : 'Add photos or PDF'}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Click to choose files</Typography></Box>
                <input hidden type="file" accept="image/*,application/pdf" multiple disabled={uploading} onChange={(e) => { addAttachments(e.target.files); e.target.value = ''; }} />
              </Box>
              {form.attachments.length > 0 && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                  {form.attachments.map((a) => (
                    <Box key={a.key} sx={{ position: 'relative', width: 72, height: 72, borderRadius: '12px', overflow: 'hidden', border: '1px solid', borderColor: 'divider', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }} title={a.name}>
                      {/^image\//i.test(a.mimeType || '') && a.url ? <Box component="img" src={a.url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : /^image\//i.test(a.mimeType || '') ? <ImageIcon /> : <AttachFileIcon />}
                      <IconButton size="small" aria-label={`Remove ${a.name || 'file'}`} onClick={() => removeAttachment(a.key)} sx={{ position: 'absolute', top: 2, right: 2, width: 22, height: 22, bgcolor: 'rgba(15,23,42,.65)', color: '#fff', '&:hover': { bgcolor: 'rgba(15,23,42,.85)' } }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
                    </Box>
                  ))}
                </Stack>
              )}
            </Section>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.75, borderTop: '1px solid', borderColor: 'divider', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', color: cat.color, bgcolor: alpha(cat.color, 0.1) }}><cat.icon fontSize="small" /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 15, fontWeight: 900 }}>{Number(form.amount) > 0 ? `TZS ${Number(form.amount).toLocaleString()}` : 'TZS —'}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{cat.label}{vehiclesById[form.vehicleId] ? ` · ${vehiclesById[form.vehicleId].registrationNumber}` : ''}</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button onClick={() => setDialog(false)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
            <Tooltip title={ready ? '' : 'Add the amount and the control number'}>
              <span><Button variant="contained" disableElevation disabled={saving || !ready} onClick={create} startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <CheckCircleIcon />} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>{saving ? 'Recording…' : 'Record & send for approval'}</Button></span>
            </Tooltip>
          </Stack>
        </DialogActions>
      </Dialog>

      <ReasonDialog
        open={!!rejecting}
        title="Reject fine"
        description={rejecting ? `You are rejecting the ${money(rejecting.amount, rejecting.currency)} fine (${rejecting.controlNumber || 'no control number'}). The reason is saved and shown to whoever recorded it.` : undefined}
        label="Reason for rejection"
        confirmLabel="Reject fine"
        loading={busyId === rejecting?.id}
        onCancel={() => setRejecting(null)}
        onConfirm={confirmReject}
      />
    </Box>
  );
}
