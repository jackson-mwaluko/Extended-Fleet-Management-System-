import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Grid, Typography, Stack, Button, TextField,
  MenuItem, Divider, Avatar, IconButton, Skeleton, Chip,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SendIcon from '@mui/icons-material/SendOutlined';
import AttachFileIcon from '@mui/icons-material/AttachFileOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import { api, downloadFile } from '../api/client.js';
import { StatusChip } from '../components/common/ui.jsx';
import { SlaBadge } from '../components/common/SlaBadge.jsx';
import { AttachmentThumb, AttachmentLightbox, isPreviewable } from '../components/common/AttachmentPreview.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from '../utils/permissions.js';
import { useToast } from '../context/ToastContext.jsx';
import { IctShell, ictPanelSx, ictActionBtnSx, ictChipSx } from './ict/_ui.jsx';
import { PurchasesForRecord } from './procurement/RequestParts.jsx';

const STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'];
const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

function Section({ title, action, children, last }) {
  return (
    <Box sx={{ px: 1.75, py: 1.5, borderBottom: last ? 0 : 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={850}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

function Field({ label, children }) {
  return (
    <Box sx={{ py: 0.85, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
      <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: 10.5, display: 'block', mb: 0.5 }}>
        {label}
      </Typography>
      {children}
    </Box>
  );
}

export default function IctIssueDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { canAny } = usePermissions();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN') || canAny('ict.ticket.view', 'ict.ticket.manage');
  const backPath = canManage ? '/ict/issues' : '/issues/my';

  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [staff, setStaff] = useState([]);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!canManage) return;
    api.get('/users', { params: { limit: 100 } })
      .then(({ data }) => setStaff(data.data.filter((u) => ['ICT_TECHNICIAN', 'ICT_ADMIN', 'SUPER_ADMIN'].includes(u.role) && u.isActive)))
      .catch(() => {});
  }, [canManage]);

  const load = useCallback(async () => {
    const { data } = await api.get(`/tickets/${id}`);
    setTicket(data.data);
    setLoading(false);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const patch = async (changes) => {
    const { data } = await api.patch(`/tickets/${id}`, changes);
    setTicket((t) => ({ ...t, ...data.data }));
    load();
  };

  const postComment = async () => {
    if (!comment.trim()) return;
    setSaving(true);
    try {
      await api.post(`/tickets/${id}/comments`, { body: comment });
      setComment('');
      load();
    } finally {
      setSaving(false);
    }
  };

  const uploadFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api.post(`/tickets/${id}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      toast.success('Attachment added');
      e.target.value = '';
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed');
    }
  };

  const fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

  if (loading || !ticket) {
    return (
      <IctShell icon={ConfirmationNumberIcon} title="ICT Issue">
        <Skeleton variant="rectangular" height={400} sx={{ borderRadius: '14px' }} />
      </IctShell>
    );
  }

  const headerAction = (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <IconButton size="small" onClick={() => navigate(backPath)} sx={{ borderRadius: '10px', border: 1, borderColor: 'divider' }}><ArrowBackIcon fontSize="small" /></IconButton>
      <SlaBadge resolutionDueAt={ticket.resolutionDueAt} slaBreached={ticket.slaBreached} status={ticket.status} size="medium" />
    </Stack>
  );

  return (
    <IctShell
      icon={ConfirmationNumberIcon}
      title={ticket.subject}
      subtitle={ticket.ticketNo}
      action={headerAction}
    >
      <Grid container spacing={1.5}>
        <Grid item xs={12} md={8}>
          <Box sx={ictPanelSx}>
            <Section title="Description">
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.55, fontSize: 13, color: 'text.primary' }}>
                {ticket.description || '—'}
              </Typography>
            </Section>

            <Section title="Comments">
              <Stack spacing={0.85} sx={{ mb: 1.5 }}>
                {!ticket.comments?.length && (
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>No comments yet.</Typography>
                )}
                {ticket.comments?.map((cm) => (
                  <Stack
                    key={cm.id}
                    direction="row"
                    spacing={1}
                    alignItems="flex-start"
                    sx={{ p: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.02), border: 1, borderColor: 'divider' }}
                  >
                    <Avatar sx={{ width: 30, height: 30, fontSize: 11, fontWeight: 800, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
                      {cm.author?.firstName?.[0]}{cm.author?.lastName?.[0]}
                    </Avatar>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="body2" fontWeight={800} sx={{ fontSize: 12.5 }}>{cm.author?.firstName} {cm.author?.lastName}</Typography>
                        <Typography variant="caption" color="text.secondary">{new Date(cm.createdAt).toLocaleString()}</Typography>
                        {cm.isInternal && <Chip size="small" label="Internal" sx={{ ...ictChipSx('warning'), height: 20, fontSize: 10 }} />}
                      </Stack>
                      <Typography variant="body2" sx={{ mt: 0.4, fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word' }}>{cm.body}</Typography>
                    </Box>
                  </Stack>
                ))}
              </Stack>
              <Stack direction="row" spacing={0.75}>
                <TextField
                  fullWidth size="small" placeholder="Add a comment…" value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); postComment(); } }}
                />
                <Button variant="contained" disableElevation endIcon={<SendIcon sx={{ fontSize: 16 }} />} onClick={postComment} disabled={saving} sx={ictActionBtnSx}>Send</Button>
              </Stack>
            </Section>

            <Section
              title="Attachments"
              action={(
                <Button component="label" size="small" variant="outlined" startIcon={<AttachFileIcon sx={{ fontSize: 16 }} />} sx={ictActionBtnSx}>
                  Upload
                  <input type="file" hidden onChange={uploadFile} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip" />
                </Button>
              )}
            >
              {!ticket.attachments?.length && (
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>No files attached.</Typography>
              )}
              {ticket.attachments?.some(isPreviewable) && (
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  {ticket.attachments.filter(isPreviewable).map((att) => (
                    <AttachmentThumb key={att.id} attachment={att} onOpen={setPreview} />
                  ))}
                </Stack>
              )}
              <Stack spacing={0.5}>
                {ticket.attachments?.filter((a) => !isPreviewable(a)).map((att) => (
                  <Stack key={att.id} direction="row" alignItems="center" spacing={1} sx={{ p: 0.85, borderRadius: '10px', border: 1, borderColor: 'divider' }}>
                    <Box sx={{ width: 30, height: 30, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}>
                      <InsertDriveFileIcon sx={{ fontSize: 16 }} />
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700} sx={{ fontSize: 12.5, wordBreak: 'break-word' }}>{att.fileName}</Typography>
                      <Typography variant="caption" color="text.secondary">{fmtSize(att.sizeBytes)}</Typography>
                    </Box>
                    <IconButton size="small" onClick={() => downloadFile(att.fileUrl.replace(/^\/api/, ''), att.fileName)} sx={{ borderRadius: '10px' }}>
                      <DownloadIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                ))}
              </Stack>
            </Section>

            <Section title="History" last>
              {!ticket.history?.length ? (
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>No history yet.</Typography>
              ) : (
                <Stack spacing={0} sx={{ mt: 0.25 }}>
                  {ticket.history.map((h, i) => (
                    <Stack key={h.id} direction="row" spacing={1.25} sx={{ py: 0.85, borderBottom: i < ticket.history.length - 1 ? 1 : 0, borderColor: 'divider' }}>
                      <Box sx={{ width: 8, height: 8, borderRadius: '2px', mt: 0.55, flexShrink: 0, bgcolor: 'primary.main' }} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontSize: 12.5, lineHeight: 1.45 }}>
                          <b>{h.actor?.firstName} {h.actor?.lastName}</b> changed <b>{h.field}</b>
                          {h.oldValue ? ` from "${h.oldValue}"` : ''} to <b>{h.newValue}</b>
                        </Typography>
                        <Typography variant="caption" color="text.secondary">{new Date(h.createdAt).toLocaleString()}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Section>

            {/* Hardware, licences or services Procurement is buying to resolve this issue. */}
            <Section title="Purchases">
              <PurchasesForRecord source={{ type: 'ICT_TICKET', id: ticket.id, label: `ICT issue ${ticket.ticketNo || ticket.reportNumber || ''}`.trim(), department: 'ICT' }} title="" />
            </Section>
          </Box>
        </Grid>

        <Grid item xs={12} md={4}>
          <Box sx={{ ...ictPanelSx, position: { md: 'sticky' }, top: { md: 16 } }}>
            <Box sx={{ px: 1.75, py: 1.15, borderBottom: 1, borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.02) }}>
              <Typography variant="subtitle2" fontWeight={850}>Details</Typography>
            </Box>
            <Box sx={{ px: 1.75, py: 0.5 }}>
              <Field label="Status">
                {canManage ? (
                  <TextField select size="small" value={ticket.status} onChange={(e) => patch({ status: e.target.value })} fullWidth>
                    {STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
                  </TextField>
                ) : <StatusChip value={ticket.status} />}
              </Field>
              <Field label="Priority">
                {canManage ? (
                  <TextField select size="small" value={ticket.priority} onChange={(e) => patch({ priority: e.target.value })} fullWidth>
                    {PRIORITIES.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                  </TextField>
                ) : <StatusChip value={ticket.priority} type="priority" />}
              </Field>
              <Field label="Category"><StatusChip value={ticket.category} /></Field>
              {ticket.resolutionDueAt && (
                <Field label="SLA deadline">
                  <Typography variant="body2" sx={{ fontSize: 13 }}>{new Date(ticket.resolutionDueAt).toLocaleString()}</Typography>
                </Field>
              )}
              <Field label="Requester">
                <Typography variant="body2" sx={{ fontSize: 13 }}>{ticket.requester?.firstName} {ticket.requester?.lastName}</Typography>
              </Field>
              <Field label="Assignee">
                {canManage ? (
                  <TextField select size="small" fullWidth value={ticket.assignee?.id || ''}
                    onChange={(e) => patch({ assigneeId: e.target.value || null })}>
                    <MenuItem value="">Unassigned</MenuItem>
                    {staff.map((u) => <MenuItem key={u.id} value={u.id}>{u.firstName} {u.lastName}</MenuItem>)}
                  </TextField>
                ) : (
                  <Typography variant="body2" sx={{ fontSize: 13 }}>{ticket.assignee ? `${ticket.assignee.firstName} ${ticket.assignee.lastName}` : 'Unassigned'}</Typography>
                )}
              </Field>
              <Field label="Created">
                <Typography variant="body2" sx={{ fontSize: 13 }}>{new Date(ticket.createdAt).toLocaleString()}</Typography>
              </Field>
            </Box>
          </Box>
        </Grid>
      </Grid>

      <AttachmentLightbox attachment={preview} open={!!preview} onClose={() => setPreview(null)} />
    </IctShell>
  );
}
