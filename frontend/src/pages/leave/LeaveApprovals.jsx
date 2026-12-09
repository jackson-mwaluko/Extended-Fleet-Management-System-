import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Typography, Button, Stack, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, Chip, CircularProgress, Divider, Grid,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CloseIcon from '@mui/icons-material/HighlightOff';
import ReplayIcon from '@mui/icons-material/ReplayOutlined';
import { api } from '../../api/client.js';
import { PageHeader, StatusChip, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const num = (v) => Number(v || 0);

export default function LeaveApprovals() {
  const { toast } = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null); // { request, action }
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await api.get('/leave/approvals')).data.data || []); }
    catch { toast.error('Could not load approvals'); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const act = async () => {
    setSaving(true);
    const { request, action } = dialog;
    try {
      await api.post(`/leave/requests/${request.id}/${action}`, { comment }, { _silent: true });
      toast.success(`Request ${action}${action === 'approve' ? 'd' : action === 'reject' ? 'ed' : 'ed'}`);
      setDialog(null); setComment(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
    finally { setSaving(false); }
  };

  const open = (request, action) => { setDialog({ request, action }); setComment(''); };

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: 320 }}><CircularProgress /></Box>;

  return (
    <Box>
      <PageHeader title="Leave Approvals" subtitle="Requests awaiting your decision" />
      {items.length ? (
        <Grid container spacing={2}>
          {items.map((r) => (
            <Grid item xs={12} md={6} key={r.id}>
              <Card variant="outlined">
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box>
                      <Typography variant="subtitle1">{r.employee?.firstName} {r.employee?.lastName}</Typography>
                      <Typography variant="body2" color="text.secondary">{r.number} · {r.leaveType?.name}</Typography>
                    </Box>
                    <StatusChip value={r.status} />
                  </Stack>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="body2">{new Date(r.startDate).toLocaleDateString()} → {new Date(r.endDate).toLocaleDateString()} · <strong>{num(r.totalDays)} day(s)</strong></Typography>
                  {r.reason && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{r.reason}</Typography>}
                  {r.actingEmployee && <Chip size="small" sx={{ mt: 1 }} label={`Acting: ${r.actingEmployee.firstName} ${r.actingEmployee.lastName}`} />}
                  <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                    <Button size="small" variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => open(r, 'approve')}>Approve</Button>
                    <Button size="small" variant="outlined" color="error" startIcon={<CloseIcon />} onClick={() => open(r, 'reject')}>Reject</Button>
                    <Button size="small" variant="outlined" startIcon={<ReplayIcon />} onClick={() => open(r, 'return')}>Return</Button>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      ) : <EmptyState icon={CheckIcon} title="Nothing to approve" subtitle="You're all caught up." />}

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="xs" fullWidth>
        {dialog && (
          <>
            <DialogTitle sx={{ textTransform: 'capitalize' }}>{dialog.action} request</DialogTitle>
            <DialogContent dividers>
              <Typography variant="body2" sx={{ mb: 1 }}>{dialog.request.employee?.firstName} {dialog.request.employee?.lastName} · {dialog.request.number}</Typography>
              <TextField label={dialog.action === 'approve' ? 'Comment (optional)' : 'Reason'} size="small" fullWidth multiline minRows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button variant="contained" onClick={act} disabled={saving}>{saving ? 'Working…' : 'Confirm'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
