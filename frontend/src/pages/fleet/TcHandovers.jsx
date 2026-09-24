import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Collapse, Grid, IconButton,
  InputAdornment, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/CancelOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CallReceivedIcon from '@mui/icons-material/CallReceivedOutlined';
import CallMadeIcon from '@mui/icons-material/CallMadeOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { StatCard, EmptyState } from '../../components/common/ui.jsx';
import { pretty } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';

const date = (value) => (value ? new Date(value).toLocaleDateString() : '—');
const dateTime = (value) => (value ? new Date(value).toLocaleString() : '—');

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const itemSx = (expanded) => ({
  p: 1.75,
  borderRadius: 3,
  border: '1px solid',
  borderColor: (t) => (expanded ? alpha(t.palette.primary.main, 0.45) : alpha(t.palette.divider, 0.65)),
  bgcolor: (t) => (expanded ? alpha(t.palette.primary.main, 0.04) : alpha(t.palette.text.primary, 0.015)),
  cursor: 'pointer',
  transition: 'border-color .18s ease, box-shadow .18s ease, transform .18s ease',
  '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.35), transform: 'translateY(-1px)' },
});

const inviteStatusColor = (status) => (status === 'ACCEPTED' ? 'success' : status === 'DECLINED' ? 'error' : 'warning');
const handoverStatusColor = (status) => (status === 'ACTIVE' ? 'success' : status === 'PARTIALLY_ACCEPTED' ? 'warning' : status === 'DECLINED' || status === 'CANCELLED' ? 'error' : status === 'COMPLETED' ? 'default' : 'info');

function ExpandButton({ open }) {
  return (
    <IconButton size="small" aria-label={open ? 'Collapse details' : 'Expand details'} sx={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform .2s' }}>
      <ExpandMoreIcon fontSize="small" />
    </IconButton>
  );
}

function VehiclePill({ item }) {
  const vehicle = item.vehicle || item;
  const label = `${vehicle.registrationNumber || 'Truck'}${item.status ? ` · ${pretty(item.status)}` : ''}`;
  return (
    <Tooltip title={`${item.assignedAt ? `Assigned ${dateTime(item.assignedAt)}` : ''}${item.restoredAt ? ` · Restored ${dateTime(item.restoredAt)}` : ''}` || ''}>
      <Chip size="small" variant="outlined" icon={<LocalShippingIcon />} label={label} />
    </Tooltip>
  );
}

export default function TcHandovers() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({});
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState('');
  const [expanded, setExpanded] = useState(new Set());
  const [busyInvite, setBusyInvite] = useState('');

  const toggle = (id) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/handovers');
      setRows(data?.data || []);
      setMeta(data?.meta || {});
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load your handovers');
    } finally {
      setLoading(false);
    }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const myId = meta.myEmployeeId;

  const decorated = useMemo(() => rows.map((h) => {
    const sentByMe = h.sourceCoordinatorId === myId;
    const myInvite = h.invites.find((i) => i.recipientCoordinatorId === myId) || null;
    return { ...h, sentByMe, myInvite };
  }), [rows, myId]);

  const pendingMine = useMemo(() => decorated
    .filter((h) => h.myInvite?.status === 'PENDING')
    .map((h) => ({ ...h.myInvite, handover: h })), [decorated]);

  const sentCount = decorated.filter((h) => h.sentByMe).length;
  const receivedCount = decorated.filter((h) => !h.sentByMe && h.myInvite).length;
  const activeCount = decorated.filter((h) => ['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status)).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return decorated.filter((h) => {
      if (focus === 'sent' && !h.sentByMe) return false;
      if (focus === 'received' && (h.sentByMe || !h.myInvite)) return false;
      if (focus === 'pending' && h.myInvite?.status !== 'PENDING') return false;
      if (focus === 'active' && !['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status)) return false;
      if (!q) return true;
      const hay = [
        h.sourceCoordinator?.name, h.reasonType, h.reason, h.status,
        ...(h.invites || []).flatMap((i) => [i.recipientCoordinator?.name, i.status, ...(i.vehicles || []).map((v) => v.vehicle?.registrationNumber)]),
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [decorated, query, focus]);

  const respond = async (inviteId, decision) => {
    setBusyInvite(inviteId);
    try {
      await api.post(`/fleet/handovers/invites/${inviteId}/respond`, { decision }, { _silent: true });
      toast.success(decision === 'ACCEPT' ? 'Handover accepted — trucks are now in your temporary operational responsibility.' : 'Handover declined');
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not respond to this handover');
    } finally {
      setBusyInvite('');
    }
  };

  return (
    <Box sx={pageSx}>
      <PageHero
        title="My Handovers"
        subtitle="Every truck you've temporarily handed over or received — and what happened to each invitation."
        icon={SwapHorizIcon}
      />

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><StatCard label="Total" value={decorated.length} icon={SwapHorizIcon} onClick={() => setFocus('')} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Sent by me" value={sentCount} icon={CallMadeIcon} color="info" onClick={() => setFocus((f) => (f === 'sent' ? '' : 'sent'))} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Received" value={receivedCount} icon={CallReceivedIcon} color="secondary" onClick={() => setFocus((f) => (f === 'received' ? '' : 'received'))} /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Awaiting me" value={pendingMine.length} icon={ScheduleIcon} color={pendingMine.length ? 'warning' : 'success'} onClick={() => setFocus((f) => (f === 'pending' ? '' : 'pending'))} /></Grid>
      </Grid>

      {pendingMine.length > 0 && (
        <Card sx={{ ...softCard, mb: 2.5, borderColor: (t) => alpha(t.palette.warning.main, 0.45) }}>
          <CardContent sx={{ p: 2.25 }}>
            <Typography fontWeight={850} sx={{ mb: 1.5 }}>Awaiting your response</Typography>
            <Stack spacing={1.25}>
              {pendingMine.map((i) => (
                <Box key={i.id} sx={{ p: 1.6, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.28), bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5} alignItems={{ md: 'center' }}>
                    <Box>
                      <Typography fontWeight={800}>{i.handover.sourceCoordinator?.name || 'Transport Coordinator'} · {i.vehicles.length} truck{i.vehicles.length === 1 ? '' : 's'}</Typography>
                      <Typography variant="body2" color="text.secondary">{date(i.handover.startDate)} – {date(i.handover.endDate)} · {pretty(i.handover.reasonType)}</Typography>
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>{i.vehicles.map((v) => <VehiclePill key={v.id} item={v} />)}</Stack>
                    </Box>
                    <Stack direction="row" spacing={1} flexShrink={0}>
                      <Button color="error" startIcon={<CloseIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'DECLINE')}>Decline</Button>
                      <Button variant="contained" startIcon={<CheckIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'ACCEPT')}>Accept</Button>
                    </Stack>
                  </Stack>
                </Box>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Card sx={softCard}>
        <CardContent sx={{ p: 2.25 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <Box>
              <Typography fontWeight={950}>Handover history</Typography>
              <Typography variant="caption" color="text.secondary">{filtered.length} of {decorated.length}</Typography>
            </Box>
            {focus && <Chip size="small" color="primary" label={{ sent: 'Sent by me', received: 'Received', pending: 'Awaiting me', active: 'Active' }[focus]} onDelete={() => setFocus('')} />}
          </Stack>
          <TextField
            fullWidth size="small" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search TC, truck, reason or status…"
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
          />
          <Stack spacing={1.25} sx={{ mt: 1.75 }}>
            {filtered.map((h) => {
              const isOpen = expanded.has(h.id);
              const counterpart = h.sentByMe
                ? h.invites.map((i) => i.recipientCoordinator?.name).filter(Boolean).join(', ') || 'Receiving TC'
                : h.sourceCoordinator?.name || 'Transport Coordinator';
              return (
                <Box key={h.id} role="button" tabIndex={0} onClick={() => toggle(h.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggle(h.id); }} sx={itemSx(isOpen)}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ sm: 'center' }}>
                    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0 }}>
                      <Box sx={{
                        width: 30, height: 30, borderRadius: 2, display: 'grid', placeItems: 'center', flexShrink: 0,
                        color: h.sentByMe ? 'info.main' : 'secondary.main',
                        bgcolor: (t) => alpha(h.sentByMe ? t.palette.info.main : t.palette.secondary.main, 0.12),
                      }}>
                        {h.sentByMe ? <CallMadeIcon fontSize="small" /> : <CallReceivedIcon fontSize="small" />}
                      </Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={850} noWrap>{h.sentByMe ? `To ${counterpart}` : `From ${counterpart}`} · {pretty(h.reasonType)}</Typography>
                        <Typography variant="body2" color="text.secondary">{date(h.startDate)} – {date(h.endDate)}{h.reason ? ` · ${h.reason}` : ''}</Typography>
                      </Box>
                    </Stack>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexShrink={0}>
                      {h.myInvite && <Chip size="small" color={inviteStatusColor(h.myInvite.status)} label={pretty(h.myInvite.status)} />}
                      <Chip size="small" variant="outlined" color={handoverStatusColor(h.status)} label={pretty(h.status)} />
                      <ExpandButton open={isOpen} />
                    </Stack>
                  </Stack>

                  <Collapse in={isOpen} timeout="auto" unmountOnExit>
                    <Stack spacing={1.5} sx={{ mt: 1.5 }} onClick={(e) => e.stopPropagation()}>
                      <Grid container spacing={1.25}>
                        <Grid item xs={12} sm={4}>
                          <Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: 2 }}>
                            <Stack direction="row" spacing={0.75} alignItems="center"><PersonIcon fontSize="small" color="action" /><Typography variant="caption" color="text.secondary">Source TC</Typography></Stack>
                            <Typography fontWeight={800}>{h.sourceCoordinator?.name || '—'}</Typography>
                          </Box>
                        </Grid>
                        <Grid item xs={12} sm={4}>
                          <Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: 2 }}>
                            <Stack direction="row" spacing={0.75} alignItems="center"><ScheduleIcon fontSize="small" color="action" /><Typography variant="caption" color="text.secondary">Cover period</Typography></Stack>
                            <Typography fontWeight={800}>{date(h.startDate)} – {date(h.endDate)}</Typography>
                          </Box>
                        </Grid>
                        <Grid item xs={12} sm={4}>
                          <Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: 2 }}>
                            <Typography variant="caption" color="text.secondary">Handover status</Typography>
                            <Typography fontWeight={800}>{pretty(h.status)}</Typography>
                          </Box>
                        </Grid>
                      </Grid>
                      {h.invites.map((i) => (
                        <Box key={i.id} sx={{ p: 1.4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), borderRadius: 2.5 }}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                            <Box>
                              <Typography fontWeight={800}>{i.recipientCoordinator?.name || 'Receiving TC'}{i.recipientCoordinatorId === myId ? ' (you)' : ''}</Typography>
                              <Typography variant="caption" color="text.secondary">{pretty(i.status)}{i.respondedAt ? ` · ${dateTime(i.respondedAt)}` : ''}</Typography>
                            </Box>
                            <Chip size="small" color={inviteStatusColor(i.status)} label={pretty(i.status)} />
                          </Stack>
                          {i.message && <Typography variant="body2" sx={{ mt: 1 }}>{i.message}</Typography>}
                          {i.responseNote && <Alert severity="info" sx={{ mt: 1 }}>Response: {i.responseNote}</Alert>}
                          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                            {i.vehicles.map((v) => <VehiclePill key={v.id} item={v} />)}
                          </Stack>
                          {i.recipientCoordinatorId === myId && i.status === 'PENDING' && (
                            <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                              <Button size="small" color="error" startIcon={<CloseIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'DECLINE')}>Decline</Button>
                              <Button size="small" variant="contained" startIcon={<CheckIcon />} disabled={busyInvite === i.id} onClick={() => respond(i.id, 'ACCEPT')}>Accept</Button>
                            </Stack>
                          )}
                        </Box>
                      ))}
                    </Stack>
                  </Collapse>
                </Box>
              );
            })}
            {!loading && !filtered.length && (
              <EmptyState
                icon={SwapHorizIcon}
                title={query || focus ? 'No matching handovers' : 'No handovers yet'}
                subtitle={query || focus ? 'Try another search or clear the filter.' : 'Trucks you hand over or receive temporary cover for will show up here.'}
              />
            )}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
