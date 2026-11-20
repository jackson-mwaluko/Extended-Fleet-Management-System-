/*
 * Add Driver → "Truck & Transport Coordinator".
 *
 * - "This driver has a truck": pick the truck (whole fleet, searchable) and its
 *   trailer. Picking a truck fills in the trailer hooked to it and its TC.
 * - The TC: a truck that has one shows its TC as a card with "Change"; a truck
 *   with none (a new truck) or no truck at all shows a TC picker.
 * - Reasons: a truck that already has a driver needs a reason for the driver
 *   coming off; replacing a truck's TC needs a reason. An empty, new truck needs
 *   none. Both reasons are kept in the truck's history and the audit log.
 * - Warnings when the truck is in the workshop, broken down, in an accident or on
 *   a trip, and when the trailer is on another truck.
 */
import { useState } from 'react';
import { Alert, Autocomplete, Avatar, Box, Button, FormControlLabel, Grid, Stack, Switch, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/AddRounded';
import { api } from '../../api/client.js';
import { alpha } from '@mui/material/styles';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import { SearchableTruckSelect } from './SearchableTruckSelect.jsx';

const pretty = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const tcName = (c) => (c ? c.name || [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' ') : '');
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const TRUCK_PROBLEMS = {
  UNDER_MAINTENANCE: ['error', 'is under maintenance in the workshop'],
  BREAKDOWN: ['error', 'is broken down'],
  ACCIDENT: ['error', 'is recorded as in an accident'],
  SUSPENDED: ['error', 'is suspended'],
  OUT_OF_SERVICE: ['error', 'is out of service'],
  RETIRED: ['error', 'is retired'],
  INSPECTION_PENDING: ['warning', 'is waiting for an inspection'],
  LOADING: ['warning', 'is on a trip (loading) right now'],
  LOADED: ['warning', 'is on a trip (loaded) right now'],
  IN_TRANSIT: ['warning', 'is on a trip right now'],
  OFFLOADING: ['warning', 'is on a trip (offloading) right now'],
};
const TRAILER_PROBLEMS = { UNDER_MAINTENANCE: 'is under maintenance', OUT_OF_SERVICE: 'is out of service', RETIRED: 'is retired' };

/** Warnings for the chosen truck and trailer, worst first. Exported for the tests. */
export function truckWarnings(truck, trailer, vehicles = []) {
  const out = [];
  if (truck) {
    const p = TRUCK_PROBLEMS[truck.status];
    if (p) out.push({ severity: p[0], text: `${truck.registrationNumber} ${p[1]}. You can still save, but it may not be able to work yet.` });
  }
  if (trailer) {
    const p = TRAILER_PROBLEMS[trailer.status];
    if (p) out.push({ severity: 'error', text: `Trailer ${trailer.registrationNumber} ${p}.` });
    if (trailer.assignedVehicleId && trailer.assignedVehicleId !== truck?.id) {
      const on = vehicles.find((v) => v.id === trailer.assignedVehicleId)?.registrationNumber || 'another truck';
      out.push({ severity: 'warning', text: `Trailer ${trailer.registrationNumber} is hooked to ${on} and will be unhooked from it.` });
    }
  }
  return out.sort((a, b) => (a.severity === 'error' ? -1 : 0) - (b.severity === 'error' ? -1 : 0));
}

/** What a truck pick fills in: its trailer and its TC. */
export function fillFromTruck(truck) {
  return {
    vehicleId: truck?.id || '',
    trailerId: truck?.hookedTrailer?.id || '',
    // The truck keeps its current TC unless changed below.
    coordinatorId: truck?.assignedCoordinatorId || '',
    assignmentReason: '', tcReason: '', tcEditing: false,
  };
}

/**
 * What still has to be filled in before saving, given the truck picked.
 * driverReason: the truck has a driver who comes off. tcReason: the truck's TC is replaced.
 */
export function assignmentNeeds(form, vehicles) {
  const truck = form.hasTruck ? vehicles.find((v) => v.id === form.vehicleId) || null : null;
  const driverReason = !!truck?.assignedDriver;
  const tcReason = !!truck?.assignedCoordinatorId && (form.coordinatorId || '') !== truck.assignedCoordinatorId;
  const short = (v) => String(v || '').trim().length < 5;
  const missing = (form.hasTruck && !truck) || (driverReason && short(form.assignmentReason)) || (tcReason && short(form.tcReason));
  return { truck, driverReason, tcReason, missing };
}

function CoordinatorPicker({ coordinators, value, onChange, label = 'Transport coordinator', helperText, myCoordinatorId = '' }) {
  const selected = coordinators.find((c) => c.id === value) || null;
  return (
    <Autocomplete
      size="small" options={coordinators} value={selected} autoHighlight openOnFocus
      onChange={(_e, c) => onChange(c?.id || '')}
      getOptionLabel={(c) => `${tcName(c)}${c.id === myCoordinatorId ? ' (you)' : ''}`} isOptionEqualToValue={(o, v) => o.id === v.id}
      filterOptions={(opts, { inputValue }) => { const q = inputValue.toLowerCase(); return opts.filter((c) => [tcName(c), c.employeeNo, c.personalPhone].filter(Boolean).join(' ').toLowerCase().includes(q)); }}
      renderOption={(props, c) => (
        <li {...props} key={c.id}>
          <Stack direction="row" spacing={1.25} alignItems="center">
            <Avatar sx={{ width: 28, height: 28, fontSize: 12, fontWeight: 800 }}>{initials(tcName(c))}</Avatar>
            <Box><Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{tcName(c)}{c.id === myCoordinatorId ? ' (you)' : ''}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{[c.employeeNo, c.personalPhone].filter(Boolean).join(' · ') || 'Transport coordinator'}</Typography></Box>
          </Stack>
        </li>
      )}
      renderInput={(params) => <TextField {...params} label={label} placeholder="Search name, staff no. or phone…" helperText={helperText} />}
    />
  );
}

/** Register a truck that is not in the fleet yet, right here. */
function NewTruckBox({ onCancel, onCreated }) {
  const [t, setT] = useState({ registrationNumber: '', make: '', model: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/fleet/vehicles', { registrationNumber: t.registrationNumber, make: t.make || null, model: t.model || null }, { _silent: true });
      onCreated({ ...data.data, hookedTrailer: null, assignedDriver: null, coordinator: null });
    } catch (e) { setError(e.response?.data?.message || 'Could not add the truck'); }
    finally { setBusy(false); }
  };
  return (
    <Box sx={{ p: 1.75, borderRadius: '14px', border: '1px dashed', borderColor: (th) => alpha(th.palette.primary.main, 0.5), bgcolor: (th) => alpha(th.palette.primary.main, 0.04) }}>
      <Typography sx={{ fontSize: 13.5, fontWeight: 850, mb: 1.25 }}>New truck</Typography>
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={4}><TextField fullWidth size="small" autoFocus required label="Registration" value={t.registrationNumber} onChange={(e) => setT({ ...t, registrationNumber: e.target.value.toUpperCase() })} error={!!error} helperText={error || ' '} /></Grid>
        <Grid item xs={6} sm={4}><TextField fullWidth size="small" label="Make" value={t.make} onChange={(e) => setT({ ...t, make: e.target.value })} helperText=" " /></Grid>
        <Grid item xs={6} sm={4}><TextField fullWidth size="small" label="Model" value={t.model} onChange={(e) => setT({ ...t, model: e.target.value })} helperText=" " /></Grid>
      </Grid>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button size="small" onClick={onCancel} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
        <Button size="small" variant="contained" disableElevation disabled={busy || t.registrationNumber.trim().length < 3} onClick={save} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{busy ? 'Adding…' : 'Add truck'}</Button>
      </Stack>
    </Box>
  );
}

function TcCard({ name, caption, action, label = 'Transport coordinator', icon }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.25), bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
      <Avatar sx={{ width: 42, height: 42, fontWeight: 850, bgcolor: 'primary.main', color: 'primary.contrastText' }}>{icon || initials(name)}</Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Typography>
        <Typography sx={{ fontSize: 15, fontWeight: 850 }} noWrap>{name}</Typography>
        {caption && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{caption}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

export default function NewDriverTruck({ form, setForm, vehicles, trailers, coordinators, isTc, me = '', myCoordinatorId = '', canChangeTc = !isTc, canCreateTruck = false, onTruckCreated }) {
  const { truck, driverReason, tcReason } = assignmentNeeds(form, vehicles);
  // Trailers hooked to trucks the trailer list leaves out (another TC's) still show.
  const extra = vehicles.filter((v) => v.hookedTrailer && !trailers.some((t) => t.id === v.hookedTrailer.id)).map((v) => ({ ...v.hookedTrailer, assignedVehicleId: v.id }));
  const trailerOptions = extra.length ? [...trailers, ...extra] : trailers;
  const trailer = trailerOptions.find((t) => t.id === form.trailerId) || null;
  const warnings = truckWarnings(truck, trailer, vehicles);
  const truckOf = (t) => vehicles.find((v) => v.id === t.assignedVehicleId)?.registrationNumber;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const truckTc = truck?.assignedCoordinatorId ? coordinators.find((c) => c.id === truck.assignedCoordinatorId) || truck.coordinator || null : null;
  const chosenTc = coordinators.find((c) => c.id === form.coordinatorId) || null;

  // The TC part.
  let tcPart = null;
  if (!form.hasTruck) {
    // No truck: the driver goes to the reserve pool, for any TC to pick.
    tcPart = <TcCard name="Reserve pool" label="No truck yet" icon={<GroupsIcon />}
      caption="The driver goes to the reserve pool with no TC. Any Transport Coordinator can pick them for a truck." />;
  } else if (!truck) {
    tcPart = null;
  } else if (!canChangeTc) {
    // Without the right to assign TCs: the truck's TC as it is; a truck with no TC becomes the TC's own.
    tcPart = <TcCard name={truckTc ? tcName(truckTc) : 'No TC yet'} caption={truckTc ? `TC of ${truck.registrationNumber}. The truck stays with them and the driver works under them.` : `${truck.registrationNumber} has no TC. A manager who assigns TCs can give it one.`} />;
  } else if (truck && truckTc && !form.tcEditing && !tcReason) {
    tcPart = <TcCard name={`${tcName(truckTc)}${truck.assignedCoordinatorId === myCoordinatorId ? ' (you)' : ''}`} caption={`TC of ${truck.registrationNumber}. The truck stays with them unless you change it.`}
      action={<Button size="small" variant="contained" disableElevation onClick={() => set({ tcEditing: true })} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Change TC</Button>} />;
  } else if (truck && truckTc) {
    tcPart = (
      <Stack spacing={1.25} sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.45), bgcolor: (t) => alpha(t.palette.warning.main, 0.05) }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography sx={{ fontSize: 13, fontWeight: 800 }}>Change the TC of {truck.registrationNumber} (now {tcName(truckTc)})</Typography>
          <Button size="small" onClick={() => set({ tcEditing: false, coordinatorId: truck.assignedCoordinatorId, tcReason: '' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Keep {tcName(truckTc).split(' ')[0]}</Button>
        </Stack>
        <CoordinatorPicker myCoordinatorId={myCoordinatorId} coordinators={coordinators.filter((c) => c.id !== truck.assignedCoordinatorId)} value={form.coordinatorId === truck.assignedCoordinatorId ? '' : form.coordinatorId} onChange={(id) => set({ coordinatorId: id || truck.assignedCoordinatorId })} label="New transport coordinator" helperText="The truck, this driver and the truck's open trips move to the new TC" />
        {tcReason && <TextField fullWidth size="small" required label={`Why is ${truck.registrationNumber} moving from ${tcName(truckTc)} to ${tcName(chosenTc)}?`} value={form.tcReason || ''} onChange={(e) => set({ tcReason: e.target.value })} helperText="At least 5 characters. Kept in the audit log; both TCs are told." />}
      </Stack>
    );
  } else {
    tcPart = (
      <>
        <CoordinatorPicker myCoordinatorId={myCoordinatorId} coordinators={coordinators} value={form.coordinatorId} onChange={(id) => set({ coordinatorId: id })}
          helperText={`${truck.registrationNumber} has no TC yet. Pick one (you can pick yourself): they get the truck and this driver.`} />
        {!coordinators.length && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>No Transport Coordinators are set up yet.</Typography>}
      </>
    );
  }

  return (
    <>
      <Grid item xs={12}>
        <FormControlLabel
          control={<Switch checked={!!form.hasTruck} onChange={(e) => set({ hasTruck: e.target.checked, ...(e.target.checked ? {} : { vehicleId: '', trailerId: '', coordinatorId: '', assignmentReason: '', tcReason: '', tcEditing: false, newTruck: false }) })} />}
          label={<Box><Typography sx={{ fontSize: 14, fontWeight: 750 }}>This driver has a truck</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{form.hasTruck ? 'Pick the truck: its trailer and TC fill in.' : 'Off: the driver goes to the reserve pool.'}</Typography></Box>}
        />
      </Grid>
      {form.hasTruck && (
        <>
          {form.newTruck ? (
            <Grid item xs={12}><NewTruckBox onCancel={() => set({ newTruck: false })} onCreated={(v) => { onTruckCreated?.(v); set({ newTruck: false, ...fillFromTruck(v) }); }} /></Grid>
          ) : canCreateTruck && (
            <Grid item xs={12} sx={{ mt: -0.5 }}><Button size="small" startIcon={<AddIcon />} onClick={() => set({ newTruck: true })} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Truck not in the list? Add a new truck</Button></Grid>
          )}
          <Grid item xs={12} sm={6}>
            <SearchableTruckSelect vehicles={vehicles} value={form.vehicleId} label="Truck" placeholder="Search registration, driver, trailer…"
              onChange={(id) => set(fillFromTruck(vehicles.find((v) => v.id === id)))}
              getSecondaryText={(v) => [v.assignedDriver ? `Driver: ${v.assignedDriver.name}` : 'No driver', v.hookedTrailer ? `Trailer: ${v.hookedTrailer.registrationNumber}` : null, v.coordinator ? `TC: ${tcName(v.coordinator)}` : null, pretty(v.status)].filter(Boolean).join(' · ')} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              size="small" options={trailerOptions} value={trailer} autoHighlight openOnFocus disabled={!form.vehicleId}
              onChange={(_e, t) => set({ trailerId: t?.id || '' })}
              getOptionLabel={(t) => t?.registrationNumber || ''} isOptionEqualToValue={(o, v) => o.id === v.id}
              filterOptions={(opts, { inputValue }) => { const q = inputValue.toLowerCase().replace(/\s+/g, ''); return opts.filter((t) => [t.registrationNumber, t.trailerType, t.make, truckOf(t)].filter(Boolean).join(' ').toLowerCase().replace(/\s+/g, '').includes(q)).slice(0, 200); }}
              renderOption={(props, t) => (
                <li {...props} key={t.id}>
                  <Stack><Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{t.registrationNumber}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{[t.trailerType, truckOf(t) ? `On ${truckOf(t)}` : 'Free', pretty(t.status)].filter(Boolean).join(' · ')}</Typography></Stack>
                </li>
              )}
              renderInput={(params) => <TextField {...params} label="Trailer" placeholder="Search trailer…" helperText={form.vehicleId ? (trailer ? ' ' : 'No trailer') : 'Pick the truck first'} />}
            />
          </Grid>
          {warnings.map((w) => <Grid item xs={12} key={w.text}><Alert severity={w.severity} sx={{ py: 0.25, borderRadius: '12px' }}>{w.text}</Alert></Grid>)}
          {driverReason && (
            <Grid item xs={12}>
              <Alert severity="warning" sx={{ borderRadius: '12px', mb: 1.25, py: 0.25 }}>{truck.assignedDriver.name || 'Another driver'} drives {truck.registrationNumber} now and will come off it.</Alert>
              <TextField fullWidth size="small" required label={`Why is ${truck.assignedDriver.name || 'the current driver'} coming off ${truck.registrationNumber}?`} value={form.assignmentReason || ''} onChange={(e) => set({ assignmentReason: e.target.value })} helperText="At least 5 characters. Shown in the truck's driver history." />
            </Grid>
          )}
        </>
      )}
      {tcPart && <Grid item xs={12}>{tcPart}</Grid>}
      {truck && <Grid item xs={12}><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{isTc ? 'The driver is told once they have a login.' : 'The TC is notified, and the driver too once they have a login.'}</Typography></Grid>}
    </>
  );
}
