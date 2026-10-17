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
  { key: 'client', label: 'Client' },
  { key: 'route', label: 'Route' },
  { key: 'direction', label: 'Dir' },
  { key: 'loadingPoint', label: 'Loading' },
  { key: 'destination', label: 'Destination' },
  { key: 'cargoDescription', label: 'Cargo' },
  { key: 'loadingDate', label: 'Loaded' },
  { key: 'actualTonnage', label: 'Tonnage' },
  { key: 'rate', label: 'Rate' },
  { key: 'currency', label: 'Currency' },
  { key: 'revenue', label: 'Revenue' },
];

const OFFLOADING_COLUMNS = [
  { key: 'truckRegistration', label: 'Truck', bold: true },
  { key: 'trailerRegistration', label: 'Trailer' },
  { key: 'driverName', label: 'Driver' },
  { key: 'client', label: 'Client' },
  { key: 'cargoDescription', label: 'Cargo' },
  { key: 'loadingPoint', label: 'Loading' },
  { key: 'offloadingPoint', label: 'Offload pt' },
  { key: 'direction', label: 'Dir' },
  { key: 'offloadedDate', label: 'Offloaded' },
  { key: 'deliveredTonnage', label: 'Tonnage' },
  { key: 'rate', label: 'Rate' },
  { key: 'currency', label: 'Currency' },
  { key: 'actualRevenue', label: 'Revenue' },
  { key: 'shipmentNumber', label: 'Shipment' },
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
        <strong>Order:</strong> commit <strong>loading</strong> import first (creates LOADED shipments), then <strong>offloading</strong> import (links to those trips).
        For live work use <strong>Record Loading</strong> / <strong>Record Offloading</strong> — search truck or shipment, open the row, save delivery details.
        Templates: preview (no writes) → import selected rows.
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
              'Requires committed loading data: each row must match a LOADED/IN_TRANSIT trip for the same truck (client + route; shipment # optional).',
              'Required columns: truck and offloaded date. LOOSE cargo needs capacity / tonnage.',
              'If preview says "import loading first", run historical loading import and commit before offloading.',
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
