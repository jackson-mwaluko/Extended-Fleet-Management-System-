import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, MenuItem, Typography, CircularProgress,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api, downloadFile } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import CargoShipments from './CargoShipments.jsx';
import { btnSx, softCard } from './_shared.js';
import { useCargoMasters } from './useCargoMasters.js';

const REPORT_CONFIG = {
  '/fleet/cargo/reports/loading': {
    kind: 'loading',
    defaultStatus: 'LOADED',
    subtitle: 'Export loading records with tonnage, seal and expected revenue.',
    showShipments: true,
  },
  '/fleet/cargo/reports/offloading': {
    kind: 'offloading',
    defaultStatus: 'OFFLOADED',
    subtitle: 'Export offloading records with variance, revenue and repeat-truck flags.',
    showShipments: true,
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
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const { clients } = useCargoMasters();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [clientId, setClientId] = useState('');
  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [exporting, setExporting] = useState(false);

  const params = useMemo(() => {
    const p = {};
    if (dateFrom) p.dateFrom = dateFrom;
    if (dateTo) p.dateTo = dateTo;
    if (clientId) p.clientId = clientId;
    return p;
  }, [dateFrom, dateTo, clientId]);

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true);
    try {
      const { data } = await api.get(`/fleet/cargo/reports/${cfg.kind}/preview`, { params });
      setPreview(data.data);
    } catch (e) {
      setPreview(null);
      toast.error(e.response?.data?.message || 'Could not load report preview');
    } finally {
      setLoadingPreview(false);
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
                {clients.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
            )}
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            {can('fleet.cargo.export') && (
              <Button variant="contained" startIcon={exporting ? <CircularProgress size={18} color="inherit" /> : <DownloadIcon />} sx={btnSx} onClick={exportExcel} disabled={exporting}>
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

      {cfg.showShipments && <CargoShipments defaultStatus={cfg.defaultStatus} />}

      {cfg.kind === 'detention' && preview?.rows?.length > 0 && (
        <Alert severity="success" sx={{ borderRadius: 3 }}>
          {preview.total} detention record{preview.total === 1 ? '' : 's'} match your filters. Use Export Excel to download the full register.
        </Alert>
      )}
    </Box>
  );
}
