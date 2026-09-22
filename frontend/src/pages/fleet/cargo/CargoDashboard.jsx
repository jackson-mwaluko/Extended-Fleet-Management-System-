import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Card, CardContent, Grid, Stack, Typography, Button } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { useNavigate } from 'react-router-dom';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import { StatCard } from '../../../components/common/ui.jsx';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { softCard, shipmentRef, fmtDate, CARGO_ACTIVE } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';

export default function CargoDashboard() {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detailId, setDetailId] = useState(null);
  const { locations, clients } = useCargoMasters();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/shipments', { params: { limit: 200 } });
      setRows(data.data || []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stats = useMemo(() => ({
    active: rows.filter((r) => CARGO_ACTIVE.includes(r.status)).length,
    allocated: rows.filter((r) => r.status === 'ALLOCATED').length,
    inTransit: rows.filter((r) => r.status === 'IN_TRANSIT').length,
    review: rows.filter((r) => r.reviewRequired).length,
  }), [rows]);

  const queue = useMemo(() => rows.filter((r) => CARGO_ACTIVE.includes(r.status)).slice(0, 8), [rows]);

  const columns = [
    { field: 'shipmentNumber', headerName: 'Shipment', width: 160, valueGetter: (_v, r) => shipmentRef(r) },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 200, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
    { field: 'status', headerName: 'Status', width: 140, renderCell: ({ value }) => <CargoStatusChip status={value} /> },
    { field: 'allocationDate', headerName: 'Allocated', width: 170, valueGetter: (v) => fmtDate(v) },
  ];

  return (
    <Box>
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><StatCard label="Active shipments" value={stats.active} icon={LocalShippingIcon} color="primary" hint="Allocated · Loaded · In transit" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Awaiting load" value={stats.allocated} icon={PendingActionsIcon} color="info" hint="Allocated only" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="In transit" value={stats.inTransit} icon={RouteIcon} color="warning" hint="On the road" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Needs review" value={stats.review} icon={WarningAmberIcon} color="error" hint="Variance flagged" /></Grid>
      </Grid>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
        <Button variant="contained" onClick={() => navigate('/fleet/cargo/allocate')}>Allocate shipment</Button>
        <Button variant="outlined" onClick={() => navigate('/fleet/cargo/shipments')}>View all shipments</Button>
      </Stack>

      <Card sx={{ ...softCard, height: 420 }}>
        <CardContent sx={{ pb: 0 }}>
          <Typography variant="subtitle1" fontWeight={850} sx={{ mb: 1 }}>Active queue</Typography>
        </CardContent>
        <DataGrid
          rows={queue}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          disableRowSelectionOnClick
          onRowClick={(p) => setDetailId(p.row.id)}
          pageSizeOptions={[8]}
          initialState={{ pagination: { paginationModel: { pageSize: 8 } } }}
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
