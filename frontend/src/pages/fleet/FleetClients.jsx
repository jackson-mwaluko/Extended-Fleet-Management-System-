import { Box } from '@mui/material';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import CargoClientRegister from './cargo/masters/CargoClientRegister.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';

export default function FleetClients() {
  const { canAny, loading } = useFleetPermissions();
  const allowed = canAny('fleet.trip.create', 'fleet.cargo.master', 'fleet.cargo.settings');

  if (!loading && !allowed) {
    return <Box sx={pageSx}><AccessDenied title="You do not have permission to manage or view clients." /></Box>;
  }

  return (
    <Box sx={pageSx}>
      <Deck label="Clients">
        <Hero
          compact
          kicker="Fleet"
          title="Clients"
          lede="Register and import the clients trips are assigned to."
          status={<StatusPill label="Ready" tone="info" />}
        />
        <CargoClientRegister />
      </Deck>
    </Box>
  );
}
