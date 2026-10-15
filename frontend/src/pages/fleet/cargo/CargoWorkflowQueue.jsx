import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Box, Card, Chip, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { softCard, shipmentRef, fmtDate } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';
import DriverCargoRegister from './DriverCargoRegister.jsx';

export default function CargoWorkflowQueue({
  status,
  title,
  emptyHint,
  searchable = false,
  defaultAction = null,
  driverStage = null,
}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detailId, setDetailId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const { locations, clients } = useCargoMasters();

  const statuses = useMemo(() => (Array.isArray(status) ? status : [status]), [status]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.all(
        statuses.map((s) => api.get('/fleet/cargo/shipments', { params: { status: s, limit: 100 } })),
      );
      const merged = results.flatMap((r) => r.data.data || []);
      setRows(merged);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [statuses]);

  useEffect(() => { load(); }, [load]);

  const runSearch = async (term) => {
    const q = term.trim();
    if (!q) return load();
    setSearchLoading(true);
    try {
      const params = { search: q, limit: 50 };
      if (statuses.length === 1) params.status = statuses[0];
      else if (statuses.includes('LOADED') && statuses.includes('IN_TRANSIT')) params.awaitingOffload = 'true';
      const { data } = await api.get('/fleet/cargo/shipments', { params });
      const filtered = (data.data || []).filter((r) => statuses.includes(r.status));
      setRows(filtered);
      if (filtered.length === 1) setDetailId(filtered[0].id);
    } catch {
      setRows([]);
    } finally {
      setSearchLoading(false);
    }
  };

  const columns = useMemo(() => {
    const base = [
      { field: 'truckNumber', headerName: 'Truck', width: 110, valueGetter: (v) => v || '—' },
      { field: 'clientName', headerName: 'Client', width: 130, valueGetter: (v) => v || '—' },
      { field: 'shipmentNumber', headerName: 'Shipment', width: 150, valueGetter: (_v, r) => shipmentRef(r) },
      { field: 'route', headerName: 'Route', flex: 1, minWidth: 180, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
      { field: 'containerSize', headerName: 'Size', width: 80 },
      {
        field: 'offloadState',
        headerName: 'Offload',
        width: 130,
        valueGetter: (_v, r) => (r.hasOffloading || r.status === 'OFFLOADED' ? 'done' : r.awaitingOffload ? 'pending' : '—'),
        renderCell: ({ value }) => {
          if (value === 'done') return <Chip size="small" color="success" label="Offloaded" />;
          if (value === 'pending') return <Chip size="small" color="warning" variant="outlined" label="Not yet" />;
          return '—';
        },
      },
      { field: 'status', headerName: 'Status', width: 120, renderCell: ({ value }) => <CargoStatusChip status={value} /> },
      { field: 'allocationDate', headerName: 'Allocated', width: 150, valueGetter: (v) => fmtDate(v) },
    ];
    if (driverStage === 'loading') {
      return base.filter((c) => !['offloadState'].includes(c.field));
    }
    return base;
  }, [driverStage]);

  return (
    <Box>
      {driverStage && <DriverCargoRegister stage={driverStage} />}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{title}</Typography>

      {searchable && (
        <Card sx={{ ...softCard, p: 2, mb: 2 }}>
          <Autocomplete
            freeSolo
            options={rows}
            loading={searchLoading}
            getOptionLabel={(o) => (typeof o === 'string' ? o : shipmentRef(o))}
            onInputChange={(_e, v) => setSearchTerm(v)}
            onChange={(_e, v) => {
              if (typeof v === 'string') runSearch(v);
              else if (v?.id) setDetailId(v.id);
            }}
            filterOptions={(x) => x}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Search shipment"
                placeholder="Shipment #, truck, trailer, driver or container"
                onKeyDown={(e) => { if (e.key === 'Enter') runSearch(searchTerm); }}
              />
            )}
            renderOption={(props, option) => (
              <li {...props} key={option.id}>
                <Stack>
                  <Typography variant="body2" fontWeight={700}>{shipmentRef(option)}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {[option.loadingPoint, option.offloadingPoint].filter(Boolean).join(' → ')}
                  </Typography>
                </Stack>
              </li>
            )}
          />
        </Card>
      )}

      <Card sx={{ ...softCard, height: searchable ? 460 : 520 }}>
        <DataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          disableRowSelectionOnClick
          onRowClick={(p) => setDetailId(p.row.id)}
          pageSizeOptions={[25, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          localeText={{ noRowsLabel: emptyHint }}
          sx={{
            border: 0,
            '& .MuiDataGrid-row': { cursor: 'pointer' },
            '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.02) },
          }}
        />
      </Card>
      <CargoShipmentDetail
        open={!!detailId}
        shipmentId={detailId}
        onClose={() => setDetailId(null)}
        onUpdated={load}
        locations={locations}
        clients={clients}
        defaultAction={defaultAction}
      />
    </Box>
  );
}
