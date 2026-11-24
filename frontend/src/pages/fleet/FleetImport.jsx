import { useEffect, useState } from 'react';
import { Box, Grid, Alert, Autocomplete, TextField } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import PreviewIcon from '@mui/icons-material/PreviewOutlined';

import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import FleetOpsImport from '../../components/fleet/FleetOpsImport.jsx';

const VEHICLE_COLUMNS = [
  { key: 'registrationNumber', label: 'Registration', bold: true },
  { key: 'make', label: 'Make' },
  { key: 'model', label: 'Model' },
];
const TRAILER_COLUMNS = [
  { key: 'registrationNumber', label: 'Registration', bold: true },
  { key: 'trailerType', label: 'Type' },
  { key: 'make', label: 'Make' },
];
const TRIP_COLUMNS = [
  { key: 'registrationNumber', label: 'Truck', bold: true },
  { key: 'client', label: 'Client' },
  { key: 'origin', label: 'Origin' },
  { key: 'destination', label: 'Destination' },
  { key: 'driver', label: 'Driver' },
];
const DRIVER_COLUMNS = [
  { key: 'driverName', label: 'Driver', bold: true },
  { key: 'action', label: 'Action' },
];
// The TC's truck sheet: Truck | Trailer | Driver Name | Phone | Comment.
const TC_COLUMNS = [
  { key: 'truck', label: 'Truck', bold: true },
  { key: 'trailer', label: 'Trailer', emptyLabel: 'No change' },
  { key: 'driver', label: 'Driver' },
  { key: 'driverPhone', label: 'Phone' },
  { key: 'licenceNumber', label: 'Licence' },
  { key: 'passportNumber', label: 'Passport' },
  { key: 'comment', label: 'Comment' },
  { key: 'coordinatorName', label: 'TC' },
  { key: 'coordinatorPhone', label: 'TC phone' },
];
const SET_COLUMNS = [
  { key: 'truck', label: 'Truck', bold: true },
  { key: 'trailer', label: 'Trailer' },
  { key: 'driver', label: 'Driver' },
];
const OPS_COLUMNS = [
  ...SET_COLUMNS,
  { key: 'driverPhone', label: 'Phone' },
  { key: 'licenceNumber', label: 'Licence' },
  { key: 'passportNumber', label: 'Passport' },
  { key: 'coordinatorName', label: 'TC' },
];
import { api } from '../../api/client.js';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';

export default function FleetImport() {
  const { can, loading } = useFleetPermissions();
  const { toast } = useToast();

  const canImport = can('fleet.data.import');
  const canBulkDrivers = can('fleet.data.import') || can('fleet.driver.operational.manage');
  const canBulkTc = can('fleet.data.import') || can('fleet.coordinator.assign');

  // TC sheet: every truck in it goes to the coordinator picked here.
  const [coordinators, setCoordinators] = useState([]);
  const [tc, setTc] = useState(null);
  useEffect(() => {
    if (!canBulkTc) return;
    api.get('/fleet/coordinators/capacity', { _silent: true })
      .then(({ data }) => setCoordinators(data.data || []))
      .catch(() => setCoordinators([]));
  }, [canBulkTc]);

  if (!loading && !canImport && !canBulkDrivers && !canBulkTc) {
    return (
      <Box sx={pageSx}>
        <Deck label="Bulk import">
          <Hero compact kicker="Fleet" title="Bulk import" lede="You don’t have permission to bulk-import fleet data." status={<StatusPill label="Locked" tone="warning" />} />
          <Alert severity="info" sx={{ borderRadius: '16px' }}>You don’t have permission to bulk-import fleet data.</Alert>
        </Deck>
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      <Deck label="Bulk import">
      <Hero
        compact
        kicker="Fleet"
        title="Bulk import"
        lede="Bring trucks, trailers, drivers, trips and coordinator assignments in from a spreadsheet."
        status={<StatusPill label="Ready" tone="info" />}
      />

      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={4}>
          <FleetOpsImport
            variant="card"
            color="primary"
            icon={LocalShippingIcon}
            title="Trucks"
            templateUrl="/fleet/import/vehicles/template"
            previewUrl="/fleet/import/vehicles/preview"
            importUrl="/fleet/import/vehicles"
            columns={VEHICLE_COLUMNS}
            helpLines={['Required: Registration Number.', 'Existing registrations are updated, not duplicated.']}
            onDone={() => toast.success('Trucks imported')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetOpsImport
            variant="card"
            color="secondary"
            icon={RvHookupIcon}
            title="Trailers"
            templateUrl="/fleet/import/trailers/template"
            previewUrl="/fleet/import/trailers/preview"
            importUrl="/fleet/import/trailers"
            columns={TRAILER_COLUMNS}
            helpLines={['Required: Registration Number.', 'Existing registrations are updated, not duplicated.']}
            onDone={() => toast.success('Trailers imported')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetOpsImport
            variant="card"
            color="warning"
            icon={PreviewIcon}
            title="OPS import"
            columns={OPS_COLUMNS}
            helpLines={[
              'One row provisions or updates a truck, trailer and driver, and assigns a TC.',
              'Use the Complete sets columns and add a TC Name for every truck. TC phone/email are optional.',
              'Existing registrations are matched and missing information is filled; trailer/driver links are updated.',
            ]}
            onDone={() => toast.success('OPS import applied')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetBulkImport
            variant="card"
            color="success"
            icon={LinkIcon}
            title="Complete sets"
            templateUrl="/fleet/import/sets/template"
            previewUrl="/fleet/import/sets/preview"
            importUrl="/fleet/import/sets"
            columns={SET_COLUMNS}
            helpLines={[
              'One row: truck, trailer and driver.',
              'Existing truck/trailer registrations are matched and missing information is filled — they are not rejected as duplicates.',
              'Current trailer/driver links are updated to the uploaded Complete Set and a detailed update summary is shown.',
            ]}
            onDone={() => toast.success('Complete sets matched, updated and hooked')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetOpsImport
            variant="card"
            color="info"
            icon={RouteIcon}
            title="Trips"
            templateUrl="/fleet/import/trips/template"
            previewUrl="/fleet/import/trips/preview"
            importUrl="/fleet/import/trips"
            columns={TRIP_COLUMNS}
            helpLines={[
              'Truck registration is required.',
              'Client Name is required and must match an active client in Fleet > Clients.',
              'Driver, trailer and TC come from the current truck assignment.',
            ]}
            onDone={() => toast.success('Trips imported')}
          />
        </Grid>

        {canBulkDrivers && (
          <Grid item xs={12} sm={6} md={4}>
            <FleetOpsImport
              variant="card"
              color="primary"
              icon={PersonAddIcon}
              title="Drivers"
              templateUrl="/fleet/import/drivers/template"
              previewUrl="/fleet/import/drivers/preview"
              importUrl="/fleet/import/drivers"
              columns={DRIVER_COLUMNS}
              helpLines={['Required: Driver Name.', 'Matched by phone or name; otherwise an external driver is created if allowed.']}
              onDone={() => toast.success('Drivers imported')}
            />
          </Grid>
        )}

        {canBulkTc && (
          <Grid item xs={12} sm={6} md={4}>
            <FleetOpsImport
              variant="card"
              color="secondary"
              icon={AssignmentIndIcon}
              title="TC assignments"
              templateUrl="/fleet/import/tc-assignments/template"
              previewUrl="/fleet/import/tc-assignments/preview"
              importUrl="/fleet/import/tc-assignments"
              columns={TC_COLUMNS}
              helpLines={[
                'Sheet columns: Truck, Trailer, Driver Name, Phone, Licence Number, Passport Number, Comment, TC Name, TC Phone, TC Email.',
                'The sheet’s driver phone, licence and passport replace the ones on file (you confirm each change). A licence or passport that belongs to another driver is skipped.',
                'TC Name / TC Phone / TC Email find each truck’s TC among existing coordinators; phone and email are checked against the name. Rows with no TC details go to the TC picked below.',
                'The trailer is hooked and the driver matched by name or phone. Blank trailer or driver keeps the current one.',
                'Comments are saved as a note on the truck. No TC accounts are created; TC Employment ID is there if two TCs share a name and phone.',
              ]}
              uploadSlot={(
                <Autocomplete
                  options={coordinators}
                  value={tc}
                  onChange={(_e, v) => setTc(v)}
                  getOptionLabel={(o) => o?.name || ''}
                  isOptionEqualToValue={(o, v) => o.id === v.id}
                  renderInput={(params) => <TextField {...params} label="Transport Coordinator" placeholder="For rows with no TC Name" helperText="Optional when every row has its TC details" size="small" />}
                />
              )}
              formFields={{ coordinatorId: tc?.id }}
              onDone={() => toast.success('Trucks assigned to the TC')}
            />
          </Grid>
        )}
      </Grid>
      </Deck>
    </Box>
  );
}
