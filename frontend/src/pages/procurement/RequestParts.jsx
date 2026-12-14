/*
 * Centralized procurement, shared by Procurement's request queue (Stores &
 * Procurement) and every department's "My purchase requests":
 *  - TrackerDots: the five statuses of a request as small dots (tables).
 *  - RequestDrawer: one request — its five statuses, next action and who has
 *    it, lines (with stock already in the store), orders, and the shared
 *    timeline of events, comments and documents.
 *  - NewPurchaseRequestDialog: any department asks Procurement to buy something.
 *  - RequestTable: the list both pages use.
 * API: /api/procurement (services/procurement/requests.service.js).
 */
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, DialogContent, Divider, IconButton, LinearProgress, Link, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import ShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import HandoverIcon from '@mui/icons-material/HandshakeOutlined';
import RequestIcon from '@mui/icons-material/AddShoppingCartOutlined';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import CommentIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import EventIcon from '@mui/icons-material/HistoryRounded';
import LateIcon from '@mui/icons-material/AlarmRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { FormShell, PanelShell } from '../../components/common/FormShell.jsx';
import { ModernTable } from '../finance/modernUi.jsx';
import { TYPE } from '../../theme/typeScale.js';

export const LANES = [
  ['approval', 'Approval', GavelIcon],
  ['procurement', 'Procurement', CartIcon],
  ['delivery', 'Delivery', ShippingIcon],
  ['payment', 'Payment', PaidIcon],
  ['issuance', 'Handover', HandoverIcon],
];
export const STAGES = [
  ['APPROVAL', 'Approval'], ['SOURCING', 'Sourcing'], ['DELIVERY', 'Delivery'], ['HANDOVER', 'Handover'], ['DONE', 'Done'], ['REJECTED', 'Rejected'], ['CANCELLED', 'Cancelled'],
];
const STAGE_LABEL = Object.fromEntries(STAGES);
const WHO = { APPROVER: 'Approver', PROCUREMENT: 'Procurement', OFFICER: 'Procurement officer', STORES: 'Stores', REQUESTER: 'Requester', FINANCE: 'Finance' };
const URGENCY = { NORMAL: 'Normal', URGENT: 'Urgent', EMERGENCY: 'Emergency' };
const ACTION = {
  SUBMITTED: 'Sent for approval', APPROVED: 'Approved', RETURNED: 'Sent back', REJECTED: 'Rejected', CANCELLED: 'Cancelled', ORDERED: 'Ordered', PARTIALLY_ORDERED: 'Part ordered',
  AWARD_RECOMMENDED: 'Supplier recommended', AWARD_SUBMIT: 'Supplier recommended, sent for approval', AWARD_APPROVE_STEP: 'Supplier choice approved (one level)',
  AWARD_APPROVE_EMERGENCY: 'Supplier choice approved (emergency)', AWARD_APPROVED: 'Supplier choice approved', AWARD_RETURN: 'Supplier choice sent back', AWARD_REJECT: 'Supplier choice rejected',
  REJECTED_ON_DELIVERY: 'Delivery rejected at inspection', RETURNED_TO_SUPPLIER: 'Rejected goods returned to the supplier', ADVANCE_REQUESTED: 'Advance payment requested from Finance',
  ASSIGNED: 'Officer assigned', SOURCING: 'Out for quotes', RECEIVED: 'Goods received', PARTIALLY_RECEIVED: 'Part received', RECEIPT_CONFIRMED: 'Receipt confirmed', CLOSED: 'Closed', ISSUED: 'Order issued',
};
const errText = (e, fallback) => e?.response?.data?.message || fallback;
const toneColor = (t, tone) => (tone && tone !== 'default' && t.palette[tone] ? t.palette[tone].main : t.palette.text.disabled);

/** The five statuses as small dots, each named for screen readers and on hover. */
export function TrackerDots({ tracker }) {
  if (!tracker) return null;
  return (
    <Stack direction="row" spacing={0.6} alignItems="center">
      {LANES.map(([key, label]) => {
        const lane = tracker[key] || {};
        return (
          <Tooltip key={key} title={`${label}: ${lane.label || '—'}`}>
            <Box role="img" aria-label={`${label}: ${lane.label || '—'}`}
              sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: (t) => toneColor(t, lane.tone), opacity: lane.tone === 'default' ? 0.45 : 1 }} />
          </Tooltip>
        );
      })}
    </Stack>
  );
}

/** What has to happen next, and who has it. */
export function NextAction({ tracker }) {
  if (!tracker) return null;
  if (!tracker.next) return <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{STAGE_LABEL[tracker.stage] || '—'}</Typography>;
  return (
    <Box>
      <Stack direction="row" spacing={0.5} alignItems="center">
        {tracker.delayed && <LateIcon color="error" sx={{ fontSize: TYPE.body + 2 }} aria-label="Late" />}
        <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{tracker.next.action}</Typography>
      </Stack>
      <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">
        {WHO[tracker.next.who] || tracker.next.who}{tracker.next.people?.length ? `: ${tracker.next.people.join(', ')}` : ''}
      </Typography>
    </Box>
  );
}

/** Where the request came from (a job card, a stores requisition…), as a link when it has one. */
function SourceRef({ source, onClick }) {
  if (!source?.label) return null;
  return source.link
    ? <Link component={RouterLink} to={source.link} onClick={onClick} underline="hover" sx={{ fontSize: TYPE.small }}>{source.label}</Link>
    : <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{source.label}</Typography>;
}

/** The list both pages use. */
export function RequestTable({ rows, loading, onOpen, showOfficer = true, showDepartment = true, empty = 'No purchase requests.' }) {
  return (
    <ModernTable loading={loading} rows={rows} noun="requests" empty={empty} onRowClick={(r) => onOpen(r.id)} columns={[
      { key: 'number', label: 'Request', render: (r) => (
        <Box>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{r.number}</Typography>
          <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{day(r.createdAt)}{r.urgency && r.urgency !== 'NORMAL' ? ` · ${URGENCY[r.urgency] || r.urgency}` : ''}</Typography>
        </Box>
      ) },
      ...(showDepartment ? [{ key: 'department', label: 'Department', render: (r) => (
        <Box>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{r.departmentLabel}</Typography>
          <SourceRef source={r.source} onClick={(e) => e.stopPropagation()} />
        </Box>
      ) }] : []),
      { key: 'what', label: 'What', render: (r) => (
        <Box sx={{ maxWidth: 260 }}>
          <Typography sx={{ fontSize: TYPE.body }} noWrap>{r.lines[0]?.description || r.categoryLabel}</Typography>
          <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{r.lines.length > 1 ? `+${r.lines.length - 1} more · ` : ''}{r.categoryLabel}</Typography>
        </Box>
      ) },
      { key: 'estimatedTotal', label: 'Value', align: 'right', render: (r) => money(r.estimatedTotal, r.currency) },
      { key: 'status', label: 'Status', render: (r) => <TrackerDots tracker={r.tracker} /> },
      ...(showOfficer ? [{ key: 'officer', label: 'Officer', render: (r) => r.officerName || <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Not assigned</Typography> }] : []),
      { key: 'next', label: 'Next', render: (r) => <NextAction tracker={r.tracker} /> },
    ]} />
  );
}

function Lane({ label, icon: Icon, lane }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ py: 0.75 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: (t) => toneColor(t, lane.tone), bgcolor: (t) => alpha(toneColor(t, lane.tone), 0.12) }}><Icon fontSize="small" /></Box>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 700, width: 110, flexShrink: 0 }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.body, flex: 1, color: (t) => (lane.tone === 'error' ? t.palette.error.main : t.palette.text.primary) }}>{lane.label || '—'}</Typography>
    </Stack>
  );
}

const DOC_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt';

/** One request: statuses, lines, orders and the shared timeline. */
export function RequestDrawer({ id, onClose, onChanged, documentTypes = [] }) {
  const { toast } = useToast();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [docType, setDocType] = useState('QUOTATION');
  const fileRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setR(null); setError('');
    api.get(`/procurement/requests/${id}`, { _silent: true })
      .then((res) => { if (alive) setR(res.data.data); })
      .catch((e) => { if (alive) setError(errText(e, 'Could not open the request')); });
    return () => { alive = false; };
  }, [id]);

  const act = async (fn, done) => {
    setBusy(true);
    try {
      const res = await fn();
      setR(res.data.data);
      if (done) toast.success(done);
      onChanged?.();
      return true;
    } catch (e) { toast.error(errText(e, 'That did not work')); return false; } finally { setBusy(false); }
  };
  const sendComment = async () => { if (await act(() => api.post(`/procurement/requests/${id}/comments`, { body: note.trim() }, { _silent: true }))) setNote(''); };
  const confirm = async () => { if (await act(() => api.post(`/procurement/requests/${id}/confirm-receipt`, { note: note.trim() || null }, { _silent: true }), 'Receipt confirmed')) { setNote(''); setConfirming(false); } };
  const upload = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file); fd.append('docType', docType);
    await act(() => api.post(`/procurement/requests/${id}/documents`, fd, { _silent: true }), `${file.name} added`);
    if (fileRef.current) fileRef.current.value = '';
  };

  const t = r?.tracker;
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 680 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: 'primary.main', flexShrink: 0 }}><RequestIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{r ? `${r.departmentLabel} · ${r.categoryLabel}` : 'Purchase request'}</Typography>
          <Typography variant="h6" component="h2">{r?.number || 'Loading…'}</Typography>
        </Box>
        {t && <Chip size="small" label={STAGE_LABEL[t.stage] || t.stage} color={t.stage === 'DONE' ? 'success' : t.delayed ? 'error' : ['REJECTED', 'CANCELLED'].includes(t.stage) ? 'default' : 'primary'} />}
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}
      {!r && !error && <LinearProgress />}
      {r && (
        <Stack spacing={2}>
          <Box>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography sx={{ fontSize: TYPE.small, fontWeight: 700 }}>Progress</Typography>
              <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{t.progressPct}%</Typography>
            </Stack>
            <LinearProgress variant="determinate" value={t.progressPct} color={t.delayed ? 'error' : 'primary'} sx={{ height: 8, borderRadius: 4 }} aria-label="Progress" />
          </Box>

          {t.next && (
            <Alert severity={t.delayed ? 'error' : 'info'} sx={{ borderRadius: '12px', '& .MuiAlert-message': { fontSize: TYPE.body } }}>
              <strong>Next: {t.next.action}</strong> — {WHO[t.next.who] || t.next.who}{t.next.people?.length ? ` (${t.next.people.join(', ')})` : ''}
            </Alert>
          )}

          <Box sx={{ border: 1, borderColor: 'divider', borderRadius: '16px', px: 1.75, py: 0.75 }}>
            {LANES.map(([key, label, Icon]) => <Lane key={key} label={label} icon={Icon} lane={t[key] || {}} />)}
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.25 }}>
            {[
              ['Requested by', r.requestedByName || '—'],
              ['Procurement officer', r.officerName || 'Not assigned'],
              ['Needed by', r.neededBy ? day(r.neededBy) : '—'],
              ['Estimated value', money(r.estimatedTotal, r.currency)],
            ].map(([k, v]) => (
              <Box key={k}>
                <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{k}</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{v}</Typography>
              </Box>
            ))}
          </Box>
          {r.source?.label && <Box><Typography sx={{ fontSize: TYPE.small }} color="text.secondary">From</Typography><SourceRef source={r.source} /></Box>}
          {r.justification && <Typography sx={{ fontSize: TYPE.body }} color="text.secondary">{r.justification}</Typography>}

          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            {r.can.assign && r.officerId == null && !['REJECTED', 'CANCELLED', 'CLOSED'].includes(r.status) && (
              <Button variant="contained" disableElevation disabled={busy} onClick={() => act(() => api.post(`/procurement/requests/${id}/assign`, {}, { _silent: true }), 'You are handling it')}>Take it</Button>
            )}
            {r.can.assign && <Button variant="outlined" component={RouterLink} to={`/stores/purchasing?open=${r.id}`}>Open in Purchasing</Button>}
            {r.can.confirmReceipt && !confirming && <Button variant="contained" color="success" disableElevation onClick={() => setConfirming(true)}>Confirm receipt</Button>}
          </Stack>
          {confirming && (
            <Stack spacing={1} sx={{ p: 1.5, borderRadius: '14px', bgcolor: (th) => alpha(th.palette.success.main, 0.06) }}>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>Confirm you received what you asked for</Typography>
              <TextField size="small" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <Stack direction="row" spacing={1}><Button variant="contained" color="success" disableElevation disabled={busy} onClick={confirm}>Confirm</Button><Button onClick={() => setConfirming(false)}>Cancel</Button></Stack>
            </Stack>
          )}

          <Divider />
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800 }}>What is being bought</Typography>
          <ModernTable rows={r.lines} noun="lines" dense defaultPageSize={5} columns={[
            { key: 'description', label: 'Item' },
            { key: 'quantity', label: 'Qty', align: 'right', render: (l) => `${l.quantity}${l.unit ? ` ${l.unit}` : ''}` },
            { key: 'inStock', label: 'In store', align: 'right', render: (l) => (l.inStock == null ? '—' : <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }} color={l.inStock >= l.quantity ? 'success.main' : l.inStock > 0 ? 'warning.main' : 'text.secondary'}>{l.inStock}</Typography>) },
            { key: 'estUnitCost', label: 'Est. cost', align: 'right', render: (l) => money(l.estUnitCost * l.quantity, r.currency) },
          ]} />
          {r.lines.some((l) => l.inStock != null && l.inStock >= l.quantity) && <Alert severity="success" sx={{ borderRadius: '12px' }}>Some items are already in the store: Stores can issue them instead of buying.</Alert>}

          {!!r.orders.length && (
            <>
              <Typography sx={{ fontSize: TYPE.section, fontWeight: 800 }}>Purchase orders</Typography>
              {r.orders.map((o) => (
                <Stack key={o.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1.25, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{o.number} · {o.supplierName}</Typography>
                    <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{o.expectedAt ? `Expected ${day(o.expectedAt)}` : 'No delivery date'}</Typography>
                  </Box>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{money(o.total, o.currency)}</Typography>
                </Stack>
              ))}
            </>
          )}

          <Divider />
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800 }}>Activity</Typography>
          <Stack spacing={1.25}>
            {!r.timeline.length && <Typography sx={{ fontSize: TYPE.body }} color="text.secondary">Nothing yet.</Typography>}
            {r.timeline.map((x) => {
              const Icon = x.kind === 'DOCUMENT' ? AttachIcon : x.kind === 'COMMENT' ? CommentIcon : EventIcon;
              return (
                <Stack key={`${x.kind}-${x.id}`} direction="row" spacing={1.25} alignItems="flex-start">
                  <Box sx={{ width: 28, height: 28, borderRadius: '9px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (th) => alpha(th.palette.primary.main, 0.08), color: 'primary.main' }}><Icon sx={{ fontSize: TYPE.body + 2 }} /></Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontSize: TYPE.body }}>
                      <strong>{x.kind === 'EVENT' ? ACTION[x.action] || x.action : x.by || 'Someone'}</strong>
                      {x.kind === 'EVENT' && x.text ? ` — ${x.text}` : ''}
                    </Typography>
                    {x.kind !== 'EVENT' && x.text && <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'pre-wrap' }}>{x.text}</Typography>}
                    {(x.attachments || []).map((a) => <Link key={a.url} href={a.url} target="_blank" rel="noreferrer" sx={{ fontSize: TYPE.small, display: 'block' }}>{a.name}</Link>)}
                    <Typography sx={{ fontSize: TYPE.tiny }} color="text.secondary">{day(x.at)}{x.kind === 'EVENT' && x.by ? ` · ${x.by}` : ''}</Typography>
                  </Box>
                </Stack>
              );
            })}
          </Stack>
          {r.can.comment && !confirming && (
            <Stack spacing={1}>
              <TextField size="small" multiline minRows={2} label="Add a comment" value={note} onChange={(e) => setNote(e.target.value)} />
              <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                <Button variant="contained" disableElevation disabled={busy || !note.trim()} onClick={sendComment}>Comment</Button>
                <Box sx={{ flex: 1 }} />
                <TextField select size="small" label="Document" value={docType} onChange={(e) => setDocType(e.target.value)} sx={{ minWidth: 170 }}>
                  {(documentTypes.length ? documentTypes : [{ value: 'OTHER', label: 'Other' }]).map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
                </TextField>
                <Button variant="outlined" startIcon={<AttachIcon />} disabled={busy} onClick={() => fileRef.current?.click()}>Attach</Button>
                <input ref={fileRef} type="file" hidden accept={DOC_ACCEPT} aria-label="Attach a document" onChange={(e) => upload(e.target.files?.[0])} />
              </Stack>
            </Stack>
          )}
        </Stack>
      )}
    </PanelShell>
  );
}

const blank = () => ({ description: '', unit: '', quantity: '', estUnitCost: '' });

/** Any department asks Procurement to buy something; it goes through the approval chain first. */
export function NewPurchaseRequestDialog({ meta, onClose, onDone, source = null }) {
  const { toast } = useToast();
  const [lines, setLines] = useState([blank()]);
  const [form, setForm] = useState({
    requestingDepartment: source?.department || meta?.myDepartment || 'OTHER', category: meta?.categories?.find((c) => c.value === 'OTHER') ? 'OTHER' : meta?.categories?.[0]?.value || '',
    justification: '', urgency: 'NORMAL', neededBy: '', preferredSupplier: '', currency: 'TZS',
  });
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.estUnitCost) || 0), 0);
  const ready = form.justification.trim().length >= 5 && lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && l.estUnitCost !== '' && Number(l.estUnitCost) >= 0);
  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/procurement/requests', {
        ...form, neededBy: form.neededBy || null, preferredSupplier: form.preferredSupplier || null,
        ...(source ? { sourceRecordType: source.type, sourceRecordId: source.id } : {}),
        lines: lines.map((l) => ({ description: l.description.trim(), unit: l.unit.trim() || null, quantity: Number(l.quantity), estUnitCost: Number(l.estUnitCost) })),
      }, { _silent: true });
      toast.success(`${data.data.number} sent for approval`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not send the request')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} icon={RequestIcon} eyebrow="Procurement" title="New purchase request" subtitle="It is approved first, then Procurement sources and buys it. You can follow every step here.">
      <DialogContent>
        <Stack spacing={1.5}>
          {source?.label && <Alert severity="info" sx={{ borderRadius: '12px' }}>{`For ${source.label}: it shows there, and you follow it in My Purchase Requests.`}</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label="For department" value={form.requestingDepartment} onChange={(e) => setForm({ ...form, requestingDepartment: e.target.value })} sx={{ flex: 1 }}>
              {(meta?.departments || []).map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} sx={{ flex: 1 }}>
              {(meta?.categories || []).map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
            </TextField>
          </Stack>
          {lines.map((l, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
              <TextField size="small" label="What is needed" value={l.description} onChange={(e) => set(i, { description: e.target.value })} sx={{ flex: 2, minWidth: 200 }} />
              <TextField size="small" label="Unit" value={l.unit} onChange={(e) => set(i, { unit: e.target.value })} sx={{ width: { md: 100 } }} />
              <TextField size="small" type="number" label="Quantity" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} sx={{ width: { md: 110 } }} inputProps={{ min: 0, step: 'any' }} />
              <TextField size="small" type="number" label="Est. unit cost" value={l.estUnitCost} onChange={(e) => set(i, { estUnitCost: e.target.value })} sx={{ width: { md: 140 } }} inputProps={{ min: 0, step: 'any' }} />
              <IconButton aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}><DeleteIcon /></IconButton>
            </Stack>
          ))}
          <Stack direction="row" alignItems="center">
            <Button size="small" startIcon={<AddIcon />} onClick={() => setLines((ls) => [...ls, blank()])}>Add a line</Button>
            <Box sx={{ flex: 1 }} />
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Estimated total: {money(total, form.currency)}</Typography>
          </Stack>
          <TextField size="small" label="Why it is needed" required multiline minRows={2} value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label="Urgency" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })} sx={{ flex: 1 }}>
              {Object.entries(URGENCY).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <TextField size="small" type="date" label="Needed by" InputLabelProps={{ shrink: true }} value={form.neededBy} onChange={(e) => setForm({ ...form, neededBy: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField size="small" label="Preferred supplier (optional)" value={form.preferredSupplier} onChange={(e) => setForm({ ...form, preferredSupplier: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy} onClick={submit}>Send for approval</Button>
      </DialogActions>
    </FormShell>
  );
}

/** Counts by stage for the stat cards (pure). */
export function stageCounts(rows = []) {
  const out = { APPROVAL: 0, SOURCING: 0, DELIVERY: 0, HANDOVER: 0, DONE: 0, late: 0, open: 0 };
  for (const r of rows) {
    const s = r.tracker?.stage;
    if (s in out) out[s] += 1;
    if (r.tracker?.delayed) out.late += 1;
    if (['APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER'].includes(s)) out.open += 1;
  }
  return out;
}

/** The ?open=<id> a notification links to (pure). */
export const openParam = () => new URLSearchParams(window.location.search).get('open');

/**
 * How a module's own purchases are going (a job card, a stores requisition…):
 * each request with its five statuses and next step; opens the request.
 * Shows nothing when there are none. `params`: jobId | materialRequisitionId |
 * sourceRecordType + sourceRecordId.
 */
export function PurchaseProgress({ params, title = 'Being bought' }) {
  const linked = useApiData('/procurement/requests/linked', { params });
  const [open, setOpen] = useState(null);
  const rows = Array.isArray(linked.data) ? linked.data : [];
  if (!rows.length) return null;
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>{title}</Typography>
      <Stack spacing={0.75}>
        {rows.map((r) => (
          <Box key={r.id} {...(r.limited ? {} : { role: 'button', tabIndex: 0, 'aria-label': `Open ${r.number}`, onClick: () => setOpen(r.id), onKeyDown: (e) => { if (e.key === 'Enter') setOpen(r.id); } })}
            sx={{ p: 1, borderRadius: '12px', cursor: r.limited ? 'default' : 'pointer', border: 1, borderColor: r.tracker.delayed ? 'error.main' : 'divider', '&:hover': { borderColor: 'primary.main' } }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, flex: 1 }}>{r.number}</Typography>
              <TrackerDots tracker={r.tracker} />
            </Stack>
            <NextAction tracker={r.tracker} />
          </Box>
        ))}
      </Stack>
      {open && <RequestDrawer id={open} onClose={() => setOpen(null)} onChanged={() => linked.refresh()} />}
    </Box>
  );
}

/**
 * Purchases on a record in another module (a SHEQ case, a truck, an employee, an ICT
 * issue…): how each is going, and a button to ask Procurement for something for it.
 * `source`: { type, id, label, department } (the server checks the record and its company).
 */
export function PurchasesForRecord({ source, title = 'Purchases', canRequest = true }) {
  const meta = useApiData('/procurement/meta');
  const linked = useApiData('/procurement/requests/linked', { params: { sourceRecordType: source.type, sourceRecordId: source.id } });
  const [creating, setCreating] = useState(false);
  const none = !(Array.isArray(linked.data) && linked.data.length);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography sx={{ fontSize: TYPE.section, fontWeight: 800, flex: 1 }}>{title}</Typography>
        {canRequest && <Button size="small" startIcon={<AddIcon />} disabled={!meta.data} onClick={() => setCreating(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Request a purchase</Button>}
      </Stack>
      {none && !linked.loading && <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Nothing bought for this yet.</Typography>}
      <PurchaseProgress key={Array.isArray(linked.data) ? linked.data.length : 0} params={{ sourceRecordType: source.type, sourceRecordId: source.id }} title="" />
      {creating && meta.data && <NewPurchaseRequestDialog meta={meta.data} source={source} onClose={() => setCreating(false)} onDone={() => { setCreating(false); linked.refresh(); }} />}
    </Box>
  );
}
