import { Box, Grid, Button, Alert } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';

import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';

async function downloadSample(toast) {
  try {
    const res = await api.get('/fleet/import/sample.xlsx', { responseType: 'blob' });
    const href = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = href; a.download = 'fleet-bulk-import-sample.xlsx'; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(href);
  } catch { toast.error('Could not download the sample workbook'); }
}

export default function FleetImport() {
  const { can, loading } = useFleetPermissions();
  const { toast } = useToast();

  const canImport = can('fleet.data.import');
  const canBulkDrivers = can('fleet.data.import') || can('fleet.driver.operational.manage');
  const canBulkTc = can('fleet.data.import') || can('fleet.coordinator.assign');

  if (!loading && !canImport && !canBulkDrivers && !canBulkTc) {
    return (
      <Box sx={pageSx}>
        <PageHero title="Bulk Import & Hooking" />
        <Alert severity="info">You don’t have permission to bulk-import fleet data.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      <PageHero
        title="Bulk Import & Hooking"
        action={<Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadSample(toast)}>Sample workbook</Button>}
      />

      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={4}>
          <FleetBulkImport
            variant="card"
            color="primary"
            icon={LocalShippingIcon}
            title="Trucks"
            templateUrl="/fleet/import/vehicles/template"
            importUrl="/fleet/import/vehicles"
            helpLines={['Required: Registration Number.', 'Existing registrations are updated, not duplicated.']}
            onDone={() => toast.success('Trucks imported')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetBulkImport
            variant="card"
            color="secondary"
            icon={RvHookupIcon}
            title="Trailers"
            templateUrl="/fleet/import/trailers/template"
            importUrl="/fleet/import/trailers"
            helpLines={['Required: Registration Number.', 'Existing registrations are updated, not duplicated.']}
            onDone={() => toast.success('Trailers imported')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetBulkImport
            variant="card"
            color="success"
            icon={LinkIcon}
            title="Complete sets"
            templateUrl="/fleet/import/sets/template"
            sampleUrl="/fleet/import/sample.xlsx"
            importUrl="/fleet/import/sets"
            helpLines={[
              'One row: truck, trailer and driver.',
              'Existing truck/trailer registrations are matched and missing information is filled — they are not rejected as duplicates.',
              'Current trailer/driver links are updated to the uploaded Complete Set and a detailed update summary is shown.',
            ]}
            onDone={() => toast.success('Complete sets matched, updated and hooked')}
          />
        </Grid>

        <Grid item xs={12} sm={6} md={4}>
          <FleetBulkImport
            variant="card"
            color="info"
            icon={RouteIcon}
            title="Trips"
            templateUrl="/fleet/import/trips/template"
            sampleUrl="/fleet/import/sample.xlsx"
            importUrl="/fleet/import/trips"
            helpLines={[
              'Truck registration is required.',
              'Driver, trailer and TC come from the current truck assignment.',
            ]}
            onDone={() => toast.success('Trips imported')}
          />
        </Grid>

        {canBulkDrivers && (
          <Grid item xs={12} sm={6} md={4}>
            <FleetBulkImport
              variant="card"
              color="primary"
              icon={PersonAddIcon}
              title="Drivers"
              templateUrl="/fleet/import/drivers/template"
              importUrl="/fleet/import/drivers"
              helpLines={['Required: Driver Name.', 'Matched by phone or name; otherwise an external driver is created if allowed.']}
              onDone={() => toast.success('Drivers imported')}
            />
          </Grid>
        )}

        {canBulkTc && (
          <Grid item xs={12} sm={6} md={4}>
            <FleetBulkImport
              variant="card"
              color="secondary"
              icon={AssignmentIndIcon}
              title="TC assignments"
              templateUrl="/fleet/import/tc-assignments/template"
              importUrl="/fleet/import/tc-assignments"
              helpLines={['Required: Truck Registration.', 'Identify the TC by employee number, phone or name.']}
              onDone={() => toast.success('Trucks assigned to coordinators')}
            />
          </Grid>
        )}
      </Grid>
    </Box>
  );
}
