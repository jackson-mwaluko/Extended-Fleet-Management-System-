import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Stack, TextField, MenuItem, Menu, ListItemIcon, ListItemText, Dialog, DialogTitle, DialogContent,
  DialogActions, Grid, Chip, Typography, InputAdornment, LinearProgress, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useAuth } from '../../context/AuthContext.jsx';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import FleetOpsImport from '../../components/fleet/FleetOpsImport.jsx';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import AssetCardPanel from '../../components/fleet/AssetCardPanel.jsx';
import { SearchableCoordinatorSelect } from '../../components/fleet/SearchableCoordinatorSelect.jsx';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Kpi, KPI_ICONS, TruckInsights, TruckRegister, truckSummary } from '../../components/fleet/TruckRegister.jsx';
import TruckDriverDialog from '../../components/fleet/TruckDriverDialog.jsx';
import DriverExchangeHistory from '../../components/fleet/DriverExchangeHistory.jsx';
import { Deck, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { REASON_SHORT, TripTypeToggle, operationView, useFleetStatus, useReadinessTripType } from '../../components/dashboard/FleetStatusBoard.jsx';

/**
 * Each truck's readiness for a journey, from /fleet/status for one trip type:
 * READY, NOT_READY (with its reasons and blockers) or ON_TRIP. Exported for the tests.
 */
export function readinessById(status, tripType) {
  const map = new Map();
  if (!status) return map;
  const { lists } = operationView(status, tripType);
  for (const r of lists.ready || []) map.set(r.id, { state: 'READY' });
  for (const r of lists.onTrip || []) map.set(r.id, { state: 'ON_TRIP' });
  for (const r of lists.notReady || []) map.set(r.id, { state: 'NOT_READY', reasons: r.reasons || [], primary: r.primary, blockers: r.blockers || [] });
  return map;
}

const VEHICLE_STATUSES = ['AVAILABLE', 'ASSIGNED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'OFFLOADING', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE', 'RETIRED'];
const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const emptyForm = {
  registrationNumber: '', make: '', model: '', year: '', colour: '', chassisNumber: '', engineNumber: '',
  ownerName: '', ownershipType: 'OWNED', fuelType: 'DIESEL', tankCapacity: '', kmPerLitre: '',
  currentOdometer: '', payloadCapacity: '', photoUrl: '',
};

const asNumber = (v) => (v === '' || v == null ? undefined : Number(v));
const compactRegistration = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();

export default function Vehicles() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canViewVehicles = can('fleet.vehicle.view');
  const [rows, setRows] = useState([]);
  const [registryMeta, setRegistryMeta] = useState({ isTransportCoordinator: false, groups: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [quick, setQuick] = useState('ALL');
  const [importMenu, setImportMenu] = useState(null);
  const [importOpen, setImportOpen] = useState({});
  const [tcFilter, setTcFilter] = useState(() => searchParams.get('coordinatorId') || '');
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [qr, setQr] = useState(null);
  const [cardFor, setCardFor] = useState(null); // the truck whose registration card is open
  const [hook, setHook] = useState(null);
  const [trailers, setTrailers] = useState([]);
  const [tcDialog, setTcDialog] = useState(null);
  const [capacities, setCapacities] = useState([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  // Readiness for a journey (driver, trailer, documents, holds) and why not.
  const fleetStatus = useFleetStatus();
  const [tripType, chooseTripType] = useReadinessTripType();
  const [reason, setReason] = useState(() => searchParams.get('notReady') || '');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (status) params.status = status;
      if (search) params.search = search;
      if (tcFilter) params.coordinatorId = tcFilter;
      const { data } = await api.get('/fleet/vehicles', { params });
      setRows(data.data || []);
      setRegistryMeta(data.meta || { isTransportCoordinator: false, groups: [] });
    } catch { setRows([]); setRegistryMeta({ isTransportCoordinator: false, groups: [] }); } finally { setLoading(false); }
  }, [status, search, tcFilter]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!canViewVehicles) return;
    api.get('/fleet/coordinators/capacity')
      .then(({ data }) => setCapacities(data.data || []))
      .catch(() => setCapacities([]));
  }, [canViewVehicles]);

  const readiness = useMemo(() => readinessById(fleetStatus.data, tripType), [fleetStatus.data, tripType]);
  const withReadiness = useMemo(() => (readiness.size ? rows.map((r) => ({ ...r, readiness: readiness.get(r.id) || null })) : rows), [rows, readiness]);
  const reasonCounts = useMemo(() => {
    const counts = new Map();
    for (const r of withReadiness) if (r.readiness?.state === 'NOT_READY') for (const k of r.readiness.reasons) counts.set(k, (counts.get(k) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [withReadiness]);
  const refine = quick === 'NOT_READY' && reason ? (r) => r.readiness?.reasons?.includes(reason) : undefined;
  // ?notReady=<reason> opens the page on that reason (e.g. from a dashboard).
  useEffect(() => { if (searchParams.get('notReady')) setQuick('NOT_READY'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(() => truckSummary(rows), [rows]);

  const filteredRows = withReadiness;

  const myTrucks = useMemo(() => filteredRows.filter((r) => r.responsibility?.type !== 'TEMPORARY_HANDOVER'), [filteredRows]);
  const handoverGroups = useMemo(() => {
    const groups = new Map();
    filteredRows.filter((r) => r.responsibility?.type === 'TEMPORARY_HANDOVER').forEach((row) => {
      const key = row.responsibility.sourceCoordinatorId || 'unknown';
      if (!groups.has(key)) groups.set(key, {
        sourceCoordinatorId: key,
        sourceCoordinatorName: row.responsibility.sourceCoordinatorName || 'Transport Coordinator',
        rows: [],
      });
      groups.get(key).rows.push(row);
    });
    return [...groups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName));
  }, [filteredRows]);

  const openCreate = () => { setEditingId(null); setForm(emptyForm); setDialog(true); };
  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      registrationNumber: row.registrationNumber || '', make: row.make || '', model: row.model || '', year: row.year || '',
      colour: row.colour || '', chassisNumber: row.chassisNumber || '', engineNumber: row.engineNumber || '', ownerName: row.ownerName || '',
      ownershipType: row.ownershipType || 'OWNED', fuelType: row.fuelType || 'DIESEL', tankCapacity: row.tankCapacity || '',
      kmPerLitre: row.kmPerLitre || '', currentOdometer: row.currentOdometer || '', payloadCapacity: row.payloadCapacity || '',
      photoUrl: Array.isArray(row.photos) ? (typeof row.photos[0] === 'string' ? row.photos[0] : row.photos[0]?.url || '') : '',
    });
    setDialog(true);
  };
  // The truck page's "Edit" button lands here with ?edit=<id>: open that
  // truck's form as soon as the list has it, then drop the parameter so a
  // refresh does not reopen it.
  // The Fleet Register's "Add truck" lands here with ?new=1.
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    if (can('fleet.vehicle.create')) openCreate();
    const next = new URLSearchParams(searchParams); next.delete('new'); setSearchParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const editParam = searchParams.get('edit');
  useEffect(() => {
    if (!editParam || loading) return;
    const row = rows.find((r) => r.id === editParam);
    if (row && can('fleet.vehicle.update')) openEdit(row);
    const next = new URLSearchParams(searchParams); next.delete('edit'); setSearchParams(next, { replace: true });
  }, [editParam, loading, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true);
    const payload = {
      ...form,
      registrationNumber: compactRegistration(form.registrationNumber),
      year: asNumber(form.year), tankCapacity: asNumber(form.tankCapacity), kmPerLitre: asNumber(form.kmPerLitre),
      currentOdometer: asNumber(form.currentOdometer), payloadCapacity: asNumber(form.payloadCapacity),
      photos: form.photoUrl ? [form.photoUrl] : [],
    };
    try {
      if (editingId) await api.patch(`/fleet/vehicles/${editingId}`, payload, { _silent: true });
      else await api.post('/fleet/vehicles', payload, { _silent: true });
      toast.success(`${payload.registrationNumber} ${editingId ? 'updated' : 'added'}`);
      setDialog(false); setEditingId(null); setForm(emptyForm); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save truck'); } finally { setSaving(false); }
  };

  const showQr = async (row) => {
    try {
      const { data } = await api.get(`/fleet/qr/vehicle/${row.id}`);
      setQr({ ...data.data, registrationNumber: row.registrationNumber });
    } catch { toast.error('Could not load QR'); }
  };

  const uploadTruckPhoto = async (file) => {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const body = new FormData(); body.append('file', file);
      const { data } = await api.post('/fleet/uploads/vehicle-photo', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setForm((current) => ({ ...current, photoUrl: data.data.url }));
      toast.success('Truck photo uploaded');
    } catch (e) { toast.error(e.response?.data?.message || 'Photo upload failed'); }
    finally { setUploadingPhoto(false); }
  };

  const openHook = async (row) => {
    setHook({ vehicle: row, trailerId: '' });
    // A TC sees their own trailers plus the free ones to hook.
    try { const { data } = await api.get('/fleet/trailers', { params: { forHook: 1 } }); setTrailers(data.data || []); } catch { setTrailers([]); }
  };
  const saveHook = async () => {
    setSaving(true);
    try {
      const { data } = await api.post(`/fleet/vehicles/${hook.vehicle.id}/assign-trailer`, { trailerId: hook.trailerId || null }, { _silent: true });
      const hrSync = data.data?.hrSync;
      if (hrSync && !hrSync.success) toast.error(`Trailer saved in Fleet, but HR sync failed: ${hrSync.error || 'Unknown HR error'}`);
      else toast.success(hook.trailerId ? 'Trailer hooked to truck and synced to HR' : 'Trailer unhooked and synced to HR');
      setHook(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update trailer'); } finally { setSaving(false); }
  };

  const openTc = async (row) => {
    setTcDialog({ vehicle: row, coordinatorId: row.assignedCoordinatorId || '', reason: '' });
    try { const { data } = await api.get('/fleet/coordinators/capacity'); setCapacities(data.data || []); }
    catch { setCapacities([]); }
  };
  const saveTc = async () => {
    setSaving(true);
    try {
      const { data } = await api.post(`/fleet/vehicles/${tcDialog.vehicle.id}/assign-coordinator`, { coordinatorId: tcDialog.coordinatorId || null, reason: tcDialog.reason?.trim() || undefined }, { _silent: true });
      const hrSync = data.data?.hrSync;
      if (hrSync && !hrSync.success) toast.error(`TC saved in Fleet, but HR sync failed: ${hrSync.error || 'Unknown HR error'}`);
      else toast.success(tcDialog.coordinatorId ? 'Transport Coordinator assigned and synced to HR' : 'Transport Coordinator removed and synced to HR');
      setTcDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not assign Transport Coordinator'); } finally { setSaving(false); }
  };

  // The truck's driver: change, take off, leave / suspension / termination, history.
  const [driverDialog, setDriverDialog] = useState(null); // { truck, mode }
  const [truckHistory, setTruckHistory] = useState(null);
  const canDriverStatus = registryMeta.isTransportCoordinator || ['SUPER_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(user?.role);
  const truckActions = {
    open: (row) => navigate(`/fleet/vehicles/${row.id}`),
    ...(can('fleet.driver.assign') ? { driverChange: (row) => setDriverDialog({ truck: row, mode: 'change' }), driverRemove: (row) => setDriverDialog({ truck: row, mode: 'remove' }) } : {}),
    ...(canDriverStatus && can('fleet.driver.assign') ? { driverStatus: (row) => setDriverDialog({ truck: row, mode: 'status' }) } : {}),
    ...(can('fleet.driver.view') ? { driverHistory: (row) => setTruckHistory(row) } : {}),
    ...(can('fleet.vehicle.update') ? { edit: openEdit } : {}),
    ...(can('fleet.coordinator.assign') ? { tc: openTc } : {}),
    ...(can('fleet.trailer.assign') ? { hook: openHook } : {}),
    ...((can('fleet.myfleet.view') || can('fleet.report.view')) ? { history: (row) => navigate(`/fleet/truck-history?truck=${row.id}`) } : {}),
    // The truck's registration card (photo or PDF), as on Trailers.
    card: (row) => setCardFor(row),
    qr: showQr,
  };

  const selectedCapacity = capacities.find((c) => c.id === tcDialog?.coordinatorId);
  // Replacing or removing a truck's TC needs a reason; a first TC does not.
  const tcNeedsReason = !!tcDialog?.vehicle?.assignedCoordinatorId && (tcDialog?.coordinatorId || null) !== tcDialog.vehicle.assignedCoordinatorId;
  const isTc = registryMeta.isTransportCoordinator;
  const truckTitle = isTc ? 'My Fleet Trucks' : 'Trucks';
  const quiet = summary.attention === 0 && (isTc || summary.noTc === 0);
  const pillBtn = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 };
  const pick = (key) => setQuick((q) => (q === key ? 'ALL' : key));
  const imports = [
    (can('fleet.data.import') || can('fleet.asset.import')) && ['bulk', 'Bulk add trucks', 'Spreadsheet of new trucks, duplicates protected'],
    can('fleet.data.import') && ['ops', 'OPS import', 'Complete sets: truck, trailer, driver and TC'],
    can('fleet.coordinator.assign') && ['tc', 'Bulk assign TCs', 'Hand many trucks to coordinators at once'],
  ].filter(Boolean);

  // The page's own filters, drawn in the register's toolbar.
  const toolbar = <>
    <TextField size="small" placeholder="Search registration, chassis, owner, make, model or TC…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} sx={{ minWidth: { xs: '100%', md: 340 } }} />
    <TextField select size="small" label="Status" value={quick === 'NOT_READY' ? 'NOT_READY' : status}
      onChange={(e) => {
        const v = e.target.value;
        // Not ready comes from the readiness check, not the truck's own status.
        if (v === 'NOT_READY') { setStatus(''); setQuick('NOT_READY'); return; }
        setStatus(v);
        if (quick === 'NOT_READY') { setQuick('ALL'); setReason(''); }
      }}
      sx={{ minWidth: 170 }} InputProps={{ sx: { borderRadius: 2.5 } }}>
      <MenuItem value="">All statuses</MenuItem>
      <MenuItem value="NOT_READY" disabled={!readiness.size} sx={{ fontWeight: 800, color: '#dc2626' }}>
        Not ready for a journey{readiness.size ? ` (${[...readiness.values()].filter((x) => x.state === 'NOT_READY').length})` : ' — loading…'}
      </MenuItem>
      <Divider />
      {VEHICLE_STATUSES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}
    </TextField>
    {!isTc && (
      <TextField select size="small" label="Transport Coordinator" value={tcFilter} onChange={(e) => setTcFilter(e.target.value)} sx={{ minWidth: 210 }} InputProps={{ sx: { borderRadius: 2.5 } }}>
        <MenuItem value="">All TCs</MenuItem>
        <MenuItem value="UNASSIGNED">Unassigned trucks</MenuItem>
        {capacities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
      </TextField>
    )}
    {quick === 'NOT_READY' && <>
      <TextField select size="small" label="Why not ready" value={reason} onChange={(e) => setReason(e.target.value)} sx={{ minWidth: 220 }} InputProps={{ sx: { borderRadius: 2.5 } }}>
        <MenuItem value="">Every reason</MenuItem>
        {reasonCounts.map(([key, n]) => <MenuItem key={key} value={key}>{REASON_SHORT[key] || key} ({n})</MenuItem>)}
      </TextField>
      <TripTypeToggle value={tripType} onChange={chooseTripType} />
    </>}
    {(search || status || tcFilter || quick !== 'ALL' || reason) && <Button size="small" startIcon={<RestartAltIcon />} onClick={() => { setSearch(''); setStatus(''); setTcFilter(''); setQuick('ALL'); setReason(''); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Reset</Button>}
  </>;

  return <Box sx={pageSx}>
    <Deck label={truckTitle}>
    <Hero
      compact
      kicker="Fleet"
      title={truckTitle}
      lede={isTc ? 'Your permanent trucks, and the ones you are covering for another coordinator.' : 'Every truck, its trailer, driver and transport coordinator. Open a row for its full record.'}
      status={<ButtonBase onClick={() => setQuick(quiet ? 'ALL' : 'ATTENTION')} sx={{ borderRadius: 999 }}><StatusPill label={quiet ? 'All clear' : `${summary.attention || summary.noTc} need${(summary.attention || summary.noTc) === 1 ? 's' : ''} a look`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} /></ButtonBase>}
      refreshing={loading}
      onRefresh={() => { load(); fleetStatus.refresh?.({ fresh: 1 }); }}
      refreshLabel="Refresh trucks"
      actions={<Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
        {imports.length > 0 && <Button size="small" variant="outlined" startIcon={<UploadFileIcon />} endIcon={<ExpandMoreIcon />} onClick={(e) => setImportMenu(e.currentTarget)} sx={pillBtn}>Import</Button>}
        {can('fleet.vehicle.create') && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={pillBtn}>Add truck</Button>}
      </Stack>}
    />
    <Menu anchorEl={importMenu} open={!!importMenu} onClose={() => setImportMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
      {imports.map(([key, label, hint]) => (
        <MenuItem key={key} onClick={() => { setImportMenu(null); setImportOpen((o) => ({ ...o, [key]: (o[key] || 0) + 1 })); }} sx={{ py: 1 }}>
          <ListItemIcon><UploadFileIcon fontSize="small" /></ListItemIcon>
          <ListItemText primary={label} secondary={hint} primaryTypographyProps={{ fontWeight: 750 }} />
        </MenuItem>
      ))}
    </Menu>
    {/* The import dialogs, opened from the menu above. */}
    {(can('fleet.data.import') || can('fleet.asset.import')) && <FleetBulkImport hideTrigger openRequest={importOpen.bulk || 0} buttonLabel="Bulk add trucks" title="Bulk add trucks" description="Import trucks with duplicate protection across truck/trailer registration and chassis numbers." templateUrl="/fleet/import/vehicles/template" previewUrl="/fleet/import/vehicles/preview" importUrl="/fleet/import/vehicles" helpLines={['Registration and chassis numbers are normalized before duplicate checks.', 'Review any changes to existing truck details before confirming the import.']} onDone={load} />}
    {can('fleet.data.import') && (
      <FleetOpsImport
        variant="button"
        hideTrigger
        openRequest={importOpen.ops || 0}
        buttonLabel="OPS import"
        helpLines={[
          'OPS follows Complete sets: one row provisions or updates the truck, trailer and driver, plus a required TC Name.',
          'TC phone/email are optional. Download the template to see all columns and preview the rows before importing.',
          'Existing registrations are matched and missing information is filled; trailer/driver links are updated.',
          'Select a company in the switcher before importing.',
        ]}
        onDone={load}
      />
    )}
    {can('fleet.coordinator.assign') && <FleetOpsImport variant="button" hideTrigger openRequest={importOpen.tc || 0} buttonLabel="Bulk assign TCs" title="Bulk assign trucks to Transport Coordinators" templateUrl="/fleet/import/tc-assignments/template" previewUrl="/fleet/import/tc-assignments/preview" importUrl="/fleet/import/tc-assignments" columns={[{ key: 'truckRegistration', label: 'Truck', bold: true }, { key: 'coordinatorEmployeeNo', label: 'Employment ID', bold: true }, { key: 'coordinatorName', label: 'TC Name' }, { key: 'coordinatorPhone', label: 'Registered Phone' }]} helpLines={['Required: Truck ID + TC Employment ID*. Name and phone are optional.', 'Review the matched name and Employment ID before confirming assignments.', 'Use an existing coordinator. No accounts are created from the import.']} onDone={load} />}

    {/* ── Five figures on one line ── */}
    <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, minmax(0, 1fr))' } }}>
      <Kpi icon={KPI_ICONS.total} color="#6366f1" label={isTc ? 'My trucks' : 'Registered trucks'} value={loading && !rows.length ? '…' : summary.total} active={quick === 'ALL'} onClick={() => setQuick('ALL')} />
      <Kpi icon={KPI_ICONS.available} color="#16a34a" label="Available" value={summary.available} percent={Math.round((summary.available / Math.max(1, summary.total)) * 100)} active={quick === 'AVAILABLE'} onClick={() => pick('AVAILABLE')} />
      <Kpi icon={KPI_ICONS.attention} color="#f59e0b" label="Need attention" value={summary.attention} active={quick === 'ATTENTION'} onClick={() => pick('ATTENTION')} />
      <Kpi icon={KPI_ICONS.notHooked} color="#dc2626" label="Not hooked" value={summary.notHooked} active={quick === 'NOT_HOOKED'} onClick={() => pick('NOT_HOOKED')} />
      {isTc
        ? <Kpi icon={KPI_ICONS.onTrip} color="#2563eb" label="On a trip" value={summary.onTrip} active={quick === 'ON_TRIP'} onClick={() => pick('ON_TRIP')} />
        : <Kpi icon={KPI_ICONS.noTc} color="#7c3aed" label="No TC assigned" value={summary.noTc} active={quick === 'NO_TC'} onClick={() => pick('NO_TC')} />}
    </Box>

    <TruckInsights
      summary={summary}
      isCoordinator={isTc}
      permanent={registryMeta.permanentCount ?? myTrucks.length}
      handover={rows.length - myTrucks.length}
      onPickGroup={(g) => setQuick(g === 'OTHER' ? 'ALL' : g)}
      onPickTc={(id) => setTcFilter(id)}
    />

    {isTc ? <Stack spacing={2.5}>
      <TruckRegister rows={myTrucks} loading={loading} isCoordinator table="fleet.trucks.mine" toolbar={toolbar} actions={truckActions} tab={quick} onTab={setQuick} refine={refine} readinessLoaded={readiness.size > 0} title="My Trucks" subtitle={`${registryMeta.permanentCount ?? myTrucks.length} permanently yours — including trucks handed out for temporary cover.`} />
      {handoverGroups.map((group) => (
        <TruckRegister key={group.sourceCoordinatorId} rows={group.rows} loading={loading} isCoordinator table="fleet.trucks.mine" actions={truckActions} tab={quick} refine={refine} accent="#7c3aed" title={`Handover trucks — from ${group.sourceCoordinatorName}`} subtitle={`Temporary cover accepted from ${group.sourceCoordinatorName}. They stay permanently theirs.`} />
      ))}
      {!handoverGroups.length && !loading && <Typography sx={{ fontSize: 13, color: 'text.secondary', px: 0.5 }}>No handover trucks are with you right now.</Typography>}
    </Stack> : (
      <TruckRegister rows={withReadiness} loading={loading} toolbar={toolbar} actions={truckActions} tab={quick} onTab={(t) => { setQuick(t); if (t !== 'NOT_READY') setReason(''); }} refine={refine} readinessLoaded={readiness.size > 0} />
    )}
    </Deck>

    <ResponsiveDialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{editingId ? `Edit ${form.registrationNumber}` : 'Add Truck'}</DialogTitle>
      <DialogContent dividers><Stack spacing={2.2}>
        <Box><Typography variant="subtitle2" fontWeight={800}>Identity and ownership</Typography><Typography variant="caption" color="text.secondary">Registration and chassis are normalized and checked across both trucks and trailers. Duplicates are blocked before save.</Typography></Box>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><TextField required fullWidth size="small" label="Registration number" value={form.registrationNumber} onChange={(e) => setForm((f) => ({ ...f, registrationNumber: compactRegistration(e.target.value) }))} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Chassis number / VIN" value={form.chassisNumber} onChange={(e) => setForm((f) => ({ ...f, chassisNumber: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Registered owner" value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} placeholder="SSN Group, Six Continental, leasing company…" /></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Ownership type" value={form.ownershipType} onChange={(e) => setForm((f) => ({ ...f, ownershipType: e.target.value }))}>{OWNERSHIP_TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
        </Grid>
        <Divider />
        <Typography variant="subtitle2" fontWeight={800}>Vehicle specifications</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Make" value={form.make} onChange={(e) => setForm((f) => ({ ...f, make: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Model" value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Year" type="number" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Colour" value={form.colour} onChange={(e) => setForm((f) => ({ ...f, colour: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Engine number" value={form.engineNumber} onChange={(e) => setForm((f) => ({ ...f, engineNumber: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Fuel" value={form.fuelType} onChange={(e) => setForm((f) => ({ ...f, fuelType: e.target.value }))}>{['DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID', 'GAS'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Tank (L)" type="number" value={form.tankCapacity} onChange={(e) => setForm((f) => ({ ...f, tankCapacity: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Km / litre" type="number" value={form.kmPerLitre} onChange={(e) => setForm((f) => ({ ...f, kmPerLitre: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Current odometer (km)" type="number" value={form.currentOdometer} onChange={(e) => setForm((f) => ({ ...f, currentOdometer: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Payload capacity (kg)" type="number" value={form.payloadCapacity} onChange={(e) => setForm((f) => ({ ...f, payloadCapacity: e.target.value }))} /></Grid>
          <Grid item xs={12}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
              {form.photoUrl && <Box component="img" src={form.photoUrl} alt="Truck" sx={{ width: 120, height: 78, objectFit: 'cover', borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }} />}
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} disabled={uploadingPhoto} sx={{ borderRadius: 2.5, textTransform: 'none' }}>
                {uploadingPhoto ? 'Uploading…' : form.photoUrl ? 'Replace truck photo' : 'Upload truck photo (optional)'}
                <input hidden type="file" accept="image/*" onChange={(e) => uploadTruckPhoto(e.target.files?.[0])} />
              </Button>
              {form.photoUrl && <Button color="inherit" onClick={() => setForm((f) => ({ ...f, photoUrl: '' }))} sx={{ borderRadius: 2, textTransform: 'none' }}>Remove photo</Button>}
            </Stack>
          </Grid>
        </Grid>
      </Stack></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || !form.registrationNumber} onClick={save} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add truck'}</Button></DialogActions>
    </ResponsiveDialog>

    <ResponsiveDialog open={!!tcDialog} onClose={() => setTcDialog(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      <DialogTitle><Stack direction="row" spacing={1.2} alignItems="center"><Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><ManageAccountsIcon fontSize="small" /></Box><Box><Typography fontWeight={900}>Assign Transport Coordinator</Typography><Typography variant="caption" color="text.secondary">Truck {tcDialog?.vehicle?.registrationNumber}{tcDialog?.vehicle?.coordinator?.name ? ` · current TC: ${tcDialog.vehicle.coordinator.name}` : ' · currently unassigned'}</Typography></Box></Stack></DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2, borderRadius: 2.5 }}>Search and pick the TC below, or use <strong>Bulk assign TCs</strong> on this page to import 500+ truck assignments from Excel. Capacity comes from Super Admin Fleet settings — full coordinators cannot receive another truck.</Alert>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <SearchableCoordinatorSelect
            coordinators={capacities}
            value={tcDialog?.coordinatorId || ''}
            onChange={(coordinatorId) => setTcDialog((d) => ({ ...d, coordinatorId }))}
            currentCoordinatorId={tcDialog?.vehicle?.assignedCoordinatorId || null}
            label="Transport Coordinator"
            helperText="Search by name, employee number, or phone"
          />
          <Chip variant="outlined" label={`${capacities.length} TC${capacities.length === 1 ? '' : 's'} in scope`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        </Stack>
        <Typography variant="subtitle2" fontWeight={900} sx={{ mb: 1 }}>TC capacity snapshot</Typography>
        <Box sx={{ maxHeight: 330, overflowY: 'auto', pr: .5 }}>
          <Grid container spacing={1.2}>
            {capacities.map((c) => {
              const selected = tcDialog?.coordinatorId === c.id;
              const current = tcDialog?.vehicle?.assignedCoordinatorId === c.id;
              const full = c.remaining <= 0 && !current;
              const tone = full ? 'error' : c.percentage >= 85 ? 'warning' : 'success';
              const source = c.truckLimitSource === 'COORDINATOR' ? 'Individual override' : c.truckLimitSource === 'COMPANY' ? 'Company limit' : 'Global limit';
              return <Grid item xs={12} sm={6} key={c.id}>
                <Box onClick={() => !full && setTcDialog((d) => ({ ...d, coordinatorId: c.id }))} sx={{ p: 1.6, borderRadius: 3, cursor: full ? 'not-allowed' : 'pointer', opacity: full ? .62 : 1, border: '1px solid', borderColor: (t) => selected ? t.palette.primary.main : alpha(t.palette.divider, 0.7), bgcolor: (t) => selected ? alpha(t.palette.primary.main, 0.06) : alpha(t.palette.text.primary, 0.015), transition: '.16s ease', '&:hover': full ? {} : { borderColor: 'primary.main', transform: 'translateY(-2px)' } }}>
                  <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start"><Box sx={{ minWidth: 0 }}><Typography fontWeight={850} noWrap>{c.name}</Typography><Typography variant="caption" color="text.secondary">{source}{current ? ' · Current TC' : ''}</Typography></Box><Chip size="small" label={full ? 'Full' : `${c.remaining} left`} sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[tone].main, 0.15), color: `${tone}.main` }} /></Stack>
                  <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography variant="caption" color="text.secondary">{c.assigned} assigned / {c.max} max</Typography><Typography variant="caption" fontWeight={850}>{c.percentage}% used</Typography></Stack>
                  <LinearProgress variant="determinate" value={Math.min(100, c.percentage)} color={tone} sx={{ mt: .7, height: 7, borderRadius: 5, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }} />
                </Box>
              </Grid>;
            })}
            {!capacities.length && <Grid item xs={12}><Alert severity="warning" sx={{ borderRadius: 2.5 }}>No Transport Coordinator capacity data is available for this company.</Alert></Grid>}
          </Grid>
        </Box>
        {tcNeedsReason && <TextField fullWidth required size="small" sx={{ mt: 2 }} label={tcDialog?.coordinatorId ? `Why is ${tcDialog.vehicle.registrationNumber} changing TC?` : `Why is ${tcDialog?.vehicle?.registrationNumber} losing its TC?`} value={tcDialog?.reason || ''} onChange={(e) => setTcDialog((d) => ({ ...d, reason: e.target.value }))} helperText="At least 5 characters. Kept in the audit log; the old TC is told." />}
        {selectedCapacity && <Box sx={{ mt: 2, p: 1.8, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ sm: 'center' }}>
            <Box><Typography variant="caption" color="text.secondary">After this assignment</Typography><Typography variant="h6" fontWeight={950}>{tcDialog?.vehicle?.assignedCoordinatorId === selectedCapacity.id ? selectedCapacity.remaining : Math.max(0, selectedCapacity.remaining - 1)} truck slot(s) will remain</Typography></Box>
            <Chip label={`Limit ${selectedCapacity.max}`} sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (t) => alpha(t.palette[selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id ? 'error' : 'primary'].main, 0.15), color: selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id ? 'error.main' : 'primary.main' }} />
          </Stack>
        </Box>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setTcDialog(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || (tcNeedsReason && String(tcDialog?.reason || '').trim().length < 5) || (!!selectedCapacity && selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id)} onClick={saveTc} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : tcDialog?.coordinatorId ? 'Assign truck' : 'Remove assignment'}</Button></DialogActions>
    </ResponsiveDialog>

    <FleetQrLabelDialog open={!!qr} onClose={() => setQr(null)} qr={qr} />
    <Dialog open={!!cardFor} onClose={() => setCardFor(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Truck {cardFor?.registrationNumber}</DialogTitle>
      <DialogContent dividers>{cardFor && <AssetCardPanel ownerType="VEHICLE" assetId={cardFor.id} registration={cardFor.registrationNumber} flat />}</DialogContent>
      <DialogActions><Button onClick={() => setCardFor(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>Close</Button></DialogActions>
    </Dialog>
    <TruckDriverDialog truck={driverDialog?.truck || null} mode={driverDialog?.mode || 'change'} onClose={() => setDriverDialog(null)} onDone={load} canPool={can('fleet.driver.pool.manage') || can('fleet.driver.manage')} />
    <DriverExchangeHistory open={!!truckHistory} onClose={() => setTruckHistory(null)} vehicleId={truckHistory?.id || null} title={truckHistory?.registrationNumber || ''} />

    <Dialog open={!!hook} onClose={() => setHook(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}><DialogTitle sx={{ fontWeight: 900 }}>Hook trailer — {hook?.vehicle?.registrationNumber}</DialogTitle><DialogContent dividers><Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>A trailer can be linked to only one truck at a time.</Typography><TextField select fullWidth size="small" label="Trailer" value={hook?.trailerId || ''} onChange={(e) => setHook((h) => ({ ...h, trailerId: e.target.value }))} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">No trailer (unhook)</MenuItem>{trailers.map((t) => <MenuItem key={t.id} value={t.id} disabled={t.assignedVehicleId && t.assignedVehicleId !== hook?.vehicle?.id}>{t.registrationNumber}{t.assignedVehicleId && t.assignedVehicleId !== hook?.vehicle?.id ? ' · hooked elsewhere' : ''}</MenuItem>)}</TextField></DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setHook(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveHook} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save'}</Button></DialogActions></Dialog>
  </Box>;
}
