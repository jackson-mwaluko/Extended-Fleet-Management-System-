/*
 * Payment Requests: where Finance and every department raise, follow and
 * approve payment requests. New payment, new bulk payment and account
 * funding; tabs for my requests, awaiting my approval, pending Finance
 * verification, approved and awaiting Treasury, partially paid, paid,
 * returned and rejected, and drafts. Tap a request for its lines, documents,
 * approval timeline (with the time at each step), actions and voucher.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Grid, LinearProgress, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import RequestIcon from '@mui/icons-material/RequestQuoteOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import ApproveIcon from '@mui/icons-material/HowToRegOutlined';
import VerifyIcon from '@mui/icons-material/FactCheckOutlined';
import TreasuryIcon from '@mui/icons-material/AccountBalanceOutlined';
import PartialIcon from '@mui/icons-material/HourglassBottomOutlined';
import PaidIcon from '@mui/icons-material/CheckCircleOutline';
import ReturnIcon from '@mui/icons-material/UndoOutlined';
import DraftIcon from '@mui/icons-material/NoteAltOutlined';
import AddIcon from '@mui/icons-material/Add';
import BulkIcon from '@mui/icons-material/GroupsOutlined';
import FundIcon from '@mui/icons-material/SavingsOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import AttachIcon from '@mui/icons-material/AttachFileOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import DoneIcon from '@mui/icons-material/TaskAltOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  ActionButton, Facts, IconTile, PageHero, Paging, Picker, PillTabs, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill, pillIcon,
} from '../../components/design/index.jsx';
import RequestForm from '../../components/payments/RequestForm.jsx';
import { FormDialog, ReasonPrompt } from '../treasury/_ui.jsx';

const PAGE_SIZE = 10;
const TAB_ICON = { mine: PersonIcon, approve: ApproveIcon, verify: VerifyIcon, treasury: TreasuryIcon, partial: PartialIcon, paid: PaidIcon, returned: ReturnIcon, drafts: DraftIcon };
const TAB_ORDER = ['mine', 'approve', 'verify', 'treasury', 'partial', 'paid', 'returned', 'drafts'];
const TYPE_LABEL = { PAYMENT: 'Payment', BULK_PAYMENT: 'Bulk payment', ACCOUNT_FUNDING: 'Account funding', BULK_FUNDING: 'Bulk account funding', SUPPLIER_PAYMENT: 'Supplier payment', REIMBURSEMENT: 'Employee reimbursement', ADVANCE: 'Employee advance' };
const DEPARTMENTS = { GENERAL: 'General', FINANCE: 'Finance', OPERATIONS: 'Operations', HR: 'HR & Payroll', PROCUREMENT: 'Procurement', WORKSHOP: 'Workshop', COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', ICT: 'ICT', SHEQ: 'SHEQ', ADMINISTRATION: 'Administration' };
const METHOD = { BANK_TRANSFER: 'Bank transfer', MOBILE_MONEY: 'Mobile money', CASH: 'Cash', CHEQUE: 'Cheque', CORPORATE_CARD: 'Corporate card', INTERNAL_TRANSFER: 'Internal transfer', INTERNATIONAL_TRANSFER: 'International transfer', OTHER: 'Other' };
const STATUS_PILL = {
  DRAFT: ['Draft', 'info'], SUBMITTED: ['In approval', 'warning'], APPROVED: ['Pending Finance verification', 'primary'], READY_FOR_PAYMENT: ['Approved – awaiting Treasury', 'info'],
  PARTIALLY_PAID: ['Partially paid', 'warning'], PAID: ['Paid', 'success'], RETURNED: ['Returned', 'warning'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Cancelled', 'error'],
};
const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const errText = (e, f) => e?.response?.data?.message || f;
const fmtVal = (v) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? day(v) : v);
const hours = (h) => (h == null ? null : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);
const LINE_STATE = {
  PAID: { label: 'Paid', color: 'success' }, PARTIALLY_PAID: { label: 'Partly paid', color: 'warning' }, FAILED: { label: 'Failed', color: 'error' },
  SCHEDULED: { label: 'With Treasury', color: 'info' }, PROCESSING: { label: 'At the bank', color: 'info' }, AWAITING_TREASURY: { label: 'Awaiting Treasury', color: 'warning' },
};
const statusPill = (s) => { const [label, color] = STATUS_PILL[s] || [s, 'info']; return { label, color }; };
const typeIcon = (t) => (t === 'BULK_PAYMENT' ? BulkIcon : t === 'ACCOUNT_FUNDING' || t === 'BULK_FUNDING' ? FundIcon : RequestIcon);

export default function PaymentRequestsHub() {
  const theme = useTheme();
  const [params, setParams] = useSearchParams();
  const tab = TAB_ORDER.includes(params.get('tab')) ? params.get('tab') : 'mine';
  const openId = params.get('id');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [dept, setDept] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(null); // { type }, { draft } or { amend }
  const [panelVersion, setPanelVersion] = useState(0);

  const load = () => {
    setData((d) => (d ? { ...d, loading: true } : null));
    api.get('/payment-requests/hub', { params: { tab, q: q || undefined, type: type || undefined, department: dept || undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], counts: {}, tabs: {} }); setError(errText(e, 'Could not load payment requests.')); });
  };
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [tab, q, type, dept]);
  useEffect(() => { setPage(1); }, [tab, q, type, dept]);
  const setParam = (patch) => {
    const next = Object.fromEntries(params.entries());
    for (const [k, v] of Object.entries(patch)) { if (v == null) delete next[k]; else next[k] = v; }
    setParams(next);
  };
  const rows = data?.rows || [];
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const c = data?.counts || {};
  const tabs = TAB_ORDER.filter((k) => k !== 'verify' || data?.isFinance || c.verify)
    .map((k) => ({ key: k, label: data?.tabs?.[k] || k, icon: TAB_ICON[k], count: c[k] ?? null }));

  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={RequestIcon} art="document" title="Payment requests" subtitle="Submit requests and track approvals and payments."
        actions={(
          <>
            <ActionButton size="small" startIcon={<AddIcon />} onClick={() => setForm({ type: 'PAYMENT' })}>New payment request</ActionButton>
            <ActionButton size="small" startIcon={<BulkIcon />} onClick={() => setForm({ type: 'BULK_PAYMENT' })} variant="outlined" sx={{ bgcolor: 'background.paper' }}>New bulk payment</ActionButton>
            <ActionButton size="small" startIcon={<FundIcon />} onClick={() => setForm({ type: 'ACCOUNT_FUNDING' })} variant="outlined" sx={{ bgcolor: 'background.paper' }}>Account funding</ActionButton>
          </>
        )} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><StatCard icon={ApproveIcon} label="Awaiting my approval" tone="warning" value={data ? c.approve || 0 : '—'} onClick={() => setParam({ tab: 'approve', id: null })} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={VerifyIcon} label="Pending Finance verification" tone="primary" value={data ? c.verify || 0 : '—'} onClick={() => setParam({ tab: 'verify', id: null })} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={TreasuryIcon} label="Awaiting Treasury" tone="info" value={data ? (c.treasury || 0) + (c.partial || 0) : '—'} hint={c.partial ? `${c.partial} partly paid` : null} onClick={() => setParam({ tab: 'treasury', id: null })} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={ReturnIcon} label="Returned & rejected" tone="error" value={data ? c.returned || 0 : '—'} onClick={() => setParam({ tab: 'returned', id: null })} /></Grid>
      </Grid>

      <PillTabs tabs={tabs} value={tab} onChange={(k) => setParam({ tab: k, id: null })} />

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25}>
        <SearchField value={q} onChange={setQ} placeholder="Search number, purpose or beneficiary" />
        <Picker label="Type" value={type} onChange={setType} icon={<CategoryIcon fontSize="small" />} options={{ '': 'Every type', ...TYPE_LABEL }} />
        <Picker label="Department" value={dept} onChange={setDept} icon={<LayersIcon fontSize="small" />} options={{ '': 'Every department', ...DEPARTMENTS }} />
      </Stack>

      <TableCard>
        {!data ? <LinearProgress sx={{ m: 2 }} /> : !rows.length ? (
          <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{q || type || dept ? 'Nothing matches.' : tab === 'approve' ? 'Nothing is waiting for your approval.' : 'No requests here.'}</Typography>
        ) : (
          <>
            {data.loading && <LinearProgress sx={{ mx: 2, mt: 1, height: 2 }} />}
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Request</TableCell><TableCell>Pay to</TableCell><TableCell>For</TableCell><TableCell>Preferred date</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.id} hover selected={openId === r.id} onClick={() => setParam({ id: r.id })} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <IconTile icon={typeIcon(r.requestType)} tone={r.isEmergency ? 'error' : 'primary'} />
                          <Box>
                            <Typography variant="body2" fontWeight={900}>{r.number}</Typography>
                            <Typography variant="caption" color="text.secondary">{r.typeLabel}{r.department ? ` · ${DEPARTMENTS[r.department] || r.department}` : ''}</Typography>
                          </Box>
                        </Stack>
                      </TableCell>
                      <TableCell><Typography variant="body2" fontWeight={700}>{r.payee || '—'}</Typography><Typography variant="caption" color="text.secondary">{r.createdBy?.name ? `by ${r.createdBy.name}` : ''}</Typography></TableCell>
                      <TableCell sx={{ maxWidth: 300 }}><Typography variant="body2" noWrap title={r.description}>{r.description}</Typography></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.dueDate ? <TonePill style={{ label: day(r.dueDate), icon: pillIcon(CalendarIcon), color: r.overdue ? 'error' : 'info' }} /> : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="body2" fontWeight={900}>{money(r.amount, r.currency)}</Typography>
                        {r.paidAmount > 0 && r.outstandingAmount > 0 && <Typography variant="caption" color="text.secondary">{money(r.outstandingAmount, r.currency)} left</Typography>}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                          <TonePill style={statusPill(r.status)} />
                          {r.isEmergency && <TonePill style={{ label: 'Emergency', color: 'error' }} />}
                        </Stack>
                        {r.waitingFor && <Typography variant="caption" color={r.canAct ? 'warning.main' : 'text.secondary'}>{r.canAct ? 'Your turn' : `Waiting for ${r.waitingFor.label}`} · step {r.waitingFor.step} of {r.total}</Typography>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={rows.length} pageSize={PAGE_SIZE} onChange={setPage} noun="request" />
          </>
        )}
      </TableCard>

      <RequestPanel key={`${openId}-${panelVersion}`} id={openId} canVerify={!!data?.canVerify} onClose={() => setParam({ id: null })} onChanged={load} onEditDraft={(draft) => setForm({ draft })} onAmend={(amend) => setForm({ amend })} />
      {form && <RequestForm type={form.type} draft={form.draft} amend={form.amend} onClose={() => setForm(null)} onSaved={(r) => { const wasAmend = !!form.amend; setForm(null); if (wasAmend) setPanelVersion((v) => v + 1); else setParam({ tab: r.status === 'DRAFT' ? 'drafts' : 'mine', id: r.id }); load(); }} />}
    </Stack>
  );
}

/** A document: images open in a preview, other files in a new tab; with a download. */
function DocLink({ d }) {
  const isImage = /\.(png|jpe?g|gif|webp)$/i.test(d.fileName || '') && d.fileUrl;
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '10px', border: 1, borderColor: 'divider' }}>
      {isImage ? <Box component="img" src={d.fileUrl} alt="" sx={{ width: 40, height: 40, objectFit: 'cover', borderRadius: '8px' }} /> : <AttachIcon fontSize="small" color="action" />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {d.fileUrl ? <Link href={d.fileUrl} target="_blank" rel="noreferrer" variant="body2" fontWeight={700} noWrap sx={{ display: 'block' }}>{d.fileName}</Link> : <Typography variant="body2" fontWeight={700} noWrap>{d.fileName}</Typography>}
        <Typography variant="caption" color="text.secondary">{String(d.docType || '').replace(/_/g, ' ').toLowerCase()}</Typography>
      </Box>
      {d.fileUrl && <Button size="small" href={d.fileUrl} target="_blank" rel="noreferrer" download sx={{ textTransform: 'none' }}>Download</Button>}
    </Stack>
  );
}

function RequestPanel({ id, canVerify, onClose, onChanged, onEditDraft, onAmend }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // return | reject | cancel
  const [schedule, setSchedule] = useState(false);
  const load = () => api.get(`/payment-requests/hub/${id}`, { _silent: true }).then((r) => setD(r.data.data)).catch((e) => setError(errText(e, 'Could not open the request.')));
  useEffect(() => { if (id) { setD(null); setError(''); load(); } }, [id]);
  const act = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); onChanged(); await load(); } catch (e) { toast.error(errText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  const approve = () => act(() => api.post(`/approvals/payment/${id}/approve`, {}, { _silent: true }), 'Approved');
  const lines = d?.lines || [];
  const pill = d ? statusPill(d.status) : null;
  const canCancel = d && ['SUBMITTED', 'RETURNED', 'APPROVED', 'READY_FOR_PAYMENT'].includes(d.status) && !(d.paidAmount > 0) && (d.me?.isRequester || canVerify);

  return (
    <SidePanel open={!!id} onClose={onClose} width={560} title={d ? `${d.number} · ${d.typeLabel}` : 'Payment request'}
      actions={d && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ width: '100%' }}>
          {d.canAct && <Button variant="contained" color="success" disableElevation disabled={busy} onClick={approve} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>{d.actsAsEmergency ? 'Approve (emergency)' : 'Approve'}</Button>}
          {d.canAct && <Button variant="outlined" disabled={busy} onClick={() => setAsk('return')} sx={{ textTransform: 'none', borderRadius: '12px' }}>Return</Button>}
          {d.canAct && <Button color="error" disabled={busy} onClick={() => setAsk('reject')} sx={{ textTransform: 'none', borderRadius: '12px' }}>Reject</Button>}
          {canVerify && d.status === 'APPROVED' && <Button variant="contained" disableElevation disabled={busy} onClick={() => setSchedule(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Verify and schedule</Button>}
          {d.me?.canEditDraft && <Button variant="contained" disableElevation disabled={busy} onClick={() => act(() => api.post(`/payment-requests/hub/${id}/submit`, {}, { _silent: true }), 'Sent for approval')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Submit</Button>}
          {d.me?.canEditDraft && <Button variant="outlined" disabled={busy} onClick={() => onEditDraft(d)} sx={{ textTransform: 'none', borderRadius: '12px' }}>Edit</Button>}
          {d.me?.canEditDraft && <Button color="error" disabled={busy} onClick={() => act(() => api.delete(`/payment-requests/hub/${id}`, { _silent: true }).then(onClose), 'Draft deleted')} sx={{ textTransform: 'none', borderRadius: '12px' }}>Delete</Button>}
          {d.me?.canAmend && <Button variant="outlined" disabled={busy} onClick={() => onAmend(d)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>{d.me.amendAs === 'FINANCE' ? 'Amend' : 'Correct'}</Button>}
          {d.me?.canResubmit && <Button variant="contained" disableElevation disabled={busy} onClick={() => act(() => api.post(`/payment-requests/${id}/resubmit`, {}, { _silent: true }), 'Resubmitted for approval')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Resubmit</Button>}
          {canCancel && !d.canAct && <Button color="error" disabled={busy} onClick={() => setAsk('cancel')} sx={{ textTransform: 'none', borderRadius: '12px' }}>Cancel request</Button>}
          <Box sx={{ flex: 1 }} />
          <Button startIcon={<PdfIcon />} onClick={() => downloadFile(`/payment-requests/hub/${id}/voucher.pdf`, `${d.number}-request.pdf`).catch(() => toast.error('Could not download it.'))} sx={{ textTransform: 'none', fontWeight: 700 }}>Voucher</Button>
        </Stack>
      )}>
      {error ? <Alert severity="error">{error}</Alert> : !d ? <LinearProgress /> : (
        <Stack spacing={2.25}>
          <Box sx={{ p: 2, borderRadius: '16px', background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.12)}, ${alpha(theme.palette.primary.main, 0.03)})` }}>
            <Typography variant="body2" color="text.secondary" fontWeight={700}>{d.description}</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 28, lineHeight: 1.3 }}>{money(d.amount, d.currency)}</Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
              <TonePill style={pill} />
              {d.isEmergency && <TonePill style={{ label: 'Emergency', color: 'error' }} />}
              {d.paidAmount > 0 && <TonePill style={{ label: `${money(d.paidAmount, d.currency)} paid`, color: 'success' }} />}
              {d.lineSummary?.total > 1 && <TonePill style={{ label: `${d.lineSummary.paid} of ${d.lineSummary.total} lines paid`, color: d.lineSummary.paid === d.lineSummary.total ? 'success' : 'info' }} />}
              {d.lineSummary?.failed > 0 && <TonePill style={{ label: `${d.lineSummary.failed} failed`, color: 'error' }} />}
              {d.treasury?.status && <TonePill style={{ label: `Treasury: ${String(d.treasury.status).replace(/_/g, ' ').toLowerCase()}`, color: 'info' }} />}
            </Stack>
          </Box>
          {d.missingDocs?.length > 0 && <Alert severity="warning" sx={{ borderRadius: '12px' }}>Missing: {d.missingDocs.join(' or ')}.</Alert>}
          <Facts labelWidth={140} rows={[
            ['Company', d.company?.name], ['Department', DEPARTMENTS[d.department] || d.department], d.costCentre ? ['Cost centre', d.costCentre] : null, d.orgDepartment ? ['Business unit', d.orgDepartment] : null,
            ['Preferred date', day(d.dueDate)], ['Method', METHOD[d.paymentMethod] || d.paymentMethod], ['Requested by', `${d.createdBy?.name || '—'} · ${day(d.createdAt)}`],
            d.justification ? ['Why', d.justification] : null,
            d.fleetAssets?.length ? ['Fleet', d.fleetAssets.map((a) => `${a.registrationNumber} (${a.type === 'TRUCK' ? 'truck' : 'trailer'})`).join(', ')] : null,
          ]} />

          <Box>
            <Typography variant="caption" fontWeight={900} color="text.secondary">{lines.length > 1 ? `${lines.length} BENEFICIARIES` : 'PAY TO'}</Typography>
            <Stack spacing={1} sx={{ mt: 0.75 }}>
              {!lines.length && <Typography variant="body2">{d.payee || '—'}</Typography>}
              {lines.map((l) => (
                <Box key={l.id} sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: l.duplicateOf?.length ? 'warning.main' : 'divider' }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={800}>{l.sequence}. {l.beneficiaryName}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{[METHOD[l.paymentMethod] || l.paymentMethod, l.bankName, l.accountNumber, l.mobileNetwork, l.mobileNumber, l.swiftCode, l.country, l.chequePayee, l.cardReference].filter(Boolean).join(' · ')}</Typography>
                      {(l.purpose || l.reference) && <Typography variant="caption" sx={{ display: 'block' }}>{[l.purpose, l.reference].filter(Boolean).join(' · ')}</Typography>}
                    </Box>
                    <Box sx={{ textAlign: 'right' }}>
                      <Typography variant="body2" fontWeight={900} sx={{ whiteSpace: 'nowrap' }}>{money(l.amount, d.currency)}</Typography>
                      {LINE_STATE[l.state] ? <TonePill style={LINE_STATE[l.state]} sx={{ mt: 0.5 }} /> : l.status !== 'PENDING' && <Typography variant="caption" color={l.status === 'FAILED' ? 'error.main' : 'success.main'}>{l.status.replace(/_/g, ' ').toLowerCase()}</Typography>}
                    </Box>
                  </Stack>
                  {!!l.charges?.length && (
                    <Stack spacing={0.5} sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: 'divider' }}>
                      {l.charges.map((charge) => (
                        <Stack direction="row" justifyContent="space-between" gap={1} key={charge.code}>
                          <Typography variant="caption">{charge.label}{charge.quantity > 1 ? ` × ${charge.quantity}` : ''}</Typography>
                          <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>{money(charge.amount, d.currency)}</Typography>
                        </Stack>
                      ))}
                    </Stack>
                  )}
                  {l.duplicateOf?.length > 0 && <Typography variant="caption" color="warning.main" sx={{ display: 'flex', gap: 0.5, alignItems: 'center', mt: 0.5 }}><WarningIcon sx={{ fontSize: 14 }} />Same account and amount as {l.duplicateOf.map((x) => x.number).join(', ')} in the last 30 days.</Typography>}
                  {/* What Treasury did with this line: payments (reference, date), a failure, or the payment it is in. */}
                  {(l.payments || []).map((p, i) => (
                    <Typography key={`pay-${i}`} variant="caption" sx={{ display: 'block', mt: 0.5, color: p.reversed ? 'text.secondary' : 'success.main', textDecoration: p.reversed ? 'line-through' : 'none' }}>
                      Paid {money(p.amount, d.currency)} on {day(p.paidAt)}{p.reference ? ` · ref ${p.reference}` : ''}{p.payment ? ` · ${p.payment}` : ''}
                    </Typography>
                  ))}
                  {(l.payments || []).filter((p) => p.reversed).map((p, i) => <Typography key={`rev-${i}`} variant="caption" color="warning.main" sx={{ display: 'block' }}>Reversed: {p.reversalReason || 'no reason given'}</Typography>)}
                  {l.state === 'FAILED' && l.failures?.length > 0 && <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 0.5 }}>Failed at the bank: {l.failures.at(-1).reason}. Treasury will try again.</Typography>}
                  {l.treasury?.payment && <Button size="small" onClick={() => navigate(`/treasury/payments/${l.treasury.payment.id}`)} sx={{ textTransform: 'none', p: 0, minWidth: 0, mt: 0.5 }}>In Treasury payment {l.treasury.payment.number}</Button>}
                  {!!l.documents?.length && <Stack spacing={0.75} sx={{ mt: 1 }}>{l.documents.map((x) => <DocLink key={x.id || x.fileKey} d={x} />)}</Stack>}
                </Box>
              ))}
            </Stack>
          </Box>

          <Box>
            <Typography variant="caption" fontWeight={900} color="text.secondary">SUPPORTING DOCUMENTS</Typography>
            <Stack spacing={0.75} sx={{ mt: 0.75 }}>
              {!(d.requestDocuments || []).length && <Typography variant="body2" color="text.secondary">None attached to the request.</Typography>}
              {(d.requestDocuments || []).map((x) => <DocLink key={x.id || x.fileKey} d={x} />)}
            </Stack>
          </Box>

          <Box>
            <Typography variant="caption" fontWeight={900} color="text.secondary">APPROVAL</Typography>
            <Stack spacing={0.5} sx={{ mt: 0.75 }}>
              {(d.levels || []).map((l, i) => {
                const a = (d.approvals || []).find((x) => x.step === i + 1);
                const current = d.waitingFor?.step === i + 1;
                return (
                  <Stack key={`${l.label}-${i}`} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '10px', bgcolor: current ? alpha(theme.palette.warning.main, 0.08) : 'transparent' }}>
                    {l.done || a ? <DoneIcon fontSize="small" color="success" /> : <ClockIcon fontSize="small" color={current ? 'warning' : 'disabled'} />}
                    <Box sx={{ flex: 1 }}>
                      <Typography variant="body2" fontWeight={800}>{i + 1}. {l.label}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {a ? `${a.by?.name || ''} · ${when(a.at)}${a.emergency ? ' · emergency' : ''}${a.note ? ` · “${a.note}”` : ''}`
                          : current ? `Waiting for ${d.waitingFor.people.map((p) => p.name).join(', ') || l.label}${d.waitingHours != null ? ` · ${hours(d.waitingHours)} so far` : ''}` : i === (d.waitingFor?.step || 0) ? 'Next' : 'Later'}
                      </Typography>
                    </Box>
                  </Stack>
                );
              })}
              {!(d.levels || []).length && <Typography variant="body2" color="text.secondary">{d.status === 'DRAFT' ? 'Not submitted yet.' : 'No approval levels recorded.'}</Typography>}
            </Stack>
          </Box>

          {!!d.amendments?.length && (
            <Box>
              <Typography variant="caption" fontWeight={900} color="text.secondary">AMENDMENTS</Typography>
              <Stack spacing={1} sx={{ mt: 0.75 }}>
                {d.amendments.map((a) => (
                  <Box key={a.id} sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: a.reapproval ? 'warning.main' : 'divider' }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2" fontWeight={800}>{a.byFinance ? 'Amended by Finance' : 'Corrected by the requester'}</Typography>
                      {a.reapproval ? <TonePill style={{ label: 'Back for approval', color: 'warning' }} /> : a.material ? <TonePill style={{ label: 'Material', color: 'warning' }} /> : null}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">{a.by || '—'} · {when(a.createdAt)}</Typography>
                    <Typography variant="body2" sx={{ mt: 0.5 }}>“{a.reason}”</Typography>
                    <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                      {(a.changes || []).map((c, i) => (
                        <Typography component="li" variant="caption" key={`${a.id}-${i}`}>
                          {c.label}{c.line ? ` (line ${c.line})` : ''}: <Box component="span" sx={{ textDecoration: c.from != null ? 'line-through' : 'none', color: 'text.secondary' }}>{c.from == null ? '—' : fmtVal(c.from)}</Box> → <b>{c.to == null ? '—' : fmtVal(c.to)}</b>
                        </Typography>
                      ))}
                    </Box>
                  </Box>
                ))}
              </Stack>
            </Box>
          )}

          <Box>
            <Typography variant="caption" fontWeight={900} color="text.secondary">HISTORY</Typography>
            <Stack spacing={0.75} sx={{ mt: 0.75, pl: 1, borderLeft: 2, borderColor: 'divider' }}>
              {(d.timeline || []).map((s, i) => {
                const step = (d.steps || []).find((x) => x.at === s.at && x.action === s.action);
                return (
                  <Box key={`${s.at}-${i}`}>
                    <Typography variant="body2" fontWeight={700}>{s.type === 'COMMENT' ? 'Comment' : step?.label || s.action}{s.by ? ` · ${s.by}` : ''}</Typography>
                    <Typography variant="caption" color="text.secondary">{when(s.at)}{step?.waitedHours != null ? ` · after ${hours(step.waitedHours)}` : ''}</Typography>
                    {s.text && <Typography variant="body2" sx={{ color: ['RETURN', 'REJECT'].includes(s.action) ? 'error.main' : 'text.primary' }}>{s.text}</Typography>}
                  </Box>
                );
              })}
            </Stack>
          </Box>

          {!!d.payments?.length && (
            <Box>
              <Typography variant="caption" fontWeight={900} color="text.secondary">PAYMENTS</Typography>
              <Stack spacing={0.75} sx={{ mt: 0.75 }}>
                {d.payments.map((p) => (
                  <Stack key={p.id} direction="row" spacing={1} sx={{ p: 1, borderRadius: '10px', border: 1, borderColor: 'divider' }}>
                    <Box sx={{ flex: 1 }}><Typography variant="body2" fontWeight={800}>{money(p.amount, d.currency)}</Typography><Typography variant="caption" color="text.secondary">{day(p.date)} · {METHOD[p.method] || p.method}{p.reference ? ` · ref ${p.reference}` : ''}</Typography></Box>
                    {p.receiptUrl && <Button size="small" href={p.receiptUrl} target="_blank" rel="noreferrer" sx={{ textTransform: 'none' }}>Proof</Button>}
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
          {d.treasury?.instruction && <Button size="small" onClick={() => navigate(`/treasury/payments/${d.treasury.instruction.id}`)} sx={{ textTransform: 'none', alignSelf: 'flex-start' }}>Open Treasury payment {d.treasury.instruction.number}</Button>}
        </Stack>
      )}
      {ask && (
        <ReasonPrompt title={{ return: 'Return for correction', reject: 'Reject the request', cancel: 'Cancel the request' }[ask]} label={ask === 'return' ? 'What needs correcting' : 'Why'}
          confirmLabel={{ return: 'Return', reject: 'Reject', cancel: 'Cancel it' }[ask]} onCancel={() => setAsk(null)}
          onConfirm={(reason) => { const a = ask; setAsk(null); act(() => (a === 'cancel' ? api.post(`/payment-requests/${id}/cancel`, { reason }, { _silent: true }) : api.post(`/approvals/payment/${id}/${a}`, { reason }, { _silent: true })), { return: 'Returned to the requester', reject: 'Rejected', cancel: 'Cancelled' }[a]); }} />
      )}
      {schedule && d && <ScheduleDialog d={d} onClose={() => setSchedule(false)} onDone={() => { setSchedule(false); onChanged(); load(); }} />}
    </SidePanel>
  );
}

/** Finance: check the approved request and schedule it for payment (Treasury pays it from its queue where it is on). */
function ScheduleDialog({ d, onClose, onDone }) {
  const { toast } = useToast();
  const [payOn, setPayOn] = useState(String(d.dueDate || new Date().toISOString()).slice(0, 10));
  const [method, setMethod] = useState(d.paymentMethod || 'BANK_TRANSFER');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await api.post(`/finance/payment-requests/${d.id}/schedule`, { payOn, paymentMethod: method, note: note || undefined }, { _silent: true }); toast.success('Verified and scheduled'); onDone(); } catch (e) { setError(errText(e, 'Could not schedule it.')); } finally { setBusy(false); }
  };
  return (
    <FormDialog title={`Verify and schedule ${d.number}`} onClose={onClose} onSubmit={save} busy={busy} error={error} submitLabel="Schedule">
      <Typography variant="body2" color="text.secondary">Check the beneficiaries, amounts and documents, then set when it is paid.</Typography>
      <TextField size="small" type="date" label="Pay on" InputLabelProps={{ shrink: true }} value={payOn} onChange={(e) => setPayOn(e.target.value)} />
      <TextField select size="small" label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
        {['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CASH', 'CORPORATE_CARD', 'INTERNATIONAL_TRANSFER', 'INTERNAL_TRANSFER', 'OTHER'].map((m) => <MenuItem key={m} value={m}>{METHOD[m]}</MenuItem>)}
      </TextField>
      <TextField size="small" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
    </FormDialog>
  );
}
