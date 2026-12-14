import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, Collapse, DialogContent, Divider, FormControl, Grid, IconButton, InputAdornment, InputLabel, LinearProgress, MenuItem, Select, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/CancelOutlined';
import AddIcon from '@mui/icons-material/Add';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import { api } from '../../api/client.js';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';

const today = () => new Date().toISOString().slice(0, 10);
const afterDays = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const date = (value) => (value ? new Date(value).toLocaleDateString() : '—');

/** Capacity status → colour; a bar goes amber at 85% and red when full. */
export const CAPACITY_COLOUR = { AVAILABLE: '#16a34a', NEAR_LIMIT: '#f59e0b', FULL: '#dc2626' };
export const fillColour = (pct, base) => (pct >= 100 ? '#dc2626' : pct >= 85 ? '#f59e0b' : base);
const HANDOVER_COLOUR = { ACTIVE: '#16a34a', PARTIALLY_ACCEPTED: '#f59e0b', INVITED: '#4f46e5', ACCEPTED: '#16a34a', DECLINED: '#dc2626', PENDING: '#f59e0b' };
const initials = (name) => String(name || '?').replace(/\(.*?\)/g, '').trim().split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** One limit, small enough for a one-line row: "Permanent 295/500" over a thin bar. */
function Gauge({ label, used, max, pct, colour, width }) {
  return (
    <Tooltip title={`${label}: ${used} of ${max} · ${Math.max(0, max - used)} left`}>
      <Box sx={{ width, flexShrink: 0, display: { xs: 'none', sm: 'block' } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={0.5}>
          <Typography sx={{ fontSize: 11, color: 'text.secondary', fontWeight: 650 }} noWrap>{label}</Typography>
          <Typography sx={{ fontSize: 11.5, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }} noWrap>{used}<Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>/{max}</Box></Typography>
        </Stack>
        <LinearProgress variant="determinate" value={Math.min(100, pct || 0)} sx={{ mt: 0.4, height: 5, borderRadius: 99, bgcolor: alpha(colour, 0.13), '& .MuiLinearProgress-bar': { bgcolor: fillColour(pct, colour), borderRadius: 99 } }} />
      </Box>
    </Tooltip>
  );
}

const softCard = {
  borderRadius: '22px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

const itemSx = (expanded) => ({
  px: 1.25, py: 0.9,
  borderRadius: '14px',
  border: '1px solid',
  borderColor: (t) => (expanded ? alpha(t.palette.primary.main, 0.45) : alpha(t.palette.divider, 0.65)),
  bgcolor: (t) => (expanded ? alpha(t.palette.primary.main, 0.04) : alpha(t.palette.text.primary, 0.015)),
  cursor: 'pointer',
  transition: 'border-color .18s ease, box-shadow .18s ease, transform .18s ease',
  '&:hover': { borderColor: (t) => alpha(t.palette.primary.main, 0.35), transform: 'translateY(-1px)' },
});

function ExpandButton({ open }) {
  return (
    <IconButton size="small" aria-label={open ? 'Collapse details' : 'Expand details'} sx={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform .2s' }}>
      <ExpandMoreIcon fontSize="small" />
    </IconButton>
  );
}

function VehiclePill({ item }) {
  const vehicle = item.vehicle || item;
  const status = vehicle.responsibilityStatus === 'TEMPORARILY_HANDED_OVER'
    ? 'Temporarily handed over'
    : vehicle.status ? pretty(vehicle.status) : null;
  return <Chip size="small" variant="outlined" icon={<LocalShippingIcon />} label={`${vehicle.registrationNumber || 'Truck'}${status ? ` · ${status}` : ''}`} />;
}

function SearchField({ value, onChange, placeholder }) {
  return (
    <TextField
      fullWidth
      size="small"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }}
    />
  );
}

export default function FleetHandovers() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  useEffect(() => { if (user?.role === 'TRANSPORT_COORDINATOR') navigate('/fleet/my-fleet', { replace: true }); }, [user?.role, navigate]);
  const [rows, setRows] = useState([]);
  const [capacity, setCapacity] = useState([]);
  const [meta, setMeta] = useState({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [vehicles, setVehicles] = useState([]);
  const [assignments, setAssignments] = useState({});
  const [form, setForm] = useState({ reasonType: 'EMERGENCY', reason: '', startDate: today(), endDate: afterDays(3) });
  const [saving, setSaving] = useState(false);
  const [expandedCapacity, setExpandedCapacity] = useState(new Set());
  const [expandedHandovers, setExpandedHandovers] = useState(new Set());
  const [capacityQuery, setCapacityQuery] = useState('');
  const [handoverQuery, setHandoverQuery] = useState('');
  const [capacityFocus, setCapacityFocus] = useState('');
  const [handoverFocus, setHandoverFocus] = useState('');

  const toggleSet = (setter, id) => setter((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const load = useCallback(async () => {
    setLoading(true);
    const [handoverResult, capacityResult] = await Promise.allSettled([
      api.get('/fleet/handovers'), api.get('/fleet/coordinators/capacity'),
    ]);
    const handoverData = handoverResult.status === 'fulfilled' ? handoverResult.value.data : null;
    const capacityData = capacityResult.status === 'fulfilled' ? capacityResult.value.data : null;
    const nextRows = handoverData?.data || [];
    const nextMeta = handoverData?.meta || {};
    const nextCapacity = capacityData?.data || [];
    setRows(nextRows); setMeta(nextMeta); setCapacity(nextCapacity);
    setSourceId((current) => {
      if (nextCapacity.some((c) => c.id === current)) return current;
      const preferred = nextMeta.myEmployeeId;
      return nextCapacity.some((c) => c.id === preferred) ? preferred : (nextCapacity[0]?.id || '');
    });
    if (handoverResult.status === 'rejected') toast.error(handoverResult.reason?.response?.data?.message || 'Could not load handovers');
    else if (capacityResult.status === 'rejected') toast.error(capacityResult.reason?.response?.data?.message || 'Could not load TC capacity');
    setLoading(false);
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!open || !sourceId) return;
    api.get('/fleet/handovers/source-vehicles', { params: { sourceCoordinatorId: sourceId } })
      .then((r) => { setVehicles(r.data?.data || []); setAssignments({}); })
      .catch(() => { setVehicles([]); setAssignments({}); });
  }, [open, sourceId]);

  const pendingMine = useMemo(() => rows.flatMap((h) => h.invites
    .filter((i) => i.recipientCoordinatorId === meta.myEmployeeId && i.status === 'PENDING')
    .map((i) => ({ ...i, handover: h }))), [rows, meta.myEmployeeId]);

  const activeCount = rows.filter((x) => ['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(x.status)).length;
  const nearFullCount = capacity.filter((x) => x.capacityStatus !== 'AVAILABLE' || x.handoverCapacityStatus !== 'AVAILABLE').length;

  const projectedByCoordinator = useMemo(() => {
    const selected = {};
    Object.values(assignments).forEach((id) => { if (id) selected[id] = (selected[id] || 0) + 1; });
    return new Map(capacity.map((c) => [c.id, {
      selected: selected[c.id] || 0,
      projected: c.handoverReserved + (selected[c.id] || 0),
      remaining: Math.max(0, c.handoverRemaining - (selected[c.id] || 0)),
      over: (selected[c.id] || 0) > c.handoverRemaining,
    }]));
  }, [assignments, capacity]);

  const overCapacity = [...projectedByCoordinator.values()].some((x) => x.over);

  const filteredCapacity = useMemo(() => {
    const q = capacityQuery.trim().toLowerCase();
    return capacity.filter((c) => {
      if (capacityFocus === 'near' && c.capacityStatus === 'AVAILABLE' && c.handoverCapacityStatus === 'AVAILABLE') return false;
      if (!q) return true;
      return `${c.name} ${c.employeeNo || ''}`.toLowerCase().includes(q);
    }).sort((a, b) => Math.max(b.percentage, b.handoverPercentage) - Math.max(a.percentage, a.handoverPercentage));
  }, [capacity, capacityQuery, capacityFocus]);

  const filteredHandovers = useMemo(() => {
    const q = handoverQuery.trim().toLowerCase();
    return rows.filter((h) => {
      if (handoverFocus === 'active' && !['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status)) return false;
      if (handoverFocus === 'pending' && h.status !== 'INVITED' && !h.invites?.some((i) => i.status === 'PENDING')) return false;
      if (!q) return true;
      const hay = [
        h.sourceCoordinator?.name, h.reasonType, h.reason, h.status,
        ...(h.invites || []).flatMap((i) => [i.recipientCoordinator?.name, i.status, ...(i.vehicles || []).map((v) => v.registrationNumber || v.vehicle?.registrationNumber)]),
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, handoverQuery, handoverFocus]);

  const create = async () => {
    const grouped = {};
    Object.entries(assignments).forEach(([vehicleId, recipientCoordinatorId]) => {
      if (!recipientCoordinatorId) return;
      grouped[recipientCoordinatorId] = grouped[recipientCoordinatorId] || [];
      grouped[recipientCoordinatorId].push(vehicleId);
    });
    const invites = Object.entries(grouped).map(([recipientCoordinatorId, vehicleIds]) => ({ recipientCoordinatorId, vehicleIds }));
    if (!invites.length) return toast.error('Assign at least one truck to a receiving TC');
    if (overCapacity) return toast.error('One receiving TC exceeds the configured handover capacity');
    setSaving(true);
    try {
      await api.post('/fleet/handovers', { ...form, sourceCoordinatorId: sourceId, invites }, { _silent: true });
      toast.success('Handover invitations sent'); setOpen(false); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create handover'); }
    finally { setSaving(false); }
  };

  const respond = async (inviteId, decision) => {
    try {
      await api.post(`/fleet/handovers/invites/${inviteId}/respond`, { decision }, { _silent: true });
      toast.success(decision === 'ACCEPT' ? 'Handover accepted' : 'Handover declined'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not respond'); }
  };

  const restore = async (id) => {
    try { await api.post(`/fleet/handovers/${id}/restore`, {}, { _silent: true }); toast.success('Temporary cover ended; permanent TC responsibility remains unchanged'); await load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not restore responsibilities'); }
  };

  if (user?.role === 'TRANSPORT_COORDINATOR') return null;

  const quiet = !loading && pendingMine.length === 0 && nearFullCount === 0;

  return (
    <Box sx={pageSx}>
      <Deck label="Handovers">
      <PageTitle icon={SwapHorizIcon} title="TC Capacity & Handovers" lede={quiet ? 'No handover is waiting, and no coordinator is near capacity.' : 'Permanent ownership stays in place. Temporary cover is tracked here.'}>
        {!loading && <StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        <Tooltip title="Refresh"><span><IconButton aria-label="Refresh handovers" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
        <Button variant="contained" disableElevation startIcon={<AddIcon />} disabled={!capacity.length} onClick={() => setOpen(true)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>Create handover</Button>
      </PageTitle>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mb: 1.75 }}>
        <FigureTile icon={GroupsIcon} color="#4f46e5" value={loading ? null : capacity.length} label="Coordinators" hint="Transport Coordinators in scope" active={!capacityFocus && !handoverFocus} onClick={() => { setCapacityFocus(''); setHandoverFocus(''); }} />
        <FigureTile icon={MailOutlineIcon} color="#f59e0b" value={loading ? null : pendingMine.length} label="Waiting for you" hint="Handover invitations you have not answered" active={handoverFocus === 'pending'} onClick={() => setHandoverFocus((f) => (f === 'pending' ? '' : 'pending'))} />
        <FigureTile icon={SwapHorizIcon} color="#0891b2" value={loading ? null : activeCount} label="Active cover" hint="Handovers in force now" active={handoverFocus === 'active'} onClick={() => setHandoverFocus((f) => (f === 'active' ? '' : 'active'))} />
        <FigureTile icon={WarningIcon} color="#dc2626" value={loading ? null : nearFullCount} label="Near or at capacity" hint="Coordinators at 85% or more of a limit" active={capacityFocus === 'near'} onClick={() => setCapacityFocus((f) => (f === 'near' ? '' : 'near'))} />
      </Box>

      {pendingMine.length > 0 && (
        <Card sx={{ ...softCard, mb: 2.5, borderColor: (t) => alpha(t.palette.warning.main, 0.45) }}>
          <CardContent sx={{ p: 2.25 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}><MailOutlineIcon sx={{ color: '#f59e0b' }} /><Typography sx={{ fontWeight: 850, fontSize: 15 }}>Waiting for your answer</Typography></Stack>
            <Stack spacing={1.25}>
              {pendingMine.map((i) => (
                <Box key={i.id} sx={{ p: 1.6, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.28), bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5} alignItems={{ md: 'center' }}>
                    <Box>
                      <Typography fontWeight={800}>{i.handover.sourceCoordinator?.name} · {i.vehicles.length} truck{i.vehicles.length === 1 ? '' : 's'}</Typography>
                      <Typography variant="body2" color="text.secondary">{date(i.handover.startDate)} – {date(i.handover.endDate)} · {pretty(i.handover.reasonType)}</Typography>
                      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>{i.vehicles.map((v) => <VehiclePill key={v.id} item={v} />)}</Stack>
                    </Box>
                    <Stack direction="row" spacing={1} flexShrink={0}>
                      <Button color="error" startIcon={<CloseIcon />} onClick={() => respond(i.id, 'DECLINE')}>Decline</Button>
                      <Button variant="contained" startIcon={<CheckIcon />} onClick={() => respond(i.id, 'ACCEPT')}>Accept</Button>
                    </Stack>
                  </Stack>
                </Box>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Grid container spacing={2.5} alignItems="stretch">
        <Grid item xs={12} lg={5}>
          <Card sx={{ ...softCard, height: '100%' }}>
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#4f46e5', bgcolor: alpha('#4f46e5', 0.1) }}><GroupsIcon fontSize="small" /></Box>
                  <Box>
                    <Typography sx={{ fontWeight: 850, fontSize: 15 }}>TC capacity</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{filteredCapacity.length} of {capacity.length} coordinators</Typography>
                  </Box>
                </Stack>
                {capacityFocus === 'near' && <Chip size="small" color="warning" label="Near / full" onDelete={() => setCapacityFocus('')} />}
              </Stack>
              <SearchField value={capacityQuery} onChange={setCapacityQuery} placeholder="Search coordinator…" />
              {/* Fullest first; the list scrolls inside the card, so twenty coordinators still fit the page. */}
              <Stack spacing={0.75} sx={{ mt: 1.5, maxHeight: 620, overflowY: 'auto', pr: 0.5, mr: -0.5, '& > *': { flexShrink: 0 } }}>
                {filteredCapacity.map((c) => {
                  const expanded = expandedCapacity.has(c.id);
                  return (
                    <Box key={c.id} role="button" tabIndex={0} onClick={() => toggleSet(setExpandedCapacity, c.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggleSet(setExpandedCapacity, c.id); }} sx={itemSx(expanded)}>
                      <Stack direction="row" alignItems="center" spacing={1.25}>
                        <Box sx={{ width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 12, fontWeight: 850, color: CAPACITY_COLOUR[c.capacityStatus] || '#4f46e5', bgcolor: alpha(CAPACITY_COLOUR[c.capacityStatus] || '#4f46e5', 0.12) }}>{initials(c.name)}</Box>
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 850, lineHeight: 1.3 }} noWrap title={c.name}>{c.name}</Typography>
                          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }} noWrap>{c.employeeNo}{c.assignedVehicles ? ` · ${c.assignedVehicles.length} truck${c.assignedVehicles.length === 1 ? '' : 's'}` : ''}</Typography>
                        </Box>
                        <Gauge label="Permanent" used={c.assigned} max={c.max} pct={c.percentage} colour="#4f46e5" width={128} />
                        <Gauge label="Cover" used={c.handoverReserved} max={c.handoverMax} pct={c.handoverPercentage} colour="#0891b2" width={84} />
                        <SoftPill label={`${c.percentage}%`} color={CAPACITY_COLOUR[c.capacityStatus] || '#16a34a'} />
                        <ExpandButton open={expanded} />
                      </Stack>
                      {(c.approvedLeave || c.outgoingHandover) && (
                        <Typography variant="caption" color="warning.main" sx={{ mt: 0.5, ml: '46px', display: 'block' }}>
                          {c.approvedLeave ? `Leave ${date(c.approvedLeave.startDate)} – ${date(c.approvedLeave.endDate)}` : pretty(c.outgoingHandover.status)}
                        </Typography>
                      )}

                      <Collapse in={expanded} timeout="auto" unmountOnExit>
                        <Divider sx={{ my: 1.5 }} />
                        <Stack spacing={1.5} onClick={(e) => e.stopPropagation()}>
                          <Box>
                            <Typography variant="caption" fontWeight={800} color="text.secondary">Permanent trucks ({c.assignedVehicles?.length || 0})</Typography>
                            <Stack spacing={0.75} sx={{ mt: 0.75 }}>
                              {c.assignedVehicles?.length
                                ? c.assignedVehicles.map((v) => (
                                  <Stack key={v.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.5}>
                                    <VehiclePill item={v} />
                                    {v.responsibilityStatus === 'TEMPORARILY_HANDED_OVER' && <Typography variant="caption" color="warning.main" fontWeight={750}>Cover by {v.temporaryRecipientCoordinatorName} · {date(v.handoverEndDate)}</Typography>}
                                  </Stack>
                                ))
                                : <Typography variant="body2" color="text.secondary">None assigned.</Typography>}
                            </Stack>
                          </Box>
                          <Box>
                            <Typography variant="caption" fontWeight={800} color="text.secondary">Active cover ({c.handoverActiveVehicles?.length || 0})</Typography>
                            <Stack spacing={1} sx={{ mt: 0.75 }}>
                              {c.handoverActiveGroups?.length
                                ? c.handoverActiveGroups.map((group) => (
                                  <Box key={group.sourceCoordinatorId} sx={{ p: 1.1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}>
                                    <Typography variant="body2" fontWeight={850}>From {group.sourceCoordinatorName}</Typography>
                                    <Stack spacing={0.65} sx={{ mt: 0.75 }}>{group.vehicles.map((item) => <Stack key={item.id} direction="row" justifyContent="space-between" spacing={1}><VehiclePill item={item} /><Typography variant="caption" color="text.secondary">Until {date(item.invite?.handover?.endDate)}</Typography></Stack>)}</Stack>
                                  </Box>
                                ))
                                : <Typography variant="body2" color="text.secondary">None.</Typography>}
                            </Stack>
                          </Box>
                          <Box>
                            <Typography variant="caption" fontWeight={800} color="text.secondary">Pending reservations ({c.handoverPendingVehicles?.length || 0})</Typography>
                            <Stack spacing={1} sx={{ mt: 0.75 }}>
                              {c.handoverPendingGroups?.length
                                ? c.handoverPendingGroups.map((group) => (
                                  <Box key={group.sourceCoordinatorId} sx={{ p: 1.1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}>
                                    <Typography variant="body2" fontWeight={850}>From {group.sourceCoordinatorName}</Typography>
                                    <Stack spacing={0.65} sx={{ mt: 0.75 }}>{group.vehicles.map((item) => <Stack key={item.id} direction="row" justifyContent="space-between" spacing={1}><VehiclePill item={item} /><Typography variant="caption" color="text.secondary">{pretty(item.invite?.handover?.reasonType)}</Typography></Stack>)}</Stack>
                                  </Box>
                                ))
                                : <Typography variant="body2" color="text.secondary">None.</Typography>}
                            </Stack>
                          </Box>
                          <Grid container spacing={1.25}>
                            <Grid item xs={6}><Box sx={{ p: 1.2, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}><Typography variant="caption" color="text.secondary">Permanent limit</Typography><Typography fontWeight={850}>{c.max}</Typography></Box></Grid>
                            <Grid item xs={6}><Box sx={{ p: 1.2, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}><Typography variant="caption" color="text.secondary">Handover limit</Typography><Typography fontWeight={850}>{c.handoverMax}</Typography></Box></Grid>
                          </Grid>
                        </Stack>
                      </Collapse>
                    </Box>
                  );
                })}
                {!loading && !filteredCapacity.length && <Typography variant="body2" color="text.secondary" sx={{ px: 0.5, py: 1 }}>{capacityQuery || capacityFocus ? 'No matching coordinators.' : 'No Transport Coordinators in scope.'}</Typography>}
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} lg={7}>
          <Card sx={{ ...softCard, height: '100%' }}>
            <CardContent sx={{ p: 2.25 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#0891b2', bgcolor: alpha('#0891b2', 0.1) }}><HistoryIcon fontSize="small" /></Box>
                  <Box>
                    <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Handover history</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{filteredHandovers.length} of {rows.length} handovers</Typography>
                  </Box>
                </Stack>
                {handoverFocus && <Chip size="small" color={handoverFocus === 'pending' ? 'warning' : 'info'} label={handoverFocus === 'pending' ? 'Pending' : 'Active'} onDelete={() => setHandoverFocus('')} />}
              </Stack>
              <SearchField value={handoverQuery} onChange={setHandoverQuery} placeholder="Search TC, truck, reason or status…" />
              <Stack spacing={1.25} sx={{ mt: 1.75 }}>
                {filteredHandovers.map((h) => {
                  const expanded = expandedHandovers.has(h.id);
                  return (
                    <Box key={h.id} role="button" tabIndex={0} onClick={() => toggleSet(setExpandedHandovers, h.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggleSet(setExpandedHandovers, h.id); }} sx={itemSx(expanded)}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ sm: 'center' }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography fontWeight={850}>{h.sourceCoordinator?.name || 'Transport Coordinator'} · {pretty(h.reasonType)}</Typography>
                          <Typography variant="body2" color="text.secondary">{date(h.startDate)} – {date(h.endDate)}{h.reason ? ` · ${h.reason}` : ''}</Typography>
                        </Box>
                        <Stack direction="row" spacing={0.5} alignItems="center" flexShrink={0}>
                          <SoftPill label={pretty(h.status)} color={HANDOVER_COLOUR[h.status] || '#64748b'} />
                          <ExpandButton open={expanded} />
                        </Stack>
                      </Stack>
                      <Stack spacing={0.6} sx={{ mt: 1.25 }}>
                        {h.invites.map((i) => (
                          <Stack key={i.id} direction="row" justifyContent="space-between" spacing={1}>
                            <Typography variant="body2">{i.recipientCoordinator?.name || 'Receiving TC'} · {i.vehicles.length} truck{i.vehicles.length === 1 ? '' : 's'}</Typography>
                            <SoftPill label={pretty(i.status)} color={HANDOVER_COLOUR[i.status] || '#64748b'} />
                          </Stack>
                        ))}
                      </Stack>

                      <Collapse in={expanded} timeout="auto" unmountOnExit>
                        <Stack spacing={1.5} sx={{ mt: 1.5 }} onClick={(e) => e.stopPropagation()}>
                          <Grid container spacing={1.25}>
                            <Grid item xs={12} sm={4}><Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: '10px' }}><Stack direction="row" spacing={0.75} alignItems="center"><PersonIcon fontSize="small" color="action" /><Typography variant="caption" color="text.secondary">Source TC</Typography></Stack><Typography fontWeight={800}>{h.sourceCoordinator?.name || '—'}</Typography></Box></Grid>
                            <Grid item xs={12} sm={4}><Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: '10px' }}><Stack direction="row" spacing={0.75} alignItems="center"><ScheduleIcon fontSize="small" color="action" /><Typography variant="caption" color="text.secondary">Cover period</Typography></Stack><Typography fontWeight={800}>{date(h.startDate)} – {date(h.endDate)}</Typography></Box></Grid>
                            <Grid item xs={12} sm={4}><Box sx={{ p: 1.2, bgcolor: (t) => alpha(t.palette.text.primary, 0.04), borderRadius: '10px' }}><Typography variant="caption" color="text.secondary">Manager initiated</Typography><Typography fontWeight={800}>{h.managerInitiated ? 'Yes' : 'No'}</Typography></Box></Grid>
                          </Grid>
                          {h.invites.map((i) => (
                            <Box key={i.id} sx={{ p: 1.4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), borderRadius: '12px' }}>
                              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                                <Box>
                                  <Typography fontWeight={800}>{i.recipientCoordinator?.name || 'Receiving TC'}</Typography>
                                  <Typography variant="caption" color="text.secondary">{pretty(i.status)}{i.respondedAt ? ` · ${new Date(i.respondedAt).toLocaleString()}` : ''}</Typography>
                                </Box>
                                <SoftPill label={pretty(i.status)} color={HANDOVER_COLOUR[i.status] || '#64748b'} />
                              </Stack>
                              {i.message && <Typography variant="body2" sx={{ mt: 1 }}>{i.message}</Typography>}
                              {i.responseNote && <Alert severity="info" sx={{ mt: 1 }}>Response: {i.responseNote}</Alert>}
                              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                                {i.vehicles.map((v) => (
                                  <Tooltip key={v.id} title={`${pretty(v.status)}${v.assignedAt ? ` · assigned ${new Date(v.assignedAt).toLocaleString()}` : ''}${v.restoredAt ? ` · restored ${new Date(v.restoredAt).toLocaleString()}` : ''}`}>
                                    <span><VehiclePill item={v} /></span>
                                  </Tooltip>
                                ))}
                              </Stack>
                            </Box>
                          ))}
                          {['ACTIVE', 'PARTIALLY_ACCEPTED', 'INVITED'].includes(h.status) && (meta.canManageAll || h.sourceCoordinatorId === meta.myEmployeeId) && (
                            <Button size="small" sx={{ alignSelf: 'flex-start' }} startIcon={<SwapHorizIcon />} onClick={() => restore(h.id)}>Restore original TC</Button>
                          )}
                        </Stack>
                      </Collapse>
                    </Box>
                  );
                })}
                {!loading && !filteredHandovers.length && (
                  <Stack alignItems="center" spacing={0.75} sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>
                    <Box sx={{ width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#0891b2', bgcolor: alpha('#0891b2', 0.1) }}><SwapHorizIcon sx={{ fontSize: 30 }} /></Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 14.5, color: 'text.primary' }}>{handoverQuery || handoverFocus ? 'No matching handovers' : 'No handovers yet'}</Typography>
                    <Typography sx={{ fontSize: 13, maxWidth: 380 }}>{handoverQuery || handoverFocus ? 'Clear the search or pick another figure above.' : 'When a coordinator goes on leave, hand their trucks to another coordinator for a while. Permanent ownership stays the same.'}</Typography>
                    {!handoverQuery && !handoverFocus && capacity.length > 0 && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={{ mt: 1, borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Create handover</Button>}
                  </Stack>
                )}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
      </Deck>

      <ResponsiveDialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Create handover</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}><TextField select fullWidth size="small" label="Source Transport Coordinator" value={capacity.some((c) => c.id === sourceId) ? sourceId : ''} onChange={(e) => setSourceId(e.target.value)} disabled={!meta.canManageAll}>{capacity.map((c) => <MenuItem key={c.id} value={c.id}>{c.name} · {c.assigned}/{c.max} permanent</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} md={6}><TextField select fullWidth size="small" label="Reason" value={form.reasonType} onChange={(e) => setForm((f) => ({ ...f, reasonType: e.target.value }))}>{['EMERGENCY', 'LEAVE', 'MANAGER_COVER', 'TRAINING', 'OTHER'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="date" label="Start date" InputLabelProps={{ shrink: true }} value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="date" label="End date" InputLabelProps={{ shrink: true }} value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Instructions" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></Grid>
            <Grid item xs={12}><Alert severity="info" sx={{ borderRadius: '12px' }}>Pending invitations reserve handover capacity. Permanent ownership does not change.</Alert></Grid>
            {vehicles.map((v) => (
              <Grid item xs={12} key={v.id}>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ p: 1.4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), borderRadius: '12px' }}>
                  <Box sx={{ flex: 1 }}>
                    <Typography fontWeight={800}>{v.registrationNumber}</Typography>
                    <Typography variant="caption" color="text.secondary">{[v.make, v.model].filter(Boolean).join(' ')} · {pretty(v.status)}</Typography>
                  </Box>
                  <FormControl size="small" sx={{ minWidth: { md: 320 } }}>
                    <InputLabel>Receiving TC</InputLabel>
                    <Select label="Receiving TC" value={capacity.some((c) => c.id === assignments[v.id] && c.id !== sourceId) ? assignments[v.id] : ''} onChange={(e) => setAssignments((a) => ({ ...a, [v.id]: e.target.value }))}>
                      <MenuItem value="">Do not hand over</MenuItem>
                      {capacity.filter((c) => c.id !== sourceId).map((c) => {
                        const p = projectedByCoordinator.get(c.id);
                        return <MenuItem key={c.id} value={c.id} disabled={c.handoverRemaining <= 0 || (p?.over && assignments[v.id] !== c.id)}>{c.name} · {p?.projected ?? c.handoverReserved}/{c.handoverMax} · {p?.remaining ?? c.handoverRemaining} left</MenuItem>;
                      })}
                    </Select>
                  </FormControl>
                </Stack>
              </Grid>
            ))}
            {!vehicles.length && <Grid item xs={12}><Alert severity="warning" sx={{ borderRadius: '12px' }}>This TC has no permanent trucks available for handover.</Alert></Grid>}
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={saving || !vehicles.length || overCapacity} onClick={create}>{saving ? 'Sending…' : 'Send invitations'}</Button>
        </DialogActions>
      </ResponsiveDialog>
    </Box>
  );
}
