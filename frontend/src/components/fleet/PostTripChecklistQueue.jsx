import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import PostTripChecklistDialog from './PostTripChecklistDialog.jsx';

const since = (value) => {
  if (!value) return '';
  const hours = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 36e5));
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
};

/**
 * Trucks whose trip has closed and still need a driver/TC condition report.
 * Submitted reports move to SHEQ; this queue cannot clear trucks for Fleet.
 * They cannot take a new trip until it is. TC and above can fill it in for
 * the driver. Renders nothing when no truck is waiting.
 */
export default function PostTripChecklistQueue({ onChanged }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/fleet/post-trip-inspections', { params: { status: 'PENDING' }, _silent: true });
      setRows(data.data || []);
      setError('');
    } catch (e) {
      if (e.response?.status !== 403) setError(e.response?.data?.message || 'Could not load post-trip checklists');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!rows.length && !error) return null;
  return (
    <Card variant="outlined" sx={{ borderRadius: 4, borderColor: (t) => alpha(t.palette.warning.main, 0.45), bgcolor: (t) => alpha(t.palette.warning.main, 0.04) }}>
      <CardContent sx={{ pb: '16px !important' }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <FactCheckIcon color="warning" />
          <Typography variant="subtitle1" fontWeight={900} sx={{ flex: 1 }}>
            Post-trip checklist pending · {rows.length}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          These trucks finished a trip and cannot take a new one until the truck condition checklist is done. The driver does it on the app, or you can complete it here.
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
        <Stack spacing={1}>
          {rows.map((r) => (
            <Box key={r.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', p: 1.2, borderRadius: 3, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
              <LocalShippingIcon color="action" />
              <Box sx={{ flex: 1, minWidth: 180 }}>
                <Typography fontWeight={800}>{r.vehicle?.registrationNumber || 'Truck'}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {r.trip?.number || '—'} · {r.trip?.origin || '—'} → {r.trip?.destination || '—'}{r.driver?.name ? ` · ${r.driver.name}` : ''}
                </Typography>
              </Box>
              <Chip size="small" label={`Waiting ${since(r.createdAt)}`} sx={{ fontWeight: 700 }} />
              <Button size="small" variant="contained" disableElevation onClick={() => setOpen(r)} sx={{ borderRadius: 2.5, textTransform: 'none', fontWeight: 800 }}>
                Do checklist
              </Button>
            </Box>
          ))}
        </Stack>
      </CardContent>
      <PostTripChecklistDialog
        inspection={open}
        onBehalf
        onClose={() => setOpen(null)}
        onDone={() => { setOpen(null); load(); onChanged?.(); }}
      />
    </Card>
  );
}
