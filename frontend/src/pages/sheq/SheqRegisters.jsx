import { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Chip, Button, Stack, DialogContent, TextField, MenuItem, Typography,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell } from './_ui.jsx';

const expiryColor = (s) => ({ VALID: 'success', EXPIRING: 'warning', EXPIRED: 'error', NONE: 'default' }[s] || 'default');
const F = (name, label, type = 'text', options) => ({ name, label, type, options });

// Each register: its endpoint, table columns, and create-form fields.
const REGISTERS = [
  { key: 'compliance', label: 'Compliance', endpoint: '/sheq/compliance',
    columns: [['requirement', 'Requirement'], ['regulation', 'Regulation'], ['status', 'Status', pretty], ['expiryStatus', 'Expiry', null, true]],
    fields: [F('requirement', 'Requirement'), F('regulation', 'Regulation / standard'), F('licenceRef', 'Licence / permit ref'), F('expiryDate', 'Expiry date', 'date'), F('status', 'Status', 'select', ['PENDING', 'COMPLIANT', 'NON_COMPLIANT', 'NOT_APPLICABLE'])] },
  { key: 'documents', label: 'Controlled Docs', endpoint: '/sheq/documents',
    columns: [['documentNumber', 'Number'], ['title', 'Title'], ['category', 'Category', pretty], ['version', 'Version'], ['status', 'Status', pretty], ['expiryStatus', 'Review/Expiry', null, true]],
    fields: [F('title', 'Title'), F('category', 'Category', 'select', ['POLICY', 'PROCEDURE', 'FORM', 'CHECKLIST', 'PLAN', 'MANUAL', 'REPORT']), F('ownerId', 'Owner user ID'), F('approverId', 'Approver user ID'), F('effectiveDate', 'Effective date', 'date'), F('reviewDate', 'Review date', 'date'), F('expiryDate', 'Expiry date', 'date'), F('acknowledgementRequired', 'Acknowledgement required', 'select', ['true', 'false'])] },
  { key: 'audits', label: 'Audits', endpoint: '/sheq/audits',
    columns: [['auditNumber', 'Number'], ['title', 'Title'], ['status', 'Status', pretty], ['scheduledFor', 'Scheduled', (v) => v ? new Date(v).toLocaleDateString() : '—']],
    fields: [F('title', 'Audit title'), F('scope', 'Scope'), F('criteria', 'Criteria (e.g. ISO 45001)'), F('scheduledFor', 'Scheduled for', 'date'), F('status', 'Status', 'select', ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED'])] },
];

export default function SheqRegisters() {
  const { toast } = useToast();
  const ask = usePrompt();
  const [params, setParams] = useSearchParams();
  const tab = REGISTERS.some((reg) => reg.key === params.get('tab')) ? params.get('tab') : 'compliance';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({});
  const [docFile, setDocFile] = useState(null);
  const [revisionTarget, setRevisionTarget] = useState(null);
  const [revisionFile, setRevisionFile] = useState(null);
  const [revisionSummary, setRevisionSummary] = useState('');
  const [ackTarget, setAckTarget] = useState(null);
  const [ackHistory, setAckHistory] = useState([]);
  const reg = REGISTERS.find((r) => r.key === tab);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get(reg.endpoint); setRows(data.data || []); }
    catch { setRows([]); } finally { setLoading(false); }
  }, [reg.endpoint]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    const required = reg.fields[0].name;
    if (!form[required]) { toast.error(`${reg.fields[0].label} is required`); return; }
    try {
      const payload = { ...form };
      if (tab === 'documents') {
        payload.acknowledgementRequired = form.acknowledgementRequired === 'true';
        if (docFile) {
          const fd = new FormData(); fd.append('file', docFile);
          const upload = await api.post('/sheq/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
          payload.fileKey = upload.data.data.key;
        }
      }
      await api.post(reg.endpoint, payload, { _silent: true });
      toast.success(`${reg.label} added`); setOpen(false); setForm({}); setDocFile(null); load();
    }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const submitRevision = async () => {
    if (!revisionTarget || !revisionFile) { toast.error('Choose the revised document file'); return; }
    try {
      const fd = new FormData(); fd.append('file', revisionFile);
      const upload = await api.post('/sheq/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      await api.post(`/sheq/documents/${revisionTarget.id}/revisions`, { fileKey: upload.data.data.key, changeSummary: revisionSummary }, { _silent: true });
      toast.success('Revision submitted for approval'); setRevisionTarget(null); setRevisionFile(null); setRevisionSummary(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit revision'); }
  };
  const approveRevision = async (doc) => {
    const revision = doc.revisions?.[0]; if (!revision) return;
    try {
      const response = await api.post(`/sheq/documents/${doc.id}/revisions/${revision.id}/approve`, {}, { _silent: true });
      toast.success(response?.data?.data?.status === 'UNDER_REVIEW' ? 'Level approved' : `Version ${revision.version} approved`);
      load();
    }
    catch (e) { toast.error(e.response?.data?.message || 'Could not approve revision'); }
  };
  const rejectRevision = async (doc) => {
    const revision = doc.revisions?.[0]; if (!revision) return;
    const reason = await ask({ title: 'Reject this revision?', label: 'Why is it being rejected?', required: true, confirmLabel: 'Reject', tone: 'danger' });
    if (!reason?.trim()) return;
    try { await api.post(`/sheq/documents/${doc.id}/revisions/${revision.id}/reject`, { reason: reason.trim() }, { _silent: true }); toast.success('Revision rejected'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not reject revision'); }
  };
  const acknowledge = async (doc) => {
    try { await api.post(`/sheq/documents/${doc.id}/acknowledge`, {}, { _silent: true }); toast.success('Document acknowledged'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not acknowledge document'); }
  };
  const showAcknowledgements = async (doc) => {
    try { const result = await api.get(`/sheq/documents/${doc.id}/acknowledgements`); setAckHistory(result.data.data || []); setAckTarget(doc); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load acknowledgements'); }
  };

  return (
    <SheqShell
      icon={FactCheckIcon}
      title="SHEQ Registers"
      subtitle="Compliance, controlled documents and audit registers. PPE, training and drills are managed in their operational workspaces."
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({}); setOpen(true); }}>Add {reg.label}</Button>}
    >
      <Card sx={{ mb: 2 }}><Tabs value={tab} onChange={(_e, v) => setParams({ tab: v }, { replace: true })} variant="scrollable" scrollButtons="auto">
        {REGISTERS.map((r) => <Tab key={r.key} value={r.key} label={r.label} />)}
      </Tabs></Card>

      <Card sx={{ overflow: 'hidden' }}>
        {!loading && !rows.length ? <EmptyState title={`No ${reg.label.toLowerCase()} yet`} subtitle="Add the first entry." /> : (
          <Box sx={{ overflowX: 'auto' }}><Table size="small">
            <TableHead><TableRow>{reg.columns.map((c) => <TableCell key={c[0]}>{c[1]}</TableCell>)}{tab === 'documents' && <TableCell>Revision history / actions</TableCell>}</TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  {reg.columns.map((c) => {
                    const [field, , fmt, isExpiry] = c;
                    const v = r[field];
                    return <TableCell key={field}>
                      {isExpiry ? <Chip size="small" color={expiryColor(v)} label={v === 'NONE' ? '—' : pretty(v || 'NONE')} />
                        : fmt ? fmt(v) : (v ?? '—')}
                    </TableCell>;
                  })}
                  {tab === 'documents' && <TableCell><Stack spacing={0.5}>
                    {(r.revisions || []).map((v) => <Stack key={v.id} direction="row" alignItems="center" spacing={0.5}>
                      {v.fileKey && <Button size="small" component="a" href={v.fileKey} target="_blank">v{v.version} file</Button>}
                      <Chip size="small" label={`${pretty(v.status)} · ${v._count?.acknowledgements || 0} ack`} />
                      {v.status === 'UNDER_REVIEW' && v.approval?.next && <Typography variant="caption">Level {v.approval.done + 1} of {v.approval.total} · {v.approval.next}</Typography>}
                    </Stack>)}
                    <Stack direction="row" spacing={0.5}>
                      <Button size="small" onClick={() => { setRevisionTarget(r); setRevisionFile(null); setRevisionSummary(''); }}>New revision</Button>
                      <Button size="small" onClick={() => showAcknowledgements(r)}>Ack status</Button>
                      {r.status === 'UNDER_REVIEW' && (r.revisions?.[0]?.approval?.canAct ?? true) && <><Button size="small" color="success" onClick={() => approveRevision(r)}>Approve</Button><Button size="small" color="error" onClick={() => rejectRevision(r)}>Reject</Button></>}
                      {r.acknowledgementRequired && r.status === 'ACTIVE' && !r.revisions?.[0]?.acknowledgements?.length && <Button size="small" onClick={() => acknowledge(r)}>Acknowledge</Button>}
                    </Stack>
                  </Stack></TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table></Box>
        )}
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add {reg.label}</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ mt: 0.5 }}>
          {reg.fields.map((f) => f.type === 'select' ? (
            <TextField key={f.name} select label={f.label} value={form[f.name] || ''} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))}>
              {f.options.map((o) => <MenuItem key={o} value={o}>{f.name === 'acknowledgementRequired' ? (o === 'true' ? 'Yes' : 'No') : pretty(o)}</MenuItem>)}
            </TextField>
          ) : (
            <TextField key={f.name} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
              label={f.label} InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
              value={form[f.name] || ''} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))} />
          ))}
          {tab === 'documents' && <Button component="label" variant="outlined">{docFile?.name || 'Upload document file'}<input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx,.csv" onChange={(e) => setDocFile(e.target.files?.[0] || null)} /></Button>}
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
      <Dialog open={!!revisionTarget} onClose={() => setRevisionTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Submit revision · {revisionTarget?.documentNumber}</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField multiline minRows={2} label="Change summary" value={revisionSummary} onChange={(e) => setRevisionSummary(e.target.value)} />
          <Button component="label" variant="outlined">{revisionFile?.name || 'Choose revised file'}<input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx,.csv" onChange={(e) => setRevisionFile(e.target.files?.[0] || null)} /></Button>
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setRevisionTarget(null)}>Cancel</Button><Button variant="contained" disabled={!revisionFile} onClick={submitRevision}>Submit for approval</Button></DialogActions>
      </Dialog>
      <Dialog open={!!ackTarget} onClose={() => setAckTarget(null)} maxWidth="md" fullWidth>
        <DialogTitle>Acknowledgements · {ackTarget?.documentNumber}</DialogTitle>
        <DialogContent dividers><Stack spacing={1.5}>{ackHistory.map((revision) => <Box key={revision.version}>
          <Typography fontWeight={800}>Version {revision.version} · {pretty(revision.status)}</Typography>
          {!revision.acknowledgements.length ? <Typography variant="body2" color="text.secondary">No acknowledgements recorded.</Typography> : revision.acknowledgements.map((ack) => <Typography key={ack.id} variant="body2">{[ack.user?.firstName, ack.user?.lastName].filter(Boolean).join(' ') || ack.user?.email || ack.userId} · {new Date(ack.acknowledgedAt).toLocaleString()}</Typography>)}
        </Box>)}</Stack></DialogContent>
        <DialogActions><Button onClick={() => setAckTarget(null)}>Close</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
