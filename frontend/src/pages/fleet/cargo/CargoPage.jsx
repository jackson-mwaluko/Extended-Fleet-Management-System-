import { Box } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { useLocation } from 'react-router-dom';
import { pageSx, PageHero } from '../_ui.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import AccessDenied from '../../../navigation/AccessDenied.jsx';
import CargoDashboard from './CargoDashboard.jsx';
import CargoAllocate from './CargoAllocate.jsx';
import CargoWorkflowQueue from './CargoWorkflowQueue.jsx';
import CargoOffloadBoard from './CargoOffloadBoard.jsx';
import CargoShipments from './CargoShipments.jsx';
import CargoReports from './CargoReports.jsx';
import CargoImport from './CargoImport.jsx';
import CargoSettings from './CargoSettings.jsx';
import CargoAnalytics from './CargoAnalytics.jsx';

const VIEWS = {
  '/fleet/cargo': {
    title: 'Cargo Dashboard',
    subtitle: 'Loading & offloading operations overview',
    perm: 'fleet.cargo.view',
    View: CargoDashboard,
  },
  '/fleet/cargo/allocate': {
    title: 'Allocate Shipment',
    subtitle: 'Assign truck, trailer, driver and route',
    perm: 'fleet.cargo.allocate',
    View: CargoAllocate,
  },
  '/fleet/cargo/loading': {
    title: 'Record Loading',
    subtitle: 'Record load against allocated shipments',
    perm: 'fleet.cargo.loading.all',
    View: () => (
      <CargoWorkflowQueue
        status="ALLOCATED"
        driverStage="loading"
        title="Select an allocated shipment, then record loading details from the detail panel."
        emptyHint="No allocated shipments waiting for loading"
      />
    ),
  },
  '/fleet/cargo/offloading': {
    title: 'Record Offloading',
    subtitle: 'Every loaded truck waiting to offload. Search, filter, then record delivery',
    perm: 'fleet.cargo.offloading.all',
    View: CargoOffloadBoard,
  },
  '/fleet/cargo/shipments': {
    title: 'Truck movements',
    subtitle: 'Cargo movements by truck number',
    perm: 'fleet.cargo.view',
    View: CargoShipments,
  },
  '/fleet/cargo/reports/loading': {
    title: 'Loading Report',
    subtitle: 'Shipments with loading recorded',
    perm: 'fleet.cargo.report',
    View: CargoReports,
  },
  '/fleet/cargo/reports/offloading': {
    title: 'Offloading Report',
    subtitle: 'Shipments with offloading recorded',
    perm: 'fleet.cargo.report',
    View: CargoReports,
  },
  '/fleet/cargo/reports/detention': {
    title: 'Detention Report',
    subtitle: 'Detention charges by shipment',
    perm: 'fleet.cargo.report',
    View: CargoReports,
  },
  '/fleet/cargo/reports/repeat-trucks': {
    title: 'Repeat Trucks',
    subtitle: 'Trucks with multiple loads or offloads in a month',
    perm: 'fleet.cargo.report',
    View: CargoReports,
  },
  '/fleet/cargo/import': {
    title: 'Historical Import',
    subtitle: 'Dry-run and commit historical spreadsheets',
    perm: 'fleet.cargo.import',
    View: CargoImport,
  },
  '/fleet/cargo/clients': {
    title: 'Cargo Settings',
    subtitle: 'Dropdowns, rates and thresholds',
    perm: 'fleet.cargo.settings',
    View: () => <CargoSettings defaultTab="clients" />,
  },
  '/fleet/cargo/cargo-types': {
    title: 'Cargo Settings',
    subtitle: 'Dropdowns, rates and thresholds',
    perm: 'fleet.cargo.settings',
    View: () => <CargoSettings defaultTab="cargo-types" />,
  },
  '/fleet/cargo/locations': {
    title: 'Cargo Settings',
    subtitle: 'Dropdowns, rates and thresholds',
    perm: 'fleet.cargo.settings',
    View: () => <CargoSettings defaultTab="locations" />,
  },
  '/fleet/cargo/rates': {
    title: 'Cargo Settings',
    subtitle: 'Dropdowns, rates and thresholds',
    perm: 'fleet.cargo.settings',
    View: () => <CargoSettings defaultTab="rates" />,
  },
  '/fleet/cargo/analytics': {
    title: 'Cargo Analytics',
    subtitle: 'Revenue against target, loading vs offloading, and tonnage variance by officer',
    perm: 'fleet.cargo.report',
    View: CargoAnalytics,
  },
  '/fleet/cargo/settings': {
    title: 'Cargo Settings',
    subtitle: 'Dropdowns, rates and thresholds',
    perm: 'fleet.cargo.settings',
    View: CargoSettings,
  },
};

export default function CargoPage() {
  const { pathname } = useLocation();
  const { can, loading } = useFleetPermissions();
  const meta = VIEWS[pathname] || VIEWS['/fleet/cargo'];
  const { View } = meta;

  if (!loading && meta.perm && !can(meta.perm)) {
    return (
      <Box sx={pageSx}>
        <AccessDenied title="You do not have permission to view this cargo screen." />
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      {pathname !== '/fleet/cargo' && <PageHero title={meta.title} subtitle={meta.subtitle} icon={LocalShippingIcon} compact />}
      {pathname.startsWith('/fleet/cargo/reports') ? <View pathname={pathname} /> : <View />}
    </Box>
  );
}
