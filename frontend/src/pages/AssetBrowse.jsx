import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Stack, Button, TextField, InputAdornment, DialogContent, Skeleton, Avatar, Chip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import SearchIcon from '@mui/icons-material/Search';
import SendIcon from '@mui/icons-material/SendOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import { api } from '../api/client.js';
import { PageHeader, StatusChip, EmptyState } from '../components/common/ui.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function AssetBrowse() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const isDriver = user?.role === 'DRIVER';
  const [params] = useSearchParams();
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(params.get('q') || '');
  const [requestFor, setRequestFor] = useState(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/assets', { params: { search: search || undefined, limit: 60 } });
      setAssets(data.data);
    } finally {
      setLoading(false);
    }
  }, [search]);
  useEffect(() => { load(); }, [load]);

  const submitRequest = async () => {
    setSaving(true);
    try {
      await api.post('/asset-requests', { assetId: requestFor.id, reason }, { _silent: true });
      toast.success('Request submitted — ICT will review it');
      setRequestFor(null); setReason('');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not submit request');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      <PageHeader
        title={isDriver ? 'Available Equipment' : 'Available Devices'}
        subtitle={isDriver
          ? 'Browse Workshop and SHEQ equipment currently in stock and request what you need. Your request goes for approval.'
          : 'Browse devices currently in stock and request the one you need. Your request goes to ICT for approval.'}
        action={<Button variant="outlined" startIcon={<InboxIcon />} onClick={() => navigate('/requests')}>My requests</Button>}
      />

      <Card sx={{ p: 2, mb: 2.5 }}>
        <TextField size="small" fullWidth placeholder="Search by name, serial / code, model…" value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
      </Card>

      {loading ? (
        <Grid container spacing={2.5}>{[1, 2, 3, 4, 5, 6].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><Skeleton variant="rounded" height={150} /></Grid>)}</Grid>
      ) : assets.length === 0 ? (
        <Card><CardContent><EmptyState icon={DevicesIcon} title={isDriver ? 'No equipment available right now' : 'No devices available right now'}
          subtitle={isDriver ? 'Workshop and SHEQ will list equipment here when it is in stock. Check back later.' : 'Check back later, or report an issue if you need something specific.'} /></CardContent></Card>
      ) : (
        <Grid container spacing={2.5}>
          {assets.map((a) => (
            <Grid item xs={12} sm={6} md={4} key={a.id}>
              <Card sx={{ height: '100%' }}>
                <CardContent>
                  <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
                    <Avatar variant="rounded" sx={{ bgcolor: 'primary.main', width: 42, height: 42 }}><DevicesIcon fontSize="small" /></Avatar>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="subtitle1" fontWeight={700} noWrap>{a.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{a.serialNumber}</Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                    <StatusChip value={a.type} />
                    {a.model && <Chip size="small" variant="outlined" label={a.model} />}
                    <Chip size="small" color="success" variant="outlined" label="Available" />
                  </Stack>
                  <Button fullWidth variant="contained" startIcon={<SendIcon />} onClick={() => { setReason(''); setRequestFor(a); }}>Request</Button>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      <Dialog open={!!requestFor} onClose={() => setRequestFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Request {requestFor?.name}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {requestFor?.serialNumber} · {requestFor?.type?.replace(/_/g, ' ')}
          </Typography>
          <TextField label="Reason (optional)" fullWidth multiline rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. My laptop is being repaired and I need a replacement for this week." />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRequestFor(null)}>Cancel</Button>
          <Button variant="contained" onClick={submitRequest} disabled={saving}>{saving ? 'Submitting…' : 'Submit request'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
