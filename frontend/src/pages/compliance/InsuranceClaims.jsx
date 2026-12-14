/*
 * Compliance → Insurance → Claims: a loss claimed on a policy, usually an
 * accident SHEQ recorded and Compliance sent to insurance, repaired on a
 * Workshop job card. Shows the repair cost, the excess, what the insurer pays,
 * what the company bears, what has been received and what is still owed.
 * Compliance runs the claim; Finance records the money the insurer pays into a
 * bank account and closes a claim with money left unpaid.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, Drawer, Grid, IconButton, InputAdornment, Link, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { useSearchParams } from 'react-router-dom';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ClaimIcon from '@mui/icons-material/CarCrashOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { CountPills, ModernTable, Panel, actionButtonSx } from '../finance/modernUi.jsx';
import { Section, SimpleForm, errText } from './InsuranceParts.jsx';

export const CLAIM_STATUS = {
  DRAFT: ['Draft', 'default'],
  SUBMITTED: ['With insurer', 'info'],
  UNDER_ASSESSMENT: ['Being assessed', 'info'],
  APPROVED: ['Approved: awaiting money', 'warning'],
  PARTIALLY_SETTLED: ['Part paid', 'warning'],
  SETTLED: ['Settled', 'success'],
  REJECTED: ['Rejected', 'error'],
  WITHDRAWN: ['Withdrawn', 'default'],
  CLOSED: ['Closed', 'default'],
};
const FILTERS = {
  OPEN: 'DRAFT,SUBMITTED,UNDER_ASSESSMENT',
  MONEY: 'APPROVED,PARTIALLY_SETTLED',
  DONE: 'SETTLED,CLOSED',
  FAILED: 'REJECTED,WITHDRAWN',
};
const MODE_LABEL = { COMPANY: 'Insurer pays the company', REPAIRER: 'Insurer pays the repairer' };
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const orDash = (v, c) => (v == null ? '—' : money(v, c));

export function ClaimStatus({ status }) {
  const [label, tone] = CLAIM_STATUS[status] || [status, 'default'];
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label} />;
}

/* ── New claim ──────────────────────────────────────────────────────────── */

function NewClaimDialog({ start, meta, onClose, onCreated }) {
  const { toast } = useToast();
  const vehicles = useApiData('/fleet/vehicles').data || [];
  const policies = useApiData('/insurance/policies', { params: { status: 'ACTIVE,EXPIRED,RENEWED' } }).data || [];
  const [v, setV] = useState(() => ({
    claimType: 'ACCIDENT_DAMAGE', settlementMode: 'COMPANY', incidentDate: iso(start?.createdAt || new Date()),
    vehicleId: start?.relatedVehicleId || start?.vehicleId || '', policyId: '', description: start?.description || '', location: '', estimatedLoss: '', repairCost: '', insurerClaimRef: start?.insuranceClaimRef || '',
  }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const fromJob = start?.kind === 'job';
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...v, ...(start?.kind === 'report' ? { serviceReportId: start.id } : {}), ...(fromJob ? { workshopJobId: start.id } : {}) };
      if (!body.policyId) delete body.policyId;
      if (fromJob) delete body.repairCost;
      const { data } = await api.post('/insurance/claims', body, { _silent: true });
      toast.success(`Claim ${data.data.number} drafted${data.data.policy ? ` on ${data.data.policy.provider} ${data.data.policy.policyNumber || data.data.policy.reference}` : ''}`);
      onCreated(data.data);
    } catch (e) { toast.error(errText(e, 'Could not create the claim')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>New insurance claim</DialogTitle>
      <DialogContent>
        {start && <Alert severity="info" sx={{ mb: 1.5 }}>{start.kind === 'report' ? `From SHEQ case ${start.reportNumber}` : `For job card ${start.jobNumber}: its repair cost is the claim's repair cost`}</Alert>}
        <Grid container spacing={1.5} sx={{ pt: 0.5 }}>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Claim type" value={v.claimType} onChange={set('claimType')}>
              {Object.entries(meta.claimTypes || {}).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Incident date" value={v.incidentDate} onChange={set('incidentDate')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Truck" value={v.vehicleId} onChange={set('vehicleId')} disabled={fromJob}>
              <MenuItem value="">None (cargo or other loss)</MenuItem>
              {vehicles.map((x) => <MenuItem key={x.id} value={x.id}>{x.registrationNumber}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Policy" value={v.policyId} onChange={set('policyId')} helperText="Blank: the policy covering the truck on the day">
              <MenuItem value="">Find it from the truck</MenuItem>
              {policies.map((p) => <MenuItem key={p.id} value={p.id}>{`${p.provider?.name} · ${p.policyNumber || p.reference}`}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} required label="What happened" value={v.description} onChange={set('description')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Location" value={v.location} onChange={set('location')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Insurer's claim reference" value={v.insurerClaimRef} onChange={set('insurerClaimRef')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Estimated loss" value={v.estimatedLoss} onChange={set('estimatedLoss')} /></Grid>
          {!fromJob && <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Repair cost (no job card)" value={v.repairCost} onChange={set('repairCost')} /></Grid>}
          <Grid item xs={12}>
            <TextField select fullWidth size="small" label="Who the insurer pays" value={v.settlementMode} onChange={set('settlementMode')}>
              {Object.entries(MODE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !v.description.trim()} onClick={save} sx={{ textTransform: 'none', fontWeight: 800 }}>Draft claim</Button>
      </DialogActions>
    </Dialog>
  );
}

/* ── The claim ──────────────────────────────────────────────────────────── */

function Figures({ c }) {
  const f = c.figures || {};
  const tiles = [
    ['Repair cost', orDash(f.repairCost, c.currency), c.job ? `job card ${c.job.jobNumber}` : 'as entered'],
    ['Excess', orDash(f.excess, c.currency), 'company pays'],
    ['Insurer pays', f.insurerContribution == null ? 'Not decided' : money(f.insurerContribution, c.currency), c.assessedAmount != null ? `assessed ${money(c.assessedAmount, c.currency)}` : ''],
    ['Company bears', f.companyContribution == null ? '—' : money(f.companyContribution, c.currency), 'repair cost less insurer'],
    ['Received', money(f.settled, c.currency), MODE_LABEL[c.settlementMode]],
    ['Still owed', money(f.outstanding, c.currency), f.writtenOff ? `${money(f.writtenOff, c.currency)} written off` : 'by the insurer'],
  ];
  return (
    <Grid container spacing={1.25}>
      {tiles.map(([l, v, foot]) => (
        <Grid item xs={6} sm={4} key={l}>
          <Box sx={{ border: 1, borderColor: 'divider', borderRadius: '12px', p: 1.25, height: '100%' }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{l}</Typography>
            <Typography fontWeight={850}>{v}</Typography>
            {foot && <Typography variant="caption" color="text.secondary">{foot}</Typography>}
          </Box>
        </Grid>
      ))}
    </Grid>
  );
}

function ClaimDrawer({ id, meta, canManage, isFinance, onClose, onChanged, onOpenPolicy }) {
  const { toast } = useToast();
  const res = useApiData(id ? `/insurance/claims/${id}` : null, { enabled: !!id });
  const [dialog, setDialog] = useState(null);
  const accounts = useApiData('/finance/accounts', { enabled: dialog === 'settle' && isFinance }).data || [];
  const c = res.data;
  const refresh = () => { res.refresh(); onChanged(); };
  const post = (path, done) => async (body) => { await api.post(`/insurance/claims/${c.id}/${path}`, body, { _silent: true }); toast.success(done); refresh(); };
  const toUs = c?.settlementMode === 'COMPANY';
  const open = ['DRAFT', 'SUBMITTED', 'UNDER_ASSESSMENT'].includes(c?.status);
  const withInsurer = ['SUBMITTED', 'UNDER_ASSESSMENT'].includes(c?.status);
  const awaiting = ['APPROVED', 'PARTIALLY_SETTLED'].includes(c?.status);
  const mayRecordMoney = toUs ? isFinance : canManage;
  const outstanding = c?.figures?.outstanding || 0;
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', md: 720 }, p: 2.5 } }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography sx={{ flex: 1, fontWeight: 850 }}>Insurance claim</Typography>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {!c && !res.error && <Typography color="text.secondary">Loading…</Typography>}
      {c && (
        <Stack spacing={2.5}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
              <Typography sx={{ fontSize: 22, fontWeight: 900 }}>{c.number}</Typography>
              {c.insurerClaimRef && <Typography color="text.secondary" fontWeight={700}>{`Insurer ref ${c.insurerClaimRef}`}</Typography>}
            </Stack>
            <Typography color="text.secondary">{[c.typeLabel, c.vehicle, c.trailer, `incident ${day(c.incidentDate)}`, c.location].filter(Boolean).join(' · ')}</Typography>
            <Box sx={{ mt: 0.75 }}><ClaimStatus status={c.status} /></Box>
            <Typography variant="body2" sx={{ mt: 1 }}>{c.description}</Typography>
            {c.status === 'REJECTED' && <Alert severity="warning" sx={{ mt: 1 }}>{`Rejected: ${c.rejectionReason || ''}. The repair is the company's cost.`}</Alert>}
          </Box>

          {(canManage || isFinance) && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {canManage && c.status === 'DRAFT' && <Button variant="contained" disableElevation onClick={() => setDialog('submit')} sx={actionButtonSx}>Submit to insurer</Button>}
              {canManage && withInsurer && <Button variant="outlined" onClick={() => setDialog('assess')} sx={actionButtonSx}>Record assessment</Button>}
              {canManage && (withInsurer || (c.status === 'APPROVED' && !c.figures?.settled)) && <Button variant="contained" disableElevation onClick={() => setDialog('approve')} sx={actionButtonSx}>{c.status === 'APPROVED' ? 'Revise approval' : 'Insurer approved'}</Button>}
              {mayRecordMoney && awaiting && <Button variant="contained" disableElevation onClick={() => setDialog('settle')} sx={actionButtonSx}>{toUs ? 'Record money received' : 'Record payment to repairer'}</Button>}
              {canManage && (open || c.status === 'APPROVED') && <Button variant="outlined" onClick={() => setDialog('edit')} sx={actionButtonSx}>Edit</Button>}
              {canManage && <Button variant="outlined" onClick={() => setDialog('doc')} sx={actionButtonSx}>Add document</Button>}
              {(awaiting || c.status === 'SETTLED') && (outstanding > 0.005 && toUs ? isFinance : canManage || isFinance) && <Button variant="outlined" onClick={() => setDialog('close')} sx={actionButtonSx}>Close claim</Button>}
              {canManage && withInsurer && <Button color="error" onClick={() => setDialog('reject')} sx={actionButtonSx}>Insurer rejected</Button>}
              {canManage && open && <Button color="error" onClick={() => setDialog('withdraw')} sx={actionButtonSx}>Withdraw</Button>}
            </Stack>
          )}
          {awaiting && toUs && !isFinance && <Typography variant="caption" color="text.secondary">Finance records the money when it reaches the bank.</Typography>}

          <Figures c={c} />

          <Section title="Linked records">
            <Stack spacing={0.75}>
              <Typography variant="body2"><b>Policy: </b>{c.policy ? <Link component="button" onClick={() => onOpenPolicy(c.policy.id)}>{`${c.policy.provider} · ${c.policy.policyNumber || c.policy.reference}`}</Link> : (c.policyRef ? `${c.policyRef} (not on the system)` : 'not chosen yet')}</Typography>
              <Typography variant="body2"><b>SHEQ case: </b>{c.report ? <Link href={`/sheq/cases/${c.report.id}`}>{`${c.report.reportNumber} · ${String(c.report.status).replace(/_/g, ' ').toLowerCase()}`}</Link> : '—'}</Typography>
              <Typography variant="body2"><b>Job card: </b>{c.job ? `${c.job.jobNumber} · ${String(c.job.status).toLowerCase()}${c.job.vendor ? ` · ${c.job.vendor}` : ''} · labour ${money(c.job.labourCost, c.job.currency)}, parts ${money(c.job.partsCost, c.job.currency)}${c.job.costResponsibility === 'COMPANY' ? ' · now the company\'s cost' : ''}` : '—'}</Typography>
              {c.job?.estimate?.total > 0 && <Typography variant="body2"><b>Workshop estimate (repair quotation): </b>{money(c.job.estimate.total, c.job.currency)}{c.job.estimate.revision > 1 ? ` · revision ${c.job.estimate.revision}` : ''}{Number(c.job.totalCost) > c.job.estimate.total ? ` · actual ${money(c.job.totalCost, c.job.currency)} is over the estimate` : ''}</Typography>}
              {c.job?.bills?.length > 0 && (
                <Typography variant="body2"><b>Repairer's bills: </b>{c.job.bills.map((b) => `${b.number} ${money(b.amount, c.currency)} (${String(b.status).toLowerCase()})`).join(', ')}</Typography>
              )}
              {c.job && !c.job.bills?.length && c.figures?.companyBill > 0 && <Typography variant="caption" color="text.secondary">{`Finance bills the repairer ${money(c.figures.companyBill, c.currency)} from Payables → Workshop jobs to bill.`}</Typography>}
            </Stack>
          </Section>

          {c.settlements.length > 0 && (
            <Section title="Settlements">
              <ModernTable
                rows={c.settlements} noun="settlements" dense
                columns={[
                  { key: 'date', label: 'Received', render: (s) => day(s.receivedAt) },
                  { key: 'amount', label: 'Amount', align: 'right', render: (s) => <Typography variant="body2" fontWeight={800} sx={{ textDecoration: s.status === 'REVERSED' ? 'line-through' : 'none' }}>{money(s.amount, c.currency)}</Typography> },
                  { key: 'into', label: 'Into', render: (s) => (s.mode === 'REPAIRER' ? 'Paid to the repairer' : s.account || '—') },
                  { key: 'ref', label: 'Reference', render: (s) => s.reference || '—' },
                  { key: 'act', label: '', render: (s) => (s.status === 'REVERSED' ? <Typography variant="caption">{`reversed: ${s.reversalReason || ''}`}</Typography> : c.status !== 'CLOSED' && (s.mode === 'COMPANY' ? isFinance : canManage) ? <Button size="small" color="error" onClick={() => setDialog({ kind: 'reverse', settlement: s })} sx={{ textTransform: 'none' }}>Reverse</Button> : null) },
                ]}
              />
            </Section>
          )}

          {(c.assessorName || c.assessmentNotes) && (
            <Section title="Assessment">
              <Typography variant="body2">{[c.assessorName, c.assessmentDate && day(c.assessmentDate), c.assessedAmount != null && money(c.assessedAmount, c.currency)].filter(Boolean).join(' · ')}</Typography>
              {c.assessmentNotes && <Typography variant="body2" color="text.secondary">{c.assessmentNotes}</Typography>}
            </Section>
          )}

          {c.documents.length > 0 && (
            <Section title="Documents">
              <Stack spacing={0.5}>
                {c.documents.map((d) => <Typography key={d.id} variant="body2"><Chip size="small" label={d.docType.replace('_', ' ').toLowerCase()} sx={{ mr: 1 }} />{d.fileUrl ? <Link href={d.fileUrl} target="_blank" rel="noreferrer">{d.fileName}</Link> : d.fileName}</Typography>)}
              </Stack>
            </Section>
          )}

          <Section title="Timeline">
            <Stack spacing={0.75}>
              {c.events.map((e) => (
                <Box key={e.id}>
                  <Typography variant="body2" fontWeight={700}>{`${e.action.replace(/_/g, ' ').toLowerCase()}${e.toStatus && e.toStatus !== e.fromStatus ? ` → ${(CLAIM_STATUS[e.toStatus] || [e.toStatus])[0]}` : ''}`}</Typography>
                  <Typography variant="caption" color="text.secondary">{[new Date(e.createdAt).toLocaleString(), e.user, e.comment].filter(Boolean).join(' · ')}</Typography>
                </Box>
              ))}
            </Stack>
          </Section>
        </Stack>
      )}

      {c && dialog === 'submit' && <SimpleForm title="Submit to the insurer" fields={[{ name: 'insurerClaimRef', label: "Insurer's claim reference", initial: c.insurerClaimRef || '' }, { name: 'submittedAt', label: 'Submitted on', type: 'date', initial: iso(new Date()) }]} submit={post('submit', 'Claim submitted')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Submit" />}
      {c && dialog === 'assess' && <SimpleForm title="Insurer's assessment" fields={[{ name: 'assessorName', label: 'Assessor / loss adjuster', initial: c.assessorName || '' }, { name: 'assessmentDate', label: 'Assessed on', type: 'date', initial: iso(c.assessmentDate || new Date()) }, { name: 'assessedAmount', label: 'Assessed amount', type: 'number', initial: c.assessedAmount ?? '' }, { name: 'assessmentNotes', label: 'Notes', multiline: true, initial: c.assessmentNotes || '' }]} submit={post('assessment', 'Assessment recorded')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {c && dialog === 'approve' && (
        <SimpleForm
          title="The insurer approved the claim"
          intro={toUs ? 'The approved compensation is owed to the company until the insurer pays it (claims receivable).' : 'The insurer pays the repairer directly; the company is billed only for the rest of the repair.'}
          fields={[{ name: 'approvedAmount', label: 'Compensation approved', type: 'number', required: true, initial: c.approvedAmount ?? c.assessedAmount ?? '' }, { name: 'excess', label: 'Excess the company pays', type: 'number', initial: c.excess ?? '' }, { name: 'approvedAt', label: 'Approved on', type: 'date', initial: iso(c.approvedAt || new Date()) }, { name: 'comment', label: 'Comment', multiline: true }]}
          submit={post('approve', 'Approval recorded')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Record approval"
        />
      )}
      {c && dialog === 'settle' && (
        <SimpleForm
          title={toUs ? 'Money received from the insurer' : 'Insurer paid the repairer'}
          intro={`${money(c.figures.insurerContribution - c.figures.settled, c.currency)} still to come.`}
          fields={[
            { name: 'amount', label: 'Amount', type: 'number', required: true, initial: round(c.figures.insurerContribution - c.figures.settled) },
            { name: 'receivedAt', label: toUs ? 'Received on' : 'Paid on', type: 'date', initial: iso(new Date()) },
            ...(toUs ? [{ name: 'accountId', label: 'Into account', required: true, options: accounts.filter((a) => a.currency === c.currency && a.isActive !== false).map((a) => ({ value: a.id, label: a.name })) }] : []),
            { name: 'reference', label: 'Reference' },
          ]}
          submit={post('settlements', 'Settlement recorded')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Record"
        />
      )}
      {c && dialog === 'close' && (
        <SimpleForm
          title="Close the claim"
          intro={outstanding > 0.005 && toUs ? `${money(outstanding, c.currency)} approved by the insurer has not been received. Closing writes it off against insurance recoveries.` : 'Nothing is outstanding on this claim.'}
          fields={[{ name: 'reason', label: outstanding > 0.005 && toUs ? 'Why the rest will not be received' : 'Comment', multiline: true, required: outstanding > 0.005 && toUs }]}
          submit={post('close', 'Claim closed')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Close claim"
        />
      )}
      {c && (dialog === 'reject' || dialog === 'withdraw') && (
        <SimpleForm
          title={dialog === 'reject' ? 'The insurer rejected the claim' : 'Withdraw the claim'}
          intro={c.job ? `Job card ${c.job.jobNumber} becomes the company's cost and is billed and costed as any other repair.` : null}
          fields={[{ name: 'reason', label: 'Reason', multiline: true, required: true }]}
          submit={post(dialog, dialog === 'reject' ? 'Rejection recorded' : 'Claim withdrawn')} onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel={dialog === 'reject' ? 'Record rejection' : 'Withdraw'}
        />
      )}
      {c && dialog === 'doc' && (
        <SimpleForm
          title="Add a document"
          fields={[{ name: 'docType', label: 'Type', required: true, initial: 'PHOTO', options: (meta.docTypes || []).map((d) => ({ value: d, label: d.replace('_', ' ').toLowerCase() })) }, { name: 'file', label: 'Upload file', type: 'upload', required: true }]}
          submit={async (v) => { await post('documents', 'Document added')({ docType: v.docType, fileKey: v.file.fileKey, fileUrl: v.file.fileUrl, fileName: v.file.fileName }); }}
          onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Add"
        />
      )}
      {c && dialog === 'edit' && (
        <SimpleForm
          title="Edit claim"
          fields={[
            { name: 'description', label: 'What happened', multiline: true, required: true, initial: c.description },
            { name: 'location', label: 'Location', initial: c.location || '' },
            { name: 'insurerClaimRef', label: "Insurer's claim reference", initial: c.insurerClaimRef || '' },
            ...(open ? [
              { name: 'excess', label: 'Excess', type: 'number', initial: c.excess ?? '' },
              { name: 'estimatedLoss', label: 'Estimated loss', type: 'number', initial: c.estimatedLoss ?? '' },
              ...(c.job ? [] : [{ name: 'repairCost', label: 'Repair cost', type: 'number', initial: c.repairCost ?? '' }]),
              ...(c.policy ? [] : [{ name: 'policyRef', label: 'Policy number (not on the system)', initial: c.policyRef || '' }]),
              { name: 'settlementMode', label: 'Who the insurer pays', initial: c.settlementMode, options: Object.entries(MODE_LABEL).map(([value, label]) => ({ value, label })) },
            ] : []),
            { name: 'notes', label: 'Notes', multiline: true, initial: c.notes || '' },
          ]}
          submit={async (v) => { await api.put(`/insurance/claims/${c.id}`, v, { _silent: true }); toast.success('Claim saved'); refresh(); }}
          onClose={() => setDialog(null)} onDone={() => setDialog(null)}
        />
      )}
      {c && dialog?.kind === 'reverse' && (
        <SimpleForm
          title={`Reverse ${money(dialog.settlement.amount, c.currency)}`}
          intro={dialog.settlement.mode === 'COMPANY' ? 'The money is taken back out of the account it went into.' : null}
          fields={[{ name: 'reason', label: 'Reason', multiline: true, required: true }]}
          submit={async (v) => { await api.post(`/insurance/claim-settlements/${dialog.settlement.id}/reverse`, v, { _silent: true }); toast.success('Settlement reversed'); refresh(); }}
          onClose={() => setDialog(null)} onDone={() => setDialog(null)} submitLabel="Reverse"
        />
      )}
    </Drawer>
  );
}
const round = (n) => Math.round(Number(n || 0) * 100) / 100;

/* ── The list ───────────────────────────────────────────────────────────── */

export function ClaimsPanel({ canManage, isFinance }) {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('OPEN');
  const [q, setQ] = useState('');
  const [start, setStart] = useState(null);
  const meta = useApiData('/insurance/claims/meta').data || {};
  const list = useApiData('/insurance/claims', { params: filter === 'ALL' ? null : { status: FILTERS[filter] } });
  const summary = useApiData('/insurance/claims/summary');
  const candidates = useApiData('/insurance/claims/candidates', { enabled: canManage });
  const openId = params.get('claim');
  const setOpen = (cid) => { const n = new URLSearchParams(params); if (cid) n.set('claim', cid); else n.delete('claim'); setParams(n, { replace: true }); };
  const changed = () => { list.refresh(); summary.refresh(); candidates.refresh?.(); };
  const s = summary.data || {};
  const waiting = [...(candidates.data?.reports || []).map((r) => ({ ...r, kind: 'report' })), ...(candidates.data?.jobs || []).map((j) => ({ ...j, kind: 'job' }))];
  const owed = Object.entries(s.byCurrency || {}).filter(([, v]) => v.outstanding).map(([cur, v]) => money(v.outstanding, cur)).join(' + ');
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data || []).filter((c) => !needle || [c.number, c.insurerClaimRef, c.vehicle, c.description, c.policy?.provider, c.report?.reportNumber, c.job?.jobNumber].filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [list.data, q]);
  return (
    <>
      <Panel
        icon={ClaimIcon} title="Claims"
        hint={owed ? `Insurers still owe ${owed}.` : 'Accident repairs, theft and cargo losses claimed on a policy.'}
        action={(
          <Stack direction="row" spacing={1}>
            <TextField size="small" placeholder="Search claim, truck, case" value={q} onChange={(e) => setQ(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} inputProps={{ 'aria-label': 'Search claims' }} sx={{ minWidth: 220 }} />
            {canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setStart({})} sx={actionButtonSx}>New claim</Button>}
          </Stack>
        )}
      >
        {canManage && waiting.length > 0 && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            <Typography variant="body2" fontWeight={800} sx={{ mb: 0.5 }}>{`${waiting.length} insured repair(s) without a claim`}</Typography>
            <Stack spacing={0.25}>
              {waiting.slice(0, 5).map((w) => (
                <Stack key={`${w.kind}-${w.id}`} direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ flex: 1 }}>{w.kind === 'report' ? `SHEQ case ${w.reportNumber}` : `Job card ${w.jobNumber}`}{` · ${String(w.description || '').slice(0, 70)}`}</Typography>
                  <Button size="small" onClick={() => setStart(w)} sx={{ textTransform: 'none', fontWeight: 700 }}>Raise claim</Button>
                </Stack>
              ))}
            </Stack>
          </Alert>
        )}
        <Box sx={{ mb: 1.5 }}>
          <CountPills value={filter} onChange={setFilter} items={[['OPEN', 'Open', 'info', s.open], ['MONEY', 'Awaiting money', 'warning', s.awaitingMoney], ['DONE', 'Settled / closed', 'success', null], ['FAILED', 'Rejected / withdrawn', 'error', null], ['ALL', 'All', 'primary', null]]} />
        </Box>
        {list.error && <Alert severity="error" sx={{ mb: 1.5 }}>{list.error}</Alert>}
        <ModernTable
          loading={list.loading} rows={rows} noun="claims" onRowClick={(c) => setOpen(c.id)} empty="No claims here."
          columns={[
            { key: 'claim', label: 'Claim', render: (c) => <Box><Typography variant="body2" fontWeight={800}>{c.number}</Typography><Typography variant="caption" color="text.secondary">{[c.typeLabel, c.insurerClaimRef].filter(Boolean).join(' · ')}</Typography></Box> },
            { key: 'what', label: 'Truck / incident', render: (c) => <Box><Typography variant="body2">{c.vehicle || '—'}</Typography><Typography variant="caption" color="text.secondary">{day(c.incidentDate)}</Typography></Box> },
            { key: 'policy', label: 'Policy', render: (c) => (c.policy ? `${c.policy.provider} · ${c.policy.policyNumber || c.policy.reference}` : c.policyRef || '—') },
            { key: 'repair', label: 'Repair cost', align: 'right', render: (c) => money(c.figures.repairCost, c.currency) },
            { key: 'insurer', label: 'Insurer pays', align: 'right', render: (c) => orDash(c.figures.insurerContribution, c.currency) },
            { key: 'owed', label: 'Still owed', align: 'right', render: (c) => (c.figures.outstanding ? <Typography variant="body2" fontWeight={800} color="warning.dark">{money(c.figures.outstanding, c.currency)}</Typography> : '—') },
            { key: 'status', label: 'Status', render: (c) => <ClaimStatus status={c.status} /> },
          ]}
        />
      </Panel>
      <ClaimDrawer id={openId} meta={meta} canManage={canManage} isFinance={isFinance} onClose={() => setOpen(null)} onChanged={changed} onOpenPolicy={(pid) => { const n = new URLSearchParams(params); n.delete('claim'); n.set('policy', pid); setParams(n, { replace: true }); }} />
      {start && <NewClaimDialog start={start.kind ? start : null} meta={meta} onClose={() => setStart(null)} onCreated={(c) => { setStart(null); changed(); setOpen(c.id); }} />}
    </>
  );
}
