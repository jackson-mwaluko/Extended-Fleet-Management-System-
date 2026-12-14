/*
 * Compliance → Insurance: insurers, policies (one truck or a whole fleet:
 * trucks, trailers, cargo, other assets), the quotations behind them, premium
 * instalments paid through Finance's payment requests, endorsements and
 * renewals, and claims (InsuranceClaims.jsx). Finance can read it all
 * (premium committed, prepaid left) and records the money insurers pay on claims.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, DialogContent, Drawer, Grid, IconButton, InputAdornment, Link, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { useSearchParams } from 'react-router-dom';
import CloseIcon from '@mui/icons-material/Close';
import ClaimIcon from '@mui/icons-material/CarCrashOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EventIcon from '@mui/icons-material/EventRepeatOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import SavingsIcon from '@mui/icons-material/SavingsOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  PendingOwner, RequestBody, RequestStatus, UploadButton, day, money,
} from '../../components/payments/PaymentRequestParts.jsx';
import { CountPills, KpiCard, ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx } from '../finance/modernUi.jsx';
import { Section, SimpleForm, errText } from './InsuranceParts.jsx';
import { ClaimsPanel } from './InsuranceClaims.jsx';

const CURRENCIES = ['TZS', 'USD', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'EUR'];
const STATUS_TONE = { DRAFT: 'default', ACTIVE: 'success', EXPIRED: 'error', CANCELLED: 'default', RENEWED: 'info' };
// Finance roles that record money (backend services/finance/constants.js FINANCE_RECORD_ROLES).
const FINANCE_RECORDERS = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const ASSET_LABEL = { VEHICLE: 'Truck', TRAILER: 'Trailer', CARGO: 'Cargo', ASSET: 'Asset' };
const totals = (o = {}) => Object.entries(o).map(([c, v]) => money(v, c)).join(' + ') || '—';
const iso = (d) => (d ? String(new Date(d).toISOString()).slice(0, 10) : '');

function PolicyStatus({ p }) {
  const soon = p.status === 'ACTIVE' && p.daysToExpiry != null && p.daysToExpiry <= 60;
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      <Chip size="small" color={STATUS_TONE[p.status]} variant={p.status === 'ACTIVE' ? 'filled' : 'outlined'} label={p.status.charAt(0) + p.status.slice(1).toLowerCase()} sx={{ fontWeight: 800, borderRadius: '8px' }} />
      {soon && <Chip size="small" color={p.daysToExpiry <= 14 ? 'error' : 'warning'} variant="outlined" label={`${p.daysToExpiry} days left`} sx={{ fontWeight: 800, borderRadius: '8px' }} />}
    </Stack>
  );
}

/* ── Forms ──────────────────────────────────────────────────────────────── */

function ProviderDialog({ provider, onClose, onSaved }) {
  const { toast } = useToast();
  const [f, setF] = useState({ name: provider?.name || '', contactName: provider?.contactName || '', phone: provider?.phone || '', email: provider?.email || '', address: provider?.address || '', notes: provider?.notes || '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      const r = provider ? await api.put(`/insurance/providers/${provider.id}`, f, { _silent: true }) : await api.post('/insurance/providers', f, { _silent: true });
      toast.success('Insurer saved');
      onSaved(r.data.data);
    } catch (e) { toast.error(errText(e, 'Could not save the insurer')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{provider ? 'Edit insurer' : 'Add insurer'}</DialogTitle>
      <DialogContent>
        <Grid container spacing={1.5} sx={{ pt: 1 }}>
          <Grid item xs={12}><TextField fullWidth size="small" label="Name" value={f.name} onChange={set('name')} required /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Contact person" value={f.contactName} onChange={set('contactName')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Phone" value={f.phone} onChange={set('phone')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Email" value={f.email} onChange={set('email')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Address" value={f.address} onChange={set('address')} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Notes" value={f.notes} onChange={set('notes')} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !f.name.trim()} onClick={save} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Trucks, trailers, cargo and other assets on a policy. */
function AssetsEditor({ assets, setAssets, vehicles, trailers }) {
  const add = (assetType) => setAssets([...assets, { assetType, vehicleId: '', trailerId: '', description: '' }]);
  const set = (i, patch) => setAssets(assets.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  return (
    <Box>
      <Stack spacing={1}>
        {assets.map((a, i) => (
          <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Chip size="small" label={ASSET_LABEL[a.assetType]} sx={{ minWidth: 70, fontWeight: 700 }} />
            {a.assetType === 'VEHICLE' && (
              <Autocomplete size="small" sx={{ flex: 1 }} options={vehicles} getOptionLabel={(v) => v.registrationNumber || ''} value={vehicles.find((v) => v.id === a.vehicleId) || null}
                onChange={(_, v) => set(i, { vehicleId: v?.id || '' })} renderInput={(p) => <TextField {...p} label="Truck" />} />
            )}
            {a.assetType === 'TRAILER' && (
              <Autocomplete size="small" sx={{ flex: 1 }} options={trailers} getOptionLabel={(v) => v.registrationNumber || ''} value={trailers.find((v) => v.id === a.trailerId) || null}
                onChange={(_, v) => set(i, { trailerId: v?.id || '' })} renderInput={(p) => <TextField {...p} label="Trailer" />} />
            )}
            {['CARGO', 'ASSET'].includes(a.assetType) && <TextField size="small" sx={{ flex: 1 }} label="What is covered" value={a.description} onChange={(e) => set(i, { description: e.target.value })} />}
            <TextField size="small" type="number" label="Sum insured" value={a.sumInsured ?? ''} onChange={(e) => set(i, { sumInsured: e.target.value })} sx={{ width: { sm: 150 } }} />
            <IconButton aria-label="Remove asset" onClick={() => setAssets(assets.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
          </Stack>
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
        {Object.entries(ASSET_LABEL).map(([k, l]) => <Button key={k} size="small" startIcon={<AddIcon />} onClick={() => add(k)} sx={{ textTransform: 'none' }}>{l}</Button>)}
      </Stack>
    </Box>
  );
}

function PolicyForm({ policy, meta, providers, onClose, onSaved, onNewProvider }) {
  const { toast } = useToast();
  const vehicles = useApiData('/fleet/vehicles').data || [];
  const trailers = useApiData('/fleet/trailers').data || [];
  const live = policy && policy.status !== 'DRAFT';
  const [f, setF] = useState(() => ({
    providerId: policy?.providerId || '', policyType: policy?.policyType || 'MOTOR_COMPREHENSIVE', scope: policy?.scope || 'FLEET',
    policyNumber: policy?.policyNumber || '', startDate: iso(policy?.startDate), endDate: iso(policy?.endDate),
    premium: policy?.premium ?? '', currency: policy?.currency || 'TZS', sumInsured: policy?.sumInsured ?? '', deductible: policy?.deductible ?? '',
    deductibleNote: policy?.deductibleNote || '', coverage: policy?.coverage || '', conditions: policy?.conditions || '', notes: policy?.notes || '',
    instalmentCount: policy?.instalments?.length || 1, everyMonths: 3, firstDue: iso(policy?.instalments?.[0]?.dueDate || policy?.startDate),
  }));
  const [assets, setAssets] = useState(() => (policy?.assets || []).filter((a) => !a.removedAt).map((a) => ({ assetType: a.assetType, vehicleId: a.vehicleId || '', trailerId: a.trailerId || '', description: a.description || '', sumInsured: a.sumInsured ?? '' })));
  const [file, setFile] = useState(policy?.fileUrl ? { fileKey: policy.fileKey, fileUrl: policy.fileUrl, fileName: policy.fileName } : null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      const body = live
        ? { policyNumber: f.policyNumber, coverage: f.coverage, conditions: f.conditions, notes: f.notes, deductibleNote: f.deductibleNote, ...(file || {}) }
        : {
          ...f, premium: Number(f.premium || 0), sumInsured: f.sumInsured === '' ? null : Number(f.sumInsured), deductible: f.deductible === '' ? null : Number(f.deductible),
          instalmentCount: Number(f.instalmentCount || 1), everyMonths: Number(f.everyMonths || 1),
          assets: assets.map((a) => ({ ...a, sumInsured: a.sumInsured === '' ? null : Number(a.sumInsured) })), ...(file || {}),
        };
      const r = policy ? await api.put(`/insurance/policies/${policy.id}`, body, { _silent: true }) : await api.post('/insurance/policies', body, { _silent: true });
      toast.success(policy ? 'Policy saved' : 'Policy drafted: add quotations or put it live');
      onSaved(r.data.data);
    } catch (e) { toast.error(errText(e, 'Could not save the policy')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{policy ? `Edit ${policy.reference}` : 'New insurance policy'}</DialogTitle>
      <DialogContent>
        {live && <Alert severity="info" sx={{ mb: 2 }}>This policy is live: its premium, cover dates and assets change by endorsement.</Alert>}
        <Grid container spacing={1.5} sx={{ pt: 1 }}>
          <Grid item xs={12} sm={6}>
            <Stack direction="row" spacing={1}>
              <TextField select fullWidth size="small" label="Insurer" value={f.providerId} onChange={set('providerId')} disabled={live}>
                {providers.filter((p) => p.isActive !== false).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField>
              {!live && <Button size="small" onClick={() => onNewProvider((p) => setF((x) => ({ ...x, providerId: p.id })))} sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}>New insurer</Button>}
            </Stack>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Type of cover" value={f.policyType} onChange={set('policyType')} disabled={live}>
              {Object.entries(meta.policyTypes || {}).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Policy number" value={f.policyNumber} onChange={set('policyNumber')} /></Grid>
          <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="date" label="Cover starts" value={f.startDate} onChange={set('startDate')} InputLabelProps={{ shrink: true }} disabled={live} /></Grid>
          <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="date" label="Cover ends" value={f.endDate} onChange={set('endDate')} InputLabelProps={{ shrink: true }} disabled={live} /></Grid>
          <Grid item xs={8} sm={4}><TextField fullWidth size="small" type="number" label="Premium" value={f.premium} onChange={set('premium')} disabled={live} /></Grid>
          <Grid item xs={4} sm={2}>
            <TextField select fullWidth size="small" label="Currency" value={f.currency} onChange={set('currency')} disabled={live}>{CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}</TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Sum insured" value={f.sumInsured} onChange={set('sumInsured')} disabled={live} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Excess (deductible)" value={f.deductible} onChange={set('deductible')} disabled={live} /></Grid>
          {!live && (
            <>
              <Grid item xs={12}><Typography fontWeight={800}>How the premium is paid</Typography></Grid>
              <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Instalments" value={f.instalmentCount} onChange={set('instalmentCount')} inputProps={{ min: 1, max: 24 }} helperText="1 = one payment" /></Grid>
              <Grid item xs={4}><TextField fullWidth size="small" type="date" label="First due" value={f.firstDue} onChange={set('firstDue')} InputLabelProps={{ shrink: true }} /></Grid>
              <Grid item xs={4}>
                <TextField select fullWidth size="small" label="Then every" value={f.everyMonths} onChange={set('everyMonths')} disabled={Number(f.instalmentCount) <= 1}>
                  {[1, 2, 3, 4, 6].map((n) => <MenuItem key={n} value={n}>{`${n} month${n > 1 ? 's' : ''}`}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12}><Typography fontWeight={800}>What it covers</Typography></Grid>
              <Grid item xs={12}><AssetsEditor assets={assets} setAssets={setAssets} vehicles={vehicles} trailers={trailers} /></Grid>
            </>
          )}
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Coverage" value={f.coverage} onChange={set('coverage')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" multiline minRows={2} label="Conditions" value={f.conditions} onChange={set('conditions')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" multiline minRows={2} label="Excess details" value={f.deductibleNote} onChange={set('deductibleNote')} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Notes" value={f.notes} onChange={set('notes')} /></Grid>
          <Grid item xs={12}>
            <Stack direction="row" spacing={1} alignItems="center">
              <UploadButton label={file ? 'Replace policy document' : 'Attach policy document'} onUploaded={setFile} />
              {file && <Typography variant="caption" color="success.main">{file.fileName}</Typography>}
            </Stack>
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || (!live && (!f.providerId || !f.startDate || !f.endDate))} onClick={save} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** A payment request on an instalment or endorsement: where it stands, and its full record on demand. */
function RequestCell({ request }) {
  const [open, setOpen] = useState(false);
  const detail = useApiData(open ? `/payment-requests/${request.id}` : null, { enabled: open });
  return (
    <Box>
      <RequestStatus item={request} />
      <PendingOwner item={request} />
      <Link component="button" variant="caption" onClick={() => setOpen(true)} sx={{ fontWeight: 700 }}>{request.number}</Link>
      {open && (
        <Dialog open onClose={() => setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
          <DialogTitle sx={{ fontWeight: 850 }}>{request.number}</DialogTitle>
          <DialogContent>{detail.error ? <Alert severity="error">{detail.error}</Alert> : detail.data ? <RequestBody detail={detail.data} onChanged={detail.refresh} /> : 'Loading…'}</DialogContent>
          <DialogActions><Button onClick={() => setOpen(false)} sx={{ textTransform: 'none' }}>Close</Button></DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

/* ── The policy ─────────────────────────────────────────────────────────── */

function PolicyDrawer({ id, canManage, meta, providers, onClose, onChanged, onEdit, onOpen }) {
  const { toast } = useToast();
  const res = useApiData(id ? `/insurance/policies/${id}` : null, { enabled: !!id });
  const [dialog, setDialog] = useState(null);
  const vehicles = useApiData('/fleet/vehicles', { enabled: dialog === 'endorse' }).data || [];
  const trailers = useApiData('/fleet/trailers', { enabled: dialog === 'endorse' }).data || [];
  const p = res.data;
  const refresh = () => { res.refresh(); onChanged(); };
  const act = async (fn, done) => {
    try { const r = await fn(); toast.success(typeof done === 'function' ? done(r?.data?.data) : done); refresh(); return r; } catch (e) { toast.error(errText(e, 'Not allowed')); return null; }
  };
  const providerOptions = providers.map((x) => ({ value: x.id, label: x.name }));
  const draft = p?.status === 'DRAFT';
  const active = p?.status === 'ACTIVE';
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', md: 720 }, p: 2.5 } }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography sx={{ flex: 1, fontWeight: 850 }}>Insurance policy</Typography>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {!p && !res.error && <Typography color="text.secondary">Loading…</Typography>}
      {p && (
        <Stack spacing={2.5}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
              <Typography sx={{ fontSize: 22, fontWeight: 900 }}>{`${p.provider?.name} · ${p.policyNumber || p.reference}`}</Typography>
              <Typography color="text.secondary" fontWeight={700}>{p.reference}</Typography>
            </Stack>
            <Typography color="text.secondary">{`${p.typeLabel} · ${day(p.startDate)} to ${day(p.endDate)} · premium ${money(p.premium, p.currency)}`}</Typography>
            <Box sx={{ mt: 0.75 }}><PolicyStatus p={p} /></Box>
            {p.renewedFrom && <Typography variant="caption" display="block">Renews <Link component="button" onClick={() => onOpen(p.renewedFrom.id)}>{p.renewedFrom.reference}</Link></Typography>}
            {p.renewal && <Typography variant="caption" display="block">{`Renewal ${p.renewal.status.toLowerCase()}: `}<Link component="button" onClick={() => onOpen(p.renewal.id)}>{p.renewal.reference}</Link></Typography>}
            {p.status === 'CANCELLED' && <Alert severity="warning" sx={{ mt: 1 }}>{`Cancelled from ${day(p.cancelledAt)}: ${p.cancelReason || ''}`}</Alert>}
          </Box>
          {canManage && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {draft && <Button variant="contained" disableElevation onClick={() => act(() => api.post(`/insurance/policies/${p.id}/activate`, {}, { _silent: true }), (d) => `Policy live${d?.registered ? `: insurance put on ${d.registered} truck/trailer record(s)${d.pendingVerification ? ', waiting for verification' : ''}` : ''}`)} sx={actionButtonSx}>Put live</Button>}
              <Button variant="outlined" onClick={() => onEdit(p)} sx={actionButtonSx}>Edit</Button>
              {(active || p.status === 'EXPIRED') && !p.renewal && <Button variant="outlined" onClick={async () => { const r = await act(() => api.post(`/insurance/policies/${p.id}/renew`, {}, { _silent: true }), 'Renewal drafted: add quotations, then put it live'); if (r) onOpen(r.data.data.id); }} sx={actionButtonSx}>Renew</Button>}
              {active && <Button variant="outlined" onClick={() => setDialog('endorse')} sx={actionButtonSx}>Endorsement</Button>}
              {active && <Button color="error" onClick={() => setDialog('cancel')} sx={actionButtonSx}>Cancel policy</Button>}
              {draft && <Button color="error" onClick={() => act(() => api.delete(`/insurance/policies/${p.id}`, { _silent: true }), 'Draft deleted').then((r) => r && onClose())} sx={actionButtonSx}>Delete draft</Button>}
            </Stack>
          )}

          <Grid container spacing={1.5}>
            {[['Sum insured', p.sumInsured == null ? '—' : money(p.sumInsured, p.currency)], ['Excess', p.deductible == null ? '—' : money(p.deductible, p.currency)], ['Scope', p.scope === 'FLEET' ? 'Fleet' : 'Individual'], ['Document', p.fileUrl ? <Link href={p.fileUrl} target="_blank" rel="noreferrer">{p.fileName || 'Open'}</Link> : '—']].map(([l, v]) => (
              <Grid item xs={6} sm={3} key={l}><Typography variant="caption" color="text.secondary" fontWeight={800}>{l}</Typography><Typography variant="body2" fontWeight={700}>{v}</Typography></Grid>
            ))}
            {p.coverage && <Grid item xs={12}><Typography variant="caption" color="text.secondary" fontWeight={800}>Coverage</Typography><Typography variant="body2">{p.coverage}</Typography></Grid>}
            {p.conditions && <Grid item xs={12} sm={6}><Typography variant="caption" color="text.secondary" fontWeight={800}>Conditions</Typography><Typography variant="body2">{p.conditions}</Typography></Grid>}
            {p.deductibleNote && <Grid item xs={12} sm={6}><Typography variant="caption" color="text.secondary" fontWeight={800}>Excess details</Typography><Typography variant="body2">{p.deductibleNote}</Typography></Grid>}
          </Grid>

          <Section title={`Covers (${p.assets.filter((a) => !a.removedAt).length})`}>
            <Stack spacing={0.5}>
              {p.assets.map((a) => (
                <Stack key={a.id} direction="row" spacing={1} alignItems="center" sx={{ opacity: a.removedAt ? 0.5 : 1 }}>
                  <Chip size="small" label={ASSET_LABEL[a.assetType]} sx={{ minWidth: 64 }} />
                  <Typography variant="body2" fontWeight={700} sx={{ textDecoration: a.removedAt ? 'line-through' : 'none' }}>{a.label}</Typography>
                  {a.sumInsured != null && <Typography variant="caption" color="text.secondary">{money(a.sumInsured, p.currency)}</Typography>}
                  {a.removedAt && <Typography variant="caption">{`removed ${day(a.removedAt)}`}</Typography>}
                  {a.complianceDocument && <Chip size="small" variant="outlined" color={a.complianceDocument.verificationStatus === 'VERIFIED' ? 'success' : 'warning'} label={`Register: ${a.complianceDocument.verificationStatus.toLowerCase()}`} />}
                </Stack>
              ))}
            </Stack>
          </Section>

          <Section title="Premium instalments">
            <ModernTable
              rows={p.instalments} noun="instalments" empty="No instalments planned." dense
              columns={[
                { key: 'n', label: '#', render: (i) => `${i.sequence} of ${p.instalments.length}` },
                { key: 'due', label: 'Due', render: (i) => day(i.dueDate) },
                { key: 'amount', label: 'Amount', align: 'right', render: (i) => money(i.amount, p.currency) },
                {
                  key: 'request', label: 'Payment',
                  render: (i) => (i.request && !['REJECTED', 'CANCELLED'].includes(i.request.status)
                    ? <RequestCell request={i.request} />
                    : canManage && active
                      ? <Button size="small" variant="outlined" onClick={() => setDialog({ kind: 'pay', instalment: i })} sx={{ textTransform: 'none', fontWeight: 700 }}>Request payment</Button>
                      : <Typography variant="caption" color="text.secondary">{i.request ? `${i.request.number} ${i.request.status.toLowerCase()}` : draft ? 'Once live' : 'Not requested'}</Typography>),
                },
              ]}
            />
          </Section>

          {p.prepaid && (
            <Section title="Prepaid insurance">
              <Typography variant="body2" sx={{ mb: 1 }}>{`${money(p.prepaid.recognised, p.currency)} expensed so far · ${money(p.prepaid.remaining, p.currency)} still prepaid of ${money(p.prepaid.total, p.currency)}`}</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {p.prepaid.months.map((m) => <Chip key={m.month} size="small" variant={m.recognised ? 'filled' : 'outlined'} color={m.recognised ? 'success' : 'default'} label={`${m.month}: ${Number(m.amount).toLocaleString()}`} />)}
              </Stack>
            </Section>
          )}

          {(draft || p.quotations.length > 0) && (
            <Section title="Quotations" action={draft && canManage && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog('quote')} sx={{ textTransform: 'none' }}>Add quotation</Button>}>
              {!p.quotations.length && <Typography variant="body2" color="text.secondary">Add the insurers’ quotations to compare them; accepting one fills in the policy.</Typography>}
              <Stack spacing={0.75}>
                {p.quotations.map((q) => (
                  <Stack key={q.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '10px', bgcolor: 'action.hover' }}>
                    <Box sx={{ flex: 1 }}>
                      <Typography variant="body2" fontWeight={800}>{`${q.provider?.name} · ${money(q.premium, q.currency)}`}</Typography>
                      <Typography variant="caption" color="text.secondary">{[q.deductible != null && `excess ${money(q.deductible, q.currency)}`, q.validUntil && `valid to ${day(q.validUntil)}`, q.coverage].filter(Boolean).join(' · ')}</Typography>
                      {q.fileUrl && <Link href={q.fileUrl} target="_blank" rel="noreferrer" variant="caption" sx={{ ml: 1 }}>Quotation</Link>}
                    </Box>
                    <Chip size="small" label={q.status.toLowerCase()} color={q.status === 'ACCEPTED' ? 'success' : 'default'} />
                    {draft && canManage && q.status === 'RECEIVED' && (
                      <>
                        <Button size="small" onClick={() => act(() => api.post(`/insurance/quotations/${q.id}/accept`, {}, { _silent: true }), 'Quotation accepted: the policy now uses it')} sx={{ textTransform: 'none', fontWeight: 700 }}>Accept</Button>
                        <Button size="small" color="inherit" onClick={() => act(() => api.post(`/insurance/quotations/${q.id}/decline`, {}, { _silent: true }), 'Declined')} sx={{ textTransform: 'none' }}>Decline</Button>
                      </>
                    )}
                  </Stack>
                ))}
              </Stack>
            </Section>
          )}

          {p.endorsements.length > 0 && (
            <Section title="Endorsements">
              <ModernTable
                rows={p.endorsements} noun="endorsements" dense
                columns={[
                  { key: 'eff', label: 'From', render: (e) => day(e.effectiveDate) },
                  { key: 'what', label: 'Change', render: (e) => <Box><Typography variant="body2" fontWeight={700}>{e.description}</Typography>{e.number && <Typography variant="caption" color="text.secondary">{e.number}</Typography>}</Box> },
                  { key: 'prem', label: 'Premium', align: 'right', render: (e) => (e.premiumChange ? `${e.premiumChange > 0 ? '+' : '−'}${money(Math.abs(e.premiumChange), p.currency)}` : '—') },
                  {
                    key: 'pay', label: 'Payment',
                    render: (e) => (e.premiumChange <= 0 ? '—' : e.request && !['REJECTED', 'CANCELLED'].includes(e.request.status) ? <RequestCell request={e.request} />
                      : canManage && active ? <Button size="small" variant="outlined" onClick={() => setDialog({ kind: 'payEndorsement', endorsement: e })} sx={{ textTransform: 'none', fontWeight: 700 }}>Request payment</Button> : 'Not requested'),
                  },
                ]}
              />
            </Section>
          )}
          {p.notes && <Typography variant="body2" color="text.secondary">{p.notes}</Typography>}
        </Stack>
      )}

      {dialog === 'quote' && (
        <SimpleForm
          title="Add quotation" onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }}
          fields={[
            { name: 'providerId', label: 'Insurer', options: providerOptions, required: true, initial: p.providerId },
            { name: 'premium', label: 'Premium', type: 'number', required: true },
            { name: 'currency', label: 'Currency', options: CURRENCIES.map((c) => ({ value: c, label: c })), initial: p.currency },
            { name: 'deductible', label: 'Excess', type: 'number' },
            { name: 'validUntil', label: 'Valid until', type: 'date' },
            { name: 'coverage', label: 'Coverage offered', multiline: true },
            { name: 'file', label: 'Attach quotation', type: 'upload' },
          ]}
          submit={(v) => api.post(`/insurance/policies/${p.id}/quotations`, { ...v, ...(v.file || {}), file: undefined, premium: Number(v.premium), deductible: v.deductible === '' ? null : Number(v.deductible) }, { _silent: true })}
        />
      )}
      {dialog === 'endorse' && (
        <SimpleForm
          title="Record endorsement" onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} submitLabel="Record"
          intro="A change to the live policy. A higher premium is then paid through a payment request; a lower one reduces what is owed to the insurer. A truck or trailer added to motor cover goes on its compliance register."
          fields={[
            { name: 'description', label: 'What changes', required: true, multiline: true },
            { name: 'number', label: 'Endorsement number' },
            { name: 'effectiveDate', label: 'Takes effect', type: 'date', required: true, initial: iso(new Date()) },
            { name: 'premiumChange', label: `Premium change (${p.currency}, negative if lower)`, type: 'number', initial: '0' },
            { name: 'addVehicleId', label: 'Add a truck', options: [{ value: '', label: 'None' }, ...vehicles.map((v) => ({ value: v.id, label: v.registrationNumber }))] },
            { name: 'addTrailerId', label: 'Add a trailer', options: [{ value: '', label: 'None' }, ...trailers.map((v) => ({ value: v.id, label: v.registrationNumber }))] },
            { name: 'removeAssetIds', label: 'Remove from cover', options: [{ value: '', label: 'Nothing' }, ...p.assets.filter((a) => !a.removedAt).map((a) => ({ value: a.id, label: `${ASSET_LABEL[a.assetType]} ${a.label}` }))] },
          ]}
          submit={(v) => api.post(`/insurance/policies/${p.id}/endorsements`, {
            description: v.description, number: v.number, effectiveDate: v.effectiveDate, premiumChange: Number(v.premiumChange || 0),
            addAssets: [...(v.addVehicleId ? [{ assetType: 'VEHICLE', vehicleId: v.addVehicleId }] : []), ...(v.addTrailerId ? [{ assetType: 'TRAILER', trailerId: v.addTrailerId }] : [])],
            removeAssetIds: v.removeAssetIds ? [v.removeAssetIds] : [],
          }, { _silent: true })}
        />
      )}
      {dialog === 'cancel' && (
        <SimpleForm
          title="Cancel policy" onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} submitLabel="Cancel policy"
          intro="The rest of the prepaid premium is expensed on the cancellation date, and instalments not yet requested are no longer owed. Finance is told."
          fields={[{ name: 'reason', label: 'Why', required: true, multiline: true }, { name: 'date', label: 'Cancelled from', type: 'date', initial: iso(new Date()) }]}
          submit={(v) => api.post(`/insurance/policies/${p.id}/cancel`, v, { _silent: true })}
        />
      )}
      {(dialog?.kind === 'pay' || dialog?.kind === 'payEndorsement') && (
        <SimpleForm
          title={dialog.kind === 'pay' ? `Request instalment ${dialog.instalment.sequence}: ${money(dialog.instalment.amount, p.currency)}` : `Request endorsement premium: ${money(dialog.endorsement.premiumChange, p.currency)}`}
          onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} submitLabel="Send for approval"
          intro="Goes through the Insurance approval chain to Finance’s payment queue. You are told at every step."
          fields={[
            { name: 'payee', label: 'Pay to', initial: p.provider?.name },
            { name: 'justification', label: 'Note for the approvers', multiline: true },
            { name: 'isEmergency', label: 'Emergency (an emergency approver can approve it at once)', type: 'check', initial: false },
          ]}
          submit={async (v) => {
            const url = dialog.kind === 'pay' ? `/insurance/instalments/${dialog.instalment.id}/payment-request` : `/insurance/endorsements/${dialog.endorsement.id}/payment-request`;
            await api.post(url, v, { _silent: true });
            toast.success('Sent for approval');
          }}
        />
      )}
    </Drawer>
  );
}

/* ── The page ───────────────────────────────────────────────────────────── */

export default function Insurance() {
  const { can } = useFleetPermissions();
  const canManage = can('fleet.compliance.manage');
  const { user } = useAuth();
  const isFinance = FINANCE_RECORDERS.includes(user?.role);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(() => (params.get('claim') ? 'claims' : 'policies'));
  const [status, setStatus] = useState('ACTIVE');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null);
  const [version, setVersion] = useState(0);
  const [providerDialog, setProviderDialog] = useState(null);
  const meta = useApiData('/insurance/meta').data || {};
  const summary = useApiData('/insurance/summary');
  const providersRes = useApiData('/insurance/providers');
  const list = useApiData('/insurance/policies', { params: status === 'EXPIRING' ? { expiring: 60 } : status === 'ALL' ? null : { status } });
  const due = useApiData('/insurance/instalments', { params: { days: 60 }, enabled: tab === 'instalments' });
  const providers = providersRes.data || [];
  const openId = params.get('policy');
  const setOpen = (pid) => { const n = new URLSearchParams(params); if (pid) n.set('policy', pid); else n.delete('policy'); setParams(n, { replace: true }); };
  const s = summary.data || {};
  const changed = () => { list.refresh(); summary.refresh(); due.refresh?.(); };
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data || []).filter((p) => !needle || [p.reference, p.policyNumber, p.provider?.name, p.typeLabel, ...p.assets.map((a) => a.label)].filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [list.data, q]);
  useEffect(() => { if (params.get('new') === '1' && canManage) setForm({}); }, [params, canManage]);

  return (
    <>
      <PageHeader
        icon={ShieldIcon} title="Insurance" fx={false}
        subtitle="Policies for trucks, trailers, cargo and assets: insurers, quotations, premium instalments paid through Finance, endorsements, renewals and claims."
        actions={canManage && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<BusinessIcon />} onClick={() => setProviderDialog({})} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Add insurer</Button>
            <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setForm({})} sx={actionButtonSx}>New policy</Button>
          </Stack>
        )}
      />
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><KpiCard icon={ShieldIcon} color="#059669" label="Live policies" value={String(s.active ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">{`${s.drafts || 0} draft(s)`}</Typography>} onClick={() => { setTab('policies'); setStatus('ACTIVE'); }} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={WarningIcon} color="#d97706" label="Expiring in 60 days" value={String(s.expiring60 ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">renew in time</Typography>} onClick={() => { setTab('policies'); setStatus('EXPIRING'); }} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={PaymentsIcon} color="#2563eb" label="Instalments to request (30 days)" value={String(s.instalmentsToRequest ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">{`premium ${totals(s.premium)}`}</Typography>} onClick={() => setTab('instalments')} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={SavingsIcon} color="#7c3aed" label="Still prepaid" value={totals(s.prepaid)} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">spread monthly to expense</Typography>} /></Grid>
      </Grid>
      <SegmentTabs tabs={[['policies', 'Policies', ShieldIcon], ['instalments', 'Instalments due', EventIcon], ['claims', 'Claims', ClaimIcon], ['providers', 'Insurers', BusinessIcon]]} value={tab} onChange={setTab} />

      {tab === 'policies' && (
        <Panel
          icon={ShieldIcon} title="Policies"
          action={<TextField size="small" placeholder="Search insurer, policy, truck" value={q} onChange={(e) => setQ(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} inputProps={{ 'aria-label': 'Search policies' }} sx={{ minWidth: 240 }} />}
        >
          <Box sx={{ mb: 1.5 }}>
            <CountPills value={status} onChange={setStatus} items={[['ACTIVE', 'Live', 'success', s.active], ['EXPIRING', 'Expiring', 'warning', s.expiring60], ['DRAFT', 'Drafts', 'info', s.drafts], ['EXPIRED,RENEWED', 'Expired / renewed', 'error', null], ['CANCELLED', 'Cancelled', 'error', null], ['ALL', 'All', 'primary', null]]} />
          </Box>
          {list.error && <Alert severity="error" sx={{ mb: 1.5 }}>{list.error}</Alert>}
          <ModernTable
            loading={list.loading} rows={rows} noun="policies" onRowClick={(p) => setOpen(p.id)} empty="No policies here."
            columns={[
              { key: 'policy', label: 'Policy', render: (p) => <Box><Typography variant="body2" fontWeight={800}>{`${p.provider?.name} · ${p.policyNumber || p.reference}`}</Typography><Typography variant="caption" color="text.secondary">{p.typeLabel}</Typography></Box> },
              { key: 'covers', label: 'Covers', render: (p) => <Typography variant="body2">{p.assets.slice(0, 3).map((a) => a.label).join(', ')}{p.assets.length > 3 ? ` +${p.assets.length - 3}` : ''}</Typography> },
              { key: 'cover', label: 'Cover', render: (p) => `${day(p.startDate)} – ${day(p.endDate)}` },
              { key: 'premium', label: 'Premium', align: 'right', render: (p) => <Box><Typography variant="body2" fontWeight={800}>{money(p.premium, p.currency)}</Typography><Typography variant="caption" color="text.secondary">{`paid ${money(p.paid, p.currency)}`}</Typography></Box> },
              { key: 'next', label: 'Next instalment', render: (p) => (p.nextInstalment ? <Box><Typography variant="body2">{`${day(p.nextInstalment.dueDate)} · ${money(p.nextInstalment.amount, p.currency)}`}</Typography><Typography variant="caption" color={p.nextInstalment.requested ? 'text.secondary' : 'warning.dark'}>{p.nextInstalment.requested ? 'requested' : 'not requested'}</Typography></Box> : '—') },
              { key: 'status', label: 'Status', render: (p) => <PolicyStatus p={p} /> },
            ]}
          />
        </Panel>
      )}

      {tab === 'instalments' && (
        <Panel icon={EventIcon} title="Instalments due in the next 60 days" hint="Raise each one’s payment request in time; Finance pays it from the payment queue.">
          {due.error && <Alert severity="error">{due.error}</Alert>}
          <ModernTable
            loading={due.loading} rows={due.data || []} noun="instalments" empty="No instalment falls due." onRowClick={(i) => setOpen(i.policy.id)}
            columns={[
              { key: 'due', label: 'Due', render: (i) => <Typography variant="body2" color={i.overdue ? 'error.main' : 'text.primary'} fontWeight={i.overdue ? 800 : 500}>{day(i.dueDate)}</Typography> },
              { key: 'policy', label: 'Policy', render: (i) => <Box><Typography variant="body2" fontWeight={800}>{`${i.policy.provider} · ${i.policy.policyNumber || i.policy.reference}`}</Typography><Typography variant="caption" color="text.secondary">{`${i.policy.typeLabel} · instalment ${i.sequence} of ${i.of}`}</Typography></Box> },
              { key: 'amount', label: 'Amount', align: 'right', render: (i) => money(i.amount, i.currency) },
              { key: 'request', label: 'Payment', render: (i) => (i.request ? <Box><RequestStatus item={i.request} /><PendingOwner item={i.request} /></Box> : <Typography variant="caption" color="warning.dark" fontWeight={700}>Not requested: open the policy</Typography>) },
            ]}
          />
        </Panel>
      )}

      {tab === 'claims' && <ClaimsPanel canManage={canManage} isFinance={isFinance} />}

      {tab === 'providers' && (
        <Panel icon={BusinessIcon} title="Insurers">
          <ModernTable
            loading={providersRes.loading} rows={providers} noun="insurers" empty="No insurer yet." onRowClick={canManage ? (p) => setProviderDialog(p) : undefined}
            columns={[
              { key: 'name', label: 'Insurer', render: (p) => <Typography variant="body2" fontWeight={800}>{p.name}</Typography> },
              { key: 'contact', label: 'Contact', render: (p) => [p.contactName, p.phone, p.email].filter(Boolean).join(' · ') || '—' },
              { key: 'active', label: '', render: (p) => (p.isActive === false ? <Chip size="small" label="Inactive" /> : null) },
            ]}
          />
        </Panel>
      )}

      <PolicyDrawer
        key={`${openId}-${version}`} id={openId} canManage={canManage} meta={meta} providers={providers} onClose={() => setOpen(null)} onChanged={changed}
        onEdit={(p) => setForm(p)} onOpen={setOpen}
      />
      {form && (
        <PolicyForm
          policy={form.id ? form : null} meta={meta} providers={providers} onClose={() => setForm(null)}
          onNewProvider={(after) => setProviderDialog({ after })}
          onSaved={(p) => { setForm(null); changed(); setVersion((v) => v + 1); setOpen(p.id); }}
        />
      )}
      {providerDialog && (
        <ProviderDialog
          provider={providerDialog.id ? providerDialog : null} onClose={() => setProviderDialog(null)}
          onSaved={(p) => { const after = providerDialog.after; setProviderDialog(null); providersRes.refresh(); after?.(p); }}
        />
      )}
    </>
  );
}
