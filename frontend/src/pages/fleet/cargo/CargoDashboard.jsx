import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import { useNavigate } from 'react-router-dom';
import { DataGrid } from '@mui/x-data-grid';
import { api } from '../../../api/client.js';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../../utils/prefetchRoute.js';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { shipmentRef, fmtDate, CARGO_ACTIVE } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

export default function CargoDashboard() {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const { locations, clients } = useCargoMasters();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/shipments', { params: { limit: 200 }, _silent: true });
      setRows(data.data || []);
      setFailed(false);
    } catch {
      setRows([]);
      setFailed(true);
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
  const calm = !failed && stats.review === 0;
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');

  const columns = [
    { field: 'shipmentNumber', headerName: 'Shipment', width: 160, valueGetter: (_v, r) => shipmentRef(r) },
    { field: 'route', headerName: 'Route', flex: 1, minWidth: 200, valueGetter: (_v, r) => [r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—' },
    { field: 'status', headerName: 'Status', width: 150, renderCell: ({ value }) => <CargoStatusChip status={value} /> },
    { field: 'allocationDate', headerName: 'Allocated', width: 170, valueGetter: (v) => fmtDate(v) },
  ];

  return (
    <Deck label="Cargo dashboard">
      <Hero
        kicker="Cargo"
        title="Cargo"
        lede={failed
          ? 'Loading and offloading for the fleet.'
          : (calm ? 'Nothing is flagged for review.' : 'A shipment variance needs a look.')}
        status={!loading && !failed && <StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh cargo dashboard"
        compact
        links={[
          { label: 'Allocate shipment', onClick: () => navigate('/fleet/cargo/allocate'), onPointerEnter: () => prefetchRoute('/fleet/cargo/allocate') },
          { label: 'All shipments', onClick: () => navigate('/fleet/cargo/shipments'), onPointerEnter: () => prefetchRoute('/fleet/cargo/shipments') },
        ]}
      />

      {loading && !rows.length ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={LocalShippingIcon} tone="info" label="Active shipments" value={stats.active} onClick={() => navigate('/fleet/cargo/shipments')} detail={<Hint>Allocated · Loaded · In transit</Hint>} />
            <Stat icon={PendingActionsIcon} tone="info" label="Awaiting load" value={stats.allocated} onClick={() => navigate('/fleet/cargo/loading')} detail={<Hint>Allocated only</Hint>} />
            <Stat icon={RouteIcon} tone="info" label="In transit" value={stats.inTransit} onClick={() => navigate('/fleet/cargo/offloading')} detail={<Hint>On the road</Hint>} />
            <Stat icon={WarningAmberIcon} tone={live(stats.review, 'error')} label="Needs review" value={stats.review} onClick={() => navigate('/fleet/cargo/shipments')} detail={<Hint>Variance flagged</Hint>} />
          </Box>

          <Glass sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.4, pt: 2.2, pb: 1 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Active queue</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>The latest shipments still moving. Open a row for the full record.</Typography>
            </Box>
            {failed ? (
              <Stack alignItems="center" spacing={1.5} sx={{ py: 6 }}>
                <Typography sx={{ fontWeight: 700 }}>Could not load shipments.</Typography>
                <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
              </Stack>
            ) : (
              <Box sx={{ height: 380 }}>
                <DataGrid
                  rows={queue}
                  columns={columns}
                  loading={loading}
                  getRowId={(r) => r.id}
                  disableRowSelectionOnClick
                  onRowClick={(p) => setDetailId(p.row.id)}
                  pageSizeOptions={[8]}
                  initialState={{ pagination: { paginationModel: { pageSize: 8 } } }}
                  slots={{
                    noRowsOverlay: () => (
                      <Stack alignItems="center" justifyContent="center" sx={{ height: '100%' }}>
                        <Typography sx={{ fontWeight: 600, color: 'text.secondary' }}>No active shipments.</Typography>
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

      <CargoShipmentDetail open={!!detailId} shipmentId={detailId} onClose={() => setDetailId(null)} onUpdated={load} locations={locations} clients={clients} />
    </Deck>
  );
}
