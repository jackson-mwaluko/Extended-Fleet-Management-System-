import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Box, Card, CardContent, Button, Stack, TextField, MenuItem, Dialog, DialogTitle,
  DialogContent, DialogActions, Grid, Chip, Typography, Alert, Divider, Avatar,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import { api } from '../../api/client.js';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../../context/I18nContext.jsx';
import { pretty, TRIP_STATUSES } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';
import TripRouteOverview from './TripRouteOverview.jsx';
import CargoMasterSelect from './cargo/CargoMasterSelect.jsx';
import { requireCompanyId } from './cargo/_shared.js';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';

// A trip can be cancelled up to Loaded, never once the journey has started — matches the server.
const CANCELLABLE_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'SUSPENDED'];
const canBeCancelled = (trip) => CANCELLABLE_STATUSES.includes(trip?.status) && !trip?.actualDeparture;

const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

const TRIP_SCHEDULE_FIELDS = [
  { key: 'allocationDate', label: 'Allocation date' },
  { key: 'expectedLoadingAt', label: 'Loading date' },
  { key: 'expectedDeparture', label: 'Dispatch date' },
  { key: 'expectedBorderArrival', label: 'Border arrival' },
  { key: 'expectedBorderExit', label: 'Border exit' },
  { key: 'expectedOffloadingAt', label: 'Offloading date' },
  { key: 'expectedArrival', label: 'Final arrival' },
];
const heroGradient = (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`;

const emptyForm = {
  clientId: '', routeId: '', origin: '', destination: '', vehicleId: '', trailerId: '', driverId: '',
  coordinatorId: '',
  allocationDate: '', expectedDeparture: '', expectedLoadingAt: '', expectedBorderArrival: '', expectedBorderExit: '', expectedOffloadingAt: '', expectedArrival: '',
  cargoCategory: '', cargoDescription: '',
};

export default function Trips() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useFleetPermissions();
  const { tStatus } = useI18n();
  const [overview, setOverview] = useState(null);
  const overviewRequest = useRef(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setSearch(searchInput.trim()), 250); return () => clearTimeout(timer); }, [searchInput]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(() => searchParams.get('status') || '');
  const [dialog, setDialog] = useState(false);
  const [detail, setDetail] = useState(null);
  const [lookups, setLookups] = useState({ vehicles: [], routes: [], clients: [], excludedActiveCount: 0, excludedActiveTrips: [] });
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [podTrip, setPodTrip] = useState(null);
  const [cancelTrip, setCancelTrip] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [podFile, setPodFile] = useState(null);
  const [podCustomer, setPodCustomer] = useState('');
  const [podOffloadedTonnes, setPodOffloadedTonnes] = useState('');
  const [podSaving, setPodSaving] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [complianceGate, setComplianceGate] = useState(null);
  const [complianceGateLoading, setComplianceGateLoading] = useState(false);

  const load = useCallback(async () => {
    const request = ++overviewRequest.current;
    setLoading(true);
    try { const { data } = await api.get('/fleet/trips/route-overview', { params: { ...(status ? { status } : {}), ...(search ? { search } : {}) } }); if (request === overviewRequest.current) setOverview(data.data); }
    catch (e) { if (request === overviewRequest.current) { setOverview(null); toast.error(e.response?.data?.message || 'Could not load route overview'); } } finally { if (request === overviewRequest.current) setLoading(false); }
  }, [status, search, toast]);
  useEffect(() => { load(); }, [load]);
  const canCreateTrip = can('fleet.trip.create');
  useEffect(() => {
    if (searchParams.get('new') !== '1' || !canCreateTrip) return;
    const vehicleId = searchParams.get('vehicleId');
    setSearchParams({}, { replace: true });
    openCreate(vehicleId);
  }, [searchParams, canCreateTrip]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedVehicle = useMemo(
    () => lookups.vehicles.find((item) => item.id === form.vehicleId) || null,
    [lookups.vehicles, form.vehicleId],
  );

  useEffect(() => {
    if (!dialog || !form.vehicleId) { setComplianceGate(null); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setComplianceGateLoading(true);
      try {
        const r = await api.post('/fleet/connected/journey-readiness', {
          vehicleId: form.vehicleId,
          trailerId: form.trailerId || undefined,
          driverId: form.driverId || undefined,
          routeId: form.routeId || undefined,
          expectedArrival: form.expectedArrival ? new Date(form.expectedArrival).toISOString() : undefined,
        }, { _silent: true });
        if (!cancelled) setComplianceGate(r.data?.data || null);
      } catch (e) {
        if (!cancelled) setComplianceGate({ eligible: false, status: 'TRIP_HOLD', blockers: [{ reason: e.response?.data?.message || 'Could not verify operational readiness' }], checks: [] });
      } finally { if (!cancelled) setComplianceGateLoading(false); }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [dialog, form.vehicleId, form.trailerId, form.driverId, form.routeId, form.expectedArrival]);


  const openCreate = async (presetVehicleId = null) => {
    setForm(emptyForm);
    setComplianceGate(null);
    setDialog(true);
    setLookupLoading(true);
    try {
      const [assignments, routes, clients] = await Promise.all([
        api.get('/fleet/trips/assignment-options'),
        api.get('/fleet/routes').catch(() => ({ data: { data: [] } })),
        api.get('/fleet/clients').catch(() => ({ data: { data: [] } })),
      ]);
      const assignmentData = assignments.data.data || {};
      // Opened from "Allocate" on a dashboard: pre-pick that truck with its driver, trailer and TC.
      const preset = presetVehicleId ? (assignmentData.options || []).find((item) => item.id === presetVehicleId) : null;
      if (preset) setForm({ ...emptyForm, vehicleId: preset.id, driverId: preset.driver?.id || '', trailerId: preset.trailer?.id || '', coordinatorId: preset.coordinator?.id || '' });
      else if (presetVehicleId) toast.warning('That truck is not available for a new trip right now');
      setLookups({
        vehicles: assignmentData.options || [],
        routes: routes.data.data || [],
        clients: clients.data.data || [],
        excludedActiveCount: assignmentData.excludedActiveCount || 0,
        excludedActiveTrips: assignmentData.excludedActiveTrips || [],
      });
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load dispatch assignments');
      setLookups({ vehicles: [], routes: [], clients: [], excludedActiveCount: 0, excludedActiveTrips: [] });
    } finally { setLookupLoading(false); }
  };

  const createClient = async (name) => {
    const companyId = requireCompanyId();
    const { data } = await api.post('/fleet/cargo/clients', { companyId, name }, { _silent: true });
    setLookups((prev) => ({
      ...prev,
      clients: [...prev.clients, data.data].sort((a, b) => a.name.localeCompare(b.name)),
    }));
    setForm((f) => ({ ...f, clientId: data.data.id }));
    toast.success(`Client ${data.data.name} added`);
    return data.data;
  };

  const selectVehicle = (vehicleId) => {
    const truck = lookups.vehicles.find((item) => item.id === vehicleId);
    setForm((current) => ({
      ...current,
      vehicleId,
      driverId: truck?.driver?.id || '',
      trailerId: truck?.trailer?.id || '',
      coordinatorId: truck?.coordinator?.id || '',
    }));
  };

  const save = async () => {
    if (!form.clientId) return toast.error('Select a client before creating a trip');
    if (!selectedVehicle) return toast.error('Select a truck');
    if (!selectedVehicle.ready) return toast.error(selectedVehicle.blockers?.[0] || 'This truck is not ready for dispatch');
    if (complianceGate && !complianceGate.eligible) return toast.error(complianceGate.blockers?.[0]?.reason || 'This truck/trailer is not operationally ready');
    setSaving(true);
    try {
      const toIso = (v) => (v ? new Date(v).toISOString() : undefined);
      const payload = {
        clientId: form.clientId,
        routeId: form.routeId || undefined,
        origin: form.origin || undefined,
        destination: form.destination || undefined,
        vehicleId: form.vehicleId,
        cargoCategory: form.cargoCategory || undefined,
        cargoDescription: form.cargoDescription || undefined,
        allocationDate: toIso(form.allocationDate),
        expectedLoadingAt: toIso(form.expectedLoadingAt),
        expectedDeparture: toIso(form.expectedDeparture),
        expectedBorderArrival: toIso(form.expectedBorderArrival),
        expectedBorderExit: toIso(form.expectedBorderExit),
        expectedOffloadingAt: toIso(form.expectedOffloadingAt),
        expectedArrival: toIso(form.expectedArrival),
      };
      const { data } = await api.post('/fleet/trips', payload, { _silent: true });
      toast.success(`Trip ${data.data.number} created with ${selectedVehicle.registrationNumber}`);
      setDialog(false); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create trip'); } finally { setSaving(false); }
  };

  const openDetail = async (id) => { try { const { data } = await api.get(`/fleet/trips/${id}`); setDetail(data.data); } catch { toast.error('Could not load trip'); } };

  const offer = async (trip) => {
    try { await api.post(`/fleet/trips/${trip.id}/offer`, {}); toast.success('Offer sent to driver'); load(); if (detail?.id === trip.id) openDetail(trip.id); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not offer trip'); }
  };
  const respond = async (trip, accept) => {
    const offerId = trip.offers?.find((o) => o.status === 'PENDING')?.id;
    if (!offerId) return toast.error('No pending offer');
    let reason;
    if (!accept) { reason = window.prompt('Reason for declining?'); if (!reason) return; }
    try { await api.post(`/fleet/trips/offers/${offerId}/respond`, { accept, reason }); toast.success(accept ? 'Trip accepted' : 'Trip declined'); openDetail(trip.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not respond'); }
  };
  const transition = async (trip, toStatus) => {
    if (toStatus === 'OFFLOADING') { setPodTrip(trip); setPodFile(null); setPodCustomer(''); setPodOffloadedTonnes(trip.offloadedTonnes ? String(trip.offloadedTonnes) : ''); return; }
    let reason;
    let loadedTonnes;
    if (toStatus === 'CANCELLED') { setCancelTrip(trip); return; }
    if (toStatus === 'DEPARTED') {
      const entered = window.prompt(`Loaded tonnes for ${trip.number}:`, trip.loadedTonnes ? String(trip.loadedTonnes) : '');
      if (entered === null) return;
      loadedTonnes = Number(entered);
      if (!Number.isFinite(loadedTonnes) || loadedTonnes <= 0) return toast.error('Enter the actual loaded tonnes before starting the journey');
      if (loadedTonnes > 200) return toast.error('Enter the load in tonnes, not kilograms');
    }
    try { await api.post(`/fleet/trips/${trip.id}/transition`, { toStatus, reason: reason || undefined, loadedTonnes }); toast.success(`Moved to ${pretty(toStatus)}`); openDetail(trip.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Transition not allowed'); }
  };

  const confirmCancel = async (reason) => {
    const trip = cancelTrip;
    setCancelling(true);
    try {
      await api.post(`/fleet/trips/${trip.id}/transition`, { toStatus: 'CANCELLED', reason });
      toast.success(`${trip.number} cancelled`);
      setCancelTrip(null);
      openDetail(trip.id);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel the trip'); }
    finally { setCancelling(false); }
  };

  const submitPod = async () => {
    if (!podTrip || !podFile) return toast.error('Attach the Proof of Delivery first');
    const offloadedTonnes = Number(podOffloadedTonnes);
    if (!Number.isFinite(offloadedTonnes) || offloadedTonnes <= 0) return toast.error('Enter the actual offloaded tonnes');
    if (offloadedTonnes > 200) return toast.error('Enter the load in tonnes, not kilograms');
    setPodSaving(true);
    try {
      const body = new FormData(); body.append('file', podFile);
      const { data: up } = await api.post('/fleet/uploads', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.post(`/fleet/trips/${podTrip.id}/offloading`, { podKey: up.data.key, customerName: podCustomer || undefined, offloadedTonnes }, { _silent: true });
      const difference = podTrip.loadedTonnes != null ? Number(podTrip.loadedTonnes) - offloadedTonnes : null;
      toast.success(difference == null ? 'Proof of Delivery uploaded — trip moved to Offloading' : `POD uploaded · ${offloadedTonnes.toFixed(2)} t offloaded · difference ${difference.toFixed(2)} t`);
      const id = podTrip.id; setPodTrip(null); setPodFile(null); setPodCustomer(''); setPodOffloadedTonnes('');
      openDetail(id); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit Proof of Delivery'); }
    finally { setPodSaving(false); }
  };


  const tripCount = overview?.summary?.tripCount || 0;
  const quiet = !loading && tripCount === 0;
  const pillBtn = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 };

  return (
    <Box sx={pageSx}>
      <Deck label="Trips">
      <Hero
        compact
        kicker="Fleet"
        title="Trips"
        lede={quiet ? 'No active trips.' : 'Movements by route, truck, and client.'}
        status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh trips"
        actions={(
          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
            {can('fleet.data.import') && (
              <FleetBulkImport
                buttonLabel="Bulk import trips"
                title="Bulk import trips"
                description="Create many draft trips by truck registration. Active trucks are skipped automatically."
                templateUrl="/fleet/import/trips/template"
                previewUrl="/fleet/import/trips/preview"
                importUrl="/fleet/import/trips"
                helpLines={[
                  'Use the truck registration number as the key.',
                  'Client names are added automatically when missing (one register entry per name).',
                  'For historical cargo loads (loading workbook template), use Fleet → Cargo → Historical Import instead.',
                  'Driver and trailer come from the truck setup; TC follows current operational responsibility, including accepted handovers.',
                  'Trucks still on an unfinished trip are skipped with a clear error.',
                ]}
                onDone={load}
              />
            )}
            {can('fleet.trip.create') && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => openCreate()} sx={pillBtn}>New trip</Button>}
          </Stack>
        )}
      />

      <Glass sx={{ mb: 1.5, px: { xs: 1.5, sm: 2 }, py: 1.6 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          <TextField size="small" placeholder="Search truck, client, route" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} sx={{ flex: 1, '& .MuiOutlinedInput-root': { borderRadius: 999 } }} />
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180, '& .MuiOutlinedInput-root': { borderRadius: 999 } }}>
            <MenuItem value="">All active</MenuItem>
            {[...new Set([...TRIP_STATUSES, 'ALLOCATED', 'OFFLOADED'])].filter((s) => !['COMPLETED', 'CLOSED', 'CANCELLED'].includes(s)).map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
          </TextField>
        </Stack>
      </Glass>
      <TripRouteOverview data={overview} loading={loading} onOpenTrip={openDetail} canManageRoutes={can('fleet.route.manage')} />
      </Deck>

      {/* Create trip */}
      <Dialog open={dialog} onClose={() => !saving && setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900, pb: 1 }}>New trip</DialogTitle>
        <DialogContent dividers sx={{ pt: 1.5 }}>
          <Stack spacing={2}>
            {lookups.excludedActiveCount > 0 && (
              <Alert severity="info" icon={<RouteIcon />} sx={{ borderRadius: 2 }}>
                {lookups.excludedActiveCount} truck{lookups.excludedActiveCount === 1 ? '' : 's'} hidden — open trip still active.
              </Alert>
            )}

            <SearchableTruckSelect
              vehicles={lookups.vehicles}
              value={form.vehicleId}
              onChange={selectVehicle}
              disabled={lookupLoading}
              label="Truck registration"
              helperText={lookupLoading ? 'Loading available trucks…' : undefined}
              getSecondaryText={(v) => [v.driver?.displayName || 'No driver', v.trailer?.registrationNumber ? `Trailer ${v.trailer.registrationNumber}` : 'No trailer', v.responsibility?.type === 'TEMPORARY_HANDOVER' ? `Handover from ${v.responsibility.sourceCoordinatorName}` : ''].filter(Boolean).join(' · ')}
              searchFields={[(v) => v.driver?.displayName, (v) => v.trailer?.registrationNumber, (v) => v.responsibility?.sourceCoordinatorName]}
            />

            {selectedVehicle && (
              <Card variant="outlined" sx={{ overflow: 'hidden', borderRadius: 3.5, borderColor: (t) => alpha(t.palette[selectedVehicle.ready ? 'success' : 'error'].main, 0.4) }}>
                <Box sx={{ px: 2, py: 1.4, background: (t) => `linear-gradient(120deg, ${t.palette[selectedVehicle.ready ? 'success' : 'error'].main}, ${t.palette[selectedVehicle.ready ? 'success' : 'error'].dark})`, color: '#fff' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Box><Typography variant="overline" sx={{ opacity: 0.85 }}>Selected dispatch unit</Typography><Typography variant="h6" fontWeight={900}>{selectedVehicle.registrationNumber}</Typography></Box>
                    <Chip size="small" label={selectedVehicle.ready ? 'READY TO DISPATCH' : 'ACTION REQUIRED'} sx={{ bgcolor: (t) => alpha(t.palette.common.white, 0.2), color: '#fff', fontWeight: 800, borderRadius: 1.5 }} />
                  </Stack>
                </Box>
                <CardContent>
                  <Grid container spacing={1.5}>
                    <Grid item xs={12} sm={4}><AssignmentTile icon={PersonIcon} label="Driver" value={selectedVehicle.driver?.displayName || 'Not assigned'} /></Grid>
                    <Grid item xs={12} sm={4}><AssignmentTile icon={RvHookupIcon} label="Hooked trailer" value={selectedVehicle.trailer?.registrationNumber || 'Not hooked'} /></Grid>
                    <Grid item xs={12} sm={4}><AssignmentTile icon={SupportAgentIcon} label="Transport Coordinator" value={selectedVehicle.coordinator?.displayName || 'Not assigned'} /></Grid>
                  </Grid>
                  {selectedVehicle.responsibility?.type === 'TEMPORARY_HANDOVER' && <Alert severity="info" sx={{ mt: 1.5, borderRadius: 3 }}>Temporary handover from <strong>{selectedVehicle.responsibility.sourceCoordinatorName}</strong>. You are the operational TC for this truck until {selectedVehicle.responsibility.endDate ? new Date(selectedVehicle.responsibility.endDate).toLocaleDateString() : 'the handover ends'}; permanent ownership remains with the source TC.</Alert>}
                  {!selectedVehicle.ready && <Alert severity="error" sx={{ mt: 1.5, borderRadius: 3 }}>{selectedVehicle.blockers?.join(' · ')}</Alert>}
                </CardContent>
              </Card>
            )}

            {selectedVehicle && <Card variant="outlined" sx={{ borderRadius: 3.5, borderColor: (t) => alpha(t.palette[complianceGateLoading ? 'info' : complianceGate?.eligible ? 'success' : 'error'].main, 0.4) }}>
              <CardContent sx={{ py: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><FactCheckIcon color={complianceGateLoading ? 'info' : complianceGate?.eligible ? 'success' : 'error'} /><Typography variant="subtitle2" fontWeight={900}>Journey Readiness Gate</Typography>{!complianceGateLoading && complianceGate && <Chip size="small" label={`${complianceGate.score ?? 0}/100 · ${(complianceGate.status || '').replace(/_/g, ' ')}`} sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[complianceGate.eligible ? 'success' : 'error'].main, 0.15), color: complianceGate.eligible ? 'success.main' : 'error.main' }} />}</Stack>
                {complianceGateLoading ? <Typography variant="body2">Checking Fleet, Driver, Compliance, Workshop, SHEQ and ICT/Tracking…</Typography> : <>
                  <Grid container spacing={1}>{(complianceGate?.checks || []).map((c) => <Grid item xs={6} sm={4} md={3} key={c.code}><Chip size="small" color={c.ok ? 'success' : c.warning ? 'warning' : 'error'} variant={c.ok || c.warning ? 'outlined' : 'filled'} label={`${c.ok ? '✓' : c.warning ? '!' : '✕'} ${c.label}`} sx={{ width: '100%', justifyContent: 'flex-start', borderRadius: 1.5, fontWeight: 700 }} /></Grid>)}</Grid>
                  {!complianceGate?.eligible && <Alert severity="error" sx={{ mt: 1.25, borderRadius: 3 }}><Typography variant="body2" fontWeight={800}>TRIP HOLD — assignment will be rejected until these controls are cleared.</Typography>{(complianceGate?.blockers || []).slice(0, 6).map((b, i) => <Typography variant="body2" key={i}>• {b.owner || b.source}: {b.reason}</Typography>)}</Alert>}
                  {complianceGate?.eligible && (complianceGate?.warnings || []).length > 0 && <Alert severity="warning" sx={{ mt: 1.25, borderRadius: 3 }}>{(complianceGate.warnings || []).slice(0, 4).map((w, i) => <Typography variant="body2" key={i}>• {w.owner || w.source}: {w.reason}</Typography>)}</Alert>}
                </>}
              </CardContent>
            </Card>}

            <Divider />
            <Typography variant="subtitle2" fontWeight={800} color="text.secondary">Client & route</Typography>
            <Grid container spacing={1.5}>
              <Grid item xs={12} sm={6}>
                <CargoMasterSelect
                  label="Client"
                  required
                  options={lookups.clients}
                  value={form.clientId}
                  onChange={(id) => setForm((f) => ({ ...f, clientId: id }))}
                  canCreate={can('fleet.trip.create')}
                  onCreate={createClient}
                  getOptionSecondary={(c) => c.code || ''}
                  searchFields={['code']}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth size="small" label="Route" value={form.routeId} onChange={(e) => {
                  const routeId = e.target.value;
                  const route = lookups.routes.find((item) => item.id === routeId);
                  setForm((f) => ({
                    ...f,
                    routeId,
                    origin: route?.origin || f.origin,
                    destination: route?.destination || f.destination,
                  }));
                }}
                >
                  <MenuItem value="">Custom</MenuItem>
                  {lookups.routes.map((route) => (
                    <MenuItem key={route.id} value={route.id}>
                      {route.name} · {route.origin || '—'} → {route.destination || '—'}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Origin" value={form.origin} onChange={(e) => setForm((f) => ({ ...f, origin: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Destination" value={form.destination} onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Cargo type" value={form.cargoCategory} onChange={(e) => setForm((f) => ({ ...f, cargoCategory: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Cargo description" value={form.cargoDescription} onChange={(e) => setForm((f) => ({ ...f, cargoDescription: e.target.value }))} /></Grid>
            </Grid>

            <Typography variant="subtitle2" fontWeight={800} color="text.secondary" sx={{ pt: 0.5 }}>Schedule</Typography>
            <Card variant="outlined" sx={{ borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Grid container spacing={1.5}>
                  {TRIP_SCHEDULE_FIELDS.map(({ key, label }) => (
                    <Grid item xs={12} sm={6} key={key}>
                      <TextField
                        fullWidth
                        size="small"
                        type="datetime-local"
                        label={label}
                        InputLabelProps={{ shrink: true }}
                        value={form[key]}
                        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                      />
                    </Grid>
                  ))}
                </Grid>
              </CardContent>
            </Card>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setDialog(false)} sx={btnSx}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || !form.clientId || complianceGateLoading || !selectedVehicle?.ready || complianceGate?.eligible === false} onClick={save} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? 'Creating…' : 'Create trip'}</Button></DialogActions>
      </Dialog>

      {/* Trip detail */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        {detail && (<>
          <Box sx={{ px: 3, py: 2.4, position: 'relative', overflow: 'hidden', background: heroGradient, color: '#fff' }}>
            <Box sx={{ position: 'absolute', top: -50, right: -20, width: 160, height: 160, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.12), filter: 'blur(4px)' }} />
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ position: 'relative' }}>
              <Box>
                <Typography variant="overline" sx={{ opacity: 0.8, letterSpacing: '.14em' }}>Trip</Typography>
                <Typography variant="h5" fontWeight={900} sx={{ lineHeight: 1.05 }}>{detail.number}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.85, mt: 0.4 }}>{[detail.origin, detail.destination].filter(Boolean).join('  →  ') || 'Route not set'}</Typography>
              </Box>
              <Chip label={tStatus(detail.status)} sx={{ fontWeight: 800, borderRadius: 1.5, bgcolor: (t) => alpha(t.palette.common.white, 0.2), color: '#fff' }} />
            </Stack>
          </Box>
          <DialogContent dividers sx={{ bgcolor: (t) => alpha(t.palette.text.primary, 0.015) }}>
            {detail.responsibility?.type === 'TEMPORARY_HANDOVER' && <Alert severity="info" sx={{ mb: 1.5, borderRadius: 3 }}>This truck is under accepted temporary handover cover. The coordinator shown below is the <strong>current operational TC</strong>; permanent truck ownership remains unchanged.</Alert>}
            <Grid container spacing={1.5}>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={LocalShippingIcon} label="Truck" value={detail.vehicle?.registrationNumber || '—'} sub={detail.trailer?.registrationNumber ? `Trailer ${detail.trailer.registrationNumber}` : 'No trailer'} /></Grid>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={PersonIcon} label="Driver" value={detail.driver?.displayName || detail.driver?.externalName || '—'} /></Grid>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={SupportAgentIcon} label={detail.responsibility?.type === 'TEMPORARY_HANDOVER' ? 'Operational TC (handover)' : 'Coordinator'} value={detail.coordinator ? `${detail.coordinator.firstName} ${detail.coordinator.lastName}` : '—'} sub={detail.recordedCoordinator ? `Trip originally assigned to ${detail.recordedCoordinator.firstName} ${detail.recordedCoordinator.lastName}` : undefined} /></Grid>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={Inventory2Icon} label="Cargo" value={detail.cargoDescription || '—'} sub={detail.loadedTonnes ? `${Number(detail.loadedTonnes).toLocaleString()} tonnes loaded at journey start` : 'Tonnage captured when journey starts'} /></Grid>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={LocalGasStationIcon} label="Fuel allocation" value={detail.fuelAllocationLitres ? `${Number(detail.fuelAllocationLitres).toLocaleString()} L` : '—'} /></Grid>
              <Grid item xs={12} sm={6} md={4}><InfoTile icon={CheckCircleIcon} label="Safety cleared" value={detail.safetyCleared ? 'Yes' : 'No'} /></Grid>
            </Grid>

            {detail.clientName && <Alert severity="info" sx={{ mt: 1.5 }}>Client: <strong>{detail.clientName}</strong></Alert>}
            {detail.route?.restStops?.length > 0 && <Card variant="outlined" sx={{ mt: 1.5, p: 2, borderRadius: 3 }}><Typography fontWeight={800} sx={{ mb: 1 }}>Parking & rest stops</Typography><Stack spacing={1}>{detail.route.restStops.map((stop, i) => <Box key={i}><Typography variant="body2" fontWeight={700}>{stop.locationName}{stop.dayNumber ? ` · Day ${stop.dayNumber}` : ''} · {pretty(stop.type)}</Typography><Typography variant="body2" color="text.secondary">{stop.notes}</Typography></Box>)}</Stack></Card>}
            {detail.route?.refuelPoints?.length > 0 && (
              <Card variant="outlined" sx={{ mt: 1.5, borderRadius: 3, borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                <CardContent sx={{ pb: '16px !important' }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><LocalGasStationIcon fontSize="small" color="action" /><Typography variant="subtitle2" fontWeight={800}>Refuelling plan</Typography></Stack>
                  <Stack spacing={0.5}>
                    {detail.route.refuelPoints.map((p) => <Stack key={p.id} direction="row" justifyContent="space-between"><Typography variant="body2">{p.locationName}</Typography><Typography variant="body2" color="text.secondary">{p.expectedLitres ? `${Number(p.expectedLitres)} L` : '—'}</Typography></Stack>)}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {((can('fleet.trip.offer') && ['DRAFT', 'AWAITING_APPROVAL', 'DECLINED'].includes(detail.status) && detail.driverId)
              || detail.status === 'OFFERED_TO_DRIVER'
              || (can('fleet.trip.cancel') && canBeCancelled(detail))
              || (can('fleet.trip.update') && ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'].includes(detail.status))) && (
              <Card variant="outlined" sx={{ mt: 1.5, borderRadius: 3, borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                <CardContent sx={{ pb: '16px !important' }}>
                  <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Actions</Typography>
                  <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 1 }}>
                    {can('fleet.trip.offer') && ['DRAFT', 'AWAITING_APPROVAL', 'DECLINED'].includes(detail.status) && detail.driverId && <Button size="small" variant="contained" disableElevation onClick={() => offer(detail)} sx={btnSx}>Offer to driver</Button>}
                    {detail.status === 'OFFERED_TO_DRIVER' && can('fleet.trip.accept') && <Button size="small" color="success" variant="contained" disableElevation onClick={() => respond(detail, true)} sx={btnSx}>Accept</Button>}
                    {detail.status === 'OFFERED_TO_DRIVER' && can('fleet.trip.decline') && <Button size="small" color="error" variant="outlined" onClick={() => respond(detail, false)} sx={btnSx}>Decline</Button>}
                    {can('fleet.trip.update') && ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'].includes(detail.status)
                      && nextStatuses(detail.status).map((s) => <Button key={s} size="small" variant="outlined" onClick={() => transition(detail, s)} sx={btnSx}>{pretty(s)}</Button>)}
                    {can('fleet.trip.cancel') && canBeCancelled(detail)
                      && <Button size="small" color="error" variant="outlined" onClick={() => setCancelTrip(detail)} sx={btnSx}>Cancel trip</Button>}
                  </Stack>
                </CardContent>
              </Card>
            )}

            {(detail.statusHistory || []).length > 0 && (
              <Card variant="outlined" sx={{ mt: 1.5, borderRadius: 3, borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                <CardContent sx={{ pb: '16px !important' }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><HistoryIcon fontSize="small" color="action" /><Typography variant="subtitle2" fontWeight={800}>Status history</Typography></Stack>
                  <Stack spacing={0.6}>
                    {(detail.statusHistory || []).slice(0, 8).map((h) => (
                      <Stack key={h.id} direction="row" spacing={1.2} alignItems="center">
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />
                        <Typography variant="body2" fontWeight={700}>{pretty(h.toStatus)}</Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>{new Date(h.createdAt).toLocaleString()}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                </CardContent>
              </Card>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 1.5 }}><Button startIcon={<HistoryIcon />} href={`/fleet/trips/${detail.id}/updates`} onClick={(e) => { e.preventDefault(); window.location.assign(`/fleet/trips/${detail.id}/updates`); }} sx={btnSx}>Daily updates</Button><Button onClick={() => setDetail(null)} sx={btnSx}>Close</Button></DialogActions>
        </>)}
      </Dialog>

      <ReasonDialog
        open={!!cancelTrip}
        title={`Cancel ${cancelTrip?.number || 'trip'}`}
        description="The truck, driver and trailer are freed for another trip. The reason is kept in the trip history."
        alertSeverity="warning"
        label="Reason for cancelling"
        confirmLabel="Cancel trip"
        loading={cancelling}
        onCancel={() => !cancelling && setCancelTrip(null)}
        onConfirm={confirmCancel}
      />

      {/* Proof of Delivery */}
      <Dialog open={!!podTrip} onClose={() => !podSaving && setPodTrip(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Proof of Delivery — {podTrip?.number}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Alert severity="info" sx={{ borderRadius: 3 }}>Attach the signed POD / delivery note before the trip can move to Offloading.</Alert>
            <Button component="label" variant={podFile ? 'outlined' : 'contained'} disableElevation startIcon={<UploadFileIcon />} sx={{ ...btnSx, py: 1.2, borderStyle: podFile ? 'solid' : 'dashed' }}>
              {podFile ? `Selected: ${podFile.name}` : 'Choose POD file (photo or PDF)'}
              <input hidden type="file" accept="image/*,application/pdf" onChange={(e) => setPodFile(e.target.files?.[0] || null)} />
            </Button>
            <TextField required size="small" type="number" label="Offloaded tonnes" value={podOffloadedTonnes} onChange={(e) => setPodOffloadedTonnes(e.target.value)} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={podOffloadedTonnes && podTrip?.loadedTonnes ? `Loaded ${Number(podTrip.loadedTonnes).toFixed(2)} t · difference ${(Number(podTrip.loadedTonnes)-Number(podOffloadedTonnes)).toFixed(2)} t` : 'Actual tonnage delivered/offloaded at destination'} />
            <TextField size="small" label="Customer / receiver name (optional)" value={podCustomer} onChange={(e) => setPodCustomer(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.5 }}>
          <Button onClick={() => setPodTrip(null)} disabled={podSaving} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submitPod} disabled={podSaving || !podFile || !podOffloadedTonnes} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{podSaving ? 'Uploading…' : 'Upload & move to Offloading'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function AssignmentTile({ icon: Icon, label, value }) {
  return (
    <Stack direction="row" spacing={1.1} alignItems="center" sx={{ p: 1.2, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02), minHeight: 68 }}>
      <Avatar sx={{ width: 36, height: 36, borderRadius: 2.5, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><Icon fontSize="small" /></Avatar>
      <Box sx={{ minWidth: 0 }}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={800} noWrap>{value}</Typography></Box>
    </Stack>
  );
}

// Card-styled key/value tile used in the trip detail view.
function InfoTile({ icon: Icon, label, value, sub }) {
  return (
    <Card variant="outlined" sx={{ borderRadius: 3, height: '100%', borderColor: (t) => alpha(t.palette.divider, 0.7), backgroundImage: 'none' }}>
      <CardContent sx={{ p: '12px !important' }}>
        <Stack direction="row" spacing={1.2} alignItems="flex-start">
          <Avatar variant="rounded" sx={{ width: 34, height: 34, borderRadius: 2.5, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><Icon fontSize="small" /></Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 }}>{label}</Typography>
            <Typography variant="body2" fontWeight={850} sx={{ lineHeight: 1.25 }}>{value}</Typography>
            {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

function nextStatuses(s) {
  const M = {
    ACCEPTED: ['PRE_TRIP_INSPECTION'], PRE_TRIP_INSPECTION: ['READY_FOR_LOADING', 'SUSPENDED'],
    READY_FOR_LOADING: ['LOADING'], LOADING: ['LOADED'], LOADED: ['DEPARTED'], DEPARTED: ['IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED'],
    IN_TRANSIT: ['DELAYED', 'AT_BORDER', 'ARRIVED'], DELAYED: ['IN_TRANSIT', 'ARRIVED'], AT_BORDER: ['IN_TRANSIT', 'ARRIVED'],
    ARRIVED: ['OFFLOADING'], OFFLOADING: ['COMPLETED'],
  };
  return M[s] || [];
}
