import { useCallback, useEffect, useMemo, useState } from 'react';
import useDriverDuplicateCheck from '../../components/fleet/useDriverDuplicateCheck.js';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Checkbox, Divider, FormControlLabel, Grid, IconButton, InputAdornment, ListItemText, Menu, MenuItem, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import ViewColumnIcon from '@mui/icons-material/ViewColumnOutlined';
import DriverLoginsDialog from '../../components/fleet/DriverLoginsDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import LockResetIcon from '@mui/icons-material/LockResetOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import UpdateIcon from '@mui/icons-material/UpdateOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import LockIcon from '@mui/icons-material/LockOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import SyncIcon from '@mui/icons-material/SyncOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCarFilledOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import KeyOffIcon from '@mui/icons-material/KeyOffOutlined';
import GroupAddIcon from '@mui/icons-material/GroupAddOutlined';
import PersonRemoveIcon from '@mui/icons-material/PersonRemoveOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizRounded';
import AddDriverDialog, { normalisePhone } from '../../components/fleet/AddDriverDialog.jsx';
import AllocateDriverDialog from '../../components/fleet/AllocateDriverDialog.jsx';
import PoolRequestsDialog, { POOL_ACTION, usePoolMode, usePoolRequests } from '../../components/fleet/PoolRequests.jsx';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import { Badge } from '@mui/material';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import DriverExchangeHistory from '../../components/fleet/DriverExchangeHistory.jsx';
import DriverPeriod, { periodFromRestriction } from '../../components/fleet/DriverPeriod.jsx';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, driverStatusColor } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';

// Two kinds of work: Local, or Transit (stored as CROSS_BORDER). Transit needs a valid passport.
const CATEGORIES = [['LOCAL', 'Local'], ['CROSS_BORDER', 'Transit']];
/** Why a Transit driver can't be saved yet, or null. Exported for the tests. */
export function transitPassportProblem(form, today = new Date().toISOString().slice(0, 10)) {
  if (form.category !== 'CROSS_BORDER') return null;
  if (!String(form.passportNumber || '').trim()) return 'Transit drivers need a passport number';
  if (!form.passportExpiry) return 'Transit drivers need the passport expiry date';
  if (form.passportExpiry <= today) return 'This passport has expired; a transit driver needs a valid one';
  return null;
}
const RESTRICTED_STATUSES = ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'];
const STATUS_MANAGERS = ['SUPER_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];
const STATUS_COLOUR = {
  AVAILABLE: '#16a34a', ASSIGNED: '#0891b2', ON_TRIP: '#4f46e5', INSPECTION_PENDING: '#f59e0b', ON_LEAVE: '#f59e0b',
  MEDICAL_RESTRICTION: '#f59e0b', SUSPENDED: '#dc2626', LICENCE_EXPIRED: '#dc2626', INACTIVE: '#64748b', TERMINATED: '#64748b',
};
const isRestricted = (r) => !!r.activeRestriction || RESTRICTED_STATUSES.includes(r.opStatus);
/** The figure tiles' filters: which drivers each one shows. */
export const DRIVER_FILTERS = {
  ALL: () => true,
  AVAILABLE: (r) => r.opStatus === 'AVAILABLE' && !r.former,
  ON_TRIP: (r) => ['ON_TRIP', 'ASSIGNED'].includes(r.opStatus),
  RESTRICTED: isRestricted,
  NO_LOGIN: (r) => !r.employee?.user,
  NO_TRUCK: (r) => !r.assignedVehicle && !isRestricted(r) && !r.inReservePool,
  // Reserve drivers with no truck: every TC can pick them for a truck.
  POOL: (r) => Boolean(r.inReservePool),
};
const SEARCH_BY = [['ALL', 'Everything'], ['DRIVER', 'Driver'], ['TRUCK', 'Truck'], ['TRAILER', 'Trailer'], ['TC', 'Coordinator']];



const emptyCreate = { asEmployee: false, externalPhone: '', email: '', dateOfBirth: '', gender: '', nationality: 'Tanzanian', profilePhotoUrl: '', profilePhotoKey: '', licenceFile: null, passportFile: null, hasTruck: false, trailerId: '', tcReason: '', tcEditing: false, employeeId: '', externalName: '', licenceNumber: '', licenceClass: '', licenceExpiry: '', passportNumber: '', passportExpiry: '', category: 'LOCAL', coordinatorId: '', vehicleId: '', assignmentReason: '' };

export default function Drivers() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { user } = useAuth();
  // A coordinator sees only their own drivers, so nothing here is about coordinators.
  const isTc = user?.role === 'TRANSPORT_COORDINATOR';
  // Columns each person chose to hide, remembered on this device.
  const [hiddenCols, setHiddenCols] = useState(() => { try { return JSON.parse(localStorage.getItem('fleetops.drivers.hiddenColumns') || '[]'); } catch { return []; } });
  const [colsAnchor, setColsAnchor] = useState(null);
  const toggleCol = (field) => setHiddenCols((list) => {
    const next = list.includes(field) ? list.filter((f) => f !== field) : [...list, field];
    try { localStorage.setItem('fleetops.drivers.hiddenColumns', JSON.stringify(next)); } catch { /* private window */ }
    return next;
  });
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [selected, setSelected] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [coordinators, setCoordinators] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [trailers, setTrailers] = useState([]);
  // Add driver: the whole fleet, not only a TC's own trucks.
  const [fleet, setFleet] = useState([]);
  const [form, setForm] = useState(emptyCreate);
  // Licence or passport already on another driver: say so while typing.
  const passportProblem = dialog === 'create' ? transitPassportProblem(form) : null;
  // The signed-in TC's own coordinator record (the coordinator list holds it for a TC).
  const myCoordinatorId = isTc ? (coordinators.find((c) => c.user?.id === user?.id)?.id || '') : '';
  const dup = useDriverDuplicateCheck({ licenceNumber: form.licenceNumber, passportNumber: form.passportNumber }, dialog === 'create');
  const [statusForm, setStatusForm] = useState({ status: 'SUSPENDED', reason: '', progressNote: '', effectiveFrom: '', effectiveTo: '' });
  const [credentials, setCredentials] = useState(null);
  const [saving, setSaving] = useState(false);
  const [assignmentCheck, setAssignmentCheck] = useState(null);
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState([]);
  const [loginsOpen, setLoginsOpen] = useState(false);
  const canCreateLogins = can('fleet.driver.manage') || can('fleet.driver.password.reset') || can('fleet.driver.pool.manage');
  // Driver Pool duty (or full driver management): add drivers and keep the reserve pool.
  const canPool = can('fleet.driver.manage') || can('fleet.driver.pool.manage');
  const [searchBy, setSearchBy] = useState('ALL');
  const [show, setShow] = useState('ALL');
  const pick = (key) => () => setShow((v) => (v === key ? 'ALL' : key));
  // HR / TM / OM for any driver; a TC for their own drivers (the server checks).
  const canManageStatus = STATUS_MANAGERS.includes(user?.role) || user?.role === 'TRANSPORT_COORDINATOR';

  // A TC's list is their own drivers; reserve-pool drivers show only under the Reserve pool tile.
  const mine = useMemo(() => (isTc ? rows.filter((r) => !r.inReservePool) : rows), [rows, isTc]);
  const summary = useMemo(() => {
    const available = mine.filter((r) => r.opStatus === 'AVAILABLE').length;
    const onTrip = mine.filter((r) => ['ON_TRIP', 'ASSIGNED'].includes(r.opStatus)).length;
    const restricted = mine.filter(isRestricted).length;
    const noLogin = mine.filter(DRIVER_FILTERS.NO_LOGIN).length;
    const noTruck = mine.filter(DRIVER_FILTERS.NO_TRUCK).length;
    const pool = rows.filter(DRIVER_FILTERS.POOL).length;
    return { total: mine.length, available, onTrip, restricted, noLogin, noTruck, pool };
  }, [rows, mine]);

  // Search by truck, hooked trailer, driver name or Transport Coordinator.
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/\s+/g, '');
    const base = (show === 'POOL' ? rows : mine).filter(DRIVER_FILTERS[show]);
    if (!q) return base;
    const norm = (v) => String(v || '').toLowerCase().replace(/\s+/g, '');
    const fields = (r) => ({
      TRUCK: [r.assignedVehicle?.registrationNumber],
      TRAILER: [r.hookedTrailer?.registrationNumber],
      DRIVER: [r.displayName, r.externalName, r.operationalName, r.driverCode, r.employee?.employeeNo, r.licenceNumber, r.passportNumber, r.employee?.user?.username],
      TC: [r.coordinator && `${r.coordinator.firstName} ${r.coordinator.lastName}`, r.coordinator?.employeeNo],
    });
    return base.filter((r) => {
      const f = fields(r);
      const values = searchBy === 'ALL' ? Object.values(f).flat() : f[searchBy];
      return values.some((v) => norm(v).includes(q));
    });
  }, [rows, mine, search, searchBy, show]);

  // Terminated, inactive or removed drivers stay out of the list unless asked for.
  const [showFormer, setShowFormer] = useState(false);
  const [history, setHistory] = useState(null); // { driverId?, title? }
  const [allocating, setAllocating] = useState(null); // a reserve-pool driver being put on a truck
  const openAllocate = async (row) => { setAllocating(row); await loadLookups(false); };
  // Reserve pool: Pick / Request / Allocate, as the admin set it; and the requests waiting.
  const pool = usePoolMode();
  const { rows: poolRequests, reload: reloadRequests } = usePoolRequests(true);
  const pendingRequests = poolRequests.filter((r) => r.status === 'PENDING');
  const myPendingFor = (driverId) => pendingRequests.find((r) => r.driverId === driverId && r.requestedById === user?.id);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const showRequests = pool.canApprove || poolRequests.some((r) => r.requestedById === user?.id);
  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/drivers', { params: showFormer ? { includeFormer: 1 } : {} }); setRows(data.data || []); }
    catch (e) { setRows([]); toast.error(e.response?.data?.message || 'Could not load drivers'); }
    finally { setLoading(false); }
  }, [toast, showFormer]);
  useEffect(() => { load(); }, [load]);

  const loadLookups = async (withEmployees = false) => {
    const safe = (url) => api.get(url).then((r) => r.data.data || []).catch(() => []);
    const calls = [safe('/fleet/staff/coordinators'), safe('/fleet/vehicles')];
    if (withEmployees) calls.push(safe('/fleet/staff/driver-candidates'));
    const [coordinatorRows, vehicleRows, employeeRows = []] = await Promise.all(calls);
    setCoordinators(coordinatorRows);
    setVehicles(vehicleRows);
    if (withEmployees) setEmployees(employeeRows);
    return { coordinatorRows, vehicleRows };
  };

  const openCreate = async () => {
    setForm(emptyCreate);
    setDialog('create');
    api.get('/fleet/trailers', { params: { forHook: 1 }, _silent: true }).then((res) => setTrailers(res.data.data || [])).catch(() => setTrailers([]));
    const [{ vehicleRows }, whole] = await Promise.all([loadLookups(true), api.get('/fleet/vehicles/picker', { _silent: true }).then((res) => res.data.data || null).catch(() => null)]);
    setFleet(whole || vehicleRows);
  };

  // The Driver Pool's "Add driver" lands here with ?new=1.
  const [searchParams, setSearchParams] = useSearchParams();
  // A request notification lands here with ?requests=1.
  useEffect(() => {
    if (searchParams.get('requests') !== '1') return;
    navigate('/fleet/driver-requests', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Waits for the permissions: opens the form once allowed, then drops the parameter.
    if (searchParams.get('new') !== '1' || !canPool) return;
    openCreate();
    const next = new URLSearchParams(searchParams); next.delete('new'); setSearchParams(next, { replace: true });
  }, [canPool]); // eslint-disable-line react-hooks/exhaustive-deps

  const openManage = async (row) => {
    setSelected(row);
    setAssignmentCheck(null);
    const lookups = await loadLookups(false);
    setForm((f) => ({
      ...f,
      coordinatorId: lookups.coordinatorRows.some((c) => c.id === row.assignedCoordinatorId) ? row.assignedCoordinatorId : '',
      vehicleId: lookups.vehicleRows.some((v) => v.id === row.assignedVehicleId) ? row.assignedVehicleId : '',
      assignmentReason: '',
    }));
    setDialog('manage');
    api.get(`/operations/prechecks/driver/${row.id}`, { _silent: true }).then(r => setAssignmentCheck(r.data?.data || null)).catch(() => setAssignmentCheck(null));
  };

  const openDetails = async (row) => {
    setSelected(row);
    setDialog('details');
    try {
      const { data } = await api.get(`/fleet/drivers/${row.id}`, { _silent: true });
      if (data?.data) setSelected(data.data);
    } catch { /* keep the list row until the detail payload arrives */ }
  };
  const openStatus = (row, status = 'SUSPENDED') => {
    setSelected(row);
    setStatusForm({ status, reason: '', progressNote: '', effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: '' });
    setDialog('status');
  };
  const openProgress = (row) => { setSelected(row); setStatusForm((f) => ({ ...f, progressNote: '' })); setDialog('progress'); };

  const createDriver = async () => {
    setSaving(true);
    try {
      const { hasTruck, vehicleId, trailerId, coordinatorId, assignmentReason, tcReason, tcEditing, newTruck, asEmployee, licenceFile, passportFile, ...rest } = form; // eslint-disable-line no-unused-vars
      // No truck: the driver goes to the reserve pool for any TC to pick.
      const payload = { ...rest, reservePool: !hasTruck, assignedCoordinatorId: isTc || !hasTruck ? undefined : (coordinatorId || null) };
      if (rest.employeeId) { delete payload.externalPhone; delete payload.email; delete payload.dateOfBirth; delete payload.gender; }
      else payload.externalPhone = normalisePhone(rest.externalPhone);
      // The licence and passport, each with its scanned file.
      payload.documents = [
        { type: 'DRIVING_LICENCE', number: rest.licenceNumber, expiryDate: rest.licenceExpiry || null, fileUrl: licenceFile?.url, fileKey: licenceFile?.key },
        { type: 'PASSPORT', number: rest.passportNumber, expiryDate: rest.passportExpiry || null, fileUrl: passportFile?.url, fileKey: passportFile?.key },
      ].filter((x) => x.number || x.fileUrl);
      if (!payload.employeeId) delete payload.employeeId;
      if (!payload.externalName) delete payload.externalName;
      const { data } = await api.post('/fleet/drivers', payload, { _silent: true });
      const driverId = data?.data?.id;
      const truck = hasTruck && fleet.find((v) => v.id === vehicleId);
      // Then the truck, its TC and its trailer, each with the server's own checks.
      const failed = [];
      if (truck && driverId) {
        const step = async (what, call) => { try { await call(); } catch (e) { failed.push(`${what}: ${e.response?.data?.message || 'failed'}`); } };
        const driverStep = () => step('Truck', () => api.post(`/fleet/vehicles/${truck.id}/assign-driver`, { driverId, reason: assignmentReason?.trim() || 'New driver added' }, { _silent: true }));
        const tcStep = () => (coordinatorId && coordinatorId !== truck.assignedCoordinatorId
          ? step('TC', () => api.post(`/fleet/vehicles/${truck.id}/assign-coordinator`, { coordinatorId, reason: tcReason?.trim() || (truck.assignedCoordinatorId ? undefined : 'New truck given a TC with its new driver') }, { _silent: true }))
          : null);
        // A truck with no TC gets its TC first (so a TC may then put the driver on it);
        // otherwise the driver goes on first, then the truck and driver move to the new TC together.
        if (!truck.assignedCoordinatorId) { await tcStep(); await driverStep(); } else { await driverStep(); await tcStep(); }
        if ((trailerId || '') !== (truck.hookedTrailer?.id || '')) {
          await step('Trailer', () => api.post(`/fleet/vehicles/${truck.id}/assign-trailer`, { trailerId: trailerId || null }, { _silent: true }));
        }
      }
      if (failed.length) toast.warning(`Driver saved, but not everything went through. ${failed.join(' · ')}`);
      else toast.success(truck ? `Driver saved and put on ${truck.registrationNumber}` : 'Driver saved to the reserve pool');
      setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create driver'); }
    finally { setSaving(false); }
  };

  const saveAssignments = async () => {
    setSaving(true);
    try {
      const { data: pre } = await api.get(`/operations/prechecks/driver/${selected.id}`, { _silent: true });
      setAssignmentCheck(pre.data);
      if (!pre.data?.eligible) throw new Error(`Driver eligibility ${pre.data?.blockingPassed || pre.data?.score || ''}: resolve the blocking checks before assignment.`);
      if (selected.activeRestriction || RESTRICTED_STATUSES.includes(selected.opStatus)) {
        throw new Error(`Driver cannot be assigned while ${pretty(selected.opStatus)}${selected.activeRestriction?.reason ? `: ${selected.activeRestriction.reason}` : ''}`);
      }
      const previousCoordinatorId = selected.assignedCoordinatorId || '';
      const previousVehicleId = selected.assignedVehicleId || '';
      const nextCoordinatorId = form.coordinatorId || '';
      const nextVehicleId = form.vehicleId || '';
      const coordinatorChanged = nextCoordinatorId !== previousCoordinatorId;
      const vehicleChanged = nextVehicleId !== previousVehicleId;

      if (vehicleChanged && String(form.assignmentReason || '').trim().length < 5) {
        setSaving(false);
        return toast.error('Say why you are changing this driver (at least 5 characters) before saving.');
      }

      // A coordinator may change while the driver is ON_TRIP. The truck/driver
      // pairing may not. Validate before the first API write so we never create
      // the old partial-success case where the TC changed and the truck save then
      // failed with "Driver cannot be assigned while ON_TRIP".
      // Moving a driver from one truck to another: ask first.
      if (vehicleChanged && previousVehicleId && nextVehicleId) {
        const fromReg = selected.assignedVehicle?.registrationNumber || 'their truck';
        const toReg = vehicles.find((v) => v.id === nextVehicleId)?.registrationNumber || 'the new truck';
        if (!(await confirm({ title: `Move ${selected.displayName || 'this driver'} from ${fromReg} to ${toReg}?`, message: `${fromReg} will be left without a driver. Reason: ${String(form.assignmentReason || '').trim()}`, confirmLabel: 'Yes, move them' }))) { setSaving(false); return; }
      }
      if (vehicleChanged && selected.opStatus === 'ON_TRIP') {
        throw new Error('Driver is on an active trip. You may change the Transport Coordinator, but end or cancel the trip before changing the assigned truck.');
      }

      const syncResults = [];
      if (coordinatorChanged) {
        const { data } = await api.post(`/fleet/drivers/${selected.id}/assign-coordinator`, { coordinatorId: nextCoordinatorId || null }, { _silent: true });
        if (data.data?.hrSync) syncResults.push(data.data.hrSync);
      }
      if (vehicleChanged) {
        const reason = String(form.assignmentReason || '').trim();
        if (previousVehicleId) {
          const { data } = await api.post(`/fleet/vehicles/${previousVehicleId}/assign-driver`, { driverId: null, reason }, { _silent: true });
          syncResults.push(...(data.data?.hrSync || []));
        }
        if (nextVehicleId) {
          const { data } = await api.post(`/fleet/vehicles/${nextVehicleId}/assign-driver`, { driverId: selected.id, reason }, { _silent: true });
          syncResults.push(...(data.data?.hrSync || []));
        }
      }
      if (coordinatorChanged || vehicleChanged) {
        const syncFailure = syncResults.find((result) => !result.success);
        if (syncFailure) toast.success('Assignment saved. HR sync will catch up on next sync run.');
        else toast.success(syncResults.length ? 'Fleet assignment updated and synced to HR' : 'Driver assignment updated');
      } else toast.success('No assignment changes were required');
      setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || e.message || 'Could not update assignment'); }
    finally { setSaving(false); }
  };

  const saveStatus = async () => {
    if (String(statusForm.reason || '').trim().length < 5) return toast.error('Enter a clear reason for this status');
    setSaving(true);
    try {
      await api.post(`/fleet/drivers/${selected.id}/status`, {
        status: statusForm.status,
        reason: statusForm.reason,
        progressNote: statusForm.progressNote || undefined,
        effectiveFrom: statusForm.effectiveFrom || undefined,
        effectiveTo: statusForm.effectiveTo || undefined,
      }, { _silent: true });
      toast.success(statusForm.status === 'AVAILABLE' ? 'Driver reinstated' : 'Driver status updated');
      setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver status'); }
    finally { setSaving(false); }
  };

  const saveProgress = async () => {
    if (String(statusForm.progressNote || '').trim().length < 3) return toast.error('Enter a progress update');
    setSaving(true);
    try {
      await api.post(`/fleet/drivers/${selected.id}/status-progress`, { progressNote: statusForm.progressNote }, { _silent: true });
      toast.success('Restriction progress updated'); setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add progress update'); }
    finally { setSaving(false); }
  };

  const resetPassword = async (row) => {
    if (!(await confirm({ title: 'Reset login password?', message: `${row.displayName} gets a new temporary password and must change it when they next sign in.`, confirmLabel: 'Reset password', tone: 'danger' }))) return;
    try {
      const { data } = await api.post(`/fleet/drivers/${row.id}/reset-password`, {}, { _silent: true });
      setCredentials(data.data); setSelected(row); setDialog('credentials');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not reset driver password'); }
  };

  // "External" drivers (bulk-imported or added with no matching employee) have
  // no login and so don't appear under Users & Roles. This gives them one —
  // it creates the employee + account behind the scenes and links it back to
  // this same driver profile.
  const createLogin = async (row) => {
    if (!(await confirm({ title: 'Create a login account?', message: `${row.displayName || row.externalName || 'This driver'} gets a FleetOps login for the driver app, and is added under Users & Roles.`, confirmLabel: 'Create login' }))) return;
    try {
      const { data } = await api.post(`/fleet/drivers/${row.id}/create-login`, {}, { _silent: true });
      setCredentials({ username: data.data.loginIdentifier, temporaryPassword: data.data.temporaryPassword });
      setSelected(row); setDialog('credentials'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create a login for this driver'); }
  };
  // Driver Pool duty: put a driver in the reserve pool, or take them out.
  const setReserve = async (row, reserve) => {
    const name = row.displayName || row.externalName || 'This driver';
    if (!(await confirm(reserve
      ? { title: 'Put in the reserve pool?', message: `${name} leaves their TC and becomes a reserve driver that any Transport Coordinator can pick for a truck.`, confirmLabel: 'Put in pool' }
      : { title: 'Take out of the reserve pool?', message: `${name} goes back to a normal (General) driver and no longer shows to every TC.`, confirmLabel: 'Take out' }))) return;
    try { await api.post(`/fleet/drivers/${row.id}/reserve`, { reserve }, { _silent: true }); toast.success(reserve ? 'Driver is in the reserve pool' : 'Driver taken out of the reserve pool'); await load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not change the reserve pool'); }
  };
  const copy = async (value) => { await navigator.clipboard.writeText(value || ''); toast.success('Copied'); };

  const [syncing, setSyncing] = useState(false);
  const syncWithHr = async () => {
    setSyncing(true);
    try {
      const { data } = await api.post('/fleet/drivers/sync-to-hr', {}, { _silent: true });
      const parts = [];
      if (data.pushed) parts.push(`${data.pushed} new`);
      if (data.updated) parts.push(`${data.updated} truck/trailer/TC updated`);
      if (data.skipped) parts.push(`${data.skipped} skipped`);
      if (data.ignored) parts.push(`${data.ignored} placeholder profiles ignored`);
      if (data.failed || data.errors?.length) {
        const firstError = data.errors?.[0]?.error;
        toast.error(`HR sync: ${parts.length ? parts.join(', ') : 'no updates'}; ${data.failed || data.errors.length} failed.${firstError ? ` ${firstError}` : ''}`);
      } else {
        toast.success(`HR sync: ${parts.length ? parts.join(', ') : 'no linked or new drivers to sync'}`);
      }
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'HR sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const columns = useMemo(() => [
    {
      field: 'displayName', headerName: 'Driver', minWidth: 200, flex: 1.1,
      valueGetter: (_v, r) => r.displayName || r.externalName || '—',
      renderCell: (p) => <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75, width: '100%', height: '100%', overflow: 'hidden', pl: '5px' }}>
        <Box
          component="img" src={p.row.profilePhotoUrl || p.row.employee?.profilePhotoUrl || DRIVER_AVATAR} alt="" aria-hidden
          sx={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, boxShadow: (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 3.5px ${alpha(STATUS_COLOUR[p.row.opStatus] || '#64748b', 0.55)}` }}
        />
        <Box sx={{ minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 800, lineHeight: 1.3, margin: 0 }}>{p.row.displayName || p.row.externalName || '—'}{p.row.category === 'RESERVE' && <Box component="span" sx={{ ml: 0.75, px: 0.7, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: '#0d9488', bgcolor: alpha('#0d9488', 0.12), verticalAlign: 'middle' }}>{p.row.inReservePool ? 'Reserve pool' : 'Reserve'}</Box>}</Typography>
          {p.row.activeRestriction
            ? <DriverPeriod period={periodFromRestriction(p.row.activeRestriction)} />
            : p.row.employee?.user
            ? <Typography noWrap sx={{ fontSize: 11.5, lineHeight: 1.3, margin: 0, color: 'text.secondary' }}>{p.row.employee.user.username}</Typography>
            : <Typography noWrap sx={{ fontSize: 11.5, lineHeight: 1.3, margin: 0, color: '#b45309', fontWeight: 700 }}>No login yet</Typography>}
        </Box>
      </Box>,
    },
    {
      field: 'truck', headerName: 'Truck', width: 140, valueGetter: (_v, r) => r.assignedVehicle?.registrationNumber || '',
      renderCell: (p) => (p.value
        ? <Stack direction="row" spacing={0.9} alignItems="center" sx={{ height: '100%' }}><Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 34, height: 24, objectFit: 'contain' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{p.value}</Typography></Stack>
        : p.row.lastTruck?.registrationNumber
          ? <Box sx={{ lineHeight: 1.25, py: 0.5 }}><Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap title="The truck this driver last drove">Last: {p.row.lastTruck.registrationNumber}{p.row.lastTruck.until ? ` · ${new Date(p.row.lastTruck.until).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}` : ''}</Typography></Box>
          : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck</Typography>),
    },
    { field: 'trailer', headerName: 'Trailer', width: 110, valueGetter: (_v, r) => r.hookedTrailer?.registrationNumber || '—' },
    // Licence and passport: the number, with its expiry under it (red once past).
    ...[['licence', 'Licence No.', 'licenceNumber', 'licenceExpiry'], ['passport', 'Passport No.', 'passportNumber', 'passportExpiry']].map(([field, headerName, num, exp]) => ({
      field, headerName, width: 150, valueGetter: (_v, r) => r[num] || '',
      renderCell: (p) => {
        const n = p.row[num];
        const e = p.row[exp] ? new Date(p.row[exp]) : null;
        const past = e && e < new Date();
        return n || e ? (
          <Box sx={{ lineHeight: 1.25, py: 0.5 }}>
            <Typography sx={{ fontSize: 13, fontFamily: 'monospace' }} noWrap title={n || ''}>{n || '—'}</Typography>
            {e && <Typography sx={{ fontSize: 11.5, color: past ? 'error.main' : 'text.secondary', fontWeight: past ? 800 : 500 }}>{past ? 'Expired ' : 'Exp. '}{e.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</Typography>}
          </Box>
        ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>—</Typography>;
      },
    })),
    ...(isTc ? [] : [{ field: 'coordinator', headerName: 'Coordinator', width: 150, valueGetter: (_v, r) => r.coordinator ? `${r.coordinator.firstName} ${r.coordinator.lastName}` : '—' }]),
    {
      field: 'opStatus', headerName: 'Status', width: 130,
      renderCell: (p) => <Tooltip title={p.row.activeRestriction?.reason || pretty(p.value)}><span><SoftPill label={pretty(p.value)} color={STATUS_COLOUR[p.value] || '#64748b'} /></span></Tooltip>,
    },
    { field: 'issuedItems', headerName: 'Items', width: 78, align: 'center', headerAlign: 'center', valueGetter: (_v, r) => r.workshopAssignments?.reduce((sum, x) => sum + Number(x.quantityIssued || 0), 0) || 0 },
    {
      field: '__actions', headerName: '', width: 190, sortable: false, filterable: false, pinnable: false,
      renderCell: (p) => <Stack direction="row" spacing={0.15} alignItems="center" divider={<Divider orientation="vertical" flexItem sx={{ my: 0.9, mx: 0.15 }} />}>
        <Stack direction="row">
          <Tooltip title="Open full driver profile"><IconButton size="small" color="primary" onClick={() => navigate(`/fleet/drivers/${p.row.id}`)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Quick view"><IconButton size="small" onClick={() => openDetails(p.row)}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
        </Stack>
        <Stack direction="row">
          {!isTc && (can('fleet.coordinator.assign') || can('fleet.driver.assign')) && <Tooltip title={p.row.activeRestriction ? `Assignment blocked: ${p.row.activeRestriction.reason}` : 'Assign coordinator/truck'}><span><IconButton size="small" disabled={!!p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus)} onClick={() => openManage(p.row)}><ManageAccountsIcon fontSize="small" /></IconButton></span></Tooltip>}
          {canManageStatus && (p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus)
            ? <>
                <Tooltip title="Update restriction progress"><IconButton size="small" color="warning" onClick={() => openProgress(p.row)}><UpdateIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title={p.row.activeRestriction?.hrLocked
                  ? `Set by HR${p.row.activeRestriction.reason ? ` — ${p.row.activeRestriction.reason}` : ''}. Only HR/Payroll can lift this.`
                  : `Lift restriction — return this ${pretty(p.row.opStatus)} driver to Available`}>
                  <span><IconButton size="small" color={p.row.activeRestriction?.hrLocked ? 'default' : 'success'} disabled={!!p.row.activeRestriction?.hrLocked} onClick={() => openStatus(p.row, 'AVAILABLE')}>{p.row.activeRestriction?.hrLocked ? <LockIcon fontSize="small" /> : <CheckCircleIcon fontSize="small" />}</IconButton></span>
                </Tooltip>
              </>
            : <Tooltip title="Suspend or restrict driver"><IconButton size="small" onClick={() => openStatus(p.row)}><BlockIcon fontSize="small" /></IconButton></Tooltip>)}
          <Tooltip title="Truck history: every truck this driver has driven"><IconButton size="small" aria-label={`Truck history of ${p.row.displayName || 'driver'}`} onClick={() => setHistory({ driverId: p.row.id, title: p.row.displayName })}><SwapHorizIcon fontSize="small" /></IconButton></Tooltip>
          {canPool && (p.row.inReservePool
            ? <Tooltip title="Take out of the reserve pool"><IconButton size="small" onClick={() => setReserve(p.row, false)} sx={{ color: '#0d9488' }}><PersonRemoveIcon fontSize="small" /></IconButton></Tooltip>
            : !p.row.assignedVehicleId && !RESTRICTED_STATUSES.includes(p.row.opStatus) && <Tooltip title="Put in the reserve pool (any TC can pick this driver)"><IconButton size="small" onClick={() => setReserve(p.row, true)} sx={{ color: '#0d9488' }}><GroupAddIcon fontSize="small" /></IconButton></Tooltip>)}
          {/* A reserve-pool driver: allocate to a truck (a TC: one of their own). Logins for pool drivers are made in Users & Roles. */}
          {p.row.inReservePool
            ? (myPendingFor(p.row.id)
              ? <Tooltip title="Requested: waiting for approval. Open the requests to cancel."><IconButton size="small" color="warning" aria-label={`Requested ${p.row.displayName || 'driver'}`} onClick={() => navigate('/fleet/driver-requests')}><HourglassIcon fontSize="small" /></IconButton></Tooltip>
              : POOL_ACTION[pool.action] && <Tooltip title={POOL_ACTION[pool.action].tip}><IconButton size="small" color="primary" aria-label={`${POOL_ACTION[pool.action].short} ${p.row.displayName || 'driver'}`} onClick={() => openAllocate(p.row)}><AssignmentIndIcon fontSize="small" /></IconButton></Tooltip>)
            : !p.row.employee?.user
            ? (canCreateLogins && <Tooltip title="Create a login account for this driver (adds them to Users & Roles)"><IconButton size="small" color="primary" onClick={() => createLogin(p.row)}><PersonAddIcon fontSize="small" /></IconButton></Tooltip>)
            : (can('fleet.driver.password.reset') && <Tooltip title="Reset driver password"><IconButton size="small" onClick={() => resetPassword(p.row)}><LockResetIcon fontSize="small" /></IconButton></Tooltip>)}
        </Stack>
      </Stack>,
    },
  ], [can, canManageStatus, isTc]);
  const pickableCols = columns.filter((c) => c.headerName && !['displayName', '__actions'].includes(c.field));

  const quiet = summary.restricted === 0;
  return <Box sx={pageSx}>
    <Deck label="Drivers">
    {/* ── Title ── */}
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><PeopleIcon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Drivers</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{quiet ? 'No drivers are restricted or suspended.' : (isTc ? 'Assign your drivers to your trucks, and keep a record of every restriction.' : 'Assign trucks and coordinators, and keep a record of every restriction.')}</Typography>
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        {!loading && <StatusPill label={quiet ? 'All clear' : `${summary.restricted} restricted`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        <Tooltip title="Refresh"><span><IconButton aria-label="Refresh drivers" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
        <FormControlLabel sx={{ m: 0, mr: 0.5 }} control={<Switch size="small" checked={showFormer} onChange={(e) => setShowFormer(e.target.checked)} />} label={<Typography sx={{ fontSize: 13, fontWeight: 750, whiteSpace: 'nowrap' }}>Show former drivers</Typography>} />
        {showRequests && (
          <Badge color="error" badgeContent={pendingRequests.length} invisible={!pendingRequests.length}>
            <Button variant="outlined" startIcon={<InboxIcon />} onClick={() => navigate('/fleet/driver-requests')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap' }}>Driver requests</Button>
          </Badge>
        )}
        <Button variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => setHistory({})} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap' }}>Exchange history</Button>
        {can('fleet.driver.manage') && <Tooltip title="Push all unlinked drivers to HR Payroll"><span><Button variant="outlined" startIcon={<SyncIcon sx={{ animation: syncing ? 'spin 1s linear infinite' : 'none', '@keyframes spin': { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } } }} />} onClick={syncWithHr} disabled={syncing} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>{syncing ? 'Syncing…' : 'Sync with HR'}</Button></span></Tooltip>}
        {canPool && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>Add driver</Button>}
      </Stack>
    </Stack>

    {/* ── Figures: each narrows the list ── */}
    <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(7, minmax(0, 1fr))' } }}>
      <FigureTile icon={PeopleIcon} color="#4f46e5" value={loading ? null : summary.total} label="Total drivers" hint="Every driver on the fleet" active={show === 'ALL'} onClick={() => setShow('ALL')} />
      <FigureTile icon={CheckCircleIcon} color="#16a34a" value={loading ? null : summary.available} label="Available" hint="Free to take a trip" active={show === 'AVAILABLE'} onClick={pick('AVAILABLE')} />
      <FigureTile icon={DirectionsCarIcon} color="#0891b2" value={loading ? null : summary.onTrip} label="On a trip" hint="Assigned or on the road" active={show === 'ON_TRIP'} onClick={pick('ON_TRIP')} />
      <FigureTile icon={BlockIcon} color="#dc2626" value={loading ? null : summary.restricted} label="Restricted" hint="Suspended, on medical restriction, licence expired…" active={show === 'RESTRICTED'} onClick={pick('RESTRICTED')} />
      <FigureTile icon={LocalShippingIcon} color="#f59e0b" value={loading ? null : summary.noTruck} label="Without a truck" hint="Not restricted, but no truck assigned" active={show === 'NO_TRUCK'} onClick={pick('NO_TRUCK')} />
      <FigureTile icon={KeyOffIcon} color="#7c3aed" value={loading ? null : summary.noLogin} label="No login" hint="Cannot sign in to the driver app yet" active={show === 'NO_LOGIN'} onClick={pick('NO_LOGIN')} />
      <FigureTile icon={GroupAddIcon} color="#0d9488" value={loading ? null : summary.pool} label="Reserve pool" hint={isTc ? 'Click to see reserve drivers you can pick for your trucks' : 'Reserve drivers any TC can pick for a truck'} active={show === 'POOL'} onClick={pick('POOL')} />
    </Box>

    <Glass sx={{ overflow: 'hidden' }}>
      {/* ── Toolbar: search, what to search, logins ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ px: 1.75, pt: 1.75, pb: 1.25 }}>
        <TextField
          size="small" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder={{ ALL: 'Search truck, trailer, driver or coordinator…', TRUCK: 'Truck registration…', TRAILER: 'Trailer registration…', DRIVER: 'Driver name, licence or employee no…', TC: 'Transport Coordinator name…' }[searchBy]}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
            endAdornment: search ? <InputAdornment position="end"><IconButton size="small" aria-label="Clear search" onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton></InputAdornment> : null,
            sx: { borderRadius: '12px' } }}
          sx={{ flex: '1 1 320px', minWidth: 220 }}
        />
        <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto', flexShrink: 0 }} role="group" aria-label="Search by">
          {SEARCH_BY.filter(([key]) => !isTc || key !== 'TC').map(([key, label]) => {
            const active = searchBy === key;
            return (
              <ButtonBase key={key} onClick={() => setSearchBy(key)} aria-pressed={active}
                sx={{ flexShrink: 0, px: 1.3, py: 0.7, borderRadius: '10px', fontSize: 13, fontWeight: 750, border: '1px solid', borderColor: active ? 'primary.main' : 'divider', color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper' }}>
                {label}
              </ButtonBase>
            );
          })}
        </Stack>
        {/* Show or hide columns */}
        <Button size="small" variant="outlined" startIcon={<ViewColumnIcon />} onClick={(e) => setColsAnchor(e.currentTarget)} aria-haspopup="menu"
          sx={{ flexShrink: 0, borderRadius: '10px', textTransform: 'none', fontWeight: 750, borderColor: 'divider', color: 'text.primary', height: 34 }}>
          Columns{' '}<Box component="span" sx={{ ml: 0.5, px: 0.7, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{pickableCols.filter((c) => !hiddenCols.includes(c.field)).length}/{pickableCols.length}</Box>
        </Button>
        <Menu anchorEl={colsAnchor} open={!!colsAnchor} onClose={() => setColsAnchor(null)} PaperProps={{ sx: { borderRadius: '12px', minWidth: 220 } }}>
          {pickableCols.map((c) => (
            <MenuItem key={c.field} dense onClick={() => toggleCol(c.field)}>
              <Checkbox size="small" checked={!hiddenCols.includes(c.field)} sx={{ p: 0.5, mr: 1 }} />
              <ListItemText primary={c.headerName} />
            </MenuItem>
          ))}
          {!!hiddenCols.length && <Divider />}
          {!!hiddenCols.length && <MenuItem dense onClick={() => { setHiddenCols([]); try { localStorage.removeItem('fleetops.drivers.hiddenColumns'); } catch { /* ignore */ } }}><ListItemText primary="Show all columns" primaryTypographyProps={{ color: 'primary.main', fontWeight: 700 }} /></MenuItem>}
        </Menu>
        <Box sx={{ flex: 1 }} />
        {canCreateLogins && (
          <Button variant={selection.length ? 'contained' : 'outlined'} disableElevation startIcon={<PersonAddIcon />} onClick={() => setLoginsOpen(true)}
            sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38, flexShrink: 0 }}>
            {selection.length ? `Create logins (${selection.length})` : 'Create logins'}
          </Button>
        )}
      </Stack>
      {(search || show !== 'ALL') && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.75, pb: 1 }}>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Showing {filteredRows.length} of {show === 'POOL' ? summary.pool : mine.length} {show === 'POOL' ? 'reserve drivers' : 'drivers'}</Typography>
          <Button size="small" onClick={() => { setSearch(''); setShow('ALL'); }} sx={{ textTransform: 'none', fontWeight: 750 }}>Show all</Button>
        </Stack>
      )}
      <Box sx={{ height: 650 }}><DataGrid
      rows={filteredRows} columns={columns} loading={loading}
      columnVisibilityModel={Object.fromEntries(hiddenCols.map((f) => [f, false]))} getRowId={(r) => r.id} disableRowSelectionOnClick
      checkboxSelection={canCreateLogins} keepNonExistentRowsSelected
      isRowSelectable={(p) => !p.row.employee?.user}
      rowSelectionModel={selection} onRowSelectionModelChange={(m) => setSelection(m)}
      // A click on the row opens the driver's profile (not the tick box or the action buttons).
      onCellClick={(p, e) => { if (['__check__', '__actions'].includes(p.field) || e.target.closest?.('button, a, input')) return; navigate(`/fleet/drivers/${p.row.id}`); }}
      rowHeight={60} pageSizeOptions={[25, 50]}
      getRowClassName={(p) => (p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus) ? 'driver-restricted' : '')}
      initialState={{ pagination: { paginationModel: { pageSize: 25 } }, pinnedColumns: { right: ['__actions'] } }}
      sx={{
        border: 0, borderTop: '1px solid', borderColor: 'divider', borderRadius: 0,
        '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader, & .MuiDataGrid-filler': { bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
        '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12.5, fontWeight: 800, color: 'text.secondary', textTransform: 'none', letterSpacing: 0 },
        // The grid sets each cell's line height to the row height; reset it so pills and avatars keep their size.
        '& .MuiDataGrid-cell': { fontSize: 13.5, display: 'flex', alignItems: 'center', lineHeight: 'normal' },
        '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
        '& .MuiDataGrid-row': { cursor: 'pointer' },
        // A restricted driver reads as unavailable at a glance: greyed and muted,
        // but still legible and still clickable so HR/TM can act on them.
        '& .driver-restricted': { opacity: 0.55, bgcolor: 'action.hover' },
        '& .driver-restricted:hover': { opacity: 0.85 },
        '& .driver-restricted .MuiDataGrid-cell': { color: 'text.secondary' },
      }}
    /></Box></Glass>
    </Deck>

    <AllocateDriverDialog open={!!allocating} driver={allocating} vehicles={vehicles} isTc={isTc} action={pool.action === 'NONE' ? 'ALLOCATE' : pool.action}
      onClose={() => setAllocating(null)} onDone={(msg) => { toast.success(msg); load(); reloadRequests(); }} />
    <PoolRequestsDialog open={requestsOpen} onClose={() => setRequestsOpen(false)} rows={poolRequests} canApprove={pool.canApprove} myUserId={user?.id}
      onChanged={(what) => { toast.success({ approve: 'Approved: the driver is on the truck', reject: 'Request rejected', cancel: 'Request cancelled' }[what] || 'Saved'); reloadRequests(); load(); }} />

    <DriverExchangeHistory open={!!history} onClose={() => setHistory(null)} driverId={history?.driverId || null} title={history?.title || ''} />

    <DriverLoginsDialog open={loginsOpen} onClose={() => setLoginsOpen(false)} drivers={rows} preselected={selection}
      onDone={() => { setSelection([]); load(); }} />

    <AddDriverDialog open={dialog === 'create'} onClose={() => setDialog(null)} form={form} setForm={setForm}
      employees={employees} vehicles={fleet} trailers={trailers} coordinators={coordinators} isTc={isTc}
      me={[user?.firstName, user?.lastName].filter(Boolean).join(' ')} myCoordinatorId={myCoordinatorId}
      canChangeTc={can('fleet.coordinator.assign') || can('fleet.driver.pool.manage')} canCreateTruck={can('fleet.vehicle.create')}
      onTruckCreated={(v) => setFleet((list) => [...list, v].sort((a, b) => String(a.registrationNumber).localeCompare(String(b.registrationNumber))))}
      dup={dup} passportProblem={passportProblem} saving={saving} onSave={createDriver} />

    <Dialog open={dialog === 'manage'} onClose={() => { setDialog(null); setAssignmentCheck(null); }} maxWidth="sm" fullWidth>
      <DialogTitle>Manage {selected?.displayName}</DialogTitle><DialogContent dividers>
        {selected?.activeRestriction && <Alert severity="warning" sx={{ mb: 2 }}><strong>{pretty(selected.opStatus)}:</strong> {selected.activeRestriction.reason || 'No reason recorded'}{selected.activeRestriction.progressNote ? ` — ${selected.activeRestriction.progressNote}` : ''} · You may still reassign the truck below.</Alert>}
        {assignmentCheck && <Alert severity={assignmentCheck.eligible ? 'success' : 'warning'} sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={800}>Driver Eligibility · {assignmentCheck.blockingPassed || assignmentCheck.score}</Typography>
          {(assignmentCheck.checks || []).map(c => <Typography key={c.label} variant="caption" display="block">{c.passed ? '✓' : (c.blocking ? '✕' : '⚠')} {c.label} — {c.reason}</Typography>)}
        </Alert>}
        <Grid container spacing={2}>
          {!isTc && (<Grid item xs={12}><TextField select fullWidth label="Transport coordinator" value={coordinators.some((c) => c.id === form.coordinatorId) ? form.coordinatorId : ''} onChange={(e) => setForm((f) => ({ ...f, coordinatorId: e.target.value }))}><MenuItem value="">Unassigned</MenuItem>{coordinators.map((c) => <MenuItem key={c.id} value={c.id}>{c.firstName} {c.lastName} · {pretty(c.user?.role)}</MenuItem>)}</TextField></Grid>)}
          <Grid item xs={12}><SearchableTruckSelect vehicles={vehicles} value={vehicles.some((v) => v.id === form.vehicleId) ? form.vehicleId : ''} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id, assignmentReason: '' }))} allowAll allLabel="Assign later" label="Assigned truck" getSecondaryText={(v) => v.assignedDriver ? `Driver: ${v.assignedDriver.name || 'Assigned'}` : pretty(v.status)} /></Grid>
          {(form.vehicleId !== (selected?.assignedVehicleId || '')) && <Grid item xs={12}><TextField fullWidth label="Why are you changing this driver? *" multiline minRows={2} value={form.assignmentReason || ''} onChange={(e) => setForm((f) => ({ ...f, assignmentReason: e.target.value }))} helperText="Required. Shown in the driver exchange history and HR payroll history." /></Grid>}
          {(() => { const target = vehicles.find((v) => v.id === form.vehicleId); return target?.assignedDriver && target.assignedDriver.id !== selected?.id && form.vehicleId !== (selected?.assignedVehicleId || '') ? <Grid item xs={12}><Alert severity="warning">{target.assignedDriver.name || 'The current driver'} is on {target.registrationNumber} now and will come off it. The history will show where they go.</Alert></Grid> : null; })()}
          <Grid item xs={12}><Alert severity="info" icon={<LocalShippingIcon />}>The driver and new TC receive assignment notifications. The truck registration becomes the driver login username.</Alert></Grid>
        </Grid>
      </DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={saveAssignments}>Save assignment</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'details'} onClose={() => setDialog(null)} maxWidth="md" fullWidth>
      <DialogTitle>{selected?.displayName} · Driver information</DialogTitle><DialogContent dividers>
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Operational status</Typography><Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}><Chip color={driverStatusColor(selected?.opStatus)} label={pretty(selected?.opStatus)} />{selected?.licenceClass && <Chip variant="outlined" label={`Licence ${selected.licenceClass}`} />}</Stack></Card></Grid>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Current truck</Typography><Typography variant="h6" fontWeight={800}>{selected?.assignedVehicle?.registrationNumber || 'Not assigned'}</Typography></Card></Grid>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Transport Coordinator</Typography><Typography variant="h6" fontWeight={800}>{selected?.coordinator ? `${selected.coordinator.firstName} ${selected.coordinator.lastName}` : 'Not assigned'}</Typography></Card></Grid>
          {selected?.activeRestriction && <Grid item xs={12}><Alert severity="error"><strong>{pretty(selected.activeRestriction.newStatus)}:</strong> {selected.activeRestriction.reason}{selected.activeRestriction.progressNote ? ` — ${selected.activeRestriction.progressNote}` : ''}</Alert></Grid>}
          <Grid item xs={12} md={6}><Typography variant="subtitle1" fontWeight={800}>Status and suspension history</Typography><Stack spacing={1.1} sx={{ mt: 1 }}>{(selected?.statusHistory || []).map((h) => <Box key={h.id} sx={{ p: 1.2, borderRadius: 2, bgcolor: 'action.hover' }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={700}>{pretty(h.actionType)} · {pretty(h.newStatus)}</Typography><Typography variant="caption" color="text.secondary">{new Date(h.createdAt).toLocaleString()}</Typography></Stack><Typography variant="body2">{h.progressNote || h.reason}</Typography>{h.resolvedAt && <Typography variant="caption" color="success.main">Resolved {new Date(h.resolvedAt).toLocaleDateString()}</Typography>}</Box>)}{!selected?.statusHistory?.length && <Typography color="text.secondary">No status history.</Typography>}</Stack></Grid>
          <Grid item xs={12} md={6}><Stack direction="row" spacing={1} alignItems="center"><InventoryIcon color="primary" /><Typography variant="subtitle1" fontWeight={800}>Workshop items assigned</Typography></Stack><Stack spacing={1.1} sx={{ mt: 1 }}>{(selected?.workshopAssignments || []).map((r) => <Box key={r.id} sx={{ p: 1.2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={700}>{r.item?.name}</Typography><Chip size="small" label={pretty(r.status)} /></Stack><Typography variant="body2" color="text.secondary">{r.quantityIssued} {r.item?.unit || 'pcs'} issued{r.returnRequired ? ' · Return required' : ''}</Typography>{r.workshopNote && <Typography variant="caption">{r.workshopNote}</Typography>}</Box>)}{!selected?.workshopAssignments?.length && <Typography color="text.secondary">No Workshop item assigned.</Typography>}</Stack></Grid>
        </Grid>
      </DialogContent><DialogActions><Button startIcon={<OpenInNewIcon />} onClick={() => { const sid = selected?.id; setDialog(null); if (sid) navigate(`/fleet/drivers/${sid}`); }}>Open full profile</Button><Button startIcon={<SwapHorizIcon />} onClick={() => setHistory({ driverId: selected?.id, title: selected?.displayName })}>Truck history</Button><Box sx={{ flex: 1 }} />{canManageStatus && selected?.activeRestriction && (selected.activeRestriction.hrLocked
        ? <Chip icon={<LockIcon />} variant="outlined" label="Set by HR — only HR can lift it" />
        : <Button startIcon={<CheckCircleIcon />} onClick={() => openStatus(selected, 'AVAILABLE')}>Reinstate</Button>)}<Button variant="contained" onClick={() => setDialog(null)}>Close</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'status'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
      <DialogTitle>Change driver operational status</DialogTitle><DialogContent dividers><Stack spacing={2}>
        <Alert severity={statusForm.status === 'AVAILABLE' ? 'success' : 'warning'}>{statusForm.status === 'AVAILABLE' ? 'Reinstating resolves open restrictions and allows assignment again.' : 'The reason will be visible to HR, TM, OM and authorised Fleet users before assignment.'}</Alert>
        <TextField select fullWidth label="New status" value={statusForm.status} onChange={(e) => setStatusForm((f) => ({ ...f, status: e.target.value }))}>{['SUSPENDED', 'MEDICAL_RESTRICTION', 'ON_LEAVE', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED', 'AVAILABLE'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
        <TextField multiline minRows={3} fullWidth label={statusForm.status === 'AVAILABLE' ? 'Reinstatement reason / resolution' : 'Reason'} value={statusForm.reason} onChange={(e) => setStatusForm((f) => ({ ...f, reason: e.target.value }))} />
        <TextField fullWidth label="Initial progress note (optional)" value={statusForm.progressNote} onChange={(e) => setStatusForm((f) => ({ ...f, progressNote: e.target.value }))} />
        <Grid container spacing={2}><Grid item xs={6}><TextField fullWidth type="date" label="Effective from" InputLabelProps={{ shrink: true }} value={statusForm.effectiveFrom} onChange={(e) => setStatusForm((f) => ({ ...f, effectiveFrom: e.target.value }))} /></Grid><Grid item xs={6}><TextField fullWidth type="date" label="Expected end (optional)" InputLabelProps={{ shrink: true }} value={statusForm.effectiveTo} onChange={(e) => setStatusForm((f) => ({ ...f, effectiveTo: e.target.value }))} /></Grid></Grid>
      </Stack></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" color={statusForm.status === 'AVAILABLE' ? 'success' : 'warning'} disabled={saving} onClick={saveStatus}>{saving ? 'Saving…' : 'Save status'}</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'progress'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
      <DialogTitle>Update restriction progress</DialogTitle><DialogContent dividers><Alert severity="info" sx={{ mb: 2 }}>Current reason: {selected?.activeRestriction?.reason}</Alert><TextField autoFocus multiline minRows={4} fullWidth label="Progress / action taken so far" value={statusForm.progressNote} onChange={(e) => setStatusForm((f) => ({ ...f, progressNote: e.target.value }))} /></DialogContent><DialogActions>{canManageStatus && !selected?.activeRestriction?.hrLocked && <Button color="success" startIcon={<CheckCircleIcon />} onClick={() => openStatus(selected, 'AVAILABLE')}>Lift restriction</Button>}<Box sx={{ flex: 1 }} /><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={saveProgress}>Save progress</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'credentials'} onClose={() => setDialog(null)} maxWidth="xs" fullWidth>
      <DialogTitle>Temporary driver login</DialogTitle><DialogContent dividers><Alert severity="warning" sx={{ mb: 2 }}>Show this once to the driver. They must change the password after signing in.</Alert><Typography variant="caption" color="text.secondary">Username</Typography><Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.username}</Typography><IconButton onClick={() => copy(credentials?.username)}><ContentCopyIcon /></IconButton></Stack><Divider sx={{ my: 1.5 }} /><Typography variant="caption" color="text.secondary">Temporary password</Typography><Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.temporaryPassword}</Typography><IconButton onClick={() => copy(credentials?.temporaryPassword)}><ContentCopyIcon /></IconButton></Stack></DialogContent><DialogActions><Button variant="contained" onClick={() => setDialog(null)}>Done</Button></DialogActions>
    </Dialog>
  </Box>;
}
