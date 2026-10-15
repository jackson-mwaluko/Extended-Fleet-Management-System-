import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import { LOADING_REGISTER_COLUMNS, OFFLOADING_REGISTER_COLUMNS } from './driverCargoRegisterColumns.js';

export default function DriverCargoRegister({ stage }) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState({ page: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const columns = useMemo(
    () => (stage === 'offloading' ? OFFLOADING_REGISTER_COLUMNS : LOADING_REGISTER_COLUMNS),
    [stage],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/fleet/cargo/driver-records', { params: { stage, page: page.page + 1 } });
      setRows(data.data);
      setTotal(data.total);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not load records');
    } finally {
      setLoading(false);
    }
  }, [stage, page.page]);

  useEffect(() => { load(); }, [load]);

  const title = stage === 'offloading' ? 'Offloading records' : 'Loading records';

  return (
    <Box sx={{ mb: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="h6">{title}</Typography>
        <Button onClick={load} disabled={loading}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      <Card sx={{ height: 400 }}>
        <DataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          rowCount={total}
          paginationMode="server"
          paginationModel={page}
          onPaginationModelChange={setPage}
          pageSizeOptions={[25]}
          disableRowSelectionOnClick
          getRowId={(r) => r.id}
          slotProps={{ loadingOverlay: { variant: 'skeleton', noRowsVariant: 'skeleton' } }}
          sx={{ border: 0, '& .MuiDataGrid-columnHeaders': { fontWeight: 700 } }}
        />
      </Card>
    </Box>
  );
}
