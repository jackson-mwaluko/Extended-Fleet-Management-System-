import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import { useNavigate } from 'react-router-dom';
import { SearchableTruckSelect } from '../../../components/fleet/SearchableTruckSelect.jsx';
import { SearchableTrailerSelect } from '../../../components/fleet/SearchableTrailerSelect.jsx';
import { SearchableDriverSelect } from '../../../components/fleet/SearchableDriverSelect.jsx';
import {
  btnSx, cargoFormAutocompleteSx, cargoTextFieldProps, CONTAINER_SIZES, DIRECTIONS, DIRECTION_LABELS,
  requireCompanyId, softCard, money, normalizeMasterText,
} from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';
import CargoMasterSelect from './CargoMasterSelect.jsx';

const empty = {
  clientId: '', cargoTypeId: '', loadingLocationId: '', destinationLocationId: '',
  vehicleId: '', trailerId: '', driverId: '', containerSize: 'LOOSE', containerNumber: '',
  direction: 'NB', projectNumber: '', subContractor: '', comment: '', allocationDate: '',
  rate: '', rateCurrency: '', rateOverrideReason: '',
};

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

export default function CargoAllocate() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const navigate = useNavigate();
  const companyId = requireCompanyId();
  const { clients, cargoTypes, locations, rates, loading: mastersLoading, reload } = useCargoMasters();
  const [form, setForm] = useState(empty);
  const [options, setOptions] = useState({ trucks: [], trailers: [], drivers: [] });
  const [lookupLoading, setLookupLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [driverTouched, setDriverTouched] = useState(false);
  const [trailerTouched, setTrailerTouched] = useState(false);
  const [driverOverrideReason, setDriverOverrideReason] = useState('');
  const syncingFromTruck = useRef(false);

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

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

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
      vehicleId,
      trailerId: resolveTrailerForTruck(truck),
      driverId: resolveDriverForTruck(truck),
    }));
  };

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
    if (selectedDriver && !selectedDriver.available) {
      return toast.error(selectedDriver.licenceExpired ? 'Selected driver licence has expired' : `Driver is not available (${selectedDriver.opStatus})`);
    }
    const truckDefaultDriverId = selectedTruck ? resolveDriverForTruck(selectedTruck) : '';
    if (driverTouched && truckDefaultDriverId && form.driverId !== truckDefaultDriverId && !driverOverrideReason.trim()) {
      return toast.error('Enter a reason when overriding the truck-assigned driver');
    }

    setSaving(true);
    try {
      const payload = {
        companyId,
        ...form,
        subContractor: form.subContractor ? normalizeMasterText(form.subContractor) : null,
        allocationDate: form.allocationDate ? new Date(form.allocationDate).toISOString() : undefined,
        rate: form.rate ? Number(form.rate) : undefined,
        // An override rate is quoted in the currency picked next to it.
        currency: form.rate && form.rateCurrency ? form.rateCurrency : undefined,
        rateCurrency: undefined,
        containerNumber: form.containerNumber || null,
        projectNumber: form.projectNumber || null,
        comment: form.comment || null,
        rateOverrideReason: form.rateOverrideReason || null,
        driverOverrideReason: driverDiffersFromTruck ? driverOverrideReason.trim() : undefined,
      };
      const { data } = await api.post('/fleet/cargo/shipments', payload, { _silent: true });
      toast.success(`Shipment ${data.data.shipmentNumber || data.data.number} allocated`);
      navigate('/fleet/cargo/shipments');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not allocate shipment');
    } finally {
      setSaving(false);
    }
  };

  if (!companyId) {
    return <Alert severity="warning" sx={{ borderRadius: 3 }}>Pick a single company in the company switcher to allocate cargo shipments.</Alert>;
  }

  const truckDefaultDriverId = selectedTruck ? resolveDriverForTruck(selectedTruck) : '';
  const driverDiffersFromTruck = truckDefaultDriverId && form.driverId && form.driverId !== truckDefaultDriverId;

  return (
    <Card sx={softCard}>
      <CardContent>
        <Stack spacing={2.5}>
          <Typography variant="body2" color="text.secondary">
            Enter shipment information once. Loading and offloading officers will reuse this Trip through the lifecycle.
          </Typography>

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
            <Grid item xs={12} md={6} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Cargo description"
                options={cargoTypes.filter((t) => t.isActive !== false)}
                value={form.cargoTypeId}
                onChange={(id) => set('cargoTypeId', id)}
                loading={mastersLoading}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={createCargoType}
              />
            </Grid>
            <Grid item xs={12} md={6} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <CargoMasterSelect
                sx={cargoFormAutocompleteSx}
                label="Loading point"
                options={loadingPoints}
                value={form.loadingLocationId}
                onChange={(id) => set('loadingLocationId', id)}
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
                onChange={(id) => set('destinationLocationId', id)}
                getOptionSecondary={(l) => l.country || null}
                required
                canCreate={can('fleet.cargo.allocate') || can('fleet.cargo.master')}
                onCreate={(name) => createLocation(name, 'OFFLOADING_POINT')}
                searchFields={['country']}
              />
            </Grid>
            <Grid item xs={12} md={4} sx={{ display: 'flex', '& > *': { width: '100%' } }}>
              <SearchableTruckSelect
                sx={cargoFormAutocompleteSx}
                label="Truck / Horse"
                vehicles={options.trucks}
                value={form.vehicleId}
                onChange={selectTruck}
                disabled={lookupLoading}
                required
                placeholder="Type to search…"
                getSecondaryText={(t) => {
                  if (t.blockingShipment) return `On ${t.blockingShipment.shipmentNumber}`;
                  const parts = [t.make, t.model].filter(Boolean);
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

            {selectedTruck && (selectedTruck.assignedTrailerId || selectedTruck.assignedDriverId || selectedTruck.assignedDriverName) && (
              <Grid item xs={12}>
                <Alert severity="info" sx={{ borderRadius: 2 }}>
                  Auto-filled from truck <strong>{selectedTruck.registrationNumber}</strong>
                  {selectedTruck.assignedTrailerRegistration ? ` · Trailer ${selectedTruck.assignedTrailerRegistration}` : ''}
                  {selectedTruck.assignedDriverName ? ` · Driver ${selectedTruck.assignedDriverName}` : ''}
                  {(trailerTouched || driverTouched) && ' — you changed one or more assignments manually.'}
                </Alert>
              </Grid>
            )}

            {selectedDriver && !selectedDriver.available && (
              <Grid item xs={12}>
                <Alert severity="warning" sx={{ borderRadius: 2 }}>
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

            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} select label="Container size" value={form.containerSize} onChange={(e) => set('containerSize', e.target.value)}>
                {CONTAINER_SIZES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} label="Container number" value={form.containerNumber} onChange={(e) => set('containerNumber', e.target.value)} />
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} select label="Direction" value={form.direction} onChange={(e) => set('direction', e.target.value)}>
                {DIRECTIONS.map((d) => <MenuItem key={d} value={d}>{DIRECTION_LABELS[d]}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12} md={4}>
              <TextField {...cargoTextFieldProps} label="Allocation date" type="datetime-local" value={form.allocationDate} onChange={(e) => set('allocationDate', e.target.value)} InputLabelProps={{ shrink: true }} />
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

            {matchedRate && !form.rate && (
              <Grid item xs={12}>
                <Alert severity="success" sx={{ borderRadius: 2 }}>
                  Resolved rate: {money(matchedRate.rate, matchedRate.currency || 'USD')}
                  {matchedRate.rateBasis === 'PER_TON' ? ' / MT' : ' / container'}
                </Alert>
              </Grid>
            )}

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

          <Stack direction="row" spacing={1}>
            <Button variant="contained" sx={btnSx} onClick={save} disabled={saving}>{saving ? 'Allocating…' : 'Allocate shipment'}</Button>
            <Button sx={btnSx} onClick={() => navigate('/fleet/cargo')}>Cancel</Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
