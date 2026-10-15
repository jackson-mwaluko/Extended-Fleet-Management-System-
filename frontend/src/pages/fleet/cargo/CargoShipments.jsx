import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, Stack, TextField, MenuItem, Chip,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { softCard, fmtDate, CARGO_STATUSES, money, formatDirection, formatDays } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';

export default function CargoShipments({ defaultStatus = '' }) {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(defaultStatus);
  const [awaitingOffloadOnly, setAwaitingOffloadOnly] = useState(false);
  const [truckNumber, setTruckNumber] = useState('');
  const [reviewRequired, setReviewRequired] = useState('');
  const [detailId, setDetailId] = useState(null);
  const { locations, clients } = useCargoMasters();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { limit: 100 };
      if (awaitingOffloadOnly) params.awaitingOffload = 'true';
      else if (status) params.status = status;
      if (truckNumber.trim()) params.truckNumber = truckNumber.trim();
      if (reviewRequired) params.reviewRequired = reviewRequired;
      const { data } = await api.get('/fleet/cargo/shipments', { params });
      setRows(data.data || []);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load shipments');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [status, truckNumber, reviewRequired, awaitingOffloadOnly, toast]);

  useEffect(() => { load(); }, [load]);

  const columns = [
    { field: 'truckNumber', headerName: 'Truck number', width: 120, valueGetter: (v) => v || '—' },
    { field: 'clientName', headerName: 'Client', width: 130, valueGetter: (v) => v || '—' },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 200, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
    {
      field: 'offloadState', headerName: 'Offload', width: 120,
      renderCell: ({ row: r }) => (
        r.hasOffloading || r.status === 'OFFLOADED'
          ? <Chip size="small" color="success" label="Offloaded" />
          : r.awaitingOffload
            ? <Chip size="small" color="warning" variant="outlined" label="Not yet" />
            : '—'
      ),
    },
    { field: 'direction', headerName: 'Direction', width: 130, valueGetter: (_v, r) => formatDirection(r.direction) },
    { field: 'containerSize', headerName: 'Container', width: 110 },
    { field: 'cycleDays', headerName: 'Load→Offload', width: 110, valueGetter: (_v, r) => formatDays(r.durations?.loadingToOffloadingDays) },
    { field: 'status', headerName: 'Status', width: 130, renderCell: ({ value }) => <CargoStatusChip status={value} /> },
    { field: 'expectedRevenue', headerName: 'Expected', width: 120, valueGetter: (_v, r) => money(r.expectedRevenue, r.currency || 'USD') },
    { field: 'allocationDate', headerName: 'Allocated', width: 165, valueGetter: (v) => fmtDate(v) },
    {
      field: 'reviewRequired', headerName: 'Review', width: 90,
      renderCell: ({ value }) => value ? <Chip size="small" color="warning" label="Yes" /> : '—',
    },
  ];

  return (
    <Box>
      <Card sx={{ ...softCard, p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField
            select
            size="small"
            label="Status"
            value={awaitingOffloadOnly ? '__awaiting__' : status}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__awaiting__') {
                setAwaitingOffloadOnly(true);
                setStatus('');
              } else {
                setAwaitingOffloadOnly(false);
                setStatus(v);
              }
            }}
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="__awaiting__">Awaiting offloading (loaded, not delivered)</MenuItem>
            {CARGO_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Truck number" value={truckNumber} onChange={(e) => setTruckNumber(e.target.value)} sx={{ minWidth: 180 }} />
          <TextField select size="small" label="Review" value={reviewRequired} onChange={(e) => setReviewRequired(e.target.value)} sx={{ minWidth: 140 }}>
            <MenuItem value="">Any</MenuItem>
            <MenuItem value="true">Needs review</MenuItem>
            <MenuItem value="false">Clear</MenuItem>
          </TextField>
        </Stack>
      </Card>

      <Card sx={{ ...softCard, height: 560 }}>
        <DataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          disableRowSelectionOnClick
          onRowClick={(p) => setDetailId(p.row.id)}
          pageSizeOptions={[25, 50, 100]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          sx={{
            border: 0,
            '& .MuiDataGrid-row': { cursor: 'pointer' },
            '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.02) },
          }}
        />
      </Card>

      <CargoShipmentDetail open={!!detailId} shipmentId={detailId} onClose={() => setDetailId(null)} onUpdated={load} locations={locations} clients={clients} />
    </Box>
  );
}
