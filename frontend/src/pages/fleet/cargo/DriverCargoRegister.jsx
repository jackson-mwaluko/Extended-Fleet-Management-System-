import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Avatar, Box, Card, Chip, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import { api } from '../../../api/client.js';
import { LOADING_REGISTER_COLUMNS, OFFLOADING_REGISTER_COLUMNS } from './driverCargoRegisterColumns.js';
import { softCard } from './_shared.js';

const CLIENT_HUES = [250, 200, 160, 330, 25, 280, 190, 45];

function hueFor(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CLIENT_HUES[h % CLIENT_HUES.length];
}

function initials(name) {
  return String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

const dash = <Typography component="span" sx={{ color: 'text.disabled' }}>—</Typography>;

const renderers = {
  truck: ({ value }) => (value ? (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ height: '100%' }}>
      <Box
        sx={{
          width: 28, height: 28, borderRadius: 2, display: 'grid', placeItems: 'center', flexShrink: 0,
          color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1),
        }}
      >
        <LocalShippingRoundedIcon sx={{ fontSize: 16 }} />
      </Box>
      <Typography variant="body2" fontWeight={800} sx={{ letterSpacing: 0.3 }}>{value}</Typography>
    </Stack>
  ) : dash),
  trailer: ({ value }) => (value ? (
    <Box
      component="span"
      sx={{
        px: 1, py: 0.25, borderRadius: 1.5, fontSize: 12.5, fontWeight: 600, letterSpacing: 0.3,
        border: '1px dashed', borderColor: 'divider', color: 'text.secondary',
      }}
    >
      {value}
    </Box>
  ) : dash),
  driverName: ({ value }) => (value ? (
    <Tooltip title={value} placement="top-start">
      <Stack direction="row" spacing={1} alignItems="center" sx={{ height: '100%', minWidth: 0 }}>
        <Avatar
          sx={{
            width: 26, height: 26, fontSize: 11, fontWeight: 800,
            bgcolor: `hsl(${hueFor(value)} 70% 92%)`, color: `hsl(${hueFor(value)} 55% 35%)`,
          }}
        >
          {initials(value)}
        </Avatar>
        <Typography variant="body2" noWrap sx={{ textTransform: 'capitalize' }}>{value.toLowerCase()}</Typography>
      </Stack>
    </Tooltip>
  ) : <Chip size="small" label="Unassigned" variant="outlined" sx={{ borderStyle: 'dashed', color: 'text.disabled' }} />),
  clientName: ({ value }) => (value ? (
    <Chip
      size="small"
      label={value}
      sx={{
        fontWeight: 700, fontSize: 11.5, letterSpacing: 0.3, borderRadius: 1.5,
        bgcolor: `hsl(${hueFor(value)} 85% 95%)`, color: `hsl(${hueFor(value)} 60% 35%)`,
      }}
    />
  ) : dash),
  route: ({ value }) => {
    if (!value) return dash;
    const [from, to] = String(value).split(/\s+-\s+/);
    if (!to) return <Typography variant="body2" fontWeight={600}>{value}</Typography>;
    return (
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ height: '100%' }}>
        <Typography variant="body2" fontWeight={700}>{from}</Typography>
        <ArrowForwardRoundedIcon sx={{ fontSize: 15, color: 'primary.main', opacity: 0.7 }} />
        <Typography variant="body2" fontWeight={700}>{to}</Typography>
      </Stack>
    );
  },
  direction: ({ value }) => (value ? (
    <Chip
      size="small"
      label={value}
      color={value === 'NB' ? 'info' : value === 'SB' ? 'warning' : 'default'}
      variant="outlined"
      sx={{ fontWeight: 800, minWidth: 44, borderRadius: 1.5 }}
    />
  ) : dash),
  revenue: ({ value, formattedValue }) => (value == null || value === '' ? dash : (
    <Typography variant="body2" fontWeight={800} sx={{ color: 'success.main' }}>{formattedValue}</Typography>
  )),
};

const MONEY_FIELDS = new Set(['rate', 'tonnage', 'revenue']);

function decorate(columns) {
  return columns.map((col) => ({
    ...col,
    ...(renderers[col.field] ? { renderCell: renderers[col.field] } : {}),
    ...(MONEY_FIELDS.has(col.field) ? { align: 'right', headerAlign: 'right' } : {}),
  }));
}

function StatPill({ label, value }) {
  return (
    <Box sx={{ px: 1.5, py: 0.75, borderRadius: 2.5, bgcolor: 'rgba(255,255,255,0.16)', backdropFilter: 'blur(6px)' }}>
      <Typography sx={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.8, opacity: 0.85, textTransform: 'uppercase' }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: 17, fontWeight: 800, lineHeight: 1.2 }}>{value}</Typography>
    </Box>
  );
}

export default function DriverCargoRegister({ stage }) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState({ page: 0, pageSize: 25 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const columns = useMemo(
    () => decorate(stage === 'offloading' ? OFFLOADING_REGISTER_COLUMNS : LOADING_REGISTER_COLUMNS),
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

  const visibleRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => Object.values(r).some((v) => v != null && String(v).toLowerCase().includes(q)));
  }, [rows, filter]);

  const pageStats = useMemo(() => ({
    tonnage: rows.reduce((s, r) => s + (Number(r.tonnage) || 0), 0),
    revenue: rows.reduce((s, r) => s + (Number(r.revenue) || 0), 0),
    currency: rows.find((r) => r.currency)?.currency || 'USD',
  }), [rows]);

  const title = stage === 'offloading' ? 'Offloading records' : 'Loading records';
  const fmt = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });

  return (
    <Box sx={{ mb: 3 }}>
      <Card sx={{ ...softCard, overflow: 'hidden' }}>
        <Box
          sx={{
            px: { xs: 2, md: 2.5 }, py: 2, color: 'common.white', position: 'relative',
            background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 55%, ${alpha(t.palette.primary.light, 0.95)} 100%)`,
            '&::after': {
              content: '""', position: 'absolute', right: -40, top: -60, width: 220, height: 220, borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(255,255,255,0.22), transparent 70%)', pointerEvents: 'none',
            },
          }}
        >
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={2}
            justifyContent="space-between"
            alignItems={{ xs: 'stretch', md: 'center' }}
            sx={{ position: 'relative', zIndex: 1 }}
          >
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Box sx={{ width: 40, height: 40, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,0.2)' }}>
                <Inventory2RoundedIcon />
              </Box>
              <Box>
                <Typography variant="h6" fontWeight={800} lineHeight={1.2}>{title}</Typography>
                <Typography variant="caption" sx={{ opacity: 0.85 }}>
                  {loading ? 'Fetching latest records…' : `${total.toLocaleString()} record${total === 1 ? '' : 's'} · page ${page.page + 1}`}
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <StatPill label="Tonnage (page)" value={`${fmt(pageStats.tonnage)} t`} />
              <StatPill label="Revenue (page)" value={`${pageStats.currency} ${fmt(pageStats.revenue)}`} />
              <TextField
                size="small"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter this page…"
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRoundedIcon sx={{ fontSize: 18, color: 'rgba(255,255,255,0.8)' }} />
                    </InputAdornment>
                  ),
                }}
                sx={{
                  minWidth: 200,
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2.5, color: 'common.white', bgcolor: 'rgba(255,255,255,0.14)',
                    '& fieldset': { borderColor: 'rgba(255,255,255,0.25)' },
                    '&:hover fieldset': { borderColor: 'rgba(255,255,255,0.5)' },
                    '&.Mui-focused fieldset': { borderColor: 'common.white' },
                  },
                  '& input::placeholder': { color: 'rgba(255,255,255,0.75)', opacity: 1 },
                }}
              />
              <Tooltip title="Refresh">
                <span>
                  <IconButton
                    onClick={load}
                    disabled={loading}
                    aria-label="Refresh"
                    sx={{
                      color: 'common.white', bgcolor: 'rgba(255,255,255,0.16)',
                      '&:hover': { bgcolor: 'rgba(255,255,255,0.28)' },
                      '& svg': { transition: 'transform .5s', ...(loading ? { animation: 'spin 1s linear infinite' } : {}) },
                      '@keyframes spin': { to: { transform: 'rotate(360deg)' } },
                    }}
                  >
                    <RefreshRoundedIcon />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          </Stack>
        </Box>

        {error && <Alert severity="error" sx={{ m: 2, mb: 0, borderRadius: 2 }}>{error}</Alert>}

        <Box sx={{ height: 460 }}>
          <DataGrid
            rows={visibleRows}
            columns={columns}
            loading={loading}
            rowCount={total}
            paginationMode="server"
            paginationModel={page}
            onPaginationModelChange={setPage}
            pageSizeOptions={[25]}
            disableRowSelectionOnClick
            disableColumnSeparator
            rowHeight={56}
            columnHeaderHeight={46}
            getRowId={(r) => r.id}
            localeText={{ noRowsLabel: filter ? 'No records match your filter' : 'No records yet' }}
            slotProps={{ loadingOverlay: { variant: 'skeleton', noRowsVariant: 'skeleton' } }}
            sx={{
              border: 0,
              '--DataGrid-rowBorderColor': (t) => alpha(t.palette.divider, 0.5),
              '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader': {
                bgcolor: (t) => alpha(t.palette.primary.main, 0.04),
              },
              '& .MuiDataGrid-columnHeaderTitle': {
                fontSize: 11, fontWeight: 800, letterSpacing: 0.9, color: 'text.secondary',
              },
              '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center', fontSize: 13.5 },
              '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within, & .MuiDataGrid-columnHeader:focus': { outline: 'none' },
              '& .MuiDataGrid-row': { transition: 'background-color .15s' },
              '& .MuiDataGrid-row:hover': {
                bgcolor: (t) => alpha(t.palette.primary.main, 0.05),
                boxShadow: (t) => `inset 3px 0 0 ${t.palette.primary.main}`,
              },
              '& .MuiDataGrid-footerContainer': { borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) },
              '& .MuiDataGrid-scrollbar': { scrollbarWidth: 'thin' },
            }}
          />
        </Box>
      </Card>
    </Box>
  );
}
