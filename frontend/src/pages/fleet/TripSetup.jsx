/*
 * Trip Setup: what is defined once, before trips and shipments run.
 *
 * Its tabs come from the sidebar (Clients, Cargo Types, Routes, Rates, Rules,
 * Import). Clients and Routes are their own pages; this page carries the other
 * four, at /fleet/setup/<tab>, each under the same plain title row.
 *
 * Places have no tab: they are the ends of routes, made when a route is saved
 * (or a new town is typed on a shipment). /fleet/setup/places goes to Routes.
 */
import { useState } from 'react';
import { Link as RouterLink, Navigate, useParams } from 'react-router-dom';
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import RequestQuoteIcon from '@mui/icons-material/RequestQuoteOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import DriveFolderUploadIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import { pageSx } from './_ui.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import { requireCompanyId, softCard } from './cargo/_shared.js';
import CargoTypes from './cargo/masters/CargoTypes.jsx';
import BulkTools from '../../components/common/BulkTools.jsx';
import CargoRates from './cargo/masters/CargoRates.jsx';
import CargoClients from './cargo/masters/CargoClients.jsx';
import CargoThresholds from './cargo/CargoThresholds.jsx';
import CargoImport from './cargo/CargoImport.jsx';

const MASTERS = ['fleet.cargo.settings', 'fleet.cargo.master'];
export const SETUP_TABS = {
  'cargo-types': { title: 'Cargo Types', subtitle: 'What you carry: the cargo descriptions offered on trips and shipments.', icon: CategoryIcon, perms: MASTERS },
  rates: { title: 'Rates', subtitle: 'The price per client, route and cargo type, applied when a shipment is allocated.', icon: RequestQuoteIcon, perms: MASTERS },
  rules: { title: 'Rules', subtitle: 'Default currency, tonnage variance tolerance, the transit warning and the monthly budget.', icon: TuneIcon, perms: ['fleet.cargo.settings'] },
  import: { title: 'Import', subtitle: 'Bring in places, historical loading and offloading sheets, and the names those sheets use for clients.', icon: DriveFolderUploadIcon, perms: ['fleet.cargo.import', 'fleet.cargo.settings', 'fleet.cargo.master'] },
};

function Title({ tab }) {
  const Icon = tab.icon;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.75, minWidth: 0 }}>
      <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{tab.title}</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{tab.subtitle}</Typography>
      </Box>
    </Stack>
  );
}

const panel = { ...softCard, p: { xs: 1.5, sm: 2.25 } };

export default function TripSetup() {
  const { tab: key } = useParams();
  const { can, loading } = useFleetPermissions();
  const companyId = requireCompanyId();
  const [mastersKey, setMastersKey] = useState(0);
  const bump = () => setMastersKey((k) => k + 1);
  const tab = SETUP_TABS[key];

  if (key === 'places') return <Navigate to="/fleet/routes" replace />;
  if (!tab) return <Navigate to="/fleet/clients" replace />;
  if (!loading && !tab.perms.some(can)) {
    return <Box sx={pageSx}><AccessDenied title="You do not have permission to change this part of trip setup." /></Box>;
  }

  return (
    <Box sx={pageSx}>
      <Title tab={tab} />
      {!companyId ? (
        <Card sx={panel}><Typography sx={{ color: 'text.secondary' }}>Pick a single company in the company switcher to change its trip setup.</Typography></Card>
      ) : (
        <>
          {key === 'cargo-types' && <Card sx={panel}><CargoTypes key={mastersKey} embedded onMutate={bump} /></Card>}
          {key === 'rates' && <Card sx={panel}><CargoRates key={mastersKey} embedded onMutate={bump} /></Card>}
          {key === 'rules' && (
            <Stack spacing={1.75}>
              <Card sx={panel}><CargoThresholds /></Card>
              <Card sx={{ ...panel, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><RouteIcon /></Box>
                <Box sx={{ flex: 1, minWidth: 220 }}>
                  <Typography sx={{ fontWeight: 850 }}>Overstay limits, rest stops and leg targets</Typography>
                  <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>These differ by route, so each is set on its route: how long a truck may stay at each stop, where it rests and refuels, and how long each leg should take (TAT).</Typography>
                </Box>
                <Button component={RouterLink} to="/fleet/routes" variant="outlined" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Open Routes</Button>
              </Card>
            </Stack>
          )}
          {key === 'import' && (
            <Stack spacing={1.75}>
              {can('fleet.cargo.import') && <CargoImport />}
              {(can('fleet.cargo.settings') || can('fleet.cargo.master')) && (
                <Card sx={{ ...panel, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                  <Box sx={{ flex: 1, minWidth: 240 }}>
                    <Typography sx={{ fontWeight: 850 }}>Places from Excel</Typography>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Loading and offloading points in bulk (name, country, type). Routes then pick them by name; places already listed are skipped.</Typography>
                  </Box>
                  <BulkTools label="places" templateUrl="/fleet/cargo/locations/import/template" importUrl="/fleet/cargo/locations/import" canImport buttonSx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700 }} />
                </Card>
              )}
              {can('fleet.cargo.settings') && (
                <Card sx={panel}>
                  <Typography sx={{ fontWeight: 850, mb: 0.25 }}>Client names in imported sheets</Typography>
                  <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1.5 }}>When a spreadsheet spells a client differently, map that spelling to the client here so the import finds them.</Typography>
                  <CargoClients key={mastersKey} embedded onMutate={bump} />
                </Card>
              )}
            </Stack>
          )}
        </>
      )}
    </Box>
  );
}
