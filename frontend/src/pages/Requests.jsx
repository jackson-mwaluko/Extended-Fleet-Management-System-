import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Stack, Button, Typography, Chip, Tabs, Tab, Avatar,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Skeleton, Divider, Grid, alpha,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import HourglassIcon from '@mui/icons-material/HourglassEmptyOutlined';
import ThumbUpIcon from '@mui/icons-material/ThumbUpAltOutlined';
import ThumbDownIcon from '@mui/icons-material/ThumbDownAltOutlined';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { api } from '../api/client.js';
import { StatusChip, EmptyState, StatCard } from '../components/common/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const STATUS_TABS = ['PENDING', 'APPROVED', 'REJECTED', 'ALL'];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function Requests() {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const isStaff = hasRole('ICT_TECHNICIAN');
  const isApprover = hasRole('ICT_ADMIN');

  const [tab, setTab] = useState(isStaff ? 'PENDING' : 'ALL');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [decision, setDecision] = useState(null); // { mode: 'approve'|'reject', request }
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (isStaff && tab !== 'ALL') params.status = tab;
      const { data } = await api.get('/asset-requests', { params });
      setRows(data.data);
    } finally {
      setLoading(false);
    }
  }, [isStaff, tab]);
  useEffect(() => { load(); }, [load]);

  const decide = async () => {
    if (decision.mode === 'reject' && !comment.trim()) { toast.error('Please add a reason for rejecting'); return; }
    setSaving(true);
    try {
      await api.post(`/asset-requests/${decision.request.id}/${decision.mode}`, { comment }, { _silent: true });
      toast.success(decision.mode === 'approve' ? 'Request approved & device assigned' : 'Request rejected');
      setDecision(null); setComment(''); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not complete that action');
    } finally {
      setSaving(false);
    }
  };

  const cancelMine = async (r) => {
    try { await api.post(`/asset-requests/${r.id}/cancel`); toast.success('Request cancelled'); load(); }
    catch { /* global toast */ }
  };

  const fullName = (u) => (u ? `${u.firstName} ${u.lastName}` : '—');
  const STATUS_ACCENT = { PENDING: '#f59e0b', APPROVED: '#22c55e', REJECTED: '#ef4444', CANCELLED: '#94a3b8' };
  const accentFor = (s2) => STATUS_ACCENT[s2] || '#6366f1';

  // Summary counts for the stat cards (staff/approver view only).
  const counts = rows.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.75} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><AssignmentTurnedInIcon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{isStaff ? 'Asset Request Approvals' : 'My Asset Requests'}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 560 }}>{isStaff ? 'Review device requests from staff. Approving a request assigns the device automatically.' : 'Track the devices you have requested and their status.'}</Typography>
              </Box>
            </Stack>
            {!isStaff && <Button variant="contained" disableElevation startIcon={<DevicesIcon />} onClick={() => navigate('/assets')} sx={{ borderRadius: 3, fontWeight: 800, textTransform: 'none', whiteSpace: 'nowrap', bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9) } }}>Request a device</Button>}
          </Stack>
        </CardContent>
      </Card>

      {isStaff && (
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          <Grid item xs={6} md={3}><StatCard label="Pending" value={counts.PENDING || 0} icon={HourglassIcon} color="warning" onClick={() => setTab('PENDING')} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Approved" value={counts.APPROVED || 0} icon={ThumbUpIcon} color="success" onClick={() => setTab('APPROVED')} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Rejected" value={counts.REJECTED || 0} icon={ThumbDownIcon} color="error" onClick={() => setTab('REJECTED')} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Total shown" value={rows.length} icon={InboxIcon} color="primary" onClick={() => setTab('ALL')} /></Grid>
        </Grid>
      )}

      {isStaff && (
        <Card sx={{ ...softCard, mb: 2.5, overflow: 'hidden' }}>
          <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ px: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: 3 } }}>
            {STATUS_TABS.map((s) => <Tab key={s} value={s} label={s[0] + s.slice(1).toLowerCase()} />)}
          </Tabs>
        </Card>
      )}

      {loading ? (
        <Stack spacing={2}>{[1, 2, 3].map((i) => <Skeleton key={i} variant="rounded" height={96} sx={{ borderRadius: 4 }} />)}</Stack>
      ) : rows.length === 0 ? (
        <Card sx={{ ...softCard }}><CardContent>
          <EmptyState icon={InboxIcon}
            title={isStaff ? 'No requests here' : 'No requests yet'}
            subtitle={isStaff ? 'Approved and rejected requests will appear under their tabs.' : 'Browse available devices and request the one you need.'}
            action={!isStaff && <Button variant="contained" disableElevation onClick={() => navigate('/assets')} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Browse devices</Button>} />
        </CardContent></Card>
      ) : (
        <Stack spacing={2}>
          {rows.map((r) => (
            <Card key={r.id} sx={{
              ...softCard,
              borderLeft: '4px solid', borderLeftColor: accentFor(r.status),
              transition: '.22s ease',
              '&:hover': { transform: 'translateY(-2px)', boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette.common.black, 0.4)}` },
            }}>
              <CardContent>
                <Grid container spacing={2} alignItems="center">
                  <Grid item xs={12} md={isStaff ? 5 : 7}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Avatar variant="rounded" sx={{ bgcolor: alpha(accentFor(r.status), 0.15), color: accentFor(r.status), width: 44, height: 44, borderRadius: 2.5 }}><DevicesIcon fontSize="small" /></Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle1" fontWeight={800} noWrap>{r.asset?.name || 'Asset'}</Typography>
                        <Typography variant="caption" color="text.secondary" fontFamily="monospace">{r.asset?.assetCode}{r.asset?.type ? ` · ${r.asset.type.replace(/_/g, ' ')}` : ''}</Typography>
                      </Box>
                    </Stack>
                  </Grid>

                  {isStaff && (
                    <Grid item xs={12} md={3}>
                      <Typography variant="caption" color="text.secondary">Requested by</Typography>
                      <Typography variant="body2" fontWeight={600}>{fullName(r.requester)}</Typography>
                    </Grid>
                  )}

                  <Grid item xs={6} md={2}>
                    <StatusChip value={r.status} />
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{new Date(r.createdAt).toLocaleDateString()}</Typography>
                  </Grid>

                  <Grid item xs={6} md={2}>
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      {isApprover && r.status === 'PENDING' && (
                        <>
                          <Button size="small" variant="contained" disableElevation color="success" startIcon={<CheckCircleIcon />} onClick={() => { setComment(''); setDecision({ mode: 'approve', request: r }); }} sx={btnSx}>Approve</Button>
                          <Button size="small" variant="outlined" color="error" startIcon={<CancelIcon />} onClick={() => { setComment(''); setDecision({ mode: 'reject', request: r }); }} sx={btnSx}>Reject</Button>
                        </>
                      )}
                      {!isStaff && r.status === 'PENDING' && (
                        <Button size="small" color="error" onClick={() => cancelMine(r)} sx={btnSx}>Cancel</Button>
                      )}
                    </Stack>
                  </Grid>
                </Grid>

                {(r.reason || r.reviewComment) && <Divider sx={{ my: 1.5, borderColor: (t) => alpha(t.palette.divider, 0.7) }} />}
                {r.reason && <Typography variant="body2" color="text.secondary"><b>Reason:</b> {r.reason}</Typography>}
                {r.reviewComment && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    <b>{r.status === 'REJECTED' ? 'Decline note' : 'ICT note'}:</b> {r.reviewComment}{r.reviewer ? ` — ${fullName(r.reviewer)}` : ''}
                  </Typography>
                )}
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      <Dialog open={!!decision} onClose={() => setDecision(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{decision?.mode === 'approve' ? 'Approve request' : 'Reject request'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {decision?.request?.asset?.name} ({decision?.request?.asset?.assetCode}) for {fullName(decision?.request?.requester)}.
            {decision?.mode === 'approve' ? ' Approving will assign this device to them and create a handover record.' : ''}
          </Typography>
          <TextField
            label={decision?.mode === 'approve' ? 'Note (optional)' : 'Reason for rejection'}
            fullWidth multiline rows={3} value={comment} onChange={(e) => setComment(e.target.value)}
            required={decision?.mode === 'reject'}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDecision(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation color={decision?.mode === 'approve' ? 'success' : 'error'} onClick={decide} disabled={saving} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>
            {saving ? 'Working…' : decision?.mode === 'approve' ? 'Approve & assign' : 'Reject'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}