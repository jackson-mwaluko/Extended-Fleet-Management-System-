/*
 * Driver requests: every reserve-driver request — waiting, approved, rejected,
 * cancelled — with the driver's photo, the truck, who asked, who answered and
 * why. Approvers approve or reject here; a TC follows and cancels their own.
 * Below: the reserve drivers free now, to request (or pick / allocate) one.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Grid, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import CancelIcon from '@mui/icons-material/CancelRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import SearchIcon from '@mui/icons-material/Search';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import AllocateDriverDialog from '../../components/fleet/AllocateDriverDialog.jsx';
import { POOL_ACTION, usePoolMode } from '../../components/fleet/PoolRequests.jsx';
import { pageSx } from './_ui.jsx';

const STATUS = {
  PENDING: { label: 'Waiting', colour: '#d97706', icon: HourglassIcon },
  APPROVED: { label: 'Approved', colour: '#16a34a', icon: CheckCircleIcon },
  REJECTED: { label: 'Rejected', colour: '#dc2626', icon: CancelIcon },
  CANCELLED: { label: 'Cancelled', colour: '#64748b', icon: UndoIcon },
};
const when = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};
const card = { borderRadius: '18px', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };

/** Requests matching the tab and the search. Exported for the tests. */
export function filterRequests(rows, tab, q) {
  const needle = String(q || '').trim().toLowerCase();
  return rows.filter((r) => (tab === 'ALL' || r.status === tab)
    && (!needle || [r.driver?.name, r.driver?.driverCode, r.vehicle?.registrationNumber, r.requestedBy, r.decidedBy].filter(Boolean).join(' ').toLowerCase().includes(needle)));
}

function RequestRow({ r, canApprove, mine, onChanged }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState(null); // approve | reject
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const s = STATUS[r.status] || STATUS.CANCELLED; const Icon = s.icon;
  const act = async (what) => {
    setBusy(true); setError('');
    try { await api.post(`/fleet/pool-requests/${r.id}/${what}`, { note }, { _silent: true }); setMode(null); setNote(''); onChanged(what); }
    catch (e) { setError(e.response?.data?.message || 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Card sx={{ ...card, position: 'relative', overflow: 'hidden' }}>
      <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: s.colour }} />
      <CardContent sx={{ p: { xs: 1.75, md: 2.25 }, '&:last-child': { pb: { xs: 1.75, md: 2.25 } } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 2.5 }} alignItems={{ md: 'center' }}>
          {/* Driver → truck */}
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Avatar src={r.driver?.photoUrl || undefined} onClick={() => r.driver?.id && navigate(`/fleet/drivers/${r.driver.id}`)}
              sx={{ width: 54, height: 54, cursor: 'pointer', boxShadow: (t) => `0 0 0 3px ${t.palette.background.paper}, 0 0 0 5px ${alpha(s.colour, 0.45)}` }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 15.5, fontWeight: 900, cursor: 'pointer' }} noWrap onClick={() => r.driver?.id && navigate(`/fleet/drivers/${r.driver.id}`)}>{r.driver?.name || 'Driver'}</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                {r.driver?.driverCode && <Typography sx={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 800, color: 'text.secondary' }}>{r.driver.driverCode}</Typography>}
                <ArrowForwardIcon sx={{ fontSize: 15, color: 'text.disabled' }} />
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 0.9, py: 0.15, borderRadius: '8px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }}>
                  <LocalShippingIcon sx={{ fontSize: 15 }} /><Typography sx={{ fontSize: 12.5, fontWeight: 850 }}>{r.vehicle?.registrationNumber || 'Truck'}</Typography>
                </Stack>
              </Stack>
            </Box>
          </Stack>
          {/* Who asked, who answered */}
          <Stack spacing={0.4} sx={{ minWidth: { md: 260 } }}>
            <Typography sx={{ fontSize: 12.5 }}><Box component="span" sx={{ color: 'text.secondary' }}>Asked by </Box><b>{r.requestedBy || 'a TC'}</b><Box component="span" sx={{ color: 'text.secondary' }}> · {ago(r.createdAt)}</Box></Typography>
            {r.status !== 'PENDING' && (
              <Typography sx={{ fontSize: 12.5 }}>
                <Box component="span" sx={{ color: 'text.secondary' }}>{r.status === 'CANCELLED' ? 'Cancelled' : `${s.label} by `}</Box>{r.status !== 'CANCELLED' && <b>{r.decidedBy || '—'}</b>}
                <Box component="span" sx={{ color: 'text.secondary' }}> · {when(r.decidedAt)}</Box>
              </Typography>
            )}
          </Stack>
          <Chip icon={<Icon sx={{ color: `${s.colour} !important`, fontSize: 18 }} />} label={s.label} sx={{ fontWeight: 850, color: s.colour, bgcolor: alpha(s.colour, 0.1), alignSelf: { xs: 'flex-start', md: 'center' } }} />
        </Stack>

        {(r.reason || r.note || r.decisionNote) && (
          <Grid container spacing={1} sx={{ mt: 1.25 }}>
            {r.reason && <Grid item xs={12} md={4}><Box sx={{ p: 1.1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.warning.main, 0.07) }}><Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'warning.dark' }}>Current driver comes off because</Typography><Typography sx={{ fontSize: 13 }}>{r.reason}</Typography></Box></Grid>}
            {r.note && <Grid item xs={12} md={4}><Box sx={{ p: 1.1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}><Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'text.secondary' }}>Note from {r.requestedBy || 'the TC'}</Typography><Typography sx={{ fontSize: 13 }}>{r.note}</Typography></Box></Grid>}
            {r.decisionNote && <Grid item xs={12} md={4}><Box sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha(s.colour, 0.07) }}><Typography sx={{ fontSize: 11.5, fontWeight: 800, color: s.colour }}>{r.status === 'REJECTED' ? `Why ${r.decidedBy || 'it'} rejected` : `Note from ${r.decidedBy || 'the approver'}`}</Typography><Typography sx={{ fontSize: 13 }}>{r.decisionNote}</Typography></Box></Grid>}
          </Grid>
        )}

        {r.status === 'PENDING' && r.driver && !r.driver.stillInPool && <Typography sx={{ fontSize: 12.5, color: 'warning.dark', fontWeight: 700, mt: 1 }}>This driver is no longer in the reserve pool.</Typography>}

        {r.status === 'PENDING' && (canApprove && !mine ? (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mt: 1.5 }}>
            {mode ? <TextField size="small" fullWidth autoFocus label={mode === 'reject' ? 'Why is it rejected? (the TC sees this)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} /> : <Box sx={{ flex: 1 }} />}
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ flexShrink: 0 }}>
              {mode && <Button size="small" onClick={() => { setMode(null); setNote(''); }} sx={{ textTransform: 'none', fontWeight: 800 }}>Back</Button>}
              {mode !== 'approve' && <Button size="small" color="error" variant={mode === 'reject' ? 'contained' : 'outlined'} disableElevation disabled={busy || (mode === 'reject' && note.trim().length < 5)} onClick={() => (mode === 'reject' ? act('reject') : setMode('reject'))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{mode === 'reject' ? 'Reject request' : 'Reject'}</Button>}
              {mode !== 'reject' && <Button size="small" color="success" variant="contained" disableElevation startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <CheckCircleIcon />} disabled={busy} onClick={() => (mode === 'approve' ? act('approve') : setMode('approve'))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{mode === 'approve' ? `Approve: put on ${r.vehicle?.registrationNumber || 'truck'}` : 'Approve'}</Button>}
            </Stack>
          </Stack>
        ) : mine && (
          <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
            <Button size="small" startIcon={<UndoIcon />} disabled={busy} onClick={() => act('cancel')} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel my request</Button>
          </Stack>
        ))}
        {error && <Typography sx={{ fontSize: 12.5, color: 'error.main', mt: 1, textAlign: 'right' }}>{error}</Typography>}
      </CardContent>
    </Card>
  );
}

export default function DriverRequests() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const pool = usePoolMode();
  const isTc = user?.role === 'TRANSPORT_COORDINATOR';
  const [rows, setRows] = useState(null);
  const [reserve, setReserve] = useState(null);
  const [tab, setTab] = useState('PENDING');
  const [q, setQ] = useState('');
  const [allocating, setAllocating] = useState(null);
  const [trucks, setTrucks] = useState([]);

  const load = useCallback(async () => {
    const [req, pl] = await Promise.all([
      api.get('/fleet/pool-requests', { _silent: true }).then((r) => (Array.isArray(r.data?.data) ? r.data.data : [])).catch(() => []),
      api.get('/fleet/drivers', { params: { pool: 1 }, _silent: true }).then((r) => (Array.isArray(r.data?.data) ? r.data.data : [])).catch(() => []),
    ]);
    setRows(req); setReserve(pl.filter((d) => d.inReservePool !== false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => Object.fromEntries(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((k) => [k, (rows || []).filter((r) => r.status === k).length])), [rows]);
  const shown = useMemo(() => filterRequests(rows || [], tab, q), [rows, tab, q]);
  const myPending = (driverId) => (rows || []).some((r) => r.driverId === driverId && r.status === 'PENDING' && r.requestedById === user?.id);
  const action = POOL_ACTION[pool.action];

  const openAllocate = async (d) => {
    setAllocating(d);
    try { const { data } = await api.get('/fleet/vehicles', { _silent: true }); setTrucks(Array.isArray(data?.data) ? data.data : []); } catch { setTrucks([]); }
  };

  const tiles = [
    ['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['CANCELLED', 'Cancelled'],
  ];

  return (
    <Box sx={pageSx}>
      {/* Header */}
      <Card sx={{ ...card, mb: 2, position: 'relative', overflow: 'hidden', background: (t) => `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.09)} 0%, ${alpha(t.palette.primary.main, 0.02)} 45%, ${t.palette.background.paper} 100%)` }}>
        <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: (t) => `linear-gradient(${t.palette.primary.main}, ${t.palette.primary.dark})` }} />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ px: { xs: 2, md: 2.5 }, py: 1.75 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <IconButton size="small" aria-label="Back to drivers" onClick={() => navigate('/fleet/drivers')} sx={{ border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}><ArrowBackIcon fontSize="small" /></IconButton>
            <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><InboxIcon /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 20, fontWeight: 900, lineHeight: 1.2 }}>Driver requests</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                {pool.canApprove && !isTc ? 'Approve to put the driver on the truck now, or reject with a reason.' : pool.mode === 'REQUEST' ? 'Your requests for reserve drivers, and the answers.' : 'TCs pick reserve drivers straight away; past requests stay here.'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            {tiles.map(([k, label]) => {
              const s = STATUS[k]; const Icon = s.icon; const on = tab === k;
              return (
                <Box key={k} role="button" tabIndex={0} onClick={() => setTab(on ? 'ALL' : k)} onKeyDown={(e) => { if (e.key === 'Enter') setTab(on ? 'ALL' : k); }}
                  sx={{ display: 'flex', alignItems: 'center', gap: 0.9, pl: 0.75, pr: 1.4, py: 0.6, borderRadius: '12px', cursor: 'pointer', border: '1.5px solid', borderColor: on ? s.colour : 'divider', bgcolor: on ? alpha(s.colour, 0.08) : 'background.paper' }}>
                  <Box sx={{ width: 28, height: 28, borderRadius: '8px', display: 'grid', placeItems: 'center', color: s.colour, bgcolor: alpha(s.colour, 0.12) }}><Icon sx={{ fontSize: 17 }} /></Box>
                  <Typography sx={{ fontSize: 16, fontWeight: 900 }}>{rows ? counts[k] : '…'}</Typography>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary' }}>{label}</Typography>
                </Box>
              );
            })}
            <Tooltip title="Refresh"><IconButton onClick={load} sx={{ border: '1px solid', borderColor: 'divider' }}><RefreshIcon /></IconButton></Tooltip>
          </Stack>
        </Stack>
      </Card>

      <Grid container spacing={2}>
        {/* Requests */}
        <Grid item xs={12} lg={8}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 900, flex: 1 }}>{tab === 'ALL' ? 'All requests' : `${STATUS[tab].label} requests`} · {shown.length}</Typography>
            {tab !== 'ALL' && <Button size="small" onClick={() => setTab('ALL')} sx={{ textTransform: 'none', fontWeight: 800 }}>Show all</Button>}
            <TextField size="small" placeholder="Search driver, truck or person…" value={q} onChange={(e) => setQ(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ width: { sm: 280 }, '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } }} />
          </Stack>
          <Stack spacing={1.25}>
            {!rows ? [0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={110} sx={{ borderRadius: '18px' }} />) : shown.map((r) => (
              <RequestRow key={r.id} r={r} canApprove={pool.canApprove} mine={r.requestedById === user?.id}
                onChanged={(what) => { toast.success({ approve: 'Approved: the driver is on the truck', reject: 'Request rejected', cancel: 'Request cancelled' }[what] || 'Saved'); load(); }} />
            ))}
            {rows && !shown.length && (
              <Card sx={{ ...card, py: 6, textAlign: 'center' }}>
                <InboxIcon sx={{ fontSize: 44, color: 'text.disabled' }} />
                <Typography sx={{ fontSize: 14.5, fontWeight: 850, mt: 1 }}>{tab === 'PENDING' ? 'No requests waiting' : 'Nothing here'}</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{q ? 'Try another search.' : 'Requests for reserve drivers show here.'}</Typography>
              </Card>
            )}
          </Stack>
        </Grid>

        {/* Reserve drivers free now */}
        <Grid item xs={12} lg={4}>
          <Card sx={{ ...card, position: { lg: 'sticky' }, top: { lg: 16 } }}>
            <CardContent sx={{ p: { xs: 1.75, md: 2.25 }, '&:last-child': { pb: { xs: 1.75, md: 2.25 } } }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#0d9488', bgcolor: alpha('#0d9488', 0.12) }}><GroupsIcon sx={{ fontSize: 19 }} /></Box>
                <Box sx={{ flex: 1 }}>
                  <Typography sx={{ fontSize: 15, fontWeight: 900 }}>Reserve drivers now</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{reserve ? `${reserve.length} free to ${action ? action.short.toLowerCase() : 'see'}` : 'Loading…'}</Typography>
                </Box>
              </Stack>
              <Stack spacing={1}>
                {!reserve ? <Skeleton variant="rounded" height={120} sx={{ borderRadius: '14px' }} /> : reserve.map((d) => {
                  const pending = myPending(d.id);
                  return (
                    <Stack key={d.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.1, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
                      <Avatar src={d.profilePhotoUrl || undefined} sx={{ width: 42, height: 42, cursor: 'pointer' }} onClick={() => navigate(`/fleet/drivers/${d.id}`)} />
                      <Box sx={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => navigate(`/fleet/drivers/${d.id}`)}>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{d.displayName || d.externalName || 'Driver'}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{[d.driverCode, d.licenceNumber && `Licence ${d.licenceNumber}`, d.lastTruck?.registrationNumber && `Last: ${d.lastTruck.registrationNumber}`].filter(Boolean).join(' · ') || 'Reserve driver'}</Typography>
                      </Box>
                      {pending
                        ? <Chip size="small" color="warning" icon={<HourglassIcon />} label="Requested" sx={{ fontWeight: 800 }} />
                        : action && <Button size="small" variant="outlined" startIcon={<AssignmentIndIcon />} onClick={() => openAllocate(d)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>{action.short}</Button>}
                    </Stack>
                  );
                })}
                {reserve && !reserve.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 3 }}>No reserve drivers free right now.</Typography>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <AllocateDriverDialog open={!!allocating} driver={allocating} vehicles={trucks} isTc={isTc} action={pool.action === 'NONE' ? 'ALLOCATE' : pool.action}
        onClose={() => setAllocating(null)} onDone={(msg) => { toast.success(msg); load(); }} />
    </Box>
  );
}
