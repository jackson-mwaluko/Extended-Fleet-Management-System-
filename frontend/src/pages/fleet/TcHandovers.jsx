/*
 * My Handovers (Transport Coordinator): trucks I handed over for cover, and
 * trucks handed to me.
 *
 * Invitations waiting for me come first, with Accept / Decline. Then the
 * handovers in force, each with a bar of how far through its cover period it
 * is, then the history. "Hand over trucks" opens the handover form right here.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Button, ButtonBase, CircularProgress, Collapse, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/CancelOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CallReceivedIcon from '@mui/icons-material/CallReceivedOutlined';
import CallMadeIcon from '@mui/icons-material/CallMadeOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import AddIcon from '@mui/icons-material/Add';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import EventIcon from '@mui/icons-material/EventOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { useBrand } from '../../theme/brand.js';
import HandoverDialog from '../../components/fleet/HandoverDialog.jsx';

const DAY = 864e5;
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dayTime = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const STATUS = {
  INVITED: ['Invited', '#0284c7'], PARTIALLY_ACCEPTED: ['Partly accepted', '#d97706'], ACTIVE: ['Active', '#16a34a'],
  COMPLETED: ['Completed', '#64748b'], DECLINED: ['Declined', '#dc2626'], CANCELLED: ['Cancelled', '#dc2626'],
  PENDING: ['Waiting', '#d97706'], ACCEPTED: ['Accepted', '#16a34a'],
};

/** How far through its cover period a handover is, 0–100, and the days left. Exported for the tests. */
export function coverProgress(start, end, now = new Date()) {
  const s = new Date(start).getTime(); const e = new Date(end).getTime(); const t = now.getTime();
  if (!(e > s)) return { pct: 0, daysLeft: 0, started: t >= s };
  return { pct: Math.max(0, Math.min(100, Math.round(((t - s) / (e - s)) * 100))), daysLeft: Math.max(0, Math.ceil((e - t) / DAY)), started: t >= s };
}
const daysBetween = (a, b) => Math.max(1, Math.round((new Date(b) - new Date(a)) / DAY));

function Pill({ status }) {
  const [label, c] = STATUS[status] || [pretty(status), '#64748b'];
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: c, bgcolor: alpha(c, 0.11) }}>{label}</Box>;
}

function Trucks({ vehicles = [], max = 6 }) {
  return (
    <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
      {vehicles.slice(0, max).map((v) => {
        const reg = v.vehicle?.registrationNumber || v.registrationNumber || 'Truck';
        return (
          <Tooltip key={v.id} title={[v.status && pretty(v.status), v.assignedAt && `Taken over ${dayTime(v.assignedAt)}`, v.restoredAt && `Returned ${dayTime(v.restoredAt)}`].filter(Boolean).join(' · ')}>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.4, borderRadius: '9px', fontSize: 12.5, fontWeight: 800, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
              <LocalShippingIcon sx={{ fontSize: 15, color: 'text.secondary' }} />{reg}
            </Box>
          </Tooltip>
        );
      })}
      {vehicles.length > max && <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', alignSelf: 'center' }}>+{vehicles.length - max}</Typography>}
    </Stack>
  );
}

export default function TcHandovers() {
  const B = useBrand();
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState({});
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [busyInvite, setBusyInvite] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/fleet/handovers', { _silent: true });
      setRows(data?.data || []);
      setMeta(data?.meta || {});
    } catch (e) {
      setRows((r) => r || []);
      toast.error(e.response?.data?.message || 'Could not load your handovers');
    }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const myId = meta.myEmployeeId;
  const decorated = useMemo(() => (rows || []).map((h) => {
    const sentByMe = h.sourceCoordinatorId === myId;
    const myInvite = (h.invites || []).find((i) => i.recipientCoordinatorId === myId) || null;
    const counterpart = sentByMe
      ? (h.invites || []).map((i) => i.recipientCoordinator?.name).filter(Boolean).join(', ') || 'Receiving TC'
      : h.sourceCoordinator?.name || 'Transport Coordinator';
    const trucks = (sentByMe ? (h.invites || []).flatMap((i) => i.vehicles || []) : myInvite?.vehicles || []);
    return { ...h, sentByMe, myInvite, counterpart, trucks };
  }), [rows, myId]);

  const pendingMine = decorated.filter((h) => h.myInvite?.status === 'PENDING');
  const active = decorated.filter((h) => ['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status));
  const sentCount = decorated.filter((h) => h.sentByMe).length;
  const receivedCount = decorated.filter((h) => !h.sentByMe && h.myInvite).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return decorated.filter((h) => {
      if (focus === 'sent' && !h.sentByMe) return false;
      if (focus === 'received' && (h.sentByMe || !h.myInvite)) return false;
      if (focus === 'pending' && h.myInvite?.status !== 'PENDING') return false;
      if (focus === 'active' && !['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status)) return false;
      if (!q) return true;
      return [h.counterpart, h.sourceCoordinator?.name, h.reasonType, h.reason, h.status, ...h.trucks.map((v) => v.vehicle?.registrationNumber)]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [decorated, query, focus]);

  const respond = async (inviteId, decision) => {
    setBusyInvite(inviteId);
    try {
      await api.post(`/fleet/handovers/invites/${inviteId}/respond`, { decision }, { _silent: true });
      toast.success(decision === 'ACCEPT' ? 'Handover accepted: the trucks are now in your temporary care.' : 'Handover declined');
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not respond to this handover'); }
    finally { setBusyInvite(''); }
  };
  const toggle = (id) => setExpanded((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const pill = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper', color: 'text.primary', boxShadow: '0 8px 18px -12px rgba(15,23,42,.5)', '&:hover': { bgcolor: B.mist } };
  const tiles = [
    ['', 'All handovers', decorated.length, SwapHorizIcon, B.main],
    ['sent', 'Sent by me', sentCount, CallMadeIcon, '#0284c7'],
    ['received', 'Received', receivedCount, CallReceivedIcon, '#db2777'],
    ['active', 'Active now', active.length, PlayCircleIcon, '#16a34a'],
    ['pending', 'Awaiting me', pendingMine.length, ScheduleIcon, '#d97706'],
  ];
  const card = { p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };

  return (
    <Box sx={pageSx}>
      {/* ── Banner ── */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 }, borderRadius: '24px', color: '#fff', background: B.banner, boxShadow: `0 22px 44px -30px ${B.deep}` }}>
        <SwapHorizIcon aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: { md: 300 }, top: -24, fontSize: 180, opacity: 0.1 }} />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ position: 'relative' }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)', flexShrink: 0 }}><SwapHorizIcon sx={{ fontSize: 32 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>My Handovers</Typography>
              <Typography sx={{ fontSize: 14.5, opacity: 0.88, mt: 0.25 }}>
                {rows === null ? 'Loading…' : pendingMine.length ? `${pendingMine.length} handover${pendingMine.length === 1 ? '' : 's'} waiting for your answer` : active.length ? `${active.length} handover${active.length === 1 ? '' : 's'} in force` : 'Trucks you hand over for cover, and trucks handed to you.'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Tooltip title="Refresh"><IconButton aria-label="Refresh handovers" onClick={load} sx={{ ...pill, px: 0, width: 42 }}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
            <Button startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ ...pill, color: '#fff', bgcolor: B.main, border: '2px solid rgba(255,255,255,.85)', '&:hover': { bgcolor: B.dark } }}>Hand over trucks</Button>
          </Stack>
        </Stack>
      </Box>

      {/* ── Five figures ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' } }}>
        {tiles.map(([key, label, value, Icon, color]) => {
          const on = focus === key;
          return (
            <ButtonBase key={label} onClick={() => setFocus(on ? '' : key)} aria-pressed={on}
              sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.5, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: on ? color : alpha(color, 0.15), boxShadow: on ? `0 12px 24px -18px ${color}` : 'none', transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
              <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 27 }} /></Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1.05 }}>{rows === null ? '—' : value}</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{label}</Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>

      {/* ── Waiting for my answer ── */}
      {pendingMine.length > 0 && (
        <Box sx={{ mb: 1.75 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 850, mb: 1, px: 0.5 }}>Waiting for your answer</Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
            {pendingMine.map((h) => {
              const i = h.myInvite;
              return (
                <Box key={i.id} sx={{ ...card, borderColor: alpha('#d97706', 0.45), boxShadow: '0 18px 34px -28px #d97706' }}>
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <Avatar sx={{ width: 46, height: 46, fontWeight: 900, bgcolor: alpha(B.main, 0.12), color: B.main }}>{initials(h.sourceCoordinator?.name)}</Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 16, fontWeight: 900 }} noWrap>{h.sourceCoordinator?.name || 'Transport Coordinator'}</Typography>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>asks you to cover {i.vehicles.length} truck{i.vehicles.length === 1 ? '' : 's'} · {pretty(h.reasonType)}</Typography>
                    </Box>
                    <Pill status="PENDING" />
                  </Stack>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5, p: 1.1, borderRadius: '12px', bgcolor: alpha(B.main, 0.06) }}>
                    <EventIcon sx={{ color: B.main }} />
                    <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{day(h.startDate)} – {day(h.endDate)}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>· {daysBetween(h.startDate, h.endDate)} days</Typography>
                  </Stack>
                  {(i.message || h.reason) && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1 }}>“{i.message || h.reason}”</Typography>}
                  <Box sx={{ mt: 1.25 }}><Trucks vehicles={i.vehicles} /></Box>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.25 }}>Accepting gives you day-to-day control of these trucks for the period only. Ownership does not change.</Typography>
                  <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                    <Button fullWidth variant="contained" disableElevation startIcon={busyInvite === i.id ? <CircularProgress size={14} color="inherit" /> : <CheckIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'ACCEPT')} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Accept</Button>
                    <Button fullWidth variant="outlined" color="error" startIcon={<CloseIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'DECLINE')} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>Decline</Button>
                  </Stack>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {/* ── In force now ── */}
      {active.length > 0 && (
        <Box sx={{ mb: 1.75 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 850, mb: 1, px: 0.5 }}>In force now</Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>
            {active.map((h) => {
              const p = coverProgress(h.startDate, h.endDate);
              const c = h.sentByMe ? '#0284c7' : '#db2777';
              return (
                <Box key={h.id} sx={card}>
                  <Stack direction="row" spacing={1.1} alignItems="center">
                    <Box sx={{ width: 38, height: 38, borderRadius: '11px', display: 'grid', placeItems: 'center', color: c, bgcolor: alpha(c, 0.12) }}>{h.sentByMe ? <CallMadeIcon fontSize="small" /> : <CallReceivedIcon fontSize="small" />}</Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14.5, fontWeight: 900 }} noWrap>{h.sentByMe ? `To ${h.counterpart}` : `From ${h.counterpart}`}</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{pretty(h.reasonType)}</Typography>
                    </Box>
                    <Pill status={h.status} />
                  </Stack>
                  <Box sx={{ mt: 1.5 }}>
                    <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 12.5, fontWeight: 750 }}>{day(h.startDate)}</Typography><Typography sx={{ fontSize: 12.5, fontWeight: 750 }}>{day(h.endDate)}</Typography></Stack>
                    <Box sx={{ position: 'relative', mt: 0.5, height: 9, borderRadius: 99, bgcolor: alpha(B.main, 0.12), overflow: 'hidden' }}><Box sx={{ width: `${p.pct}%`, height: '100%', borderRadius: 99, background: `linear-gradient(90deg, ${B.light}, ${B.main})` }} /></Box>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{p.started ? `${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left · trucks go back on ${day(h.endDate)}` : `Starts ${day(h.startDate)}`}</Typography>
                  </Box>
                  <Box sx={{ mt: 1.25 }}><Trucks vehicles={h.trucks} /></Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {/* ── History ── */}
      <Box sx={{ ...card, p: { xs: 1.5, md: 2 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
          <Box>
            <Typography sx={{ fontSize: 16, fontWeight: 850 }}>Handover history</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{filtered.length} of {decorated.length}{focus ? ` · ${tiles.find((t) => t[0] === focus)?.[1]}` : ''}</Typography>
          </Box>
          <TextField size="small" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a coordinator, truck or reason…" sx={{ width: { xs: '100%', sm: 320 } }}
            inputProps={{ 'aria-label': 'Search handovers' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 42 } }} />
        </Stack>

        {rows === null ? (
          <Stack spacing={1}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={68} animation="wave" sx={{ borderRadius: '14px' }} />)}</Stack>
        ) : !filtered.length ? (
          <Stack alignItems="center" spacing={1.25} sx={{ py: 5, px: 2, textAlign: 'center' }}>
            <Box sx={{ width: 64, height: 64, borderRadius: '20px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1) }}><SwapHorizIcon sx={{ fontSize: 32 }} /></Box>
            <Typography sx={{ fontWeight: 900, fontSize: 17 }}>{query || focus ? 'No matching handovers' : 'No handovers yet'}</Typography>
            {query || focus ? (
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Try another search or clear the filter.</Typography>
            ) : (
              <>
                <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 460 }}>Going on leave or off duty? Hand your trucks to another coordinator for a set period. They come back to you automatically.</Typography>
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0,1fr))' }, maxWidth: 640, width: '100%', mt: 1 }}>
                  {[['1', 'Pick the trucks and a coordinator'], ['2', 'They accept the handover'], ['3', 'The trucks come back on the end date']].map(([n, t]) => (
                    <Stack key={n} direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha(B.main, 0.05), textAlign: 'left' }}>
                      <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 900, color: '#fff', bgcolor: B.main, flexShrink: 0 }}>{n}</Box>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{t}</Typography>
                    </Stack>
                  ))}
                </Box>
                <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Hand over trucks</Button>
              </>
            )}
          </Stack>
        ) : (
          <Stack spacing={1}>
            {filtered.map((h) => {
              const open = expanded.has(h.id);
              const c = h.sentByMe ? '#0284c7' : '#db2777';
              return (
                <Box key={h.id} sx={{ borderRadius: '16px', border: '1px solid', borderColor: open ? alpha(B.main, 0.4) : 'divider', bgcolor: open ? alpha(B.main, 0.03) : 'background.paper', overflow: 'hidden', transition: 'border-color .15s' }}>
                  <ButtonBase onClick={() => toggle(h.id)} aria-expanded={open} sx={{ width: '100%', display: 'grid', gridTemplateColumns: { xs: 'auto 1fr auto', md: 'auto minmax(0,1.4fr) minmax(0,1fr) auto auto' }, gap: 1.5, alignItems: 'center', p: 1.4, textAlign: 'left' }}>
                    <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: c, bgcolor: alpha(c, 0.12) }}>{h.sentByMe ? <CallMadeIcon fontSize="small" /> : <CallReceivedIcon fontSize="small" />}</Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontSize: 14.5, fontWeight: 850 }} noWrap>{h.sentByMe ? `To ${h.counterpart}` : `From ${h.counterpart}`}</Typography>
                      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{pretty(h.reasonType)}{h.reason ? ` · ${h.reason}` : ''}</Typography>
                    </Box>
                    <Box sx={{ display: { xs: 'none', md: 'block' }, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 750 }} noWrap>{day(h.startDate)} – {day(h.endDate)}</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{h.trucks.length} truck{h.trucks.length === 1 ? '' : 's'} · {daysBetween(h.startDate, h.endDate)} days</Typography>
                    </Box>
                    <Stack direction="row" spacing={0.5} sx={{ display: { xs: 'none', md: 'flex' } }}>
                      {h.myInvite && h.myInvite.status !== h.status && <Pill status={h.myInvite.status} />}
                      <Pill status={h.status} />
                    </Stack>
                    <ExpandMoreIcon sx={{ color: 'text.secondary', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                  </ButtonBase>
                  <Collapse in={open} unmountOnExit>
                    <Stack spacing={1} sx={{ px: 1.75, pb: 1.75 }}>
                      {(h.invites || []).map((i) => (
                        <Box key={i.id} sx={{ p: 1.25, borderRadius: '14px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                          <Stack direction="row" spacing={1.1} alignItems="center">
                            <Avatar sx={{ width: 32, height: 32, fontSize: 13, fontWeight: 900, bgcolor: alpha(B.main, 0.12), color: B.main }}>{initials(i.recipientCoordinator?.name)}</Avatar>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{i.recipientCoordinator?.name || 'Receiving TC'}{i.recipientCoordinatorId === myId ? ' (you)' : ''}</Typography>
                              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{i.respondedAt ? `Answered ${dayTime(i.respondedAt)}` : 'No answer yet'}</Typography>
                            </Box>
                            <Pill status={i.status} />
                          </Stack>
                          {i.message && <Typography sx={{ fontSize: 13, mt: 1 }}>“{i.message}”</Typography>}
                          {i.responseNote && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>Reply: {i.responseNote}</Typography>}
                          <Box sx={{ mt: 1 }}><Trucks vehicles={i.vehicles} max={12} /></Box>
                          {i.recipientCoordinatorId === myId && i.status === 'PENDING' && (
                            <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                              <Button size="small" variant="contained" disableElevation startIcon={<CheckIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'ACCEPT')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Accept</Button>
                              <Button size="small" color="error" startIcon={<CloseIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'DECLINE')} sx={{ textTransform: 'none', fontWeight: 800 }}>Decline</Button>
                            </Stack>
                          )}
                        </Box>
                      ))}
                    </Stack>
                  </Collapse>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
      <HandoverDialog open={creating} onClose={() => setCreating(false)} onDone={load} myEmployeeId={myId} />
    </Box>
  );
}
