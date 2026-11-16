import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, Collapse, Divider, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, MenuItem, Typography, CircularProgress,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import { alpha } from '@mui/material/styles';
import { DataGrid, GridToolbarColumnsButton } from '@mui/x-data-grid';
import { api, downloadFile } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import CargoStatusChip from './CargoStatusChip.jsx';
import { btnSx, softCard } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';

const DEFAULT_LOADING_COLUMNS = {
  truck: 120, client: 105, route: 150, direction: 85, tat: 55,
  actualTonnage: 75, loadingDate: 165, status: 115, expectedRevenue: 145,
};

function LoadingColumnsToolbar() {
  return <Box sx={{ px: 1, py: 0.5 }}><GridToolbarColumnsButton /></Box>;
}

const metricCardSx = { flex: '1 1 170px', p: 1.5, borderRadius: '12px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' };

function RepeatTruckRow({ row }) {
  const [open, setOpen] = useState(false);
  const trips = row.tripDetails || [];
  return <>
    <TableRow hover onClick={() => setOpen((value) => !value)} sx={{ cursor: 'pointer', '& > *': { borderBottom: open ? 0 : undefined } }}>
      <TableCell padding="checkbox"><IconButton size="small" aria-label={open ? 'Collapse truck details' : 'Expand truck details'}>{open ? <KeyboardArrowDownIcon /> : <KeyboardArrowRightIcon />}</IconButton></TableCell>
      <TableCell>
        <Stack direction="row" spacing={1} alignItems="center"><LocalShippingIcon color="primary" fontSize="small" /><Typography fontWeight={900}>{row.truck}</Typography></Stack>
        <Typography variant="caption" color="text.secondary">{row.period}</Typography>
      </TableCell>
      <TableCell sx={{ minWidth: 230 }}>
        <Stack direction="row" gap={0.6} flexWrap="wrap">
          {(row.clientBreakdown || []).map((client) => <Chip key={client.name} size="small" variant="outlined" color="primary" label={`${client.name} · ${client.trips} trip${client.trips === 1 ? '' : 's'}`} />)}
        </Stack>
      </TableCell>
      <TableCell align="center"><Typography variant="h6" fontWeight={900}>{row.totalTrips}</Typography><Typography variant="caption" color="text.secondary">trip{row.totalTrips === 1 ? '' : 's'}</Typography></TableCell>
      <TableCell><Stack direction="row" gap={0.6} flexWrap="wrap"><Chip size="small" color="success" label={`${row.loadCount} loads`} /><Chip size="small" color="info" variant="outlined" label={`${row.offloadCount} offloads`} /></Stack></TableCell>
      <TableCell sx={{ minWidth: 190 }}><Stack direction="row" spacing={0.75} alignItems="center"><PersonIcon fontSize="small" color="action" /><Box><Typography variant="body2" fontWeight={800}>{row.driverCount || 0} driver{row.driverCount === 1 ? '' : 's'}</Typography><Typography variant="caption" color="text.secondary">{row.drivers}</Typography></Box></Stack></TableCell>
      <TableCell>{row.pendingOffload ? <Chip size="small" color="warning" label={`${row.pendingOffload} awaiting offload`} /> : <Chip size="small" color="success" variant="outlined" label="Balanced" />}</TableCell>
    </TableRow>
    <TableRow>
      <TableCell colSpan={7} sx={{ py: 0, bgcolor: 'action.hover' }}>
        <Collapse in={open} timeout="auto" unmountOnExit>
          <Box sx={{ p: { xs: 1.5, md: 2.5 } }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1} sx={{ mb: 1.5 }}>
              <Box><Typography fontWeight={900}>Trips made by {row.truck}</Typography><Typography variant="body2" color="text.secondary">Driver, route, load/offload dates and tonnage for the selected period.</Typography></Box>
              <Chip size="small" label={`${row.customerCount || 0} client${row.customerCount === 1 ? '' : 's'} · ${row.totalTrips} trips`} />
            </Stack>
            <Stack spacing={1.25}>
              {trips.map((trip) => (
                <Card key={trip.id} variant="outlined" sx={{ p: 1.5, borderRadius: '12px' }}>
                  <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} divider={<Divider orientation="vertical" flexItem />}>
                    <Box sx={{ minWidth: 190 }}><Typography fontWeight={900}>{trip.shipmentNumber}</Typography><Typography variant="body2" color="primary.main" fontWeight={700}>{trip.client}</Typography>{trip.trailer && <Typography variant="caption" color="text.secondary">Trailer {trip.trailer}</Typography>}</Box>
                    <Box sx={{ flex: 1, minWidth: 180 }}><Typography variant="caption" color="text.secondary">Route</Typography><Typography variant="body2" fontWeight={700}>{trip.route}</Typography></Box>
                    <Box sx={{ minWidth: 210 }}><Typography variant="caption" color="text.secondary">Driver</Typography><Typography variant="body2" fontWeight={800}>{trip.driver?.name || 'Not assigned'}</Typography>{trip.driver && <Typography variant="caption" color="text.secondary" display="block">{[trip.driver.employeeNo, trip.driver.phone].filter(Boolean).join(' · ') || 'No contact details'}</Typography>}{trip.driver?.licenceNumber && <Typography variant="caption" color="text.secondary" display="block">Licence {trip.driver.licenceNumber}{trip.driver.licenceClass ? ` · Class ${trip.driver.licenceClass}` : ''}{trip.driver.licenceExpiry ? ` · expires ${trip.driver.licenceExpiry}` : ''}</Typography>}</Box>
                    <Box sx={{ minWidth: 170 }}><Typography variant="caption" color="text.secondary">Movement</Typography><Typography variant="body2">Loaded: <b>{trip.loadingDate || 'Pending'}</b></Typography><Typography variant="body2">Offloaded: <b>{trip.offloadingDate || 'Pending'}</b></Typography><Typography variant="caption" color="text.secondary">{trip.loadedTonnes ?? '—'} t loaded · {trip.offloadedTonnes ?? '—'} t offloaded</Typography></Box>
                    <Box sx={{ minWidth: 115 }}><CargoStatusChip status={trip.status} /></Box>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Box>
        </Collapse>
      </TableCell>
    </TableRow>
  </>;
}

const DEFAULT_OFFLOADING_COLUMNS = {
  truck: 120, client: 105, route: 150, direction: 85, tat: 55,
  deliveredTonnage: 75, offloadedDate: 165, status: 115, varianceTonnage: 115, actualRevenue: 145,
};

const REPORT_CONFIG = {
  '/fleet/cargo/reports/loading': {
    kind: 'loading',
    defaultStatus: 'LOADED',
    subtitle: 'Export loading records with tonnage, seal and expected revenue.',
    showShipments: false,
  },
  '/fleet/cargo/reports/offloading': {
    kind: 'offloading',
    defaultStatus: 'OFFLOADED',
    subtitle: 'Export offloading records with variance, revenue and repeat-truck flags.',
    showShipments: false,
  },
  '/fleet/cargo/reports/detention': {
    kind: 'detention',
    defaultStatus: '',
    subtitle: 'Export detention charges by shipment.',
    showShipments: false,
  },
  '/fleet/cargo/reports/repeat-trucks': {
    kind: 'repeat-trucks',
    defaultStatus: '',
    subtitle: 'Trucks loaded or offloaded 2+ times in the selected period. Click a truck to inspect its trips, routes and drivers.',
    showShipments: false,
  },
};

export default function CargoReports({ pathname, hideSubtitle = false }) {
  const cfg = REPORT_CONFIG[pathname] || REPORT_CONFIG['/fleet/cargo/reports/loading'];
  const isMovementReport = ['loading', 'offloading'].includes(cfg.kind);
  const defaultColumns = cfg.kind === 'offloading' ? DEFAULT_OFFLOADING_COLUMNS : DEFAULT_LOADING_COLUMNS;
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const { clients, locations } = useCargoMasters();
  const [detailId, setDetailId] = useState(null);
  const [status, setStatus] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [columnVisibility, setColumnVisibility] = useState({});
  const previewRequest = useRef(0);
  const [reviewRequired, setReviewRequired] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [clientId, setClientId] = useState('');
  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setStatus('');
    setColumnVisibility({});
    setDetailId(null);
    setClientId('');
  }, [cfg.kind]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadingColumns = useMemo(() => (preview?.columns || []).map((c) => ({
    field: c.key, headerName: c.header,
    width: Math.max(100, c.width * 8),
    ...(defaultColumns[c.key] ? { minWidth: defaultColumns[c.key], flex: c.key === 'route' ? 1.5 : 1 } : {}),
    ...(c.key === 'varianceTonnage' ? { description: 'Loaded tonnes minus offloaded tonnes. Positive = shortage; negative = excess.' } : {}),
    ...(c.key === 'deliveredTonnage' ? { description: 'Actual offloaded tonnes' } : {}),
    ...(c.key === 'offloadedDate' ? { description: 'Offloading date' } : {}),
    ...(c.key === 'tat' ? { description: 'Days from loading to offloading' } : {}),
    ...(c.key === 'status' ? { renderCell: ({ value }) => <CargoStatusChip status={value} /> } : {}),
  })), [preview?.columns, defaultColumns]);
  const loadingVisibility = useMemo(() => ({
    ...Object.fromEntries(loadingColumns.map((c) => [c.field, c.field in defaultColumns])),
    ...columnVisibility,
  }), [loadingColumns, columnVisibility, defaultColumns]);

  const params = useMemo(() => {
    const p = {};
    if (dateFrom) p.dateFrom = dateFrom;
    if (dateTo) p.dateTo = dateTo;
    if (clientId) p[isMovementReport ? 'client' : 'clientId'] = clientId;
    if (isMovementReport) {
      if (status) p.status = status;
      if (search) p.search = search;
      if (reviewRequired) p.reviewRequired = reviewRequired;
    }
    return p;
  }, [dateFrom, dateTo, clientId, isMovementReport, status, search, reviewRequired]);

  const loadPreview = useCallback(async () => {
    const request = ++previewRequest.current;
    setLoadingPreview(true);
    try {
      const { data } = await api.get(`/fleet/cargo/reports/${cfg.kind}/preview`, { params });
      if (request === previewRequest.current) setPreview(data.data);
    } catch (e) {
      if (request === previewRequest.current) {
        setPreview(null);
        toast.error(e.response?.data?.message || 'Could not load report preview');
      }
    } finally {
      if (request === previewRequest.current) setLoadingPreview(false);
    }
  }, [cfg.kind, params, toast]);

  useEffect(() => { loadPreview(); }, [loadPreview]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams(params).toString();
      const url = `/fleet/cargo/reports/${cfg.kind}/export${qs ? `?${qs}` : ''}`;
      await downloadFile(url, `cargo-${cfg.kind}.xlsx`);
      toast.success('Report downloaded');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Box>
      {!hideSubtitle && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{cfg.subtitle}</Typography>}

      <Card sx={{ ...softCard, p: 2, mb: 2 }}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap">
            <TextField label="From date" type="date" size="small" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 160 }} />
            <TextField label="To date" type="date" size="small" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 160 }} />
            {cfg.kind !== 'repeat-trucks' && (
              <TextField select label="Client" size="small" value={clientId} onChange={(e) => setClientId(e.target.value)} sx={{ minWidth: 200 }}>
                <MenuItem value="">All clients</MenuItem>
                {isMovementReport
                  ? [...new Set([...(preview?.clientNames || []), ...(clientId ? [clientId] : [])])].map((name) => <MenuItem key={name} value={name}>{name}</MenuItem>)
                  : clients.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
            )}
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            {can('fleet.cargo.export') && (
              <Button variant="contained" startIcon={exporting ? <CircularProgress size={18} color="inherit" /> : <DownloadIcon />} sx={btnSx} onClick={exportExcel} disabled={exporting || loadingPreview || searchInput.trim() !== search}>
                {exporting ? 'Exporting…' : 'Export Excel'}
              </Button>
            )}
            <Button variant="outlined" sx={btnSx} onClick={loadPreview} disabled={loadingPreview}>Refresh</Button>
            {loadingPreview && <CircularProgress size={22} />}
            {!loadingPreview && preview && cfg.kind !== 'repeat-trucks' && (
              <Typography variant="body2" color="text.secondary">
                {preview.total} record{preview.total === 1 ? '' : 's'}
                {preview.summary && Object.keys(preview.summary).length > 0 && (
                  <> · {Object.entries(preview.summary).map(([k, v]) => `${k}: ${v}`).join(' · ')}</>
                )}
              </Typography>
            )}
          </Stack>

          {!can('fleet.cargo.export') && (
            <Alert severity="info" sx={{ borderRadius: '10px' }}>Preview only — Excel export needs cargo export permission.</Alert>
          )}
        </Stack>
      </Card>

      {cfg.kind === 'repeat-trucks' && preview && !loadingPreview && (
        <Stack direction="row" gap={1.25} flexWrap="wrap" sx={{ mb: 2 }}>
          <Box sx={metricCardSx}><Typography variant="caption" color="text.secondary">Repeat trucks</Typography><Typography variant="h5" fontWeight={900}>{preview.summary?.['Repeat trucks'] ?? preview.total ?? 0}</Typography></Box>
          <Box sx={metricCardSx}><Typography variant="caption" color="text.secondary">Trips in period</Typography><Typography variant="h5" fontWeight={900}>{preview.summary?.['Trips in period'] ?? 0}</Typography></Box>
          <Box sx={metricCardSx}><Typography variant="caption" color="text.secondary">Clients served</Typography><Typography variant="h5" fontWeight={900}>{preview.summary?.['Clients served'] ?? 0}</Typography></Box>
          <Box sx={{ ...metricCardSx, borderColor: (preview.summary?.['Awaiting offload'] || 0) ? 'warning.main' : 'divider' }}><Typography variant="caption" color="text.secondary">Awaiting offload</Typography><Typography variant="h5" fontWeight={900} color={(preview.summary?.['Awaiting offload'] || 0) ? 'warning.main' : 'success.main'}>{preview.summary?.['Awaiting offload'] ?? 0}</Typography></Box>
        </Stack>
      )}

      {cfg.kind === 'repeat-trucks' && preview?.rows?.length > 0 && (
        <Card sx={{ ...softCard, mb: 2 }}>
          <TableContainer>
            <Table size="small" sx={{ minWidth: 1120 }}>
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox" />
                  <TableCell>Truck / period</TableCell>
                  <TableCell>Clients in period</TableCell>
                  <TableCell align="center">Trips</TableCell>
                  <TableCell>Activity</TableCell>
                  <TableCell>Drivers</TableCell>
                  <TableCell>Offload position</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {preview.rows.slice(0, 50).map((row, i) => <RepeatTruckRow key={row.id || `${row.truck}-${i}`} row={row} />)}
              </TableBody>
            </Table>
          </TableContainer>
          {preview.rows.length > 50 && (
            <Typography variant="caption" color="text.secondary" sx={{ p: 1.5, display: 'block' }}>
              Showing 50 of {preview.rows.length} — export for full list.
            </Typography>
          )}
        </Card>
      )}

      {cfg.kind === 'repeat-trucks' && !loadingPreview && preview?.rows?.length === 0 && (
        <Alert severity="success" sx={{ borderRadius: '14px', mb: 2 }}>No repeat trucks in this period.</Alert>
      )}

      {isMovementReport && (
        <>
          <Card sx={{ ...softCard, p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
                <MenuItem value="">All</MenuItem>
                {(cfg.kind === 'offloading' ? ['OFFLOADED', 'CLOSED'] : ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED', 'CLOSED']).map((s) => <MenuItem key={s} value={s}>{s === 'ARRIVED' ? 'AWAITING OFFLOAD' : s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Search" placeholder="Truck, client, route or any detail" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} sx={{ flex: 1, minWidth: 240 }} />
              <TextField select size="small" label="Review" value={reviewRequired} onChange={(e) => setReviewRequired(e.target.value)} sx={{ minWidth: 140 }}>
                <MenuItem value="">Any</MenuItem>
                <MenuItem value="true">Needs review</MenuItem>
                <MenuItem value="false">Clear</MenuItem>
              </TextField>
            </Stack>
          </Card>
          <Card sx={{ ...softCard, overflow: 'hidden', height: loadingPreview && !preview ? 380 : Math.min(620, 50 + 46 + 52 * Math.max(Math.min(preview?.rows?.length || 0, 25), 3) + 56) }}>
            <DataGrid
              rows={preview?.rows || []}
              columns={loadingColumns}
              columnVisibilityModel={loadingVisibility}
              onColumnVisibilityModelChange={setColumnVisibility}
              slots={{ toolbar: LoadingColumnsToolbar }}
              loading={loadingPreview}
              disableRowSelectionOnClick
              onRowClick={(p) => setDetailId(p.row.id)}
              pageSizeOptions={[25, 50, 100]}
              initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
              disableColumnSeparator
              localeText={{ noRowsLabel: 'Nothing in this report for these filters' }}
              sx={{
                border: 0,
                '& .MuiDataGrid-row': { cursor: 'pointer' },
                '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
                '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within, & .MuiDataGrid-columnHeader:focus': { outline: 'none' },
                '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
                '& .MuiDataGrid-columnHeaderTitle': { fontSize: 11, fontWeight: 800, letterSpacing: 0.9, textTransform: 'uppercase', color: 'text.secondary' },
              }}
            />
          </Card>
          <CargoShipmentDetail open={!!detailId} shipmentId={detailId} onClose={() => setDetailId(null)} onUpdated={loadPreview} locations={locations} clients={clients} />
        </>
      )}

      {cfg.kind === 'detention' && preview?.rows?.length > 0 && (
        <Alert severity="success" sx={{ borderRadius: '14px' }}>
          {preview.total} detention record{preview.total === 1 ? '' : 's'} match your filters. Use Export Excel to download the full register.
        </Alert>
      )}
    </Box>
  );
}
