/*
 * Workshop → Stores → Purchasing: the dialogs and drawers. Raising a purchase
 * requisition (for stock items or services), following its approval on the
 * purchase chain, ordering it from a supplier, and receiving the goods (a
 * goods received note) that Finance then bills.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { ApprovalButtons, ChainTrail } from '../../components/approvals/ApprovalChain.jsx';
import { ItemPicker, errText, qty } from './StoresParts.jsx';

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
export function PurchaseRequisitionDialog({ items, warehouses, prefill = null, onClose, onDone, base = '/workshop/stores', ict = false }) {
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
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaper}>
      <DialogTitle sx={{ fontWeight: 850 }}>{prefill?.materialRequisitionId ? 'Buy the shortage' : prefill?.source === 'REORDER' ? 'Restock low items' : 'New purchase requisition'}</DialogTitle>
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
    </Dialog>
  );
}

/** One purchase requisition: lines, the approval chain, and what can be done next. */
export function PurchaseRequisitionDrawer({ pr, can, userId, onClose, onChanged, onOrder, base = '/workshop/stores' }) {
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
    <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 640 }, p: 2.5 } }}>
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
                <Typography fontWeight={800} noWrap>{l.description}</Typography>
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
        {pr.status === 'RETURNED' && mine && <Button variant="contained" disableElevation disabled={busy} onClick={() => run(() => api.post(`${base}/purchase-requisitions/${pr.id}/resubmit`, {}), 'Sent for approval again')} sx={btn}>Resubmit</Button>}
        {['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status) && (mine || can.buy) && (
          <Button color="inherit" disabled={busy} onClick={() => setCancel('')} sx={{ textTransform: 'none' }}>{pr.status === 'PARTIALLY_ORDERED' ? 'Close (order no more)' : 'Cancel requisition'}</Button>
        )}
      </Stack>

      {cancel !== null && (
        <Dialog open onClose={() => setCancel(null)} maxWidth="xs" fullWidth PaperProps={dialogPaper}>
          <DialogTitle sx={{ fontWeight: 850 }}>{pr.status === 'PARTIALLY_ORDERED' ? 'Close' : 'Cancel'} {pr.number}</DialogTitle>
          <DialogContent><TextField autoFocus fullWidth size="small" label="Reason (optional)" value={cancel} onChange={(e) => setCancel(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCancel(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button color="error" variant="contained" disableElevation disabled={busy} onClick={() => { const reason = cancel; setCancel(null); run(() => api.post(`${base}/purchase-requisitions/${pr.id}/cancel`, { reason: reason || null }), 'Done'); }} sx={btn}>Confirm</Button>
          </DialogActions>
        </Dialog>
      )}
    </Drawer>
  );
}

/** Order (some of) an approved requisition from one supplier. */
export function PurchaseOrderDialog({ pr, suppliers = [], serviceAccounts = [], tolerancePct = 10, onClose, onDone, base = '/workshop/stores' }) {
  const { toast } = useToast();
  const [vendor, setVendor] = useState(null);
  const [supplierName, setSupplierName] = useState(pr.preferredSupplier || '');
  const [form, setForm] = useState({ expectedAt: '', paymentTerms: '', notes: '' });
  const [lines, setLines] = useState(() => pr.lines.filter((l) => l.remaining > 0).map((l) => ({
    requisitionLineId: l.id, description: l.description, unit: l.unit, itemId: l.itemId, max: l.remaining,
    quantity: String(l.remaining), unitCost: String(l.estUnitCost), postingKey: l.itemId ? null : (pr.category === 'SERVICES' ? 'COST:WORKSHOP' : ''),
  })));
  const [busy, setBusy] = useState(false);
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const total = lineTotal(lines, 'quantity', 'unitCost');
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
        expectedAt: form.expectedAt || null, paymentTerms: form.paymentTerms || null, notes: form.notes || null,
        lines: chosen.map((l) => ({ requisitionLineId: l.requisitionLineId, quantity: Number(l.quantity), unitCost: Number(l.unitCost), postingKey: l.postingKey || null })),
      }, { _silent: true });
      toast.success(`${data.data.number} raised`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not raise the order')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaper}>
      <DialogTitle sx={{ fontWeight: 850 }}>Purchase order for {pr.number}</DialogTitle>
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
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" type="date" label="Expected delivery" InputLabelProps={{ shrink: true }} value={form.expectedAt} onChange={(e) => setForm({ ...form, expectedAt: e.target.value })} sx={{ flex: 1 }} />
            <TextField size="small" label="Payment terms" placeholder="e.g. 30 days" value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField size="small" label="Notes for the supplier" multiline value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy} onClick={submit} sx={btn}>Raise order</Button>
      </DialogActions>
    </Dialog>
  );
}

/** One purchase order: what is due, goods received so far, receiving more, closing it. */
export function PurchaseOrderDrawer({ po, can, onClose, onChanged, base = '/workshop/stores', assetCategories = [] }) {
  // run() resolves true when the action worked.
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [recv, setRecv] = useState(null);
  const [cancel, setCancel] = useState(null);
  const open = ['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status);
  const anyReceived = po.lines.some((l) => l.receivedQty > 0);
  const isHardware = (l) => !l.itemId && l.postingKey === 'IT_EQUIPMENT';
  const serialsOf = (l) => String(recv?.assets?.[l.id]?.serials || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const recvLines = useMemo(() => (recv ? po.lines.map((l) => ({
    orderLineId: l.id, quantity: Number(recv.qty[l.id] ?? 0),
    ...(isHardware(l) ? { serialNumbers: serialsOf(l), assetCategoryId: recv.assets?.[l.id]?.categoryId || null, assetType: recv.assets?.[l.id]?.type || null } : {}),
  })).filter((x) => x.quantity > 0) : []), [recv, po.lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const setAsset = (id, patch) => setRecv((rv) => ({ ...rv, assets: { ...(rv.assets || {}), [id]: { ...(rv.assets?.[id] || {}), ...patch } } }));
  const recvBad = recv && po.lines.some((l) => Number(recv.qty[l.id] ?? 0) > l.due + 1e-9 || (isHardware(l) && (serialsOf(l).length > Number(recv.qty[l.id] ?? 0) || !Number.isInteger(Number(recv.qty[l.id] ?? 0)))));
  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); toast.success(done); onChanged(po.id); return true; } catch (e) { toast.error(errText(e, 'Could not do that')); return false; } finally { setBusy(false); }
  };
  return (
    <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 640 }, p: 2.5 } }}>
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

      <Stack spacing={1} sx={{ mt: 2 }}>
        {po.lines.map((l) => (
          <Box key={l.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} noWrap>{l.description}</Typography>
                <Typography variant="caption" color="text.secondary">
                  Ordered {qty(l.quantity, l.unit)} at {money(l.unitCost, po.currency)} · received {qty(l.receivedQty)}{open && l.due ? ` · due ${qty(l.due)}` : ''}{l.itemId ? '' : ' · service'}
                </Typography>
              </Box>
              {recv && l.due > 0 && (
                <TextField size="small" type="number" label="Received now" value={recv.qty[l.id] ?? ''} onChange={(e) => setRecv({ ...recv, qty: { ...recv.qty, [l.id]: e.target.value } })} error={Number(recv.qty[l.id] ?? 0) > l.due} sx={{ width: 130 }} inputProps={{ min: 0, max: l.due, step: 'any' }} />
              )}
            </Stack>
            {recv && l.due > 0 && isHardware(l) && Number(recv.qty[l.id] ?? 0) > 0 && (
              <Stack spacing={1} sx={{ mt: 1.25 }}>
                <Typography variant="caption" color="text.secondary">Each unit becomes an ICT asset (capitalised as IT equipment).</Typography>
                <TextField size="small" multiline minRows={2} label={`Serial numbers (one per line, up to ${Number(recv.qty[l.id] ?? 0)})`} value={recv.assets?.[l.id]?.serials || ''} onChange={(e) => setAsset(l.id, { serials: e.target.value })}
                  error={serialsOf(l).length > Number(recv.qty[l.id] ?? 0)} helperText={`${serialsOf(l).length} entered · blank ones can be added on the asset later`} />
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
      <Typography fontWeight={850} sx={{ mt: 1.5, textAlign: 'right' }}>Order total {money(po.total, po.currency)}{open ? ` · still due ${money(po.outstandingValue, po.currency)}` : ''}</Typography>

      {recv && (
        <Stack spacing={1} sx={{ mt: 2 }}>
          <TextField size="small" label="Delivery note / supplier invoice no." value={recv.supplierRef} onChange={(e) => setRecv({ ...recv, supplierRef: e.target.value })} />
          <TextField size="small" label="Notes (condition, shortages)" value={recv.notes} onChange={(e) => setRecv({ ...recv, notes: e.target.value })} />
          <Typography variant="caption" color="text.secondary">Stock items go into the store at the order price; Finance is told to record the supplier's bill.</Typography>
        </Stack>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        {open && can.receive && !recv && <Button variant="contained" disableElevation onClick={() => setRecv({ qty: Object.fromEntries(po.lines.map((l) => [l.id, String(l.due)])), supplierRef: '', notes: '' })} sx={btn}>Receive goods</Button>}
        {recv && <Button variant="contained" disableElevation disabled={busy || !recvLines.length || recvBad} onClick={() => run(() => api.post(`${base}/purchase-orders/${po.id}/receive`, { lines: recvLines, supplierRef: recv.supplierRef || null, notes: recv.notes || null }), 'Goods received').then((ok) => ok && setRecv(null))} sx={btn}>Record goods received</Button>}
        {recv && <Button onClick={() => setRecv(null)} sx={{ textTransform: 'none' }}>Back</Button>}
        {open && can.buy && !recv && <Button color="inherit" disabled={busy} onClick={() => setCancel('')} sx={{ textTransform: 'none' }}>{anyReceived ? 'Close (no more deliveries)' : 'Cancel order'}</Button>}
      </Stack>

      {po.receipts?.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography fontWeight={850} sx={{ mb: 1 }}>Goods received</Typography>
          {po.receipts.map((g) => (
            <Typography key={g.id} variant="body2" sx={{ py: 0.4 }}>{g.number} · {day(g.receivedAt)} · {money(g.value, g.currency)}{g.supplierRef ? ` · ${g.supplierRef}` : ''}{g.receivedByName ? ` · ${g.receivedByName}` : ''}</Typography>
          ))}
        </Box>
      )}

      {cancel !== null && (
        <Dialog open onClose={() => setCancel(null)} maxWidth="xs" fullWidth PaperProps={dialogPaper}>
          <DialogTitle sx={{ fontWeight: 850 }}>{anyReceived ? 'Close' : 'Cancel'} {po.number}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>What was not received goes back on the requisition, to be ordered elsewhere.</Typography>
            <TextField autoFocus fullWidth size="small" label="Reason" value={cancel} onChange={(e) => setCancel(e.target.value)} />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCancel(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button color="error" variant="contained" disableElevation disabled={cancel.trim().length < 3 || busy} onClick={() => { const reason = cancel; setCancel(null); run(() => api.post(`${base}/purchase-orders/${po.id}/cancel`, { reason }), anyReceived ? 'Order closed' : 'Order cancelled'); }} sx={btn}>Confirm</Button>
          </DialogActions>
        </Dialog>
      )}
    </Drawer>
  );
}
