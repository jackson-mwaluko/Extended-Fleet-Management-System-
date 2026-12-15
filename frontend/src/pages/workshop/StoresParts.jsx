/*
 * Workshop → Stores: the dialogs and drawers. Receiving goods, moving and
 * correcting stock, raising a requisition, working a requisition (approve,
 * issue, return, close) and counting a store.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, DialogContent, Divider, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../../components/common/ModernDialog.jsx';
import { FormShell, PanelShell } from '../../components/common/FormShell.jsx';
import ReceiveFormIcon from '@mui/icons-material/ReceiptLongOutlined';
import RequestFormIcon from '@mui/icons-material/AssignmentOutlined';
import TransferFormIcon from '@mui/icons-material/SwapHorizOutlined';
import AdjustFormIcon from '@mui/icons-material/TuneOutlined';
import RejectFormIcon from '@mui/icons-material/BlockOutlined';
import ReturnFormIcon from '@mui/icons-material/UndoRounded';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';

export const errText = (e, fallback) => e?.response?.data?.message || fallback;
export const qty = (v, unit) => `${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ''}`;
export const REQ_STATUS = {
  SUBMITTED: ['Waiting for approval', 'warning'],
  APPROVED: ['Approved', 'info'],
  PARTIALLY_ISSUED: ['Part issued', 'info'],
  ISSUED: ['Issued', 'success'],
  REJECTED: ['Rejected', 'error'],
  CANCELLED: ['Cancelled', 'default'],
};
export const KIND_LABEL = { OPENING: 'Opening stock', RECEIPT: 'Received', ISSUE: 'Issued', RETURN: 'Returned', TRANSFER: 'Transfer', ADJUSTMENT: 'Adjustment', STOCKTAKE: 'Stocktake' };
export const PURPOSE_LABEL = { JOB: 'Job card', VEHICLE: 'Truck', DEPARTMENT: 'Department', PPE: 'PPE for a person' };

export function ReqStatus({ status }) {
  const [label, tone] = REQ_STATUS[status] || [status, 'default'];
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label} />;
}

const dialogPaper = { sx: { borderRadius: '18px' } };
const btn = { textTransform: 'none', fontWeight: 800 };

/** The store to use; before the first store exists, the main store is created on first use. */
function StoreSelect({ warehouses, value, onChange, label }) {
  const active = warehouses.filter((w) => w.isActive && w.id);
  if (!active.length) return <TextField size="small" label={label} value="Main store (created now)" disabled sx={{ flex: 1 }} />;
  return (
    <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} sx={{ flex: 1 }}>
      {active.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
    </TextField>
  );
}
const storeReady = (warehouses, id) => !!id || !warehouses.some((w) => w.isActive && w.id);

export function ItemPicker({ items, value, onChange, label = 'Item', showFree = true }) {
  const selected = items.find((i) => i.id === value) || null;
  return (
    <Autocomplete
      size="small" options={items} value={selected} onChange={(_, v) => onChange(v?.id || '')}
      getOptionLabel={(o) => `${o.name} · ${o.sku}`} isOptionEqualToValue={(a, b) => a.id === b.id}
      renderOption={(props, o) => (
        <li {...props} key={o.id}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} noWrap>{o.name}</Typography>
            <Typography variant="caption" color="text.secondary">{o.sku} · {o.categoryLabel}{showFree ? ` · ${qty(o.free, o.unit)} free` : ''}</Typography>
          </Box>
        </li>
      )}
      renderInput={(p) => <TextField {...p} label={label} />}
      sx={{ flex: 2, minWidth: 220 }}
    />
  );
}

function Lines({ items, lines, setLines, withCost = false }) {
  const set = (i, patch) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  return (
    <Stack spacing={1.25}>
      {lines.map((l, i) => {
        const item = items.find((x) => x.id === l.itemId);
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <ItemPicker items={items} value={l.itemId} onChange={(id) => set(i, { itemId: id, ...(withCost && !l.unitCost ? { unitCost: items.find((x) => x.id === id)?.averageCost || '' } : {}) })} />
            <TextField size="small" type="number" label={`Quantity${item?.unit ? ` (${item.unit})` : ''}`} value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} sx={{ width: 140 }} inputProps={{ min: 0, step: 'any' }} />
            {withCost && <TextField size="small" type="number" label="Unit cost" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value })} sx={{ width: 140 }} inputProps={{ min: 0, step: 'any' }} />}
            <IconButton aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))} disabled={lines.length === 1}><DeleteIcon fontSize="small" /></IconButton>
          </Stack>
        );
      })}
      <Box><Button size="small" startIcon={<AddIcon />} onClick={() => setLines((ls) => [...ls, { itemId: '', quantity: '', unitCost: '' }])} sx={{ textTransform: 'none' }}>Add a line</Button></Box>
    </Stack>
  );
}

const goodLines = (lines, withCost) => lines.filter((l) => l.itemId && Number(l.quantity) > 0 && (!withCost || (l.unitCost !== '' && Number(l.unitCost) >= 0)));

/** Goods into a store from a supplier: one receipt number for every line. */
export function ReceiveDialog({ warehouses, items, onClose, onDone }) {
  const { toast } = useToast();
  const [v, setV] = useState({ warehouseId: warehouses.find((w) => w.isActive && w.id)?.id || '', supplierName: '', supplierRef: '', currency: 'TZS' });
  const [lines, setLines] = useState([{ itemId: '', quantity: '', unitCost: '' }]);
  const [busy, setBusy] = useState(false);
  const ok = goodLines(lines, true);
  const total = ok.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0);
  const go = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/stores/receipts', { ...v, lines: ok.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity), unitCost: Number(l.unitCost) })) });
      const topped = data.data.requisitionsTopped || [];
      toast.success(`Received as ${data.data.receiptNo}${topped.length ? `; reserved for ${topped.join(', ')}` : ''}`);
      onDone();
    } catch (e) { toast.error(errText(e, 'Could not receive the goods')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="md" icon={ReceiveFormIcon} title={<>Receive goods</>} subtitle="Put delivered goods into a store, at their cost.">
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Stock is added at the cost you enter and re-averaged. Finance then raises the supplier&apos;s bill against this receipt, so the goods are paid for once.
        </Typography>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <StoreSelect warehouses={warehouses} label="Into store" value={v.warehouseId} onChange={(id) => setV({ ...v, warehouseId: id })} />
            <TextField size="small" label="Supplier" required value={v.supplierName} onChange={(e) => setV({ ...v, supplierName: e.target.value })} sx={{ flex: 1.5 }} />
            <TextField size="small" label="Delivery note / invoice no." value={v.supplierRef} onChange={(e) => setV({ ...v, supplierRef: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <Divider />
          <Lines items={items} lines={lines} setLines={setLines} withCost />
          <Typography fontWeight={800} textAlign="right">Total {money(total, v.currency)}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !ok.length || !storeReady(warehouses, v.warehouseId) || !v.supplierName.trim()} onClick={go} sx={btn}>Receive</Button>
      </DialogActions>
    </FormShell>
  );
}

/** Ask Stores for items: for a job card, a truck or a department. */
export function RequisitionDialog({ warehouses, items, jobs = [], vehicles = [], fixedJob = null, initialPurpose = 'JOB', initialLines = null, onClose, onDone }) {
  const { toast } = useToast();
  const people = useApiData('/workshop/technicians');
  const [recipient, setRecipient] = useState(null);
  const [v, setV] = useState({ purpose: initialPurpose, jobId: fixedJob?.id || '', vehicleId: '', department: '', warehouseId: warehouses.find((w) => w.isActive)?.id || '', priority: 'NORMAL', notes: '' });
  const [lines, setLines] = useState(() => (initialLines?.length ? initialLines.map((l) => ({ itemId: l.itemId, quantity: String(l.quantity ?? 1) })) : [{ itemId: '', quantity: '' }]));
  const [busy, setBusy] = useState(false);
  const ok = goodLines(lines, false);
  const ready = ok.length && storeReady(warehouses, v.warehouseId) && (v.purpose !== 'JOB' || v.jobId) && (v.purpose !== 'DEPARTMENT' || v.department.trim()) && (v.purpose !== 'VEHICLE' || v.vehicleId) && (v.purpose !== 'PPE' || recipient);
  const go = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/stores/requisitions', { ...v, recipientEmployeeId: v.purpose === 'PPE' ? recipient?.id : undefined, lines: ok.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity) })) });
      toast.success(`Requisition ${data.data.number} sent for approval`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not raise the requisition')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="md" icon={RequestFormIcon} title={<>{fixedJob ? `Request parts for ${fixedJob.jobNumber}` : 'New requisition'}</>} subtitle="Ask the store for items for a job card, a truck, a department or PPE.">
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          A manager approves it; Stores reserves what it has and issues it. Anything the store is short of is reserved when stock arrives.
        </Typography>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          {!fixedJob && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField select size="small" label="For" value={v.purpose} onChange={(e) => setV({ ...v, purpose: e.target.value })} sx={{ flex: 1 }}>
                {Object.entries(PURPOSE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
              {v.purpose === 'JOB' && (
                <Autocomplete size="small" options={jobs} value={jobs.find((j) => j.id === v.jobId) || null} onChange={(_, j) => setV({ ...v, jobId: j?.id || '' })}
                  getOptionLabel={(j) => `${j.jobNumber} · ${j.vehicle?.registrationNumber || j.registrationNumber || ''}`.trim()} isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(p) => <TextField {...p} label="Job card" />} sx={{ flex: 2 }}
                />
              )}
              {v.purpose === 'VEHICLE' && (
                <Autocomplete size="small" options={vehicles} value={vehicles.find((x) => x.id === v.vehicleId) || null} onChange={(_, x) => setV({ ...v, vehicleId: x?.id || '' })}
                  getOptionLabel={(x) => [x.registrationNumber, x.make, x.model].filter(Boolean).join(' · ')} isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(p) => <TextField {...p} label="Truck" />} sx={{ flex: 2 }}
                />
              )}
              {v.purpose === 'PPE' && (
                <Autocomplete size="small" options={people.data || []} value={recipient} onChange={(_, x) => setRecipient(x)} loading={people.loading}
                  getOptionLabel={(x) => x.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(p) => <TextField {...p} label="Who receives it" helperText="Issuing records it in the SHEQ PPE register" />} sx={{ flex: 2 }}
                />
              )}
              {v.purpose === 'DEPARTMENT' && <TextField size="small" label="Department" placeholder="e.g. SHEQ, Operations" value={v.department} onChange={(e) => setV({ ...v, department: e.target.value })} sx={{ flex: 2 }} />}
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <StoreSelect warehouses={warehouses} label="From store" value={v.warehouseId} onChange={(id) => setV({ ...v, warehouseId: id })} />
            <TextField select size="small" label="Priority" value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value })} sx={{ flex: 1 }}>
              <MenuItem value="NORMAL">Normal</MenuItem><MenuItem value="URGENT">Urgent</MenuItem>
            </TextField>
          </Stack>
          <Divider />
          <Lines items={items} lines={lines} setLines={setLines} />
          <TextField size="small" label="Notes" multiline minRows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !ready} onClick={go} sx={btn}>Send for approval</Button>
      </DialogActions>
    </FormShell>
  );
}

/** Move stock between two stores. */
export function TransferDialog({ warehouses, items, onClose, onDone }) {
  const { toast } = useToast();
  const active = warehouses.filter((w) => w.isActive);
  const [v, setV] = useState({ fromWarehouseId: active[0]?.id || '', toWarehouseId: active[1]?.id || '', reason: '' });
  const [lines, setLines] = useState([{ itemId: '', quantity: '' }]);
  const [busy, setBusy] = useState(false);
  const ok = goodLines(lines, false);
  const go = async () => {
    setBusy(true);
    try { await api.post('/stores/transfers', { ...v, lines: ok.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity) })) }); toast.success('Stock moved'); onDone(); } catch (e) { toast.error(errText(e, 'Could not move the stock')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="md" icon={TransferFormIcon} title={<>Move stock between stores</>} subtitle="Move items from one store to another, at their average cost.">
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select size="small" label="From" value={v.fromWarehouseId} onChange={(e) => setV({ ...v, fromWarehouseId: e.target.value })} sx={{ flex: 1 }}>{active.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}</TextField>
            <TextField select size="small" label="To" value={v.toWarehouseId} onChange={(e) => setV({ ...v, toWarehouseId: e.target.value })} sx={{ flex: 1 }}>{active.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}</TextField>
          </Stack>
          <Lines items={items} lines={lines} setLines={setLines} />
          <TextField size="small" label="Reason" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !ok.length || !v.fromWarehouseId || !v.toWarehouseId || v.fromWarehouseId === v.toWarehouseId} onClick={go} sx={btn}>Move</Button>
      </DialogActions>
    </FormShell>
  );
}

/** Correct a store's quantity of one item, with the reason (posted to stock adjustments). */
export function AdjustDialog({ item, warehouses, onClose, onDone }) {
  const { toast } = useToast();
  const held = item.balances || [];
  const [v, setV] = useState({ warehouseId: held[0]?.warehouseId || warehouses.find((w) => w.isActive)?.id || '', newQuantity: '', unitCost: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const bal = held.find((b) => b.warehouseId === v.warehouseId);
  const go = async () => {
    setBusy(true);
    try { await api.post('/stores/adjustments', { ...v, itemId: item.id, newQuantity: Number(v.newQuantity) }); toast.success('Stock corrected'); onDone(); } catch (e) { toast.error(errText(e, 'Could not adjust the stock')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="xs" icon={AdjustFormIcon} title={<>Correct stock · {item.name}</>} subtitle="Set what is really on the shelf; the difference is posted at average cost.">
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <TextField select size="small" label="Store" value={v.warehouseId} onChange={(e) => setV({ ...v, warehouseId: e.target.value })}>
            {warehouses.filter((w) => w.isActive).map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
          </TextField>
          <Typography variant="body2" color="text.secondary">Held now: {qty(bal?.quantity ?? (held.length ? 0 : item.onHand), item.unit)}{Number(bal?.reserved) ? ` (${qty(bal.reserved)} reserved)` : ''}</Typography>
          <TextField size="small" type="number" label="Correct quantity" value={v.newQuantity} onChange={(e) => setV({ ...v, newQuantity: e.target.value })} inputProps={{ min: 0, step: 'any' }} />
          {!Number(bal?.quantity) && <TextField size="small" type="number" label="Unit cost (store holds none)" value={v.unitCost} onChange={(e) => setV({ ...v, unitCost: e.target.value })} />}
          <TextField size="small" label="Reason" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} helperText="Shown in the audit trail and the books" />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || v.newQuantity === '' || v.reason.trim().length < 3} onClick={go} sx={btn}>Save</Button>
      </DialogActions>
    </FormShell>
  );
}

/** One requisition: its lines, what is reserved, short and issued, and what can be done next. */
export function RequisitionDrawer({ requisition: r, can, userId, onClose, onChanged, onBuyShortage = null }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState('');
  const [reject, setReject] = useState(null);
  const [issueQty, setIssueQty] = useState({});
  const [ret, setRet] = useState(null);
  const open = ['APPROVED', 'PARTIALLY_ISSUED'].includes(r.status);
  const run = async (key, fn, done) => {
    setBusy(key);
    try {
      const res = await fn();
      toast.success(key === 'approve' && res?.data?.data?.status === 'SUBMITTED' ? 'Approval recorded. The next reviewer was notified.' : done);
      onChanged(res?.data?.data);
    } catch (e) { toast.error(errText(e, 'Could not do that')); } finally { setBusy(''); }
  };
  const canIssue = can.operateAll || can.keeperOf?.includes(r.warehouseId);
  const mine = r.requestedById === userId;
  // A PPE requisition may also be approved by the SHEQ Manager.
  can = { ...can, approve: r.purpose === 'PPE' ? (can.approvePpe ?? can.approve) : can.approve };
  const canReview = r.approval ? r.approval.canAct : can.approve && !mine;
  const issueLines = useMemo(() => r.lines.map((l) => ({ lineId: l.id, quantity: Number(issueQty[l.id] ?? l.reserved) })).filter((x) => x.quantity > 0), [r.lines, issueQty]);
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 620 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={850} sx={{ flex: 1 }}>{r.number}</Typography>
        <ReqStatus status={r.status} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {PURPOSE_LABEL[r.purpose]}{r.recipientName ? ` · ${r.recipientName}` : ''}{r.job ? ` ${r.job.jobNumber}` : ''}{r.vehicle ? ` · ${r.vehicle.registrationNumber}` : ''}{r.department ? ` · ${r.department}` : ''} · from {r.warehouse?.name || 'store'}
        {r.priority === 'URGENT' ? ' · URGENT' : ''}
      </Typography>
      <Typography variant="caption" color="text.secondary">Raised by {r.requestedByName || '—'} on {day(r.createdAt)}{r.approvedByName ? ` · approved by ${r.approvedByName}` : ''}</Typography>
      {r.status === 'SUBMITTED' && r.approval?.next && <Alert severity="info" sx={{ mt: 1.5 }}>Level {r.approval.done + 1} of {r.approval.total} · {r.approval.next}</Alert>}
      {r.rejectionReason && <Alert severity="error" sx={{ mt: 1.5 }}>Rejected: {r.rejectionReason}</Alert>}
      {r.notes && <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{r.notes}</Typography>}
      {open && r.shortLines > 0 && <Alert severity="warning" sx={{ mt: 1.5 }}>{r.shortLines} item{r.shortLines === 1 ? ' is' : 's are'} short in the store. They are reserved automatically when stock is received.</Alert>}

      <Stack spacing={1} sx={{ mt: 2 }}>
        {r.lines.map((l) => (
          <Box key={l.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} noWrap>{l.item?.name || 'Item'}</Typography>
                <Typography variant="caption" color="text.secondary">
                  Asked {qty(l.quantity, l.item?.unit)} · issued {qty(l.issuedQty)}{Number(l.returnedQty) ? ` · returned ${qty(l.returnedQty)}` : ''}
                  {open ? ` · reserved ${qty(l.reserved)}${l.short ? ` · short ${qty(l.short)}` : ''}` : ''}
                </Typography>
              </Box>
              {open && canIssue && l.outstanding > 0 && (
                <TextField size="small" type="number" label="Issue" value={issueQty[l.id] ?? l.reserved} onChange={(e) => setIssueQty({ ...issueQty, [l.id]: e.target.value })} sx={{ width: 100 }} inputProps={{ min: 0, step: 'any' }} />
              )}
              {canIssue && l.returnable > 0 && <Button size="small" onClick={() => setRet({ lineId: l.id, max: l.returnable, quantity: '', reason: '' })} sx={{ textTransform: 'none' }}>Return</Button>}
            </Stack>
          </Box>
        ))}
      </Stack>

      <Stack direction="row" spacing={1} sx={{ mt: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        {r.status === 'SUBMITTED' && canReview && <Button variant="contained" disableElevation disabled={!!busy} onClick={() => run('approve', () => api.post(`/stores/requisitions/${r.id}/approve`, {}), 'Approved and reserved')} sx={btn}>Approve</Button>}
        {r.status === 'SUBMITTED' && canReview && <Button color="error" disabled={!!busy} onClick={() => setReject('')} sx={btn}>Reject</Button>}
        {open && canIssue && <Button variant="contained" disableElevation disabled={!!busy || !issueLines.length} onClick={() => run('issue', () => api.post(`/stores/requisitions/${r.id}/issue`, { lines: issueLines }), 'Issued')} sx={btn}>Issue</Button>}
        {open && r.shortLines > 0 && onBuyShortage && <Button variant="outlined" disabled={!!busy} onClick={() => onBuyShortage(r)} sx={btn}>Buy the shortage</Button>}
        {open && canIssue && r.shortLines > 0 && <Button disabled={!!busy} onClick={() => run('reserve', () => api.post(`/stores/requisitions/${r.id}/reserve`, {}), 'Checked the store again')} sx={btn}>Reserve again</Button>}
        {['SUBMITTED', 'APPROVED', 'PARTIALLY_ISSUED'].includes(r.status) && (mine || can.approve) && (
          <Button color="inherit" disabled={!!busy} onClick={() => run('close', () => api.post(`/stores/requisitions/${r.id}/close`, {}), 'Closed')} sx={{ textTransform: 'none' }}>{r.lines.some((l) => Number(l.issuedQty) > 0) ? 'Close (nothing more needed)' : 'Cancel requisition'}</Button>
        )}
        {r.status === 'SUBMITTED' && mine && !r.approval && !can.approve && <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>Waiting for a Workshop or Department Manager to approve.</Typography>}
      </Stack>

      {r.movements?.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography fontWeight={850} sx={{ mb: 1 }}>Stock movements</Typography>
          {r.movements.map((m) => (
            <Typography key={m.id} variant="body2" sx={{ py: 0.4 }}>{day(m.createdAt)} · {KIND_LABEL[m.kind] || m.kind} {qty(Math.abs(Number(m.qty)), m.item?.unit)} {m.item?.name} · {money(Math.abs(Number(m.totalCost)), m.currency)}{m.performedByName ? ` · ${m.performedByName}` : ''}</Typography>
          ))}
        </Box>
      )}

      {reject !== null && (
        <FormShell onClose={() => setReject(null)} maxWidth="xs" icon={RejectFormIcon} title={<>Reject {r.number}</>}>
          <DialogContent><TextField autoFocus fullWidth size="small" label="Reason" value={reject} onChange={(e) => setReject(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setReject(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
            <Button color="error" variant="contained" disableElevation disabled={reject.trim().length < 3 || !!busy} onClick={() => { const reason = reject; setReject(null); run('reject', () => api.post(`/stores/requisitions/${r.id}/reject`, { reason }), 'Rejected'); }} sx={btn}>Reject</Button>
          </DialogActions>
        </FormShell>
      )}
      {ret && (
        <FormShell onClose={() => setRet(null)} maxWidth="xs" icon={ReturnFormIcon} title={<>Return to the store</>}>
          <DialogContent>
            <Stack spacing={1.5} sx={{ pt: 1 }}>
              <TextField size="small" type="number" label={`Quantity (up to ${ret.max})`} value={ret.quantity} onChange={(e) => setRet({ ...ret, quantity: e.target.value })} inputProps={{ min: 0, max: ret.max, step: 'any' }} />
              <TextField size="small" label="Reason" value={ret.reason} onChange={(e) => setRet({ ...ret, reason: e.target.value })} />
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setRet(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
            <Button variant="contained" disableElevation disabled={!(Number(ret.quantity) > 0) || Number(ret.quantity) > ret.max || !!busy} onClick={() => { const body = { lineId: ret.lineId, quantity: Number(ret.quantity), reason: ret.reason || null }; setRet(null); run('return', () => api.post(`/stores/requisitions/${r.id}/return`, body), 'Returned to the store'); }} sx={btn}>Return</Button>
          </DialogActions>
        </FormShell>
      )}
    </PanelShell>
  );
}

/** A stocktake: enter what is on the shelf; posting turns the differences into adjustments. */
export function CountDrawer({ count: c, can, userId, onClose, onChanged }) {
  const { toast } = useToast();
  const [counted, setCounted] = useState(() => Object.fromEntries(c.lines.map((l) => [l.id, l.countedQty ?? ''])));
  const [busy, setBusy] = useState(false);
  const open = c.status === 'OPEN';
  const save = async (post = false) => {
    setBusy(true);
    try {
      let res = await api.patch(`/stores/counts/${c.id}`, { lines: c.lines.map((l) => ({ lineId: l.id, countedQty: counted[l.id] })) });
      if (post) res = await api.post(`/stores/counts/${c.id}/post`);
      toast.success(post ? 'Stocktake posted: differences adjusted' : 'Counts saved');
      onChanged(res.data.data);
    } catch (e) { toast.error(errText(e, 'Could not save the count')); } finally { setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/stores/counts/${c.id}/cancel`); toast.success('Stocktake cancelled'); onChanged(null); } catch (e) { toast.error(errText(e, 'Could not cancel')); } finally { setBusy(false); }
  };
  const diffValue = c.lines.reduce((s, l) => (counted[l.id] === '' ? s : s + (Number(counted[l.id]) - Number(l.systemQty)) * Number(l.unitCost)), 0);
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 640 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={850} sx={{ flex: 1 }}>Stocktake {c.number}</Typography>
        <Chip size="small" label={c.status === 'OPEN' ? 'Counting' : c.status === 'POSTED' ? 'Posted' : 'Cancelled'} color={c.status === 'POSTED' ? 'success' : c.status === 'OPEN' ? 'info' : 'default'} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Typography variant="body2" color="text.secondary">{c.warehouse?.name} · opened {day(c.createdAt)} by {c.createdByName || '—'}{c.postedByName ? ` · posted by ${c.postedByName}` : ''}</Typography>
      <Typography variant="caption" color="text.secondary">Leave a line empty to skip it. Someone other than the person who opened the count posts it.</Typography>
      <Stack spacing={0.75} sx={{ mt: 2 }}>
        {c.lines.map((l) => {
          const v = counted[l.id];
          const diff = v === '' ? null : Number(v) - Number(l.systemQty);
          return (
            <Stack key={l.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700} noWrap>{l.item?.name}</Typography>
                <Typography variant="caption" color="text.secondary">Books {qty(l.systemQty, l.item?.unit)}{diff ? ` · difference ${diff > 0 ? '+' : ''}${qty(diff)}` : ''}</Typography>
              </Box>
              <TextField size="small" type="number" label="Counted" disabled={!open} value={v} onChange={(e) => setCounted({ ...counted, [l.id]: e.target.value })} sx={{ width: 110 }} inputProps={{ min: 0, step: 'any' }} />
            </Stack>
          );
        })}
      </Stack>
      <Typography fontWeight={800} sx={{ mt: 2 }}>Value of differences: {money(diffValue)}</Typography>
      {open && (
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          {(can.operate) && <Button variant="outlined" disabled={busy} onClick={() => save(false)} sx={btn}>Save counts</Button>}
          {can.postCount && c.createdById !== userId && <Button variant="contained" disableElevation disabled={busy} onClick={() => save(true)} sx={btn}>Post stocktake</Button>}
          {can.operate && <Button color="inherit" disabled={busy} onClick={cancel} sx={{ textTransform: 'none' }}>Cancel count</Button>}
        </Stack>
      )}
    </PanelShell>
  );
}
