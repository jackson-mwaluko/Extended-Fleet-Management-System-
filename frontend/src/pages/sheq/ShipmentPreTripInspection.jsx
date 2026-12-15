import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApiData } from '../../api/useApiData.js';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import PreTripInspectionDialog from '../fleet/cargo/PreTripInspectionDialog.jsx';

export default function ShipmentPreTripInspection() {
  const { shipmentId } = useParams();
  const navigate = useNavigate();
  const permissions = useFleetPermissions();
  const canInspect = permissions.can('fleet.safety.inspect');
  const shipment = useApiData(`/fleet/cargo/shipments/${shipmentId}`, { enabled: canInspect });
  const trip = shipment.data;

  return (
    <Box sx={{ maxWidth: 680, mx: 'auto', p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h5" fontWeight={800}>Pre-trip safety inspection</Typography>
        {permissions.loading || shipment.loading ? <CircularProgress size={24} aria-label="Loading shipment" /> : null}
        {!permissions.loading && !canInspect && <Alert severity="error">Your account cannot perform pre-trip inspections.</Alert>}
        {shipment.error && <Alert severity="error">{shipment.error}</Alert>}
        {trip?.safetyCleared && <Alert severity="success">Pre-trip inspection passed for {trip.shipmentNumber || trip.number}.</Alert>}
        <Button component={Link} to="/sheq/fleet-safety" size="small" sx={{ alignSelf: 'flex-start' }}>Back to Fleet Safety</Button>
      </Stack>
      {trip && !trip.safetyCleared && <PreTripInspectionDialog trip={trip} onClose={() => navigate('/sheq/fleet-safety')} onSaved={() => shipment.refresh()} />}
    </Box>
  );
}
