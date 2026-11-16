import { Box } from '@mui/material';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useNavigate } from 'react-router-dom';
import ClientsBoard from '../../components/fleet/ClientsBoard.jsx';
import { pageSx } from './_ui.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';

export default function FleetClients() {
  const { canAny, loading } = useFleetPermissions();
  const allowed = canAny('fleet.trip.create', 'fleet.cargo.master', 'fleet.cargo.settings');
  const navigate = useNavigate();

  if (!loading && !allowed) {
    return <Box sx={pageSx}><AccessDenied title="You do not have permission to manage or view clients." /></Box>;
  }

  return (
    <Box sx={pageSx}>
      <Deck label="Clients">
        <ClientsBoard onOpenTrips={(client) => navigate(`/fleet/trips?client=${encodeURIComponent(client.name)}`)} />
      </Deck>
    </Box>
  );
}
