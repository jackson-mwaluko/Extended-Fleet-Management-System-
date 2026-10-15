import { useCallback, useEffect, useState } from 'react';
import {
  Autocomplete, Box, Button, ButtonBase, IconButton, InputAdornment, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/SearchRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { useNavigate } from 'react-router-dom';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import { Deck, Glass, StatusPill, useDeck } from '../../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../../utils/prefetchRoute.js';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { shipmentRef, CARGO_ACTIVE } from './_shared.js';
import { useCargoMasters, useShipmentPoints } from './useCargoMasters.js';

// Compact KPI tile: icon on top, number, then label + hint.
function Tile({ icon: Icon, tone = 'info', label, hint, value, onClick }) {
  const d = useDeck();
  const color = d.tone(tone);
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        ...d.card, ...d.focus, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.25, width: '100%', textAlign: 'left',
        px: 1.5, py: 1.1, borderRadius: '14px',
        transition: 'border-color .15s ease, transform .15s ease',
        '&:hover': { transform: 'translateY(-1px)', borderColor: alpha(color, 0.45) },
      }}
    >
      <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
        <Icon sx={{ fontSize: 20 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="baseline" spacing={0.75}>
          <Typography sx={{ fontSize: d.fs(20), fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums', color: tone === 'error' ? 'error.main' : 'text.primary' }}>
            {value ?? '—'}
          </Typography>
          <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }} noWrap>{label}</Typography>
        </Stack>
        <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{hint}</Typography>
      </Box>
    </ButtonBase>
  );
}

const QUEUE_STATUSES = [
  { value: '', label: 'All active' },
  { value: 'ALLOCATED', label: 'Allocated' },
  { value: 'LOADED', label: 'Loaded' },
  { value: 'IN_TRANSIT', label: 'In transit' },
  { value: 'ARRIVED', label: 'Awaiting offload' },
];

const COUNT_QUERIES = {
  allocated: { status: 'ALLOCATED' },
  loaded: { status: 'LOADED' },
  inTransit: { status: 'IN_TRANSIT' },
  arrived: { status: 'ARRIVED' },
  review: { reviewRequired: 'true' },
};

export default function CargoDashboard() {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const { locations, clients } = useCargoMasters();

  const [stats, setStats] = useState({});
  const [page, setPage] = useState({ page: 0, pageSize: 25 });
  const [total, setTotal] = useState(0);
  const [queueLoading, setQueueLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [client, setClient] = useState(null);
  const [destination, setDestination] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');

  const { offloadingPoints: destinations, clients: clientOptions } = useShipmentPoints();

  // Debounce typing so every keystroke doesn't hit the API.
  useEffect(() => {
    const id = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  useEffect(() => { setPage((p) => ({ ...p, page: 0 })); }, [search, client, destination, statusFilter]);

  // Counts come from each query's meta.total so they are exact, not capped by a page size.
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const counts = await Promise.all([
        ...Object.values(COUNT_QUERIES).map((params) => api.get('/fleet/cargo/shipments', { params: { ...params, limit: 1 }, _silent: true })),
      ]);
      const next = Object.fromEntries(Object.keys(COUNT_QUERIES).map((key, i) => [key, counts[i].data.meta?.total ?? 0]));
      next.active = next.allocated + next.loaded + next.inTransit + next.arrived;
      setStats(next);
      setFailed(false);
    } catch {
      setStats({});
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Every active shipment (allocated, loaded, in transit), paged on the server.
  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/shipments', {
        params: {
          status: statusFilter || CARGO_ACTIVE.join(','),
          ...(search ? { search } : {}),
          ...(client?.id ? { clientId: client.id } : {}),
          ...(destination?.name ? { offloadingPoint: destination.name } : {}),
          page: page.page + 1,
          limit: page.pageSize,
        },
        _silent: true,
      });
      setRows(data.data || []);
      setTotal(data.meta?.total ?? 0);
    } catch {
      setRows([]);
      setTotal(0);
    } finally {
      setQueueLoading(false);
    }
  }, [page, search, client, destination, statusFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadQueue(); }, [loadQueue]);

  const refresh = () => { load(); loadQueue(); };
  const calm = !failed && !stats.review;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');
  const go = (path) => () => navigate(path);

  const columns = [
    { field: 'truckNumber', headerName: 'Truck', width: 120, renderCell: ({ value }) => <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{value || '—'}</Typography> },
    { field: 'clientName', headerName: 'Client', flex: 0.8, minWidth: 130, valueGetter: (v) => v || '—' },
    { field: 'shipmentNumber', headerName: 'Shipment', width: 150, valueGetter: (_v, r) => shipmentRef(r) },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 170, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
    { field: 'status', headerName: 'Status', width: 120, renderCell: ({ value }) => <CargoStatusChip status={value} /> },
    { field: 'allocationDate', headerName: 'Allocated', width: 110, valueGetter: (v) => (v ? new Date(v).toLocaleDateString() : '—') },
  ];

  return (
    <Deck label="Cargo dashboard">
      <Glass sx={{ mb: 1.25, borderRadius: '14px' }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" spacing={1} sx={{ px: 1.75, py: 1.1 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ minWidth: 0 }}>
            <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
              <InventoryIcon sx={{ fontSize: 20 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.2 }}>Cargo</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>
                {failed ? 'Loading and offloading for the fleet.' : (calm ? 'Nothing is flagged for review.' : 'A shipment variance needs a look.')}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap" useFlexGap>
            {!loading && !failed && <StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
            <Button size="small" variant="contained" disableElevation onClick={go('/fleet/cargo/allocate')} onPointerEnter={() => prefetchRoute('/fleet/cargo/allocate')} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>
              Allocate shipment
            </Button>
            <Button size="small" variant="outlined" onClick={go('/fleet/cargo/shipments')} onPointerEnter={() => prefetchRoute('/fleet/cargo/shipments')} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>
              All shipments
            </Button>
            <Tooltip title="Refresh">
              <span>
                <IconButton size="small" aria-label="Refresh cargo dashboard" onClick={refresh} disabled={loading} sx={{ width: 32, height: 32, border: 1, borderColor: 'divider', borderRadius: '8px' }}>
                  <RefreshIcon sx={{ fontSize: 17 }} />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
        </Stack>
      </Glass>

      {loading && stats.active == null ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(6, 1fr)' }, gap: 1.25 }}>
          {[0, 1, 2, 3, 4, 5].map((key) => <Skeleton key={key} variant="rounded" height={62} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : (
        <Stack spacing={1.5}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(6, minmax(0, 1fr))' }, gap: 1.25 }}>
            <Tile icon={LocalShippingIcon} label="Active" hint="Allocated · Loaded · Transit" value={stats.active} onClick={go('/fleet/cargo/shipments')} />
            <Tile icon={PendingActionsIcon} label="Awaiting load" hint="Allocated only" value={stats.allocated} onClick={go('/fleet/cargo/loading')} />
            <Tile icon={InventoryIcon} tone={live(stats.loaded, 'warning')} label="Loaded" hint="Not yet departed" value={stats.loaded} onClick={go('/fleet/cargo/offloading')} />
            <Tile icon={RouteIcon} label="In transit" hint="On the road" value={stats.inTransit} onClick={go('/fleet/cargo/offloading')} />
            <Tile icon={HourglassIcon} tone={live(stats.arrived, 'secondary')} label="Awaiting offload" hint="At destination" value={stats.arrived} onClick={go('/fleet/cargo/offloading')} />
            <Tile icon={WarningAmberIcon} tone={live(stats.review, 'error')} label="Needs review" hint="Variance flagged" value={stats.review} onClick={go('/fleet/cargo/shipments')} />
          </Box>

          <Glass sx={{ overflow: 'hidden', borderRadius: '14px' }}>
            <Box sx={{ px: 2, pt: 1.5, pb: 1 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Active shipments · {total}</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Every truck allocated, loaded or in transit. Open a row for the full record.</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '2fr 1fr 1fr 1fr' }, gap: 1, mt: 1.25 }}>
                <TextField
                  size="small"
                  placeholder="Search truck, client, shipment, driver or container"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                />
                <Autocomplete
                  size="small"
                  options={clientOptions}
                  value={client}
                  onChange={(_e, v) => setClient(v)}
                  getOptionLabel={(o) => o?.name || ''}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderOption={(props, o) => (
                    <li {...props} key={o.id}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 1 }}>
                        <span>{o.name}</span>
                        <Box component="span" sx={{ color: 'text.secondary', fontSize: 12 }}>{o.count}</Box>
                      </Box>
                    </li>
                  )}
                  renderInput={(params) => <TextField {...params} placeholder="All customers" />}
                />
                <Autocomplete
                  size="small"
                  options={destinations}
                  value={destination}
                  onChange={(_e, v) => setDestination(v)}
                  getOptionLabel={(o) => o?.name || ''}
                  isOptionEqualToValue={(a, b) => a.name === b.name}
                  renderOption={(props, o) => (
                    <li {...props} key={o.name}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 1 }}>
                        <span>{o.name}</span>
                        <Box component="span" sx={{ color: 'text.secondary', fontSize: 12 }}>{o.count}</Box>
                      </Box>
                    </li>
                  )}
                  renderInput={(params) => <TextField {...params} placeholder="All destinations" />}
                />
                <TextField select size="small" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} SelectProps={{ displayEmpty: true }}>
                  {QUEUE_STATUSES.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              </Box>
            </Box>
            {failed ? (
              <Stack alignItems="center" spacing={1.5} sx={{ py: 6 }}>
                <Typography sx={{ fontWeight: 700 }}>Could not load shipments.</Typography>
                <Button variant="contained" disableElevation onClick={refresh} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
              </Stack>
            ) : (
              <Box sx={{ height: 560 }}>
                <DataGrid
                  rows={rows}
                  columns={columns}
                  loading={queueLoading}
                  rowCount={total}
                  paginationMode="server"
                  paginationModel={page}
                  onPaginationModelChange={setPage}
                  pageSizeOptions={[25, 50, 100]}
                  rowHeight={46}
                  disableColumnMenu
                  getRowId={(r) => r.id}
                  disableRowSelectionOnClick
                  onRowClick={(p) => setDetailId(p.row.id)}
                  slots={{
                    noRowsOverlay: () => (
                      <Stack alignItems="center" justifyContent="center" sx={{ height: '100%' }}>
                        <Typography sx={{ fontWeight: 600, color: 'text.secondary' }}>{search || client || destination || statusFilter ? 'No shipments match these filters.' : 'No active shipments.'}</Typography>
                      </Stack>
                    ),
                  }}
                  sx={{
                    border: 0,
                    '& .MuiDataGrid-row': { cursor: 'pointer' },
                    '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
                    '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary' },
                  }}
                />
              </Box>
            )}
          </Glass>
        </Stack>
      )}

      <CargoShipmentDetail open={!!detailId} shipmentId={detailId} onClose={() => setDetailId(null)} onUpdated={refresh} locations={locations} clients={clients} />
    </Deck>
  );
}
