import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';

const tonnes = (value) => value == null ? '—' : `${Number(value).toFixed(2)} t`;
const date = (value) => value ? new Date(value).toLocaleString() : '—';
export default function DriverCargoRegister({ stage }) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState({ page: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data } = await api.get('/fleet/cargo/driver-records', { params: { stage, page: page.page + 1 } });
      setRows(data.data); setTotal(data.total);
    } catch (e) { setError(e.response?.data?.message || 'Could not load driver records'); }
    finally { setLoading(false); }
  }, [stage, page.page]);
  useEffect(() => { load(); }, [load]);
  const columns = [
    { field: 'number', headerName: 'Trip', width: 160 },
    { field: 'truck', headerName: 'Truck', width: 130 },
    { field: 'route', headerName: 'Route', minWidth: 180, flex: 1, valueGetter: (_v, r) => [r.origin, r.destination].filter(Boolean).join(' → ') },
    { field: 'loadedTonnes', headerName: 'Loaded', width: 110, valueFormatter: tonnes },
    { field: 'offloadedTonnes', headerName: 'Offloaded', width: 110, valueFormatter: tonnes },
    { field: 'varianceTonnage', headerName: 'Difference', width: 110, valueFormatter: tonnes },
    { field: 'variancePercent', headerName: 'Variance %', width: 110, valueFormatter: (v) => v == null ? '—' : `${Number(v).toFixed(2)}%` },
    { field: 'tatHours', headerName: 'TAT', width: 160, valueGetter: (_v, r) => r.tatHours == null ? '—' : `${r.tatHours.toFixed(2)} h${r.tatRunning ? ' (running)' : ''}` },
    { field: 'tatStartAt', headerName: 'Loading started', width: 190, valueFormatter: date },
    { field: 'tatEndAt', headerName: 'Offloading confirmed', width: 190, valueFormatter: date },
    { field: 'tatStartSource', headerName: 'TAT start basis', width: 150, valueFormatter: (v) => v === 'LOADED' ? 'Loaded (fallback)' : v === 'LOADING' ? 'Loading click' : '—' },
  ];
  return <Box sx={{ mb: 3 }}>
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
      <Typography variant="h6">Driver trip {stage} records</Typography>
      <Button onClick={load} disabled={loading}>Refresh</Button>
    </Stack>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Saved from trip updates. Difference = loaded − offloaded. TAT runs from Loading to confirmed offloading.</Typography>
    {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
    <Card sx={{ height: 390 }}><DataGrid rows={rows} columns={columns} loading={loading} rowCount={total}
      paginationMode="server" paginationModel={page} onPaginationModelChange={setPage} pageSizeOptions={[25]}
      disableRowSelectionOnClick slotProps={{ loadingOverlay: { variant: 'skeleton', noRowsVariant: 'skeleton' } }} /></Card>
  </Box>;
}
