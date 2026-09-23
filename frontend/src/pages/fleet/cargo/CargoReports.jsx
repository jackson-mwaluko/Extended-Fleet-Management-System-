import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, MenuItem, Typography, CircularProgress,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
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
    subtitle: 'Trucks loaded or offloaded 2+ times in the selected month/range, with customers and trip detail.',
    showShipments: false,
  },
};

export default function CargoReports({ pathname }) {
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
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{cfg.subtitle}</Typography>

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
            {!loadingPreview && preview && (
              <Typography variant="body2" color="text.secondary">
                {preview.total} record{preview.total === 1 ? '' : 's'}
                {preview.summary && Object.keys(preview.summary).length > 0 && (
                  <> · {Object.entries(preview.summary).map(([k, v]) => `${k}: ${v}`).join(' · ')}</>
                )}
              </Typography>
            )}
          </Stack>

          {!can('fleet.cargo.export') && (
            <Alert severity="info" sx={{ borderRadius: 2 }}>Preview only — Excel export needs cargo export permission.</Alert>
          )}
        </Stack>
      </Card>

      {cfg.kind === 'repeat-trucks' && preview?.rows?.length > 0 && (
        <Card sx={{ ...softCard, mb: 2 }}>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {preview.columns?.map((c) => <TableCell key={c.key}>{c.header}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {preview.rows.slice(0, 50).map((row, i) => (
                  <TableRow key={i}>
                    {preview.columns?.map((c) => (
                      <TableCell key={c.key} sx={c.key === 'trips' ? { maxWidth: 360, whiteSpace: 'normal' } : undefined}>
                        {row[c.key] ?? '—'}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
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
        <Alert severity="success" sx={{ borderRadius: 3, mb: 2 }}>No repeat trucks in this period.</Alert>
      )}

      {isMovementReport && (
        <>
          <Card sx={{ ...softCard, p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
                <MenuItem value="">All</MenuItem>
                {(cfg.kind === 'offloading' ? ['OFFLOADED', 'CLOSED'] : ['LOADED', 'IN_TRANSIT', 'OFFLOADED', 'CLOSED']).map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Search" placeholder="Truck, client, route or any detail" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} sx={{ flex: 1, minWidth: 240 }} />
              <TextField select size="small" label="Review" value={reviewRequired} onChange={(e) => setReviewRequired(e.target.value)} sx={{ minWidth: 140 }}>
                <MenuItem value="">Any</MenuItem>
                <MenuItem value="true">Needs review</MenuItem>
                <MenuItem value="false">Clear</MenuItem>
              </TextField>
            </Stack>
          </Card>
          <Card sx={{ ...softCard, height: 560 }}>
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
              sx={{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' } }}
            />
          </Card>
          <CargoShipmentDetail open={!!detailId} shipmentId={detailId} onClose={() => setDetailId(null)} onUpdated={loadPreview} locations={locations} clients={clients} />
        </>
      )}

      {cfg.kind === 'detention' && preview?.rows?.length > 0 && (
        <Alert severity="success" sx={{ borderRadius: 3 }}>
          {preview.total} detention record{preview.total === 1 ? '' : 's'} match your filters. Use Export Excel to download the full register.
        </Alert>
      )}
    </Box>
  );
}
