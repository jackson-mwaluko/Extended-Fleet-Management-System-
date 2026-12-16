/*
 * Workshop → Stores → Purchasing: the dialogs and drawers. Raising a purchase
 * requisition (for stock items or services), following its approval on the
 * purchase chain, ordering it from a supplier, and receiving the goods (a
 * goods received note) that Finance then bills.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, DialogContent, Divider, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../../components/common/ModernDialog.jsx';
import { FormShell, PanelShell } from '../../components/common/FormShell.jsx';
import PrFormIcon from '@mui/icons-material/AddShoppingCartOutlined';
import CancelFormIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import PoFormIcon from '@mui/icons-material/ShoppingCartOutlined';
import CancelPoFormIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api, fetchBlobUrl } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { TYPE } from '../../theme/typeScale.js';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import { PaymentPlanEditor, PlanSchedule, planError } from '../procurement/PaymentPlanParts.jsx';
import { ApprovalButtons, ChainTrail } from '../../components/approvals/ApprovalChain.jsx';
import { ItemPicker, errText, qty } from './StoresParts.jsx';
import SendForSignature from '../../components/docCentre/SendForSignature.jsx';

export const PR_STATUS = {
  SUBMITTED: ['Waiting for approval', 'warning'],
  RETURNED: ['Returned to requester', 'warning'],
  REJECTED: ['Rejected', 'error'],
  APPROVED: ['Approved: to order', 'info'],
  PARTIALLY_ORDERED: ['Part ordered', 'info'],
  ORDERED: ['Ordered', 'success'],
  CANCELLED: ['Cancelled', 'default'],
  CLOSED: ['Closed', 'default'],
};
export const PO_STATUS = {
  ISSUED: ['Ordered', 'info'],
  PARTIALLY_RECEIVED: ['Part received', 'warning'],
  RECEIVED: ['Received', 'success'],
  CANCELLED: ['Cancelled', 'default'],
  CLOSED: ['Closed', 'default'],
};
const URGENCY = { NORMAL: 'Normal', URGENT: 'Urgent', EMERGENCY: 'Emergency' };
export function StatusChip({ map, status }) {
  const [label, tone] = map[status] || [status, 'default'];
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label} />;
}
export function UrgencyChip({ urgency }) {
  if (!urgency || urgency === 'NORMAL') return null;
  return <Chip size="small" color={urgency === 'EMERGENCY' ? 'error' : 'warning'} label={URGENCY[urgency]} />;
}

const dialogPaper = { sx: { borderRadius: '18px' } };
const btn = { textTransform: 'none', fontWeight: 800 };
const blankLine = () => ({ kind: 'item', itemId: '', description: '', unit: '', quantity: '', estUnitCost: '' });
const lineTotal = (lines, q = 'quantity', c = 'estUnitCost') => lines.reduce((s, l) => s + (Number(l[q]) || 0) * (Number(l[c]) || 0), 0);

/** Raise a purchase requisition: stock items or services, what they should cost and why. */
export function PurchaseRequisitionDialog({ items, warehouses, prefill = null, onClose, onDone, base = '/stores', ict = false }) {
  const { toast } = useToast();
  const [lines, setLines] = useState(() => (prefill?.lines?.length
    ? prefill.lines.map((l) => ({ kind: l.itemId && !ict ? 'item' : 'service', itemId: l.itemId || '', description: l.description || '', unit: l.unit || '', quantity: String(l.quantity ?? ''), estUnitCost: String(l.estUnitCost ?? ''), materialLineId: l.materialLineId || null }))
    : [ict ? { ...blankLine(), kind: 'service' } : blankLine()]));
  const [form, setForm] = useState({
    justification: prefill?.justification || '', urgency: prefill?.urgency || 'NORMAL', neededBy: '', preferredSupplier: '',
    warehouseId: prefill?.warehouseId || warehouses.find((w) => w.isActive)?.id || '', currency: 'TZS',
  });
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const ready = form.justification.trim().length >= 5 && lines.length && lines.every((l) => (l.kind === 'item' ? l.itemId : l.description.trim()) && Number(l.quantity) > 0 && Number(l.estUnitCost) >= 0 && l.estUnitCost !== '');
  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`${base}/purchase-requisitions`, {
        ...form, ...(ict ? { category: 'ICT', warehouseId: null } : {}), neededBy: form.neededBy || null, preferredSupplier: form.preferredSupplier || null, warehouseId: form.warehouseId || null,
        materialRequisitionId: prefill?.materialRequisitionId || null, source: prefill?.source || null,
        jobId: prefill?.jobId || null, vehicleId: prefill?.vehicleId || null,
        lines: lines.map((l) => ({ itemId: l.kind === 'item' ? l.itemId : null, description: l.kind === 'item' ? null : l.description.trim(), unit: l.unit || null, quantity: Number(l.quantity), estUnitCost: Number(l.estUnitCost), materialLineId: l.materialLineId || null })),
      }, { _silent: true });
      toast.success(`${data.data.number} sent for approval`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not raise the requisition')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="md" icon={PrFormIcon} title={prefill?.materialRequisitionId ? 'Buy the shortage' : prefill?.source === 'REORDER' ? 'Restock low items' : 'New purchase requisition'} subtitle="It goes through the approval chain before anything is ordered.">
      <DialogContent>
        <Alert severity="info" sx={{ mb: 2, borderRadius: '12px' }}>
          {ict ? 'It goes through the ICT purchase approval chain. Once approved, an ICT Admin orders it from a supplier; equipment received is added to the asset register and Finance bills it.' : 'It goes through the purchase approval chain. Once approved, a Workshop Manager orders it from a supplier; goods received go into Stores and Finance bills them.'}
        </Alert>
        <Stack spacing={1.25}>
          {lines.map((l, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
              {!ict && <TextField select size="small" label="Type" value={l.kind} onChange={(e) => set(i, { kind: e.target.value, itemId: '', description: '' })} sx={{ width: 130 }}>
                <MenuItem value="item">Stock item</MenuItem>
                <MenuItem value="service">Service / other</MenuItem>
              </TextField>}
              {l.kind === 'item'
                ? <ItemPicker items={items} value={l.itemId} onChange={(id) => { const it = items.find((x) => x.id === id); set(i, { itemId: id, unit: it?.unit || '', ...(l.estUnitCost === '' && it ? { estUnitCost: String(it.averageCost || '') } : {}) }); }} />
                : <TextField size="small" label={ict ? 'What (e.g. Laptop 14" i5 16GB, Microsoft 365 licence, firewall support)' : 'What (service, repair, non-stock item)'} value={l.description} onChange={(e) => set(i, { description: e.target.value })} sx={{ flex: 2, minWidth: 220 }} />}
              <TextField size="small" type="number" label={`Quantity${l.unit ? ` (${l.unit})` : ''}`} value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} sx={{ width: 130 }} inputProps={{ min: 0, step: 'any' }} />
              <TextField size="small" type="number" label="Est. unit cost" value={l.estUnitCost} onChange={(e) => set(i, { estUnitCost: e.target.value })} sx={{ width: 140 }} inputProps={{ min: 0, step: 'any' }} />
              <IconButton aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}><DeleteIcon /></IconButton>
            </Stack>
          ))}
          <Box><Button size="small" startIcon={<AddIcon />} onClick={() => setLines((ls) => [...ls, ict ? { ...blankLine(), kind: 'service' } : blankLine()])} sx={{ textTransform: 'none' }}>Add a line</Button></Box>
          <Typography variant="body2" fontWeight={800} sx={{ textAlign: 'right' }}>Estimated total: {money(lineTotal(lines), form.currency)}</Typography>
          <Divider />
          <TextField size="small" label="Why it is needed" required multiline minRows={2} value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label="Urgency" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })} sx={{ flex: 1 }}>
              {Object.entries(URGENCY).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <TextField size="small" type="date" label="Needed by" InputLabelProps={{ shrink: true }} value={form.neededBy} onChange={(e) => setForm({ ...form, neededBy: e.target.value })} sx={{ flex: 1 }} />
            {!ict && warehouses.some((w) => w.isActive) && (
              <TextField select size="small" label="Deliver to store" value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} sx={{ flex: 1 }}>
                {warehouses.filter((w) => w.isActive).map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
              </TextField>
            )}
          </Stack>
          <TextField size="small" label="Preferred supplier (optional)" value={form.preferredSupplier} onChange={(e) => setForm({ ...form, preferredSupplier: e.target.value })} />
          {form.urgency === 'EMERGENCY' && <Alert severity="warning">An emergency approver may approve it ahead of the remaining levels; they are told afterwards.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy} onClick={submit} sx={btn}>Send for approval</Button>
      </DialogActions>
    </FormShell>
  );
}

/** One purchase requisition: lines, the approval chain, and what can be done next. */
export function PurchaseRequisitionDrawer({ pr, can, userId, onClose, onChanged, onOrder, onQuote, base = '/stores' }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState(null);
  const mine = pr.requestedById === userId;
  const open = ['APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status);
  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); onChanged(pr.id); } catch (e) { toast.error(errText(e, 'Could not do that')); } finally { setBusy(false); }
  };
  const approvalItem = pr.approval ? { ...pr.approval, id: pr.id, actionPath: `/approvals/purchase/${pr.id}` } : null;
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 640 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={850} sx={{ flex: 1 }}>{pr.number}</Typography>
        <UrgencyChip urgency={pr.urgency} />
        <StatusChip map={PR_STATUS} status={pr.status} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {[pr.categoryLabel, pr.materialRequisition && `for ${pr.materialRequisition.number}`, pr.job && pr.job.jobNumber, pr.vehicle && pr.vehicle.registrationNumber, pr.warehouse && `deliver to ${pr.warehouse.name}`].filter(Boolean).join(' · ')}
      </Typography>
      <Typography variant="caption" color="text.secondary">Raised by {pr.requestedByName || '—'} on {day(pr.createdAt)}{pr.neededBy ? ` · needed by ${day(pr.neededBy)}` : ''}</Typography>
      <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{pr.justification}</Typography>
      {pr.rejectionReason && <Alert severity={pr.status === 'REJECTED' ? 'error' : 'warning'} sx={{ mt: 1.5 }}>{pr.status === 'REJECTED' ? 'Rejected' : 'Returned'}: {pr.rejectionReason}</Alert>}

      <Stack spacing={1} sx={{ mt: 2 }}>
        {pr.lines.map((l) => (
          <Box key={l.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} noWrap sx={{ fontSize: TYPE.body }}>{l.description}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {qty(l.quantity, l.unit)} at {money(l.estUnitCost, pr.currency)}{l.itemId ? '' : ' · service / non-stock'}{l.orderedQty ? ` · ordered ${qty(l.orderedQty)}` : ''}
                </Typography>
              </Box>
              <Typography variant="body2" fontWeight={800}>{money(l.quantity * l.estUnitCost, pr.currency)}</Typography>
            </Stack>
          </Box>
        ))}
      </Stack>
      <Typography fontWeight={850} sx={{ mt: 1.5, textAlign: 'right' }}>Estimated {money(pr.estimatedTotal, pr.currency)}</Typography>

      {approvalItem && pr.status === 'SUBMITTED' && (
        <Box sx={{ mt: 2.5 }}>
          <Typography fontWeight={850} sx={{ mb: 1 }}>Approval</Typography>
          <ChainTrail item={approvalItem} dense />
          <Box sx={{ mt: 1.5 }}><ApprovalButtons item={approvalItem} onDone={() => onChanged(pr.id)} /></Box>
        </Box>
      )}
      {pr.orders?.length > 0 && (
        <Box sx={{ mt: 2.5 }}>
          <Typography fontWeight={850} sx={{ mb: 1 }}>Purchase orders</Typography>
          {pr.orders.map((o) => <Typography key={o.id} variant="body2" sx={{ py: 0.3 }}>{o.number} · {o.supplierName} · {money(o.total, pr.currency)} · {(PO_STATUS[o.status] || [o.status])[0]}</Typography>)}
        </Box>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        {open && can.buy && <Button variant="contained" disableElevation disabled={busy} onClick={() => onOrder(pr)} sx={btn}>Raise purchase order</Button>}
        {open && can.buy && onQuote && <Button variant="outlined" disabled={busy} onClick={() => onQuote(pr)} sx={btn}>Request quotes</Button>}
        {pr.status === 'RETURNED' && mine && <Button variant="contained" disableElevation disabled={busy} onClick={() => run(() => api.post(`${base}/purchase-requisitions/${pr.id}/resubmit`, {}), 'Sent for approval again')} sx={btn}>Resubmit</Button>}
        {['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status) && (mine || can.buy) && (
          <Button color="inherit" disabled={busy} onClick={() => setCancel('')} sx={{ textTransform: 'none' }}>{pr.status === 'PARTIALLY_ORDERED' ? 'Close (order no more)' : 'Cancel requisition'}</Button>
        )}
      </Stack>

      {cancel !== null && (
        <FormShell onClose={() => setCancel(null)} maxWidth="xs" icon={CancelFormIcon} title={<>{pr.status === 'PARTIALLY_ORDERED' ? 'Close' : 'Cancel'} {pr.number}</>}>
          <DialogContent><TextField autoFocus fullWidth size="small" label="Reason (optional)" value={cancel} onChange={(e) => setCancel(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCancel(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button color="error" variant="contained" disableElevation disabled={busy} onClick={() => { const reason = cancel; setCancel(null); run(() => api.post(`${base}/purchase-requisitions/${pr.id}/cancel`, { reason: reason || null }), 'Done'); }} sx={btn}>Confirm</Button>
          </DialogActions>
        </FormShell>
      )}
    </PanelShell>
  );
}

/** Order (some of) an approved requisition from one supplier. */
export function PurchaseOrderDialog({ pr, suppliers = [], serviceAccounts = [], tolerancePct = 10, onClose, onDone, base = '/stores' }) {
  const { toast } = useToast();
  const [vendor, setVendor] = useState(null);
  const [supplierName, setSupplierName] = useState(pr.preferredSupplier || '');
  const [form, setForm] = useState({ expectedAt: '', paymentTerms: '', notes: '' });
  const [plan, setPlan] = useState(null);
  const [lines, setLines] = useState(() => pr.lines.filter((l) => l.remaining > 0).map((l) => ({
    requisitionLineId: l.id, description: l.description, unit: l.unit, itemId: l.itemId, max: l.remaining,
    quantity: String(l.remaining), unitCost: String(l.estUnitCost), postingKey: l.itemId ? null : (pr.category === 'SERVICES' ? 'COST:WORKSHOP' : ''),
  })));
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const total = lineTotal(lines, 'quantity', 'unitCost');
  // Price check (Stores): each stock line against the last price paid for the item.
  const [checks, setChecks] = useState({});
  const priceKey = JSON.stringify(lines.filter((l) => l.itemId).map((l) => [l.itemId, l.unitCost]));
  useEffect(() => {
    if (base !== '/stores') return undefined;
    const items = lines.filter((l) => l.itemId && Number(l.unitCost) > 0);
    if (!items.length) { setChecks({}); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.post('/stores/price-check', { lines: items.map((l) => ({ itemId: l.itemId, unitCost: Number(l.unitCost), currency: pr.currency })) }, { _silent: true });
        if (live) setChecks(Object.fromEntries((data.data || []).map((c) => [c.itemId, c])));
      } catch { /* the check is advice only */ }
    }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [priceKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const alreadyOrdered = (pr.orders || []).filter((o) => o.status !== 'CANCELLED').reduce((s, o) => s + Number(o.total || 0), 0);
  const limit = pr.estimatedTotal * (1 + tolerancePct / 100);
  const over = alreadyOrdered + total > limit + 0.005;
  const chosen = lines.filter((l) => Number(l.quantity) > 0);
  const ready = (vendor || supplierName.trim()) && chosen.length && chosen.every((l) => Number(l.quantity) <= l.max + 1e-9 && Number(l.unitCost) >= 0 && l.unitCost !== '') && !over;
  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`${base}/purchase-orders`, {
        requisitionId: pr.id, vendorId: vendor?.id || null, supplierName: vendor ? vendor.name : supplierName.trim(),
        expectedAt: form.expectedAt || null, paymentTerms: form.paymentTerms || null, paymentPlan: plan, notes: form.notes || null,
        lines: chosen.map((l) => ({ requisitionLineId: l.requisitionLineId, quantity: Number(l.quantity), unitCost: Number(l.unitCost), postingKey: l.postingKey || null })),
      }, { _silent: true });
      const adv = data.data.advanceRequests || [];
      toast.success(`${data.data.number} raised${adv.length ? `; advance payment request${adv.length > 1 ? 's' : ''} ${adv.map((r) => r.number).join(', ')} sent to Finance` : ''}`);
      if (data.data.advanceErrors?.length) toast.error(`Finance was told, but the advance request could not be raised: ${data.data.advanceErrors.join('; ')}`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not raise the order')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="md" icon={PoFormIcon} title={<>Purchase order for {pr.number}</>} subtitle="Order from one supplier what the approved requisition allows.">
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Autocomplete
              size="small" options={suppliers} value={vendor} onChange={(_, v) => setVendor(v)}
              getOptionLabel={(o) => o.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} label="Supplier" />} sx={{ flex: 1 }}
            />
            {!vendor && <TextField size="small" label="Or supplier name" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} sx={{ flex: 1 }} />}
          </Stack>
          {lines.map((l, i) => (
            <Stack key={l.requisitionLineId} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
              <Box sx={{ flex: 2, minWidth: 200 }}>
                <Typography variant="body2" fontWeight={800}>{l.description}</Typography>
                <Typography variant="caption" color="text.secondary">Up to {qty(l.max, l.unit)} still to order</Typography>
                {checks[l.itemId]?.last && (
                  <Typography variant="caption" display="block" color={checks[l.itemId].jump ? 'warning.main' : 'text.secondary'} sx={{ fontWeight: checks[l.itemId].jump ? 800 : 400 }}>
                    {`Last paid ${money(checks[l.itemId].last.unitCost, checks[l.itemId].last.currency)} (${checks[l.itemId].last.supplier}, ${day(checks[l.itemId].last.date)})${checks[l.itemId].changePct != null ? ` · ${checks[l.itemId].changePct > 0 ? '+' : ''}${checks[l.itemId].changePct}%` : ''}${checks[l.itemId].jump ? ': check this price' : ''}`}
                  </Typography>
                )}
              </Box>
              <TextField size="small" type="number" label="Quantity" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} error={Number(l.quantity) > l.max} sx={{ width: 120 }} inputProps={{ min: 0, max: l.max, step: 'any' }} />
              <TextField size="small" type="number" label="Unit price" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value })} sx={{ width: 130 }} inputProps={{ min: 0, step: 'any' }} />
              {!l.itemId && (
                <TextField select size="small" label="Charge to" value={l.postingKey || ''} onChange={(e) => set(i, { postingKey: e.target.value })} sx={{ width: 220 }}>
                  <MenuItem value="">Default for the category</MenuItem>
                  {serviceAccounts.map((a) => <MenuItem key={a.value} value={a.value}>{a.label}</MenuItem>)}
                </TextField>
              )}
            </Stack>
          ))}
          <Typography variant="body2" fontWeight={800} sx={{ textAlign: 'right' }}>Order total: {money(total, pr.currency)}</Typography>
          {over && <Alert severity="error">Orders on {pr.number} would come to {money(alreadyOrdered + total, pr.currency)}, more than {tolerancePct}% over the approved {money(pr.estimatedTotal, pr.currency)}. Raise a new requisition for the difference.</Alert>}
          <TextField size="small" type="date" label="Expected delivery" InputLabelProps={{ shrink: true }} value={form.expectedAt} onChange={(e) => setForm({ ...form, expectedAt: e.target.value })} />
          <PaymentPlanEditor value={plan} onChange={setPlan} text={form.paymentTerms} onText={(v) => setForm({ ...form, paymentTerms: v })} total={total || null} currency={pr.currency} />
          <TextField size="small" label="Notes for the supplier" multiline value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy || !!planError(plan)} onClick={submit} sx={btn}>Raise order</Button>
      </DialogActions>
    </FormShell>
  );
}

/** One purchase order: what is due, goods received so far, receiving more, closing it. */
/**
 * Open the order as a PDF on the company letterhead (PO or LPO) in a new tab, to print or save.
 * The tab opens first (so the browser does not block it), then gets the document.
 */
export async function openOrderPdf(base, po, kind, toast) {
  const tab = window.open('', '_blank');
  try {
    const url = await fetchBlobUrl(`${base}/purchase-orders/${po.id}/pdf?kind=${kind}`);
    if (tab) tab.location.href = url; else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch {
    if (tab) tab.close();
    toast?.error(`Could not open the ${kind === 'LPO' ? 'LPO' : 'purchase order'}`);
  }
}

// Why delivered goods are rejected at inspection (the server's list arrives with the procurement overview).
const REJECT_REASONS = [
  { value: 'DAMAGED', label: 'Damaged' }, { value: 'WRONG_ITEM', label: 'Wrong item or specification' }, { value: 'POOR_QUALITY', label: 'Poor quality' },
  { value: 'EXPIRED', label: 'Expired or near expiry' }, { value: 'COUNTERFEIT', label: 'Not genuine' }, { value: 'SHORT_LIFE', label: 'Used or refurbished' }, { value: 'OTHER', label: 'Other' },
];
const INSPECTION = { ACCEPTED: ['Accepted', 'success'], PARTIAL: ['Part rejected', 'warning'], REJECTED: ['Rejected', 'error'] };

/** What a delivery line accepts: delivered less rejected (pure). */
export const acceptedOf = (recv, id) => Math.max(0, Number(recv?.qty?.[id] ?? 0) - Number(recv?.rej?.[id]?.qty || 0));

export function PurchaseOrderDrawer({ po, can, onClose, onChanged, base = '/stores', assetCategories = [], rejectReasons = REJECT_REASONS }) {
  // run() resolves true when the action worked.
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [recv, setRecv] = useState(null);
  const [cancel, setCancel] = useState(null);
  const [returning, setReturning] = useState(null); // { grn, reference }
  const open = ['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status);
  const anyReceived = po.lines.some((l) => l.receivedQty > 0);
  const isHardware = (l) => !l.itemId && l.postingKey === 'IT_EQUIPMENT';
  const serialsOf = (l) => String(recv?.assets?.[l.id]?.serials || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const recvLines = useMemo(() => (recv ? po.lines.map((l) => ({
    orderLineId: l.id, quantity: Number(recv.qty[l.id] ?? 0),
    ...(Number(recv.rej?.[l.id]?.qty || 0) > 0 ? { rejectedQty: Number(recv.rej[l.id].qty), rejectReason: recv.rej[l.id].reason || null, rejectNote: recv.rej[l.id].note || null } : {}),
    ...(isHardware(l) ? { serialNumbers: serialsOf(l), assetCategoryId: recv.assets?.[l.id]?.categoryId || null, assetType: recv.assets?.[l.id]?.type || null } : {}),
  })).filter((x) => x.quantity > 0) : []), [recv, po.lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRej = (id, patch) => setRecv((rv) => ({ ...rv, rej: { ...(rv.rej || {}), [id]: { ...(rv.rej?.[id] || {}), ...patch } } }));
  const rejBad = (l) => { const r = recv?.rej?.[l.id]; const n = Number(r?.qty || 0); return n < 0 || n > Number(recv.qty[l.id] ?? 0) || (n > 0 && !r?.reason); };
  const setAsset = (id, patch) => setRecv((rv) => ({ ...rv, assets: { ...(rv.assets || {}), [id]: { ...(rv.assets?.[id] || {}), ...patch } } }));
  // Only what passes inspection may not exceed what is due; rejected goods go back.
  const recvBad = recv && po.lines.some((l) => acceptedOf(recv, l.id) > l.due + 1e-9 || rejBad(l) || (isHardware(l) && (serialsOf(l).length > acceptedOf(recv, l.id) || !Number.isInteger(acceptedOf(recv, l.id)))));
  const recvRejecting = recv && po.lines.some((l) => Number(recv.rej?.[l.id]?.qty || 0) > 0);
  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); onChanged(po.id); return true; } catch (e) { toast.error(errText(e, 'Could not do that')); return false; } finally { setBusy(false); }
  };
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 640 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={850} sx={{ flex: 1 }}>{po.number}</Typography>
        <StatusChip map={PO_STATUS} status={po.status} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {[po.supplierName, po.requisition && `for ${po.requisition.number}`, po.warehouse && `deliver to ${po.warehouse.name}`, po.expectedAt && `expected ${day(po.expectedAt)}`, po.paymentTerms].filter(Boolean).join(' · ')}
      </Typography>
      <Typography variant="caption" color="text.secondary">Raised by {po.createdByName || '—'} on {day(po.issuedAt || po.createdAt)}</Typography>
      {po.cancelReason && <Alert severity="info" sx={{ mt: 1.5 }}>{po.status === 'CLOSED' ? 'Closed' : 'Cancelled'}: {po.cancelReason}</Alert>}
      {po.paymentPlan && (
        <Box sx={{ mt: 1.5, p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Payment terms</Typography>
          <PlanSchedule plan={po.paymentPlan} total={Number(po.total)} currency={po.currency} />
        </Box>
      )}

      <Stack spacing={1} sx={{ mt: 2 }}>
        {po.lines.map((l) => (
          <Box key={l.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} noWrap sx={{ fontSize: TYPE.body }}>{l.description}</Typography>
                <Typography variant="caption" color="text.secondary">
                  Ordered {qty(l.quantity, l.unit)} at {money(l.unitCost, po.currency)} · received {qty(l.receivedQty)}{open && l.due ? ` · due ${qty(l.due)}` : ''}{l.itemId ? '' : ' · service'}
                </Typography>
              </Box>
              {recv && l.due > 0 && (
                <>
                  <TextField size="small" type="number" label="Delivered" value={recv.qty[l.id] ?? ''} onChange={(e) => setRecv({ ...recv, qty: { ...recv.qty, [l.id]: e.target.value } })} sx={{ width: 110 }} inputProps={{ min: 0, step: 'any' }} />
                  <TextField size="small" type="number" label="Rejected" value={recv.rej?.[l.id]?.qty ?? ''} onChange={(e) => setRej(l.id, { qty: e.target.value })} error={Number(recv.rej?.[l.id]?.qty || 0) > Number(recv.qty[l.id] ?? 0)} sx={{ width: 110 }} inputProps={{ min: 0, step: 'any' }} />
                </>
              )}
            </Stack>
            {recv && l.due > 0 && Number(recv.qty[l.id] ?? 0) > 0 && (
              <Typography sx={{ fontSize: TYPE.small, mt: 0.5 }} color={acceptedOf(recv, l.id) > l.due + 1e-9 ? 'error.main' : 'text.secondary'}>
                {`Accepted ${qty(acceptedOf(recv, l.id), l.unit)}${acceptedOf(recv, l.id) > l.due + 1e-9 ? `: only ${qty(l.due)} is due` : ''}`}
              </Typography>
            )}
            {recv && l.due > 0 && Number(recv.rej?.[l.id]?.qty || 0) > 0 && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
                <TextField select size="small" label="Why rejected" value={recv.rej[l.id].reason || ''} onChange={(e) => setRej(l.id, { reason: e.target.value })} error={!recv.rej[l.id].reason} sx={{ minWidth: 200 }}>
                  {rejectReasons.map((r) => <MenuItem key={r.value} value={r.value}>{r.label}</MenuItem>)}
                </TextField>
                <TextField size="small" label="Details (optional)" value={recv.rej[l.id].note || ''} onChange={(e) => setRej(l.id, { note: e.target.value })} sx={{ flex: 1 }} />
              </Stack>
            )}
            {recv && l.due > 0 && isHardware(l) && acceptedOf(recv, l.id) > 0 && (
              <Stack spacing={1} sx={{ mt: 1.25 }}>
                <Typography variant="caption" color="text.secondary">Each unit becomes an ICT asset (capitalised as IT equipment).</Typography>
                <TextField size="small" multiline minRows={2} label={`Serial numbers (one per line, up to ${acceptedOf(recv, l.id)})`} value={recv.assets?.[l.id]?.serials || ''} onChange={(e) => setAsset(l.id, { serials: e.target.value })}
                  error={serialsOf(l).length > acceptedOf(recv, l.id)} helperText={`${serialsOf(l).length} entered · blank ones can be added on the asset later`} />
                <Stack direction="row" spacing={1}>
                  <TextField select size="small" label="Asset category" value={recv.assets?.[l.id]?.categoryId || ''} onChange={(e) => setAsset(l.id, { categoryId: e.target.value })} sx={{ flex: 1 }}>
                    <MenuItem value="">None</MenuItem>
                    {assetCategories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                  </TextField>
                  <TextField select size="small" label="Type" value={recv.assets?.[l.id]?.type || ''} onChange={(e) => setAsset(l.id, { type: e.target.value })} sx={{ flex: 1 }}>
                    <MenuItem value="">Not set</MenuItem>
                    {['LAPTOP', 'DESKTOP', 'PRINTER', 'ROUTER', 'SWITCH', 'UPS', 'MOBILE_PHONE', 'CCTV_DEVICE', 'OTHER'].map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ').toLowerCase()}</MenuItem>)}
                  </TextField>
                </Stack>
              </Stack>
            )}
          </Box>
        ))}
      </Stack>
      <Typography fontWeight={850} sx={{ mt: 1.5, textAlign: "right", fontSize: TYPE.body }}>Order total {money(po.total, po.currency)}{open ? ` · still due ${money(po.outstandingValue, po.currency)}` : ''}</Typography>

      {recv && (
        <Stack spacing={1} sx={{ mt: 2 }}>
          <TextField size="small" label="Delivery note / supplier invoice no." value={recv.supplierRef} onChange={(e) => setRecv({ ...recv, supplierRef: e.target.value })} />
          <TextField size="small" label="Notes (condition, shortages)" value={recv.notes} onChange={(e) => setRecv({ ...recv, notes: e.target.value })} />
          <TextField size="small" label="Inspection notes" value={recv.inspectionNotes || ''} onChange={(e) => setRecv({ ...recv, inspectionNotes: e.target.value })} placeholder="What was checked: quantity, condition, specification, expiry" />
          <Typography variant="caption" color="text.secondary">{recvRejecting
            ? 'Only what passed inspection goes into the store and can be billed. Rejected goods stay due on the order and wait to go back to the supplier; Procurement is told.'
            : 'Stock items go into the store at the order price; Finance is told to record the supplier’s bill.'}</Typography>
        </Stack>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        {!recv && <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => openOrderPdf(base, po, 'PO', toast)} sx={btn}>Print PO</Button>}
        {!recv && <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => openOrderPdf(base, po, 'LPO', toast)} sx={btn}>Print LPO</Button>}
        {!recv && po.status !== 'CANCELLED' && <SendForSignature source="PURCHASE_ORDER" id={po.id} />}
        {open && can.receive && !recv && <Button variant="contained" disableElevation onClick={() => setRecv({ qty: Object.fromEntries(po.lines.map((l) => [l.id, String(l.due)])), supplierRef: '', notes: '' })} sx={btn}>Receive goods</Button>}
        {recv && <Button variant="contained" disableElevation disabled={busy || !recvLines.length || recvBad} onClick={() => run(() => api.post(`${base}/purchase-orders/${po.id}/receive`, { lines: recvLines, supplierRef: recv.supplierRef || null, notes: recv.notes || null, inspectionNotes: recv.inspectionNotes || null }), recvRejecting ? 'Goods received; rejected items wait to go back' : 'Goods received').then((ok) => ok && setRecv(null))} sx={btn}>Record goods received</Button>}
        {recv && <Button onClick={() => setRecv(null)} sx={{ textTransform: 'none' }}>Back</Button>}
        {open && can.buy && !recv && <Button color="inherit" disabled={busy} onClick={() => setCancel('')} sx={{ textTransform: 'none' }}>{anyReceived ? 'Close (no more deliveries)' : 'Cancel order'}</Button>}
      </Stack>

      {po.receipts?.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography fontWeight={850} sx={{ mb: 1, fontSize: TYPE.section }}>Goods received</Typography>
          {po.receipts.map((g) => {
            const rejected = (g.lines || []).filter((x) => Number(x.rejectedQty || 0) > 0);
            const toReturn = rejected.filter((x) => x.returnStatus === 'TO_RETURN');
            const insp = INSPECTION[g.inspectionStatus];
            return (
              <Box key={g.id} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ flex: 1 }}>{g.number} · {day(g.receivedAt)} · {money(g.value, g.currency)}{g.supplierRef ? ` · ${g.supplierRef}` : ''}{g.receivedByName ? ` · ${g.receivedByName}` : ''}</Typography>
                  {insp && <Chip size="small" variant="outlined" color={insp[1]} label={insp[0]} />}
                </Stack>
                {rejected.map((x) => (
                  <Typography key={x.id} sx={{ fontSize: TYPE.small }} color="text.secondary">
                    {`${qty(x.rejectedQty)} ${po.lines.find((ol) => ol.id === x.orderLineId)?.description || 'item'} rejected: ${x.rejectReason || '—'} · ${x.returnStatus === 'RETURNED' ? `returned (${x.returnRef})` : 'to return to the supplier'}`}
                  </Typography>
                ))}
                {g.inspectionNotes && <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`Inspection: ${g.inspectionNotes}`}</Typography>}
                {toReturn.length > 0 && can.receive && <Button size="small" onClick={() => setReturning({ grn: g, reference: '' })} sx={{ ...btn, mt: 0.5 }}>Returned to supplier</Button>}
              </Box>
            );
          })}
        </Box>
      )}

      {returning && (
        <FormShell onClose={() => setReturning(null)} maxWidth="xs" icon={CancelPoFormIcon} title={<>Returned to {po.supplierName}</>} subtitle={`Rejected goods on ${returning.grn.number}`}>
          <DialogContent>
            <TextField autoFocus fullWidth size="small" label="Return note or collection reference" value={returning.reference} onChange={(e) => setReturning({ ...returning, reference: e.target.value })} />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setReturning(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button variant="contained" disableElevation disabled={returning.reference.trim().length < 2 || busy} onClick={() => { const r = returning; setReturning(null); run(() => api.post(`${base}/goods-receipts/${r.grn.id}/returned`, { reference: r.reference.trim() }), 'Recorded as returned to the supplier'); }} sx={btn}>Record return</Button>
          </DialogActions>
        </FormShell>
      )}

      {cancel !== null && (
        <FormShell onClose={() => setCancel(null)} maxWidth="xs" icon={CancelPoFormIcon} title={<>{anyReceived ? 'Close' : 'Cancel'} {po.number}</>}>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>What was not received goes back on the requisition, to be ordered elsewhere.</Typography>
            <TextField autoFocus fullWidth size="small" label="Reason" value={cancel} onChange={(e) => setCancel(e.target.value)} />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCancel(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button color="error" variant="contained" disableElevation disabled={cancel.trim().length < 3 || busy} onClick={() => { const reason = cancel; setCancel(null); run(() => api.post(`${base}/purchase-orders/${po.id}/cancel`, { reason }), anyReceived ? 'Order closed' : 'Order cancelled'); }} sx={btn}>Confirm</Button>
          </DialogActions>
        </FormShell>
      )}
    </PanelShell>
  );
}
