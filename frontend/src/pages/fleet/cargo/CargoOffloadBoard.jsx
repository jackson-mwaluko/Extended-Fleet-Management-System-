import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Autocomplete, Box, Button, ButtonBase, Card, InputAdornment,
  MenuItem, Select, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ExpandMoreIcon from '@mui/icons-material/ExpandMoreRounded';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import DriverCargoRegister from './DriverCargoRegister.jsx';
import { softCard, shipmentRef, fmtDate, cargoStatusColor, CARGO_STATUS_LABELS } from './_shared.js';
import { useCargoMasters, useShipmentPoints } from './useCargoMasters.js';

// "PENDING" = everything loaded but not yet offloaded (LOADED + IN_TRANSIT + ARRIVED).
const VIEWS = [
  { key: 'PENDING', label: 'Not offloaded', hint: 'All loaded trucks', icon: InventoryIcon, tone: 'warning' },
  { key: 'LOADED', label: 'Loaded', hint: 'At loading point', icon: LocalShippingIcon, tone: 'warning' },
  { key: 'IN_TRANSIT', label: 'In transit', hint: 'On the road', icon: RouteIcon, tone: 'primary' },
  { key: 'ARRIVED', label: 'Awaiting offload', hint: 'At destination', icon: HourglassIcon, tone: 'secondary' },
  { key: 'OFFLOADED', label: 'Offloaded', hint: 'Delivered', icon: TaskAltIcon, tone: 'success' },
];

const STATUS_LABELS = CARGO_STATUS_LABELS;

function viewParams(view) {
  return view === 'PENDING' ? { awaitingOffload: 'true' } : { status: view };
}

function daysSince(value) {
  if (!value) return null;
  const ms = Date.now() - new Date(value).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86400000)) : null;
}

function ViewTile({ view, count, selected, onClick }) {
  const t = useTheme();
  const color = t.palette[view.tone]?.main || t.palette.primary.main;
  const Icon = view.icon;
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={selected}
      sx={{
        display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.25, textAlign: 'left',
        px: 1.5, py: 1.1, borderRadius: '14px', border: '1px solid',
        borderColor: selected ? alpha(color, 0.55) : 'divider',
        bgcolor: selected ? alpha(color, 0.07) : 'background.paper',
        boxShadow: selected ? `0 0 0 3px ${alpha(color, 0.12)}` : 'none',
        transition: 'border-color .15s ease, background-color .15s ease',
        '&:hover': { borderColor: alpha(color, 0.45) },
      }}
    >
      <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}>
        <Icon sx={{ fontSize: 20 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="baseline" spacing={0.75}>
          {count == null
            ? <Skeleton width={36} height={26} />
            : <Typography sx={{ fontSize: 20, fontWeight: 750, lineHeight: 1.15, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{count}</Typography>}
          <Typography sx={{ fontSize: 13, fontWeight: 700 }} noWrap>{view.label}</Typography>
        </Stack>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{view.hint}</Typography>
      </Box>
    </ButtonBase>
  );
}

function StatusSelect({ row, canTransit, onChange }) {
  const t = useTheme();
  const color = cargoStatusColor(row.status);
  const main = color !== 'default' ? t.palette[color].main : t.palette.text.secondary;
  if (row.status === 'OFFLOADED' || row.status === 'CLOSED') {
    return <Typography sx={{ fontSize: 13, fontWeight: 700, color: main }}>{STATUS_LABELS[row.status] || 'Closed'}</Typography>;
  }
  const options = {
    LOADED: ['LOADED', ...(canTransit ? ['IN_TRANSIT'] : []), 'ARRIVED', 'OFFLOADED'],
    IN_TRANSIT: ['IN_TRANSIT', 'ARRIVED', 'OFFLOADED'],
    ARRIVED: ['ARRIVED', 'OFFLOADED'],
  }[row.status] || [row.status];
  return (
    <Select
      size="small"
      value={row.status}
      onChange={(e) => onChange(row, e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      sx={{
        minWidth: 130,
        height: 30,
        fontSize: 13,
        fontWeight: 700,
        color: main,
        bgcolor: alpha(main, 0.1),
        borderRadius: 2,
        '& .MuiOutlinedInput-notchedOutline': { border: 0 },
        '& .MuiSelect-icon': { color: main },
      }}
    >
      {options.map((s) => (
        <MenuItem key={s} value={s} sx={{ fontSize: 13, fontWeight: 600 }}>
          {s === 'OFFLOADED' ? 'Offloaded…' : STATUS_LABELS[s]}
        </MenuItem>
      ))}
    </Select>
  );
}

export default function CargoOffloadBoard() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const { locations, clients } = useCargoMasters();
  const [view, setView] = useState('PENDING');
  const [counts, setCounts] = useState({});
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState({ page: 0, pageSize: 25 });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [client, setClient] = useState(null);
  const [destination, setDestination] = useState(null);
  const [detail, setDetail] = useState(null);

  const canTransit = can('fleet.cargo.transit');
  const { offloadingPoints: destinations, clients: clientOptions } = useShipmentPoints();

  // Debounce typing so every keystroke doesn't hit the API.
  useEffect(() => {
    const id = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  useEffect(() => { setPage((p) => ({ ...p, page: 0 })); }, [view, search, client, destination]);

  const filterParams = useMemo(() => {
    const p = {};
    if (search) p.search = search;
    if (client?.id) p.clientId = client.id;
    if (destination?.name) p.offloadingPoint = destination.name;
    return p;
  }, [search, client, destination]);

  const loadCounts = useCallback(async () => {
    const entries = await Promise.all(VIEWS.map(async (v) => {
      try {
        const { data } = await api.get('/fleet/cargo/shipments', { params: { ...viewParams(v.key), ...filterParams, limit: 1 }, _silent: true });
        return [v.key, data.meta?.total ?? 0];
      } catch {
        return [v.key, 0];
      }
    }));
    setCounts(Object.fromEntries(entries));
  }, [filterParams]);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/shipments', {
        params: { ...viewParams(view), ...filterParams, page: page.page + 1, limit: page.pageSize },
        _silent: true,
      });
      setRows(data.data || []);
      setTotal(data.meta?.total ?? 0);
    } catch {
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [view, filterParams, page]);

  useEffect(() => { loadRows(); }, [loadRows]);
  useEffect(() => { loadCounts(); }, [loadCounts]);

  const refresh = () => { loadRows(); loadCounts(); };

  const changeStatus = async (row, next) => {
    if (next === row.status) return;
    if (next === 'OFFLOADED') {
      setDetail({ id: row.id, action: 'offload' });
      return;
    }
    const step = { IN_TRANSIT: ['start-transit', 'is now in transit'], ARRIVED: ['arrive', 'is awaiting offload'] }[next];
    if (!step) return;
    try {
      await api.post(`/fleet/cargo/shipments/${row.id}/${step[0]}`, {}, { _silent: true });
      toast.success(`${row.truckNumber || shipmentRef(row)} ${step[1]}`);
      refresh();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update status');
    }
  };

  const pending = view !== 'OFFLOADED';
  const columns = useMemo(() => [
    {
      field: 'truckNumber',
      headerName: 'Truck',
      width: 120,
      renderCell: ({ value }) => <Typography sx={{ fontWeight: 750, fontSize: 13.5 }}>{value || '—'}</Typography>,
    },
    { field: 'clientName', headerName: 'Client', flex: 0.8, minWidth: 140, valueGetter: (v) => v || '—' },
    { field: 'shipmentNumber', headerName: 'Shipment', width: 150, valueGetter: (_v, r) => shipmentRef(r) },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 170, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
    { field: 'containerSize', headerName: 'Size', width: 75 },
    pending
      ? {
        field: 'loadedAt',
        headerName: 'Loaded',
        width: 150,
        valueGetter: (_v, r) => r.durations?.loadingDate,
        renderCell: ({ value }) => {
          const days = daysSince(value);
          return (
            <Stack justifyContent="center" sx={{ height: '100%', lineHeight: 1.2 }}>
              <Typography sx={{ fontSize: 12.5 }}>{value ? new Date(value).toLocaleDateString() : '—'}</Typography>
              {days != null && <Typography sx={{ fontSize: 11.5, color: days > 7 ? 'error.main' : 'text.secondary' }}>{days === 0 ? 'Today' : `${days} day${days === 1 ? '' : 's'} ago`}</Typography>}
            </Stack>
          );
        },
      }
      : { field: 'offloadedAt', headerName: 'Offloaded', width: 170, valueGetter: (_v, r) => fmtDate(r.durations?.offloadedDate) },
    {
      field: 'status',
      headerName: 'Status',
      width: 160,
      sortable: false,
      renderCell: ({ row }) => <StatusSelect row={row} canTransit={canTransit} onChange={changeStatus} />,
    },
    ...(pending ? [{
      field: 'action',
      headerName: '',
      width: 110,
      sortable: false,
      renderCell: ({ row }) => (
        <Button
          size="small"
          variant="contained"
          color="success"
          disableElevation
          onClick={(e) => { e.stopPropagation(); setDetail({ id: row.id, action: 'offload' }); }}
          sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700 }}
        >
          Offload
        </Button>
      ),
    }] : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [pending, canTransit]);

  const activeView = VIEWS.find((v) => v.key === view);

  return (
    <Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(5, minmax(0, 1fr))' }, gap: 1.25, mb: 1.5 }}>
        {VIEWS.map((v) => (
          <ViewTile key={v.key} view={v} count={counts[v.key]} selected={view === v.key} onClick={() => setView(v.key)} />
        ))}
      </Box>

      <Card sx={{ ...softCard, borderRadius: '14px', p: 1.25, mb: 1.5 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '2fr 1fr 1fr 1fr' }, gap: 1.25 }}>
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
            renderInput={(params) => <TextField {...params} placeholder="All clients" />}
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
          <TextField select size="small" value={view} onChange={(e) => setView(e.target.value)}>
            {VIEWS.map((v) => <MenuItem key={v.key} value={v.key}>{v.label}</MenuItem>)}
          </TextField>
        </Box>
      </Card>

      <Card sx={{ ...softCard, borderRadius: '14px', overflow: 'hidden' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2, pt: 1.5, pb: 1 }}>
          <Box>
            <Typography sx={{ fontWeight: 750 }}>{activeView?.label}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
              {pending
                ? 'Open a truck or press Offload to record delivery. Use the status dropdown to move a truck along.'
                : 'Trucks already offloaded. Open a row for the full record or to upload POD.'}
            </Typography>
          </Box>
          <Button size="small" onClick={refresh} disabled={loading} sx={{ textTransform: 'none', fontWeight: 700 }}>Refresh</Button>
        </Stack>
        <Box sx={{ height: 560 }}>
          <DataGrid
            rows={rows}
            columns={columns}
            loading={loading}
            rowCount={total}
            paginationMode="server"
            paginationModel={page}
            onPaginationModelChange={setPage}
            pageSizeOptions={[25, 50, 100]}
            getRowId={(r) => r.id}
            disableRowSelectionOnClick
            disableColumnMenu
            rowHeight={56}
            onRowClick={(p) => setDetail({ id: p.row.id, action: pending ? 'offload' : null })}
            localeText={{ noRowsLabel: pending ? 'No loaded trucks waiting to offload' : 'No offloaded trucks match these filters' }}
            sx={{
              border: 0,
              '& .MuiDataGrid-row': { cursor: 'pointer' },
              '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center' },
              '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
              '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary' },
            }}
          />
        </Box>
      </Card>

      <Accordion disableGutters TransitionProps={{ unmountOnExit: true }} sx={{ ...softCard, borderRadius: '14px !important', mt: 1.5, '&:before': { display: 'none' } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography sx={{ fontWeight: 700 }}>Driver offloading submissions</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <DriverCargoRegister stage="offloading" />
        </AccordionDetails>
      </Accordion>

      <CargoShipmentDetail
        open={!!detail}
        shipmentId={detail?.id}
        onClose={() => setDetail(null)}
        onUpdated={refresh}
        locations={locations}
        clients={clients}
        defaultAction={detail?.action}
      />
    </Box>
  );
}
