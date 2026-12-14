import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, DialogContent, Stack, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import { api } from '../../../api/client.js';

function UsageLine({ label, count }) {
  if (!count) return null;
  return (
    <Typography variant="body2" color="text.secondary">
      • {count} {label}{count === 1 ? '' : 's'}
    </Typography>
  );
}

export default function CargoDeleteDialog({
  open,
  title,
  itemLabel,
  usageEndpoint,
  onClose,
  onDeleted,
}) {
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !usageEndpoint) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setUsage(null);
    api.get(usageEndpoint)
      .then(({ data }) => { if (!cancelled) setUsage(data.data || {}); })
      .catch((e) => { if (!cancelled) setError(e.response?.data?.message || 'Could not load usage'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, usageEndpoint]);

  const hasUsage = usage && Object.values(usage).some((n) => Number(n) > 0);

  const confirm = async () => {
    if (!usageEndpoint) return;
    const deleteUrl = usageEndpoint.replace(/\/usage$/, '');
    setDeleting(true);
    try {
      await api.delete(deleteUrl, { _silent: true });
      onDeleted?.();
      onClose();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not remove');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !deleting && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 850, display: 'flex', alignItems: 'center', gap: 1 }}>
        <WarningAmberOutlinedIcon color="warning" />
        {title || 'Remove item'}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body1">
            Remove <Box component="span" sx={{ fontWeight: 700 }}>{itemLabel}</Box> from active dropdowns?
          </Typography>
          {loading && (
            <Stack direction="row" spacing={1} alignItems="center">
              <CircularProgress size={18} />
              <Typography variant="body2" color="text.secondary">Checking usage…</Typography>
            </Stack>
          )}
          {!loading && hasUsage && (
            <Alert severity="warning" sx={{ borderRadius: '10px' }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>This item is in use</Typography>
              <UsageLine label="shipment" count={usage.shipments} />
              <UsageLine label="rate" count={usage.rates} />
              <UsageLine label="import alias" count={usage.aliases} />
              <Typography variant="body2" sx={{ mt: 1 }}>
                It will be hidden from allocate dropdowns. Existing shipments and history are kept.
              </Typography>
            </Alert>
          )}
          {!loading && !hasUsage && !error && (
            <Alert severity="info" sx={{ borderRadius: '10px' }}>
              Not used on any trips yet. Safe to remove from dropdowns.
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={deleting}>Cancel</Button>
        <Button color="error" variant="contained" onClick={confirm} disabled={loading || deleting || !!error}>
          {deleting ? 'Removing…' : 'Remove'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
