import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Card, CardContent, Chip, Stack, Typography,
} from '@mui/material';
import DriveFolderUploadIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import FleetOpsImport from '../../../components/fleet/FleetOpsImport.jsx';
import { api } from '../../../api/client.js';
import { softCard } from './_shared.js';

const LOADING_COLUMNS = [
  { key: 'truckRegistration', label: 'Truck', bold: true },
  { key: 'trailerRegistration', label: 'Trailer' },
  { key: 'driverName', label: 'Driver' },
  { key: 'direction', label: 'Dir' },
  { key: 'client', label: 'Client' },
  { key: 'cargoDescription', label: 'Cargo' },
  { key: 'loadingPoint', label: 'Loading' },
  { key: 'destination', label: 'Destination' },
  { key: 'loadingDate', label: 'Loaded' },
  { key: 'actualTonnage', label: 'Tonnage' },
  { key: 'revenue', label: 'Revenue' },
];

const OFFLOADING_COLUMNS = [
  { key: 'truckRegistration', label: 'Truck', bold: true },
  { key: 'trailerRegistration', label: 'Trailer' },
  { key: 'driverName', label: 'Driver' },
  { key: 'shipmentNumber', label: 'Shipment' },
  { key: 'client', label: 'Client' },
  { key: 'cargoDescription', label: 'Cargo' },
  { key: 'offloadingPoint', label: 'Offload pt' },
  { key: 'offloadedDate', label: 'Offloaded' },
  { key: 'deliveredTonnage', label: 'Tonnage' },
  { key: 'actualRevenue', label: 'Revenue' },
];

const STATUS_META = {
  ready: { label: 'Ready', color: 'success' },
  warning: { label: 'Warning', color: 'warning' },
  auto: { label: 'Matched', color: 'success' },
  alias: { label: 'Client alias', color: 'info' },
  unmatched: { label: 'Unmatched', color: 'warning' },
  ambiguous: { label: 'Ambiguous', color: 'warning' },
  invalid: { label: 'Invalid', color: 'error' },
};

export default function CargoImport() {
  const [batches, setBatches] = useState([]);
  const [loadingBatches, setLoadingBatches] = useState(true);

  const loadBatches = useCallback(async () => {
    setLoadingBatches(true);
    try {
      const { data } = await api.get('/fleet/cargo/import/batches');
      setBatches(data.data || []);
    } catch {
      setBatches([]);
    } finally {
      setLoadingBatches(false);
    }
  }, []);

  useEffect(() => { loadBatches(); }, [loadBatches]);

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2, borderRadius: 3 }}>
        Historical imports run in three steps: download the template, preview matches (zero writes), then commit selected rows.
        Set up clients, aliases, cargo types and locations under Cargo Settings first.
      </Alert>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} sx={{ mb: 3 }}>
        <Box sx={{ flex: 1 }}>
          <FleetOpsImport
            variant="card"
            color="primary"
            icon={DriveFolderUploadIcon}
            title="Historical loading import"
            templateUrl="/fleet/cargo/import/loading/template"
            previewUrl="/fleet/cargo/import/loading/preview"
            importUrl="/fleet/cargo/import/loading"
            columns={LOADING_COLUMNS}
            statusMeta={STATUS_META}
            resultLabels={{ created: 'shipments created', skipped: 'rows skipped' }}
            helpLines={[
              'Required: a registered truck and a valid loading date.',
              'Missing container size is inferred as LOOSE when no container number is present; otherwise it is left blank with a warning.',
              'Unmatched client, cargo, location, trailer and driver values are imported with warnings for later review.',
              'Repeat trucks (2+ loads in the same month) show as warnings — review before commit.',
            ]}
            onDone={loadBatches}
          />
        </Box>
        <Box sx={{ flex: 1 }}>
          <FleetOpsImport
            variant="card"
            color="secondary"
            icon={FactCheckIcon}
            title="Historical offloading import"
            templateUrl="/fleet/cargo/import/offloading/template"
            previewUrl="/fleet/cargo/import/offloading/preview"
            importUrl="/fleet/cargo/import/offloading"
            columns={OFFLOADING_COLUMNS}
            statusMeta={STATUS_META}
            resultLabels={{ created: 'shipments offloaded', skipped: 'rows skipped' }}
            helpLines={[
              'Required: Truck, shipment number, and offloaded date.',
              'Truck, trailer, and driver must match the existing shipment when provided.',
              'LOOSE cargo requires capacity / tonnage.',
              'Trucks offloaded 2+ times in one month are flagged as warnings.',
            ]}
            onDone={loadBatches}
          />
        </Box>
      </Stack>

      <Card sx={softCard}>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 1.5 }}>Recent import batches</Typography>
          {loadingBatches && <Typography variant="body2" color="text.secondary">Loading…</Typography>}
          {!loadingBatches && !batches.length && (
            <Typography variant="body2" color="text.secondary">No import batches yet.</Typography>
          )}
          <Stack spacing={1}>
            {batches.slice(0, 10).map((b) => (
              <Stack key={b.id} direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Chip size="small" label={b.kind} />
                <Chip size="small" color={b.status === 'COMMITTED' ? 'success' : b.status === 'FAILED' ? 'error' : 'default'} label={b.status} />
                <Typography variant="body2">{b.fileName || 'Import'}</Typography>
                <Typography variant="caption" color="text.secondary">{new Date(b.createdAt).toLocaleString()}</Typography>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
