import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import { useNavigate } from 'react-router-dom';
import { SearchableTruckSelect } from '../../../components/fleet/SearchableTruckSelect.jsx';
import { SearchableTrailerSelect } from '../../../components/fleet/SearchableTrailerSelect.jsx';
import { SearchableDriverSelect } from '../../../components/fleet/SearchableDriverSelect.jsx';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import {
  btnSx, cargoFormAutocompleteSx, cargoTextFieldProps, CONTAINER_SIZES, DIRECTIONS, DIRECTION_LABELS,
  requireCompanyId, softCard, money, normalizeMasterText, fmtDateInput,
} from './_shared.js';

export const CONTAINER_LABELS = { C20: '20 ft container', C40: '40 ft container', LOOSE: 'Loose (no container)' };
import { useCargoMasters } from './useCargoMasters.js';
import CargoMasterSelect from './CargoMasterSelect.jsx';
import RouteMatch from '../../../components/fleet/RouteMatch.jsx';
import RouteOptions from '../../../components/fleet/RouteOptions.jsx';
import { REASON_SHORT, operationView, useFleetStatus } from '../../../components/dashboard/FleetStatusBoard.jsx';

const empty = {
  clientId: '', cargoTypeId: '', routeId: '', loadingLocationId: '', destinationLocationId: '',
  vehicleId: '', trailerId: '', driverId: '', containerSize: 'LOOSE', containerNumber: '',
  direction: 'NB', shipmentNumber: '', projectNumber: '', subContractor: '', comment: '', allocationDate: '',
  rate: '', rateCurrency: '', rateOverrideReason: '',
};

/** The rates for this client, cargo type and route on the allocation date, whatever the container size. */
export function laneRates(rates, form) {
  if (!form.clientId || !form.cargoTypeId || !form.loadingLocationId || !form.destinationLocationId) return [];
  const on = form.allocationDate ? new Date(form.allocationDate) : new Date();
  return rates.filter((r) => r.clientId === form.clientId
    && r.cargoTypeId === form.cargoTypeId
    && r.loadingLocationId === form.loadingLocationId
    && r.destinationLocationId === form.destinationLocationId
    && r.isActive !== false
    && new Date(r.effectiveFrom) <= on
    && (!r.effectiveTo || new Date(r.effectiveTo) >= on));
}

/** The size the cargo must be: told by the cargo type's name (LOOSE), or by the only size priced on this lane. */
export function sizeFor(cargoTypeName, pricedSizes, current) {
  const name = String(cargoTypeName || '').trim().toUpperCase();
  if (name === 'LOOSE') return 'LOOSE';
  if (pricedSizes.length === 1) return pricedSizes[0];
  if (name.includes('CONTAINER') && current === 'LOOSE') {
    const boxed = pricedSizes.filter((z) => z !== 'LOOSE');
    if (boxed.length === 1) return boxed[0];
  }
  return current;
}

function resolveRatePreview(rates, form) {
  if (!form.clientId || !form.cargoTypeId || !form.loadingLocationId || !form.destinationLocationId || !form.containerSize) {
    return null;
  }
  const now = form.allocationDate ? new Date(form.allocationDate) : new Date();
  const matches = rates.filter((r) =>
    r.clientId === form.clientId
    && r.cargoTypeId === form.cargoTypeId
    && r.loadingLocationId === form.loadingLocationId
    && r.destinationLocationId === form.destinationLocationId
    && r.containerSize === form.containerSize
    && r.isActive !== false
    && new Date(r.effectiveFrom) <= now
    && (!r.effectiveTo || new Date(r.effectiveTo) >= now),
  ).sort((a, b) => (b.priority || 0) - (a.priority || 0));
  return matches[0] || null;
}

/**
 * The new-shipment form. Embedded in the "New shipment" side panel, it hands the
 * created shipment to onCreated instead of navigating away.
 */
/**
 * Why a truck cannot take a shipment, or null when it can: already on a trip,
 * no trailer hooked, no driver, or what the readiness check found (truck down,
 * workshop, SHEQ hold, compliance documents set to block trips…).
 * `ready` is the truck's entry from /fleet/status for the trip type. Exported for the tests.
 */
export function truckNotReady(truck, ready) {
  if (!truck) return null;
  const why = [];
  if (truck.blockingShipment) why.push(`On ${truck.blockingShipment.shipmentNumber}`);
  else if (ready?.state === 'ON_TRIP') why.push('On a trip');
  if (!truck.assignedTrailerId) why.push(REASON_SHORT.noTrailer);
  if (!truck.assignedDriverId) why.push(REASON_SHORT.noDriver);
  if (ready?.state === 'NOT_READY') for (const k of ready.reasons || []) why.push(REASON_SHORT[k] || k);
  const list = [...new Set(why)];
  return list.length ? list : null;
}

export default function CargoAllocate({ embedded = false, onCreated, onCancel }) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const navigate = useNavigate();
  const companyId = requireCompanyId();
  const { clients, cargoTypes, locations, rates, loading: mastersLoading, reload } = useCargoMasters();
  // The allocation date starts at now; change it only to back-date.
  const [form, setForm] = useState(() => ({ ...empty, allocationDate: fmtDateInput(new Date()) }));
  // More trucks on the same client, route and cargo: one shipment each.
  const [extras, setExtras] = useState([]);
  const [options, setOptions] = useState({ trucks: [], trailers: [], drivers: [] });
  const [lookupLoading, setLookupLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [driverTouched, setDriverTouched] = useState(false);
  const [trailerTouched, setTrailerTouched] = useState(false);
  const [driverOverrideReason, setDriverOverrideReason] = useState('');
  const syncingFromTruck = useRef(false);

  // Routes to pick from: picking one fills the two places and ties the shipment to it.
  const [routes, setRoutes] = useState([]);
  useEffect(() => {
    api.get('/fleet/routes', { _silent: true }).then(({ data }) => setRoutes((data.data || []).filter((r) => r.isActive !== false))).catch(() => setRoutes([]));
  }, []);

  useEffect(() => {
    (async () => {
      setLookupLoading(true);
      try {
        const { data } = await api.get('/fleet/cargo/shipments/assignment-options');
        setOptions(data.data || { trucks: [], trailers: [], drivers: [] });
      } catch {
        setOptions({ trucks: [], trailers: [], drivers: [] });
      } finally {
        setLookupLoading(false);
      }
    })();
  }, []);

  const loadingPoints = useMemo(() => locations.filter((l) => l.isActive !== false && ['LOADING_POINT', 'BOTH'].includes(l.type || 'BOTH')), [locations]);
  const destPoints = useMemo(() => locations.filter((l) => l.isActive !== false && ['OFFLOADING_POINT', 'BOTH'].includes(l.type || 'BOTH')), [locations]);
  const selectedTruck = options.trucks.find((t) => t.id === form.vehicleId);
  const selectedTrailer = options.trailers.find((t) => t.id === form.trailerId);
  const selectedDriver = options.drivers.find((d) => d.id === form.driverId);
  const matchedRate = useMemo(() => resolveRatePreview(rates, form), [rates, form]);
  const lane = useMemo(() => laneRates(rates, form), [rates, form.clientId, form.cargoTypeId, form.loadingLocationId, form.destinationLocationId, form.allocationDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const pricedSizes = useMemo(() => [...new Set(lane.map((r) => r.containerSize))], [lane]);
  const cargoTypeName = cargoTypes.find((t) => t.id === form.cargoTypeId)?.name;
  // Fill "Cargo is" from what the cargo type and the rates already say, so it is not asked twice.
  useEffect(() => {
    const next = sizeFor(cargoTypeName, pricedSizes, form.containerSize);
    if (next !== form.containerSize) setForm((f) => ({ ...f, containerSize: next, containerNumber: next === 'LOOSE' ? '' : f.containerNumber }));
  }, [cargoTypeName, pricedSizes.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const laneReady = form.clientId && form.cargoTypeId && form.loadingLocationId && form.destinationLocationId;

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  /** A place on the route: its linked place, else the place with the same name. */
  const placeFor = (locationId, name, list) => (locationId && list.some((l) => l.id === locationId) ? locationId
    : (list.find((l) => name && String(l.name).trim().toLowerCase() === String(name).split(',')[0].trim().toLowerCase())?.id || ''));
  const pickRoute = (id) => {
    const route = routes.find((r) => r.id === id);
    setForm((f) => (route
      ? { ...f, routeId: id, loadingLocationId: placeFor(route.originLocationId, route.origin, loadingPoints) || f.loadingLocationId, destinationLocationId: placeFor(route.destinationLocationId, route.destination, destPoints) || f.destinationLocationId }
      : { ...f, routeId: '' }));
  };
  // Changing a place by hand lets go of a picked route that no longer fits it.
  const setPlace = (key, id) => setForm((f) => {
    const route = routes.find((r) => r.id === f.routeId);
    const fits = route && (key === 'loadingLocationId' ? placeFor(route.originLocationId, route.origin, loadingPoints) === id : placeFor(route.destinationLocationId, route.destination, destPoints) === id);
    return { ...f, [key]: id, routeId: fits ? f.routeId : '' };
  });
  const pickedRoute = routes.find((r) => r.id === form.routeId) || null;
  // Readiness for this kind of trip: compliance documents can apply to Local, Transit or both.
  const fleetStatus = useFleetStatus();
  const tripType = pickedRoute?.complianceOperation === 'TRANSIT' || pickedRoute?.isCrossBorder ? 'TRANSIT' : 'LOCAL';
  const readiness = useMemo(() => {
    const map = new Map();
    if (!fleetStatus.data) return map;
    const { lists } = operationView(fleetStatus.data, tripType);
    for (const r of lists.ready || []) map.set(r.id, { state: 'READY' });
    for (const r of lists.onTrip || []) map.set(r.id, { state: 'ON_TRIP' });
    for (const r of lists.notReady || []) map.set(r.id, { state: 'NOT_READY', reasons: r.reasons || [] });
    return map;
  }, [fleetStatus.data, tripType]);
  // A driver or trailer that is not on the lists (inactive, removed) counts as missing.
  const notReady = (t) => t && truckNotReady({
    ...t,
    assignedDriverId: t.assignedDriverId && options.drivers.some((d) => d.id === t.assignedDriverId) ? t.assignedDriverId : null,
    assignedTrailerId: t.assignedTrailerId && options.trailers.some((x) => x.id === t.assignedTrailerId) ? t.assignedTrailerId : null,
  }, readiness.get(t.id));

  const resolveDriverForTruck = (truck) => {
    if (!truck) return '';
    if (truck.assignedDriverId) return truck.assignedDriverId;
    return options.drivers.find((d) => d.assignedVehicleId === truck.id)?.id || '';
  };

  const resolveTrailerForTruck = (truck) => {
    if (!truck?.assignedTrailerId) return '';
    return truck.assignedTrailerId;
  };

  const selectTruck = (vehicleId) => {
    setDriverTouched(false);
    setTrailerTouched(false);
    setDriverOverrideReason('');
    const truck = options.trucks.find((t) => t.id === vehicleId);
    syncingFromTruck.current = true;
    setForm((f) => ({
      ...f,
      // A booked truck goes to the client it was booked for, unless one is already picked.
      clientId: f.clientId || truck?.booking?.clientId || '',
      vehicleId,
      trailerId: resolveTrailerForTruck(truck),
      driverId: resolveDriverForTruck(truck),
    }));
  };

  const extraFor = (vehicleId) => {
    const truck = options.trucks.find((t) => t.id === vehicleId);
    return { key: `${Date.now()}-${Math.random()}`, vehicleId, trailerId: resolveTrailerForTruck(truck), driverId: resolveDriverForTruck(truck), containerNumber: '', shipmentNumber: '', driverReason: '' };
  };
  const addExtra = () => setExtras((list) => [...list, { ...extraFor(''), vehicleId: '' }]);
  const setExtra = (key, patch) => setExtras((list) => list.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const pickExtraTruck = (key, vehicleId) => setExtras((list) => list.map((x) => (x.key === key ? { ...extraFor(vehicleId), key } : x)));
  const removeExtra = (key) => setExtras((list) => list.filter((x) => x.key !== key));
  const chosenTrucks = [form.vehicleId, ...extras.map((x) => x.vehicleId)].filter(Boolean);
  const truckChoices = (own) => options.trucks.filter((t) => t.id === own || !chosenTrucks.includes(t.id));

  useEffect(() => {
    if (!syncingFromTruck.current) return undefined;
    const t = window.setTimeout(() => { syncingFromTruck.current = false; }, 0);
    return () => window.clearTimeout(t);
  }, [form.vehicleId, form.trailerId, form.driverId]);

  const createClient = async (name) => {
    const { data } = await api.post('/fleet/cargo/clients', { companyId, name }, { _silent: true });
    await reload();
    toast.success(`Client ${data.data.name} created`);
    return data.data;
  };

  const createCargoType = async (name) => {
    const { data } = await api.post('/fleet/cargo/cargo-types', { companyId, name }, { _silent: true });
    await reload();
    toast.success(`Cargo type ${data.data.name} created`);
    return data.data;
  };

  const createLocation = async (name, type) => {
    const { data } = await api.post('/fleet/cargo/locations', { companyId, name, type }, { _silent: true });
    await reload();
    toast.success(`Location ${data.data.name} created`);
    return data.data;
  };

  const save = async () => {
    if (!companyId) return toast.error('Select a company in the top bar before allocating');
    if (!form.clientId || !form.cargoTypeId || !form.loadingLocationId || !form.destinationLocationId) {
      return toast.error('Client, cargo type and both locations are required');
    }
    if (!form.vehicleId || !form.trailerId || !form.driverId) return toast.error('Truck, trailer and driver are required');
    const truckWhy = notReady(selectedTruck);
    if (truckWhy) return toast.error(`${selectedTruck.registrationNumber} is not ready: ${truckWhy.join(', ')}`);
    if (selectedDriver && !selectedDriver.available) {
      return toast.error(selectedDriver.licenceExpired ? 'Selected driver licence has expired' : `Driver is not available (${selectedDriver.opStatus})`);
    }
    const truckDefaultDriverId = selectedTruck ? resolveDriverForTruck(selectedTruck) : '';
    if (driverTouched && truckDefaultDriverId && form.driverId !== truckDefaultDriverId && !driverOverrideReason.trim()) {
      return toast.error('Enter a reason when overriding the truck-assigned driver');
    }
    const loose = form.containerSize === 'LOOSE';
    // The shipment number is typed: the same number as in the other system, one per truck.
    const numbers = [form.shipmentNumber, ...extras.map((x) => x.shipmentNumber)].map((v) => String(v || '').trim().toUpperCase());
    if (!numbers[0]) return toast.error('Enter the shipment number');
    const missing = numbers.findIndex((v) => !v);
    if (missing > 0) return toast.error(`Truck ${missing + 1}: enter its shipment number`);
    if (new Set(numbers).size !== numbers.length) return toast.error('Each truck needs its own shipment number');
    if (!loose && !form.containerNumber.trim()) return toast.error('Container number is required for container shipments');
    for (const [i, x] of extras.entries()) {
      const n = i + 2;
      if (!x.vehicleId || !x.trailerId || !x.driverId) return toast.error(`Truck ${n}: truck, trailer and driver are required`);
      const extraTruck = options.trucks.find((t) => t.id === x.vehicleId);
      const extraWhy = notReady(extraTruck);
      if (extraWhy) return toast.error(`Truck ${n} (${extraTruck.registrationNumber}) is not ready: ${extraWhy.join(', ')}`);
      if (!loose && !x.containerNumber.trim()) return toast.error(`Truck ${n}: container number is required`);
      const own = resolveDriverForTruck(options.trucks.find((t) => t.id === x.vehicleId));
      if (own && x.driverId !== own && !x.driverReason.trim()) return toast.error(`Truck ${n}: enter a reason for the different driver`);
    }

    setSaving(true);
    try {
      const payload = {
        companyId,
        ...form,
        routeId: form.routeId || undefined,
        subContractor: form.subContractor ? normalizeMasterText(form.subContractor) : null,
        allocationDate: form.allocationDate ? new Date(form.allocationDate).toISOString() : undefined,
        rate: form.rate ? Number(form.rate) : undefined,
        // An override rate is quoted in the currency picked next to it.
        currency: form.rate && form.rateCurrency ? form.rateCurrency : undefined,
        rateCurrency: undefined,
        containerNumber: form.containerNumber || null,
        shipmentNumber: form.shipmentNumber.trim(),
        projectNumber: form.projectNumber || null,
        comment: form.comment || null,
        rateOverrideReason: form.rateOverrideReason || null,
        driverOverrideReason: driverDiffersFromTruck ? driverOverrideReason.trim() : undefined,
      };
      if (form.containerSize === 'LOOSE') payload.containerNumber = null;
      // One shipment per truck, one after another, so each truck is checked on its own.
      const loads = [
        { label: selectedTruck?.registrationNumber || 'Truck 1', body: payload },
        ...extras.map((x) => {
          const truck = options.trucks.find((t) => t.id === x.vehicleId);
          const own = resolveDriverForTruck(truck);
          return {
            label: truck?.registrationNumber || 'Truck',
            body: {
              ...payload, vehicleId: x.vehicleId, trailerId: x.trailerId, driverId: x.driverId, shipmentNumber: x.shipmentNumber.trim(),
              containerNumber: payload.containerNumber === null ? null : x.containerNumber.trim(),
              driverOverrideReason: own && x.driverId !== own ? x.driverReason.trim() : undefined,
            },
          };
        }),
      ];
      const made = [];
      const failed = [];
      for (const load of loads) {
        try {
          const { data } = await api.post('/fleet/cargo/shipments', load.body, { _silent: true });
          made.push(data.data);
        } catch (e) {
          failed.push(`${load.label}: ${e.response?.data?.message || 'could not allocate'}`);
        }
      }
      if (made.length) toast.success(made.length === 1 ? `Shipment ${made[0].shipmentNumber || made[0].number} allocated` : `${made.length} shipments allocated`);
      if (failed.length) {
        toast.error(failed.join(' · '));
        // Keep only the trucks that still need allocating.
        const doneTrucks = new Set(made.map((m) => m.vehicleId));
        if (doneTrucks.has(form.vehicleId)) {
          const [first, ...rest] = extras.filter((x) => !doneTrucks.has(x.vehicleId));
          if (first) setForm((f) => ({ ...f, vehicleId: first.vehicleId, trailerId: first.trailerId, driverId: first.driverId, containerNumber: first.containerNumber }));
          setExtras(rest);
        } else setExtras((list) => list.filter((x) => !doneTrucks.has(x.vehicleId)));
        return;
      }
      if (onCreated) onCreated(made[0]);
      else navigate('/fleet/trips?type=cargo&status=ALLOCATED');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not allocate shipment');
    } finally {
      setSaving(false);
    }
  };

  if (!companyId) {
    return <Alert severity="warning" sx={{ borderRadius: '14px' }}>Pick a single company in the company switcher to allocate cargo shipments.</Alert>;
  }

  const truckDefaultDriverId = selectedTruck ? resolveDriverForTruck(selectedTruck) : '';
  const driverDiffersFromTruck = truckDefaultDriverId && form.driverId && form.driverId !== truckDefaultDriverId;

  const Frame = embedded ? Box : Card;
  const Inner = embedded ? Box : CardContent;
  return (
    <Frame sx={embedded ? undefined : softCard}>
      <Inner>
        <Stack spacing={2.5}>
          {!embedded && (
            <Typography variant="body2" color="text.secondary">
              Enter shipment information once. Loading and offloading officers will reuse this Trip through the lifecycle.
            </Typography>
          )}

          {/* In a Box: a Stack child loses the Grid's negative margin and spills right. */}
          <Box>
          <Grid container spacing={2} alignItems="flex-start">
            <Grid item xs={12} md={6} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Client"
                options={clients}
                value={form.clientId}
                onChange={(id) => set('clientId', id)}
                loading={mastersLoading}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={createClient}
                searchFields={['code']}
              />
            </Grid>
            <Grid item xs={12} sm={7} md={3} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Cargo type"
                options={cargoTypes.filter((t) => t.isActive !== false)}
                value={form.cargoTypeId}
                onChange={(id) => set('cargoTypeId', id)}
                loading={mastersLoading}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={createCargoType}
              />
            </Grid>
            <Grid item xs={12} sm={5} md={3}>
              <TextField
                {...cargoTextFieldProps} select label="Cargo is" value={form.containerSize}
                onChange={(e) => setForm((f) => ({ ...f, containerSize: e.target.value, containerNumber: e.target.value === 'LOOSE' ? '' : f.containerNumber }))}
                helperText={pricedSizes.length > 1 ? `Priced: ${pricedSizes.map((z) => CONTAINER_LABELS[z] || z).join(', ')}` : undefined}
              >
                {CONTAINER_SIZES.map((z) => <MenuItem key={z} value={z}>{CONTAINER_LABELS[z] || z}{pricedSizes.length && !pricedSizes.includes(z) ? ' (no rate)' : ''}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Route"
                options={routes}
                value={form.routeId}
                onChange={pickRoute}
                getOptionSecondary={(r) => [r.origin && r.destination ? `${r.origin} → ${r.destination}` : null, r.distanceKm ? `${Number(r.distanceKm).toLocaleString()} km` : null].filter(Boolean).join(' · ') || null}
                searchFields={['origin', 'destination']}
              />
            </Grid>
            {pickedRoute && (
              <Grid item xs={12}>
                <Alert severity="info" icon={false} sx={{ borderRadius: '10px', py: 0.25 }}>
                  From the route: {[
                    pickedRoute.distanceKm ? `${Number(pickedRoute.distanceKm).toLocaleString()} km` : null,
                    pickedRoute.refuelPoints?.length ? `${pickedRoute.refuelPoints.length} refuel stop${pickedRoute.refuelPoints.length === 1 ? '' : 's'}` : null,
                    Array.isArray(pickedRoute.restStops) && pickedRoute.restStops.length ? `${pickedRoute.restStops.length} rest stop${pickedRoute.restStops.length === 1 ? '' : 's'}` : null,
                    pickedRoute.overstayDays != null ? `overstay after ${pickedRoute.overstayDays} days` : null,
                    pickedRoute.isCrossBorder ? 'cross-border' : null,
                  ].filter(Boolean).join(' · ') || 'no details set on this route yet'}. Change anything for this trip later in its Trip Plan.
                </Alert>
              </Grid>
            )}
            <Grid item xs={12} md={6} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Loading point"
                options={loadingPoints}
                value={form.loadingLocationId}
                onChange={(id) => setPlace('loadingLocationId', id)}
                getOptionSecondary={(l) => l.country || null}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={(name) => createLocation(name, 'LOADING_POINT')}
                searchFields={['country']}
              />
            </Grid>
            <Grid item xs={12} md={6} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Destination"
                options={destPoints}
                value={form.destinationLocationId}
                onChange={(id) => setPlace('destinationLocationId', id)}
                getOptionSecondary={(l) => l.country || null}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={(name) => createLocation(name, 'OFFLOADING_POINT')}
                searchFields={['country']}
              />
            </Grid>
            {form.loadingLocationId && form.destinationLocationId && (
              <Grid item xs={12}>
                <RouteOptions
                  origin={locations.find((l) => l.id === form.loadingLocationId)?.name}
                  destination={locations.find((l) => l.id === form.destinationLocationId)?.name}
                  companyId={companyId}
                  clientId={form.clientId || null}
                  clientName={clients.find((c) => c.id === form.clientId)?.name}
                  selectedRouteId={form.routeId}
                  onPick={pickRoute}
                />
              </Grid>
            )}
            {laneReady && !form.rate && (
              <Grid item xs={12}>
                {matchedRate ? (
                  <Alert severity="success" sx={{ borderRadius: '10px' }}>
                    Rate: <strong>{money(matchedRate.rate, matchedRate.currency || 'USD')}</strong>{matchedRate.rateBasis === 'PER_TON' ? ' per tonne' : ' per container'}
                  </Alert>
                ) : (
                  <Alert severity="info" sx={{ borderRadius: '10px' }}>
                    {pricedSizes.length
                      ? <>No rate for <strong>{CONTAINER_LABELS[form.containerSize]}</strong> on this route for this client and cargo. Priced: {pricedSizes.map((z) => CONTAINER_LABELS[z] || z).join(', ')}.</>
                      : <>No rate is set for this client, cargo type and route yet.</>}
                    {' '}You can still allocate; revenue is worked out once a rate is added in Trip Setup → Rates.
                  </Alert>
                )}
              </Grid>
            )}
            {form.loadingLocationId && form.destinationLocationId && (
              <Grid item xs={12}>
                <RouteMatch
                  loadingLocationId={form.loadingLocationId}
                  destinationLocationId={form.destinationLocationId}
                  from={locations.find((l) => l.id === form.loadingLocationId)?.name}
                  to={locations.find((l) => l.id === form.destinationLocationId)?.name}
                />
              </Grid>
            )}
            <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <SearchableTruckSelect
                sx={cargoFormAutocompleteSx}
                label="Truck / Horse"
                vehicles={truckChoices(form.vehicleId)}
                value={form.vehicleId}
                onChange={selectTruck}
                disabled={lookupLoading}
                required
                placeholder="Type to search…"
                getNotReady={notReady}
                getSecondaryText={(t) => {
                  if (t.blockingShipment) return `On ${t.blockingShipment.shipmentNumber}`;
                  const parts = [t.booking && `Booked for ${t.booking.clientName || 'a client'} (${t.booking.number})`, t.make, t.model].filter(Boolean);
                  if (t.assignedTrailerRegistration) parts.push(`Trailer ${t.assignedTrailerRegistration}`);
                  if (t.assignedDriverName) parts.push(t.assignedDriverName);
                  return parts.join(' · ') || null;
                }}
              />
            </Grid>
            <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <SearchableTrailerSelect
                sx={cargoFormAutocompleteSx}
                trailers={options.trailers}
                value={form.trailerId}
                onChange={(id) => {
                  if (!syncingFromTruck.current && id !== resolveTrailerForTruck(selectedTruck)) setTrailerTouched(true);
                  set('trailerId', id);
                }}
                disabled={lookupLoading}
                required
                getSecondaryText={(t) => (t.blockingShipment ? `On ${t.blockingShipment.shipmentNumber}` : null)}
              />
            </Grid>
            <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <SearchableDriverSelect
                sx={cargoFormAutocompleteSx}
                label="Driver"
                drivers={options.drivers}
                value={form.driverId}
                onChange={(id) => {
                  if (!syncingFromTruck.current && id !== resolveDriverForTruck(selectedTruck)) setDriverTouched(true);
                  set('driverId', id);
                }}
                disabled={lookupLoading}
                required
                placeholder="Type to search…"
                getSecondaryText={(d) => [
                  d.licenceNumber,
                  d.licenceClass,
                  d.licenceExpiry ? `Exp ${new Date(d.licenceExpiry).toLocaleDateString()}` : null,
                  !d.available ? (d.licenceExpired ? 'Licence expired' : d.opStatus) : null,
                ].filter(Boolean).join(' · ')}
              />
            </Grid>

            {selectedTruck?.booking && (
              <Grid item xs={12}>
                <Alert severity={selectedTruck.booking.clientId && form.clientId && selectedTruck.booking.clientId !== form.clientId ? 'warning' : 'info'} sx={{ borderRadius: '10px' }}>
                  <strong>{selectedTruck.registrationNumber}</strong> is booked for <strong>{selectedTruck.booking.clientName || 'a client'}</strong> ({selectedTruck.booking.number}).
                  {selectedTruck.booking.clientId && form.clientId && selectedTruck.booking.clientId !== form.clientId
                    ? ' This shipment is for another client — the booking will still be marked as on this trip.'
                    : ' Allocating it links the booking to this shipment.'}
                </Alert>
              </Grid>
            )}
            {notReady(selectedTruck) && (
              <Grid item xs={12}>
                <Alert severity="error" sx={{ borderRadius: '10px' }}>
                  <strong>{selectedTruck.registrationNumber} is not ready</strong> for a {tripType === 'TRANSIT' ? 'Transit' : 'Local'} trip: {notReady(selectedTruck).join(', ')}. Pick a ready truck.
                </Alert>
              </Grid>
            )}
            {selectedTruck && (selectedTruck.assignedTrailerId || selectedTruck.assignedDriverId || selectedTruck.assignedDriverName) && (
              <Grid item xs={12}>
                <Alert severity="info" sx={{ borderRadius: '10px' }}>
                  Auto-filled from truck <strong>{selectedTruck.registrationNumber}</strong>
                  {selectedTruck.assignedTrailerRegistration ? ` · Trailer ${selectedTruck.assignedTrailerRegistration}` : ''}
                  {selectedTruck.assignedDriverName ? ` · Driver ${selectedTruck.assignedDriverName}` : ''}
                  {(trailerTouched || driverTouched) && ' — you changed one or more assignments manually.'}
                </Alert>
              </Grid>
            )}

            {selectedDriver && !selectedDriver.available && (
              <Grid item xs={12}>
                <Alert severity="warning" sx={{ borderRadius: '10px' }}>
                  <strong>{selectedDriver.displayName}</strong>
                  {selectedDriver.licenceExpired ? ' · Licence expired' : ` · Status: ${selectedDriver.opStatus}`}
                </Alert>
              </Grid>
            )}

            {driverDiffersFromTruck && (
              <Grid item xs={12}>
                <TextField
                  {...cargoTextFieldProps}
                  label="Reason for different driver"
                  value={driverOverrideReason}
                  onChange={(e) => setDriverOverrideReason(e.target.value)}
                  required
                  helperText="Changing the truck-assigned driver is audited."
                />
              </Grid>
            )}

            {extras.map((x, i) => {
              const truck = options.trucks.find((t) => t.id === x.vehicleId);
              const own = resolveDriverForTruck(truck);
              return (
                <Grid item xs={12} key={x.key}>
                  <Box sx={{ p: 1.5, borderRadius: '12px', border: '1px dashed', borderColor: 'divider' }}>
                    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.25 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: 800 }}>Truck {i + 2}</Typography>
                      <Tooltip title="Remove this truck"><IconButton size="small" aria-label={`Remove truck ${i + 2}`} onClick={() => removeExtra(x.key)}><CloseIcon fontSize="small" /></IconButton></Tooltip>
                    </Stack>
                    <Grid container spacing={1.5}>
                      <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
                        <SearchableTruckSelect sx={cargoFormAutocompleteSx} label="Truck / Horse" vehicles={truckChoices(x.vehicleId)} getNotReady={notReady} value={x.vehicleId} onChange={(id) => pickExtraTruck(x.key, id)} disabled={lookupLoading} required placeholder="Type to search…" />
                      </Grid>
                      <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
                        <SearchableTrailerSelect sx={cargoFormAutocompleteSx} trailers={options.trailers} value={x.trailerId} onChange={(id) => setExtra(x.key, { trailerId: id })} disabled={lookupLoading} required />
                      </Grid>
                      <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
                        <SearchableDriverSelect sx={cargoFormAutocompleteSx} label="Driver" drivers={options.drivers} value={x.driverId} onChange={(id) => setExtra(x.key, { driverId: id })} disabled={lookupLoading} required placeholder="Type to search…" />
                      </Grid>
                      <Grid item xs={12} md={4}>
                        <TextField {...cargoTextFieldProps} required label={`Shipment No. (truck ${i + 2})`} value={x.shipmentNumber} onChange={(e) => setExtra(x.key, { shipmentNumber: e.target.value.toUpperCase() })} helperText="The number in your other system" />
                      </Grid>
                      {form.containerSize !== 'LOOSE' && (
                        <Grid item xs={12} md={4}>
                          <TextField {...cargoTextFieldProps} required label={`Container number (truck ${i + 2})`} value={x.containerNumber} onChange={(e) => setExtra(x.key, { containerNumber: e.target.value })} />
                        </Grid>
                      )}
                      {own && x.driverId && x.driverId !== own && (
                        <Grid item xs={12} md={form.containerSize !== 'LOOSE' ? 8 : 12}>
                          <TextField {...cargoTextFieldProps} required label="Reason for different driver" value={x.driverReason} onChange={(e) => setExtra(x.key, { driverReason: e.target.value })} />
                        </Grid>
                      )}
                    </Grid>
                  </Box>
                </Grid>
              );
            })}
            <Grid item xs={12}>
              <Button size="small" startIcon={<AddIcon />} onClick={addExtra} disabled={lookupLoading || !form.vehicleId} sx={{ ...btnSx, borderRadius: '10px' }}>
                Add another truck
              </Button>
              <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary', ml: 1 }}>Same client, route and cargo: one shipment per truck.</Typography>
            </Grid>

            {/* Loose cargo has no container, so no container number. */}
            {form.containerSize !== 'LOOSE' && (
              <Grid item xs={12} md={4}>
                <TextField {...cargoTextFieldProps} required label={extras.length ? 'Container number (truck 1)' : 'Container number'} value={form.containerNumber} onChange={(e) => set('containerNumber', e.target.value)} />
              </Grid>
            )}
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} select label="Direction" value={form.direction} onChange={(e) => set('direction', e.target.value)}>
                {DIRECTIONS.map((d) => <MenuItem key={d} value={d}>{DIRECTION_LABELS[d]}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} label="Allocation date" type="datetime-local" value={form.allocationDate} onChange={(e) => set('allocationDate', e.target.value)} InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} required label={extras.length ? 'Shipment No. (truck 1)' : 'Shipment No.'} placeholder="e.g. SHP-2611-0042" value={form.shipmentNumber} onChange={(e) => set('shipmentNumber', e.target.value.toUpperCase())} helperText="The number in your other system" />
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} label="Project number" value={form.projectNumber} onChange={(e) => set('projectNumber', e.target.value)} />
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField
                {...cargoTextFieldProps}
                label="Sub-contractor"
                value={form.subContractor}
                onChange={(e) => set('subContractor', e.target.value)}
                onBlur={(e) => set('subContractor', normalizeMasterText(e.target.value))}
              />
            </Grid>


            {can('fleet.cargo.rate.override') && (
              <>
                <Grid item xs={8} md={3}>
                  <TextField {...cargoTextFieldProps} label="Rate override" type="number" value={form.rate} onChange={(e) => set('rate', e.target.value)} />
                </Grid>
                <Grid item xs={4} md={2}>
                  <TextField {...cargoTextFieldProps} select label="Currency" value={form.rateCurrency || matchedRate?.currency || 'USD'} onChange={(e) => set('rateCurrency', e.target.value)}>
                    {['USD', 'TZS', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'MWK', 'MZN', 'ZAR', 'EUR'].map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} md={7}>
                  <TextField {...cargoTextFieldProps} label="Override reason" value={form.rateOverrideReason} onChange={(e) => set('rateOverrideReason', e.target.value)} required={!!form.rate} />
                </Grid>
              </>
            )}
            <Grid item xs={12}>
              <TextField {...cargoTextFieldProps} label="Comment" value={form.comment} onChange={(e) => set('comment', e.target.value)} multiline rows={2} />
            </Grid>
          </Grid>
          </Box>

          <Stack direction="row" spacing={1} justifyContent={embedded ? 'flex-end' : 'flex-start'}>
            {embedded && <Button sx={btnSx} onClick={onCancel} disabled={saving}>Cancel</Button>}
            <Button variant="contained" disableElevation sx={btnSx} onClick={save} disabled={saving}>{saving ? 'Allocating…' : extras.length ? `Allocate ${extras.length + 1} shipments` : 'Allocate shipment'}</Button>
            {!embedded && <Button sx={btnSx} onClick={() => navigate('/fleet/cargo')}>Cancel</Button>}
          </Stack>
        </Stack>
      </Inner>
    </Frame>
  );
}
