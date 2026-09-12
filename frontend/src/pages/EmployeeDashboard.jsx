import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Grid, Card, CardContent, Typography, Box, Stack, List, ListItem, ListItemText,
  ListItemIcon, Button, Divider, Skeleton, Avatar, Dialog, DialogTitle, DialogContent, Chip,
  DialogActions, IconButton,
} from '@mui/material';
import LaptopIcon from '@mui/icons-material/LaptopMacOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import AddCircleIcon from '@mui/icons-material/AddCircleOutline';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DownloadIcon from '@mui/icons-material/Download';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { api, downloadFile } from '../api/client.js';
import { StatCard, StatusChip, EmptyState } from '../components/common/ui.jsx';
import { AttachmentThumb, AttachmentLightbox, isPreviewable } from '../components/common/AttachmentPreview.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import RolePanels from '../components/dashboard/RolePanels.jsx';
import ExceptionSnapshot from '../components/operations/ExceptionSnapshot.jsx';
import MorningControlSnapshot from '../components/operations/MorningControlSnapshot.jsx';
import { useNavigationExperience } from '../utils/navigationExperience.js';
import { reportingAreasForModules } from '../utils/moduleAccess.js';

const apiPath = (u) => (u || '').replace(/^\/api/, '');
const TYPE_LABEL = (t) => String(t).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export default function EmployeeDashboard() {
  const navigate = useNavigate();
  const { user, moduleVisibility } = useAuth();
  const { moduleCount } = useNavigationExperience();
  const ictEnabled = moduleVisibility?.ict !== false;
  const hasOperationalReporting = ['ict', 'fleet', 'workshop', 'sheq'].some((key) => moduleVisibility?.[key] !== false);
  const controlRole = ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(user?.role);
  const reportAreas = reportingAreasForModules(moduleVisibility);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [docsFor, setDocsFor] = useState(null);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const safe = (promise, fallback) => promise.then((value) => value).catch(() => fallback);
        const [dashboard, reports, legacy] = await Promise.all([
          safe(api.get('/dashboard/me'), { data: { data: { cards: {}, assignments: [], requests: [] } } }),
          hasOperationalReporting ? safe(api.get('/sheq/reports', { params: { scope: 'mine', areas: reportAreas.join(',') } }), { data: { data: [] } }) : Promise.resolve({ data: { data: [] } }),
          ictEnabled ? safe(api.get('/tickets', { params: { scope: 'mine', limit: 100 } }), { data: { data: [] } }) : Promise.resolve({ data: { data: [] } }),
        ]);
        const serviceIssues = (reports.data.data || []).map((r) => ({
          id: r.id, number: r.reportNumber, title: r.categoryLabel || r.description,
          status: r.status, createdAt: r.createdAt, serviceArea: r.serviceArea, source: 'REPORT',
        }));
        const legacyIssues = (legacy.data.data || []).map((t) => ({
          id: t.id, number: t.ticketNo, title: t.subject, status: t.status,
          createdAt: t.createdAt, serviceArea: 'ICT', source: 'LEGACY_ICT',
        }));
        const reportedIssues = [...serviceIssues, ...legacyIssues]
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        const closed = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED']);
        setData({
          ...dashboard.data.data,
          reportedIssues,
          issueSummary: {
            open: reportedIssues.filter((r) => !closed.has(r.status)).length,
            resolved: reportedIssues.filter((r) => ['RESOLVED', 'CLOSED'].includes(r.status)).length,
          },
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [ictEnabled, hasOperationalReporting, reportAreas.join(',')]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const c = data?.cards || {};

  const cards = [
    ...(ictEnabled ? [{ label: 'My Devices', value: c.myAssets, icon: LaptopIcon, color: 'primary', to: '/assets' }] : []),
    ...(hasOperationalReporting ? [
      { label: 'My Open Issues', value: data?.issueSummary?.open, icon: ConfirmationNumberIcon, color: 'warning', to: '/issues/my' },
      { label: 'Resolved Issues', value: data?.issueSummary?.resolved, icon: TaskAltIcon, color: 'success', to: '/issues/my' },
    ] : []),
    ...(ictEnabled ? [{ label: 'Pending Requests', value: c.pendingRequests, icon: InboxIcon, color: 'info', to: '/requests' }] : []),
  ];

  return (
    <Box>
      {/* Greeting banner */}
      <Card sx={{ mb: 3, borderRadius: 4, background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark}, ${t.palette.primary.main} 62%, ${t.palette.secondary.main})`, color: '#fff', border: 0, position: 'relative', overflow: 'hidden' }}>
        <Box sx={{ position: 'absolute', top: -70, right: -30, width: 220, height: 220, borderRadius: '50%', bgcolor: 'rgba(255,255,255,0.12)', pointerEvents: 'none' }} />
        <Box sx={{ position: 'absolute', bottom: -90, left: '35%', width: 180, height: 180, borderRadius: '50%', bgcolor: 'rgba(255,255,255,0.07)', pointerEvents: 'none' }} />
        <CardContent sx={{ py: 3, position: 'relative' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={2}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h5" fontWeight={800}>{greeting}, {user?.firstName} 👋</Typography>
                {moduleCount > 0 && <Chip size="small" label={`${moduleCount} operational module${moduleCount === 1 ? '' : 's'}`} sx={{ bgcolor: 'rgba(255,255,255,.16)', color: '#fff', fontWeight: 700 }} />}
              </Stack>
              <Typography variant="body2" sx={{ opacity: 0.9, mt: 0.5 }}>{moduleCount > 0 ? 'Your priorities, queues and operational modules are consolidated here so you can work from one dashboard.' : 'Here is a quick look at your devices, reported issues and requests.'}</Typography>
            </Box>
            <Stack direction="row" spacing={1.5}>
              {ictEnabled && <Button variant="contained" color="inherit" sx={{ color: 'primary.main', bgcolor: '#fff', borderRadius: 2.5, fontWeight: 700 }} startIcon={<DevicesIcon />} onClick={() => navigate('/assets')}>Request a device</Button>}
              {hasOperationalReporting && <Button variant="outlined" color="inherit" sx={{ borderColor: 'rgba(255,255,255,0.6)', borderRadius: 2.5, fontWeight: 700 }} startIcon={<AddCircleIcon />} onClick={() => navigate('/report')}>Report an Issue</Button>}
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {controlRole && <MorningControlSnapshot compact />}
      {controlRole && <ExceptionSnapshot />}

      <RolePanels />

      <Grid container spacing={2.5} sx={{ mb: 0.5 }}>
        {cards.map((card) => (
          <Grid item xs={6} md={3} key={card.label}>
            {loading ? <Skeleton variant="rounded" height={108} /> : <StatCard {...card} onClick={card.to ? () => navigate(card.to) : undefined} />}
          </Grid>
        ))}
      </Grid>

      {ictEnabled ? <Grid container spacing={2.5} sx={{ mt: 0.5 }}>
        {/* My assigned devices */}
        <Grid item xs={12} md={7}>
          <Card sx={{ height: '100%' }}>
            <CardContent>
              <Typography variant="h6" gutterBottom>My Assigned Devices</Typography>
              {loading ? <Skeleton variant="rounded" height={180} /> : (
                (data?.assignments || []).length === 0 ? (
                  <EmptyState icon={LaptopIcon} title="No devices assigned to you yet"
                    subtitle="Browse available devices and send a request — ICT will review it."
                    action={<Button variant="contained" onClick={() => navigate('/assets')}>Browse available devices</Button>} />
                ) : (
                  <List disablePadding>
                    {data.assignments.map((a, i) => (
                      <Box key={a.id}>
                        {i > 0 && <Divider component="li" />}
                        <ListItem disableGutters
                          secondaryAction={
                            <Stack direction="row" spacing={1} alignItems="center">
                              {a.handover?.attachments?.length > 0 && (
                                <Button size="small" startIcon={<AttachFileIcon fontSize="small" />} onClick={() => setDocsFor(a)}>
                                  {a.handover.attachments.length}
                                </Button>
                              )}
                              <StatusChip value={a.asset?.type} />
                            </Stack>
                          }>
                          <ListItemIcon sx={{ minWidth: 44 }}>
                            <Avatar variant="rounded" sx={{ bgcolor: 'primary.main', width: 38, height: 38 }}><LaptopIcon fontSize="small" /></Avatar>
                          </ListItemIcon>
                          <ListItemText
                            primary={<Typography variant="body2" fontWeight={700}>{a.asset?.name}</Typography>}
                            secondary={`${a.asset?.serialNumber} · since ${new Date(a.assignedAt).toLocaleDateString()}${a.handover?.documentNo ? ` · ${a.handover.documentNo}` : ''}`}
                          />
                        </ListItem>
                      </Box>
                    ))}
                  </List>
                )
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* My requests + reported issues */}
        <Grid item xs={12} md={5}>
          <Card sx={{ mb: 2.5 }}>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6">My Requests</Typography>
                <Button size="small" onClick={() => navigate('/requests')}>View all</Button>
              </Stack>
              {loading ? <Skeleton variant="rounded" height={120} /> : (
                (data?.requests || []).length === 0 ? (
                  <Typography variant="body2" color="text.secondary">No asset requests yet.</Typography>
                ) : (
                  <List dense disablePadding>
                    {data.requests.map((r) => (
                      <ListItem key={r.id} disableGutters secondaryAction={<StatusChip value={r.status} />}>
                        <ListItemText
                          primary={<Typography variant="body2">{r.asset?.name || 'Asset'}</Typography>}
                          secondary={r.asset?.serialNumber}
                        />
                      </ListItem>
                    ))}
                  </List>
                )
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6">My Recent Reported Issues</Typography>
                <Button size="small" onClick={() => navigate('/issues/my')}>View all</Button>
              </Stack>
              {loading ? <Skeleton variant="rounded" height={120} /> : (
                (data?.reportedIssues || []).length === 0 ? (
                  <Typography variant="body2" color="text.secondary">You haven't reported any issues.</Typography>
                ) : (
                  <List dense disablePadding>
                    {data.reportedIssues.slice(0, 5).map((t) => (
                      <ListItem key={t.id} disableGutters secondaryAction={<StatusChip value={t.status} />}
                        sx={{ cursor: 'pointer' }} onClick={() => navigate(t.source === 'LEGACY_ICT' ? `/issues/legacy-ict/${t.id}` : '/issues/my')}>
                        <ListItemText
                          primary={<Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>{t.title}</Typography>}
                          secondary={t.number || new Date(t.createdAt).toLocaleDateString()}
                        />
                      </ListItem>
                    ))}
                  </List>
                )
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid> : hasOperationalReporting ? <Card sx={{ mt: 2.5 }}><CardContent><Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}><Typography variant="h6">My Recent Reported Issues</Typography><Button size="small" onClick={() => navigate('/issues/my')}>View all</Button></Stack>{loading ? <Skeleton variant="rounded" height={120} /> : (data?.reportedIssues || []).length === 0 ? <Typography variant="body2" color="text.secondary">You haven't reported any issues.</Typography> : <List dense disablePadding>{data.reportedIssues.slice(0, 6).map((t) => <ListItem key={t.id} disableGutters secondaryAction={<StatusChip value={t.status} />} sx={{ cursor: 'pointer' }} onClick={() => navigate('/issues/my')}><ListItemText primary={<Typography variant="body2" fontWeight={650}>{t.title}</Typography>} secondary={t.number || new Date(t.createdAt).toLocaleDateString()} /></ListItem>)}</List>}</CardContent></Card> : null}

      {/* Documents for a device — read-only, download only */}
      <Dialog open={!!docsFor} onClose={() => setDocsFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Documents — {docsFor?.asset?.name}</DialogTitle>
        <DialogContent>
          {docsFor?.handover?.attachments?.some(isPreviewable) && (
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              {docsFor.handover.attachments.filter(isPreviewable).map((att) => (
                <AttachmentThumb key={att.id} attachment={att} onOpen={setPreview} />
              ))}
            </Stack>
          )}
          <List dense disablePadding>
            {(docsFor?.handover?.attachments || []).filter((a) => !isPreviewable(a)).map((att) => (
              <ListItem key={att.id} disableGutters
                secondaryAction={<IconButton size="small" onClick={() => downloadFile(apiPath(att.fileUrl), att.fileName)}><DownloadIcon fontSize="small" /></IconButton>}>
                <InsertDriveFileIcon fontSize="small" sx={{ mr: 1.5, color: 'text.secondary' }} />
                <ListItemText primary={att.fileName} primaryTypographyProps={{ fontSize: 14 }} />
              </ListItem>
            ))}
          </List>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDocsFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      <AttachmentLightbox attachment={preview} open={!!preview} onClose={() => setPreview(null)} />
    </Box>
  );
}
