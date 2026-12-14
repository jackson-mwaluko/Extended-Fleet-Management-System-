/*
 * Workshop → Stores: central stock for spare parts, tyres, lubricants,
 * batteries, PPE, tools and consumables, held in one or more stores at an
 * average cost. Overview (value, low and slow-moving stock, work waiting),
 * stock, requisitions, purchasing (purchase requisitions on the approval
 * chain, purchase orders, goods received), receipts, movements, stocktakes
 * and the stores.
 * Every movement is costed and posted once to the books.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Grid, InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import SwapIcon from '@mui/icons-material/SwapHorizOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import AddIcon from '@mui/icons-material/Add';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { CountPills, KpiCard, ModernTable, Panel, SegmentTabs } from '../finance/modernUi.jsx';
import { SimpleForm } from '../compliance/InsuranceParts.jsx';
import {
  AdjustDialog, CountDrawer, KIND_LABEL, PURPOSE_LABEL, ReceiveDialog, ReqStatus, RequisitionDialog, RequisitionDrawer, TransferDialog, errText, qty,
} from './StoresParts.jsx';
import {
  PO_STATUS, PR_STATUS, PurchaseOrderDialog, PurchaseOrderDrawer, PurchaseRequisitionDialog, PurchaseRequisitionDrawer, StatusChip, UrgencyChip,
} from './ProcurementParts.jsx';

const TABS = [
  ['overview', 'Overview', InsightsIcon],
  ['stock', 'Stock', Inventory2Icon],
  ['requisitions', 'Requisitions', AssignmentIcon],
  ['purchasing', 'Purchasing', CartIcon],
  ['receipts', 'Receipts', ReceiptIcon],
  ['movements', 'Movements', SwapIcon],
  ['counts', 'Stocktakes', FactCheckIcon],
  ['stores', 'Stores', WarehouseIcon],
];
const PR_FILTERS = { OPEN: ['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'], SUBMITTED: ['SUBMITTED', 'RETURNED'], TO_ORDER: ['APPROVED', 'PARTIALLY_ORDERED'], DONE: ['ORDERED', 'REJECTED', 'CANCELLED', 'CLOSED'] };
const PO_FILTERS = { OPEN: ['ISSUED', 'PARTIALLY_RECEIVED'], DONE: ['RECEIVED', 'CANCELLED', 'CLOSED'], ALL: ['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'CLOSED'] };
const REQ_FILTERS = { OPEN: ['SUBMITTED', 'APPROVED', 'PARTIALLY_ISSUED'], SUBMITTED: ['SUBMITTED'], READY: ['APPROVED', 'PARTIALLY_ISSUED'], DONE: ['ISSUED', 'REJECTED', 'CANCELLED'] };

export default function Stores() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');
  const meta = useApiData('/workshop/stores/meta');
  const overview = useApiData('/workshop/stores/overview', { enabled: tab === 'overview' });
  const stock = useApiData('/workshop/stores/stock', { enabled: ['stock', 'overview', 'requisitions', 'purchasing', 'receipts', 'movements', 'counts'].includes(tab) });
  const reqs = useApiData('/workshop/stores/requisitions', { enabled: tab === 'requisitions' || tab === 'overview' });
  const receipts = useApiData('/workshop/stores/receipts', { enabled: tab === 'receipts' });
  const moves = useApiData('/workshop/stores/movements', { enabled: tab === 'movements' });
  const counts = useApiData('/workshop/stores/counts', { enabled: tab === 'counts' });
  const queue = useApiData('/workshop/queue', { enabled: tab === 'requisitions' });
  const vehicles = useApiData('/workshop/vehicles', { enabled: tab === 'requisitions' });
  const proc = useApiData('/workshop/stores/procurement/overview', { enabled: ['overview', 'purchasing', 'requisitions'].includes(tab) });
  const prs = useApiData('/workshop/stores/purchase-requisitions', { enabled: tab === 'purchasing' });
  const pos = useApiData('/workshop/stores/purchase-orders', { enabled: tab === 'purchasing' });

  const m = meta.data || { categories: [], warehouses: [], can: {} };
  const can = m.can || {};
  const items = stock.data || [];
  const warehouses = m.warehouses || [];
  // ?new=ppe (from SHEQ's PPE page) opens a PPE requisition straight away.
  const [dialog, setDialog] = useState(() => (new URLSearchParams(window.location.search).get('new') === 'ppe' ? { type: 'req', purpose: 'PPE' } : null));
  const [openReq, setOpenReq] = useState(null);
  const [openCount, setOpenCount] = useState(null);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [wh, setWh] = useState('');
  const [stockFilter, setStockFilter] = useState('all');
  const [reqFilter, setReqFilter] = useState('OPEN');
  const [buyView, setBuyView] = useState('prs');
  const [prFilter, setPrFilter] = useState('OPEN');
  const [poFilter, setPoFilter] = useState('OPEN');
  const [openPr, setOpenPr] = useState(null);
  const [openPo, setOpenPo] = useState(null);
  const pc = proc.data || { can: {}, serviceAccounts: [], suppliers: [] };

  const refreshAll = () => { meta.refresh(); stock.refresh(); overview.refresh(); reqs.refresh(); receipts.refresh(); moves.refresh(); counts.refresh(); proc.refresh(); prs.refresh(); pos.refresh(); };
  const showPr = async (id) => {
    try { const { data } = await api.get(`/workshop/stores/purchase-requisitions/${id}`); setOpenPr(data.data); } catch (e) { toast.error(errText(e, 'Could not open the purchase requisition')); }
  };
  const showPo = async (id) => {
    try { const { data } = await api.get(`/workshop/stores/purchase-orders/${id}`); setOpenPo(data.data); } catch (e) { toast.error(errText(e, 'Could not open the purchase order')); }
  };
  const buyShortage = async (r) => {
    try { const { data } = await api.get('/workshop/stores/purchase-requisitions/prefill/shortage', { params: { materialRequisitionId: r.id } }); setOpenReq(null); setDialog({ type: 'pr', prefill: data.data }); } catch (e) { toast.error(errText(e, 'Could not work out the shortage')); }
  };
  const buyLow = async () => {
    try {
      const { data } = await api.get('/workshop/stores/purchase-requisitions/prefill/reorder');
      if (!data.data.lines.length) { toast.info?.(data.data.alreadyBuying ? 'Everything low is already on an open purchase requisition' : 'Nothing to reorder'); return; }
      setDialog({ type: 'pr', prefill: data.data });
    } catch (e) { toast.error(errText(e, 'Could not list low stock')); }
  };
  const showReq = async (id) => {
    try { const { data } = await api.get(`/workshop/stores/requisitions/${id}`); setOpenReq(data.data); } catch (e) { toast.error(errText(e, 'Could not open the requisition')); }
  };
  const showCount = async (id) => {
    try { const { data } = await api.get(`/workshop/stores/counts/${id}`); setOpenCount(data.data); } catch (e) { toast.error(errText(e, 'Could not open the stocktake')); }
  };

  const stockRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => (!cat || i.category === cat)
      && (!wh || i.balances.some((b) => b.warehouseId === wh))
      && (!q || `${i.name} ${i.sku}`.toLowerCase().includes(q))
      && (stockFilter === 'all' || (stockFilter === 'low' && i.low) || (stockFilter === 'reserved' && i.reserved > 0) || (stockFilter === 'empty' && i.onHand <= 0)));
  }, [items, search, cat, wh, stockFilter]);
  const reqRows = useMemo(() => (reqs.data || []).filter((r) => REQ_FILTERS[reqFilter].includes(r.status)), [reqs.data, reqFilter]);
  const reqCount = (k) => (reqs.data || []).filter((r) => REQ_FILTERS[k].includes(r.status)).length;
  const jobs = (queue.data?.jobs || []).filter((j) => !['COMPLETED', 'RELEASED'].includes(j.status));
  const o = overview.data;
  const prRows = useMemo(() => (prs.data || []).filter((r) => PR_FILTERS[prFilter].includes(r.status)), [prs.data, prFilter]);
  const prCount = (k) => (prs.data || []).filter((r) => PR_FILTERS[k].includes(r.status)).length;
  const poRows = useMemo(() => (pos.data || []).filter((r) => PO_FILTERS[poFilter].includes(r.status)), [pos.data, poFilter]);
  const poCount = (k) => (pos.data || []).filter((r) => PO_FILTERS[k].includes(r.status)).length;

  return (
    <Box>
      <PageTitle icon={WarehouseIcon} title="Stores" lede="Spare parts, tyres, lubricants, batteries, PPE, tools and consumables: what each store holds, at what cost, and where it went.">
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {can.request && <Button variant="outlined" startIcon={<AssignmentIcon />} onClick={() => setDialog({ type: 'req' })} sx={{ textTransform: 'none', fontWeight: 800 }}>New requisition</Button>}
          {can.request && <Button variant="outlined" startIcon={<CartIcon />} onClick={() => setDialog({ type: 'pr' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Purchase requisition</Button>}
          {can.operate && <Button variant="contained" disableElevation startIcon={<ReceiptIcon />} onClick={() => setDialog({ type: 'receive' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Receive goods</Button>}
        </Stack>
      </PageTitle>
      {meta.error && <Alert severity="error" sx={{ mb: 2 }}>{meta.error}</Alert>}
      <SegmentTabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'overview' && (
        <Stack spacing={2}>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={PaidIcon} color="#4f46e5" label="Stock value" value={money(o?.totalValue)} loading={overview.loading} foot={<Typography variant="caption" color="text.secondary">At average cost, all stores</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={WarningIcon} color="#dc2626" label="To reorder" value={o?.lowCount ?? 0} loading={overview.loading} onClick={() => { setTab('stock'); setStockFilter('low'); }} foot={<Typography variant="caption" color="text.secondary">At or below the reorder level</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={AssignmentIcon} color="#d97706" label="Requisitions to approve" value={o?.pendingApproval ?? 0} loading={overview.loading} onClick={() => { setTab('requisitions'); setReqFilter('SUBMITTED'); }} foot={<Typography variant="caption" color="text.secondary">{o?.toIssue ?? 0} ready to issue · {o?.waitingStock ?? 0} waiting for stock</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={ReceiptIcon} color="#0891b2" label="Receipts not yet billed" value={o?.unbilledReceipts ?? 0} loading={overview.loading} onClick={() => setTab('receipts')} foot={<Typography variant="caption" color="text.secondary">{money(o?.unbilledValue)} owed to suppliers</Typography>} /></Grid>
          </Grid>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={CartIcon} color="#d97706" label="Purchases to approve" value={pc.awaitingApproval ?? 0} loading={proc.loading} onClick={() => { setTab('purchasing'); setBuyView('prs'); setPrFilter('SUBMITTED'); }} foot={<Typography variant="caption" color="text.secondary">{pc.emergencies ? `${pc.emergencies} emergency · ` : ''}{pc.returned ?? 0} returned</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={AssignmentIcon} color="#4f46e5" label="Approved, to order" value={pc.toOrder ?? 0} loading={proc.loading} onClick={() => { setTab('purchasing'); setBuyView('prs'); setPrFilter('TO_ORDER'); }} foot={<Typography variant="caption" color="text.secondary">Purchase requisitions without a full order</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={PaidIcon} color="#0891b2" label="On order" value={money(pc.committedValue)} loading={proc.loading} onClick={() => { setTab('purchasing'); setBuyView('pos'); setPoFilter('OPEN'); }} foot={<Typography variant="caption" color="text.secondary">{pc.openOrders ?? 0} open purchase orders, not yet received</Typography>} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><KpiCard icon={ReceiptIcon} color="#16a34a" label="Received, not billed" value={money(pc.receivedNotBilledValue)} loading={proc.loading} foot={<Typography variant="caption" color="text.secondary">{pc.receivedNotBilled ?? 0} goods received notes waiting for Finance</Typography>} /></Grid>
          </Grid>
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Panel icon={WarehouseIcon} title="Value by store" loading={overview.loading}>
                {(o?.byWarehouse || []).length ? o.byWarehouse.map((w) => <Row key={w.warehouseId} left={w.name} right={money(w.value)} />) : <Empty text="No stock held yet." />}
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel icon={Inventory2Icon} title="Value by category" loading={overview.loading}>
                {(o?.byCategory || []).length ? o.byCategory.map((c) => <Row key={c.category} left={c.label} right={money(c.value)} />) : <Empty text="No stock held yet." />}
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel icon={WarningIcon} title="To reorder" hint="Free stock at or below the reorder level" loading={overview.loading} action={can.request && (o?.low || []).length > 0 && <Button size="small" startIcon={<CartIcon />} onClick={buyLow} sx={{ textTransform: 'none', fontWeight: 800 }}>Buy these</Button>}>
                {(o?.low || []).length ? o.low.map((r) => <Row key={r.itemId} left={r.name} right={`${qty(r.free, r.unit)} free · reorder at ${qty(r.reorderLevel)}`} tone="error.main" />) : <Empty text="Nothing to reorder." />}
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel icon={HourglassIcon} title="Slow-moving" hint="In stock, not issued for 90 days" loading={overview.loading}>
                {(o?.slowMoving || []).length ? o.slowMoving.map((r) => <Row key={r.itemId} left={r.name} right={`${qty(r.quantity, r.unit)} · ${money(r.value)} · ${r.idleDays == null ? 'never issued' : `${r.idleDays} days idle`}`} />) : <Empty text="Nothing slow-moving." />}
              </Panel>
            </Grid>
          </Grid>
        </Stack>
      )}

      {tab === 'stock' && (
        <Panel icon={Inventory2Icon} title="Stock" hint={`${stockRows.length} items`} action={can.manage && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog({ type: 'item' })} sx={{ textTransform: 'none', fontWeight: 800 }}>New item</Button>}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
            <CountPills value={stockFilter} onChange={setStockFilter} items={[
              ['all', 'All', 'primary', items.length], ['low', 'To reorder', 'error', items.filter((i) => i.low).length],
              ['reserved', 'Reserved', 'info', items.filter((i) => i.reserved > 0).length], ['empty', 'Out of stock', 'warning', items.filter((i) => i.onHand <= 0).length],
            ]} />
            <Box sx={{ flex: 1 }} />
            <TextField select size="small" label="Category" value={cat} onChange={(e) => setCat(e.target.value)} sx={{ minWidth: 170 }}>
              <MenuItem value="">All categories</MenuItem>{m.categories.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Store" value={wh} onChange={(e) => setWh(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">All stores</MenuItem>{warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
            </TextField>
            <TextField size="small" placeholder="Search name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          </Stack>
          <ModernTable loading={stock.loading} rows={stockRows} noun="items" empty="No stock items yet." columns={[
            { key: 'name', label: 'Item', render: (i) => <Box><Typography variant="body2" fontWeight={800}>{i.name}</Typography><Typography variant="caption" color="text.secondary">{i.sku} · {i.categoryLabel}</Typography></Box> },
            { key: 'onHand', label: 'On hand', align: 'right', render: (i) => qty(i.onHand, i.unit) },
            { key: 'reserved', label: 'Reserved', align: 'right', render: (i) => (i.reserved ? qty(i.reserved) : '—') },
            { key: 'free', label: 'Free', align: 'right', render: (i) => <Typography variant="body2" fontWeight={800} color={i.low ? 'error.main' : 'inherit'}>{qty(i.free)}</Typography> },
            { key: 'reorderLevel', label: 'Reorder at', align: 'right', render: (i) => qty(i.reorderLevel) },
            { key: 'averageCost', label: 'Avg cost', align: 'right', render: (i) => money(i.averageCost) },
            { key: 'value', label: 'Value', align: 'right', render: (i) => money(i.value) },
            { key: 'where', label: 'Where', render: (i) => (i.balances.length ? i.balances.filter((b) => Number(b.quantity) > 0 || b.bin).map((b) => `${b.warehouse?.code || ''}${b.bin ? `/${b.bin}` : ''}: ${qty(b.quantity)}`).join(' · ') || '—' : 'Not yet in Stores') },
            { key: 'act', label: '', align: 'right', render: (i) => (can.manage ? <Button size="small" onClick={() => setDialog({ type: 'adjust', item: i })} sx={{ textTransform: 'none' }}>Correct</Button> : null) },
          ]} />
          {can.operate && warehouses.filter((w) => w.isActive).length > 1 && <Button size="small" startIcon={<SwapIcon />} onClick={() => setDialog({ type: 'transfer' })} sx={{ mt: 1, textTransform: 'none' }}>Move stock between stores</Button>}
        </Panel>
      )}

      {tab === 'requisitions' && (
        <Panel icon={AssignmentIcon} title="Requisitions" hint="Job cards, trucks and departments asking Stores for items">
          <Box sx={{ mb: 2 }}>
            <CountPills value={reqFilter} onChange={setReqFilter} items={[
              ['OPEN', 'Open', 'primary', reqCount('OPEN')], ['SUBMITTED', 'To approve', 'warning', reqCount('SUBMITTED')],
              ['READY', 'Approved', 'info', reqCount('READY')], ['DONE', 'Closed', 'success', reqCount('DONE')],
            ]} />
          </Box>
          <ModernTable loading={reqs.loading} rows={reqRows} noun="requisitions" empty="No requisitions here." onRowClick={(r) => showReq(r.id)} columns={[
            { key: 'number', label: 'Number', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
            { key: 'for', label: 'For', render: (r) => `${PURPOSE_LABEL[r.purpose]}${r.recipientName ? ` · ${r.recipientName}` : ''}${r.job ? ` ${r.job.jobNumber}` : ''}${r.vehicle ? ` · ${r.vehicle.registrationNumber}` : ''}${r.department ? ` · ${r.department}` : ''}` },
            { key: 'lines', label: 'Items', render: (r) => r.lines.map((l) => `${qty(l.quantity)} × ${l.item?.name || 'item'}`).join(', ') },
            { key: 'status', label: 'Status', render: (r) => <Stack direction="row" spacing={0.5} alignItems="center"><ReqStatus status={r.status} />{r.shortLines > 0 && <Chip size="small" color="warning" variant="outlined" label={`${r.shortLines} short`} />}{r.priority === 'URGENT' && <Chip size="small" color="error" label="Urgent" />}</Stack> },
            { key: 'by', label: 'Raised by', render: (r) => `${r.requestedByName || '—'} · ${day(r.createdAt)}` },
          ]} />
        </Panel>
      )}

      {tab === 'purchasing' && (
        <Panel icon={CartIcon} title="Purchasing" hint={`Purchase requisition → approval → purchase order → goods received → Finance bills it. Orders may exceed the approved amount by up to ${pc.priceTolerancePct ?? 10}%.`}
          action={can.request && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog({ type: 'pr' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Purchase requisition</Button>}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
            <CountPills value={buyView} onChange={setBuyView} items={[['prs', 'Purchase requisitions', 'primary', (prs.data || []).length], ['pos', 'Purchase orders', 'info', (pos.data || []).length]]} />
            <Box sx={{ flex: 1 }} />
            {buyView === 'prs'
              ? <CountPills value={prFilter} onChange={setPrFilter} items={[['OPEN', 'Open', 'primary', prCount('OPEN')], ['SUBMITTED', 'In approval', 'warning', prCount('SUBMITTED')], ['TO_ORDER', 'To order', 'info', prCount('TO_ORDER')], ['DONE', 'Closed', 'success', prCount('DONE')]]} />
              : <CountPills value={poFilter} onChange={setPoFilter} items={[['OPEN', 'Open', 'primary', poCount('OPEN')], ['DONE', 'Closed', 'success', poCount('DONE')], ['ALL', 'All', 'info', poCount('ALL')]]} />}
          </Stack>
          {buyView === 'prs' ? (
            <ModernTable loading={prs.loading} rows={prRows} noun="purchase requisitions" empty="No purchase requisitions here." onRowClick={(r) => showPr(r.id)} columns={[
              { key: 'number', label: 'Number', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
              { key: 'what', label: 'What', render: (r) => <Box><Typography variant="body2">{r.lines.map((l) => `${qty(l.quantity)} × ${l.description}`).join(', ')}</Typography><Typography variant="caption" color="text.secondary">{r.categoryLabel}{r.materialRequisition ? ` · for ${r.materialRequisition.number}` : ''}</Typography></Box> },
              { key: 'estimatedTotal', label: 'Estimated', align: 'right', render: (r) => money(r.estimatedTotal, r.currency) },
              { key: 'status', label: 'Status', render: (r) => <Stack direction="row" spacing={0.5} alignItems="center"><StatusChip map={PR_STATUS} status={r.status} /><UrgencyChip urgency={r.urgency} /></Stack> },
              { key: 'waiting', label: 'Waiting for', render: (r) => (r.status === 'SUBMITTED' && r.approval?.waitingFor ? <Typography variant="body2" color={r.approval.yourTurn ? 'warning.dark' : 'text.secondary'} fontWeight={r.approval.yourTurn ? 800 : 400}>{r.approval.yourTurn ? 'You' : r.approval.waitingFor.label} · step {r.approval.waitingFor.step} of {r.approval.total}</Typography> : '—') },
              { key: 'by', label: 'Raised by', render: (r) => `${r.requestedByName || '—'} · ${day(r.createdAt)}` },
            ]} />
          ) : (
            <ModernTable loading={pos.loading} rows={poRows} noun="purchase orders" empty="No purchase orders here." onRowClick={(r) => showPo(r.id)} columns={[
              { key: 'number', label: 'Number', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
              { key: 'supplierName', label: 'Supplier' },
              { key: 'for', label: 'For', render: (r) => r.requisition?.number || '—' },
              { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total, r.currency) },
              { key: 'outstandingValue', label: 'Still due', align: 'right', render: (r) => (r.outstandingValue ? money(r.outstandingValue, r.currency) : '—') },
              { key: 'status', label: 'Status', render: (r) => <StatusChip map={PO_STATUS} status={r.status} /> },
              { key: 'expectedAt', label: 'Expected', render: (r) => (r.expectedAt ? day(r.expectedAt) : '—') },
            ]} />
          )}
        </Panel>
      )}

      {tab === 'receipts' && (
        <Panel icon={ReceiptIcon} title="Receipts" hint="Goods received; Finance raises each supplier's bill against its receipt">
          <ModernTable loading={receipts.loading} rows={receipts.data || []} rowKey="receiptNo" noun="receipts" empty="No goods received yet." columns={[
            { key: 'receiptNo', label: 'Receipt', render: (r) => <Typography variant="body2" fontWeight={800}>{r.receiptNo}</Typography> },
            { key: 'receivedAt', label: 'Date', render: (r) => day(r.receivedAt) },
            { key: 'supplierName', label: 'Supplier', render: (r) => `${r.supplierName || '—'}${r.supplierRef ? ` · ${r.supplierRef}` : ''}` },
            { key: 'warehouse', label: 'Store', render: (r) => r.warehouse?.name || '—' },
            { key: 'lines', label: 'Lines', align: 'right' },
            { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value, r.currency) },
            { key: 'bill', label: 'Supplier bill', render: (r) => (r.bill ? <Chip size="small" color="success" variant="outlined" label={`${r.bill.number} · ${r.bill.status.toLowerCase().replace(/_/g, ' ')}`} /> : <Chip size="small" color="warning" variant="outlined" label="Not billed yet" />) },
          ]} />
        </Panel>
      )}

      {tab === 'movements' && (
        <Panel icon={SwapIcon} title="Stock movements" hint="Latest 500: every change, with its cost and what it was for">
          <ModernTable loading={moves.loading} rows={moves.data || []} noun="movements" dense columns={[
            { key: 'createdAt', label: 'When', render: (mv) => day(mv.createdAt) },
            { key: 'kind', label: 'What', render: (mv) => KIND_LABEL[mv.kind] || mv.kind },
            { key: 'item', label: 'Item', render: (mv) => mv.item?.name || '—' },
            { key: 'qty', label: 'Qty', align: 'right', render: (mv) => <Typography variant="body2" fontWeight={700} color={Number(mv.qty) < 0 ? 'error.main' : 'success.main'}>{Number(mv.qty) > 0 ? '+' : ''}{qty(mv.qty, mv.item?.unit)}</Typography> },
            { key: 'value', label: 'Value', align: 'right', render: (mv) => money(Math.abs(Number(mv.totalCost || 0)), mv.currency) },
            { key: 'store', label: 'Store', render: (mv) => `${mv.warehouse?.code || '—'}${mv.toWarehouse ? ` → ${mv.toWarehouse.code}` : ''}` },
            { key: 'for', label: 'For', render: (mv) => [mv.job?.jobNumber, mv.vehicle?.registrationNumber, mv.receiptNo || mv.reference].filter(Boolean).join(' · ') || mv.reason || '—' },
            { key: 'by', label: 'By', render: (mv) => mv.performedByName || '—' },
          ]} />
        </Panel>
      )}

      {tab === 'counts' && (
        <Panel icon={FactCheckIcon} title="Stocktakes" action={can.operate && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog({ type: 'count' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Start a count</Button>}>
          <ModernTable loading={counts.loading} rows={counts.data || []} noun="stocktakes" empty="No stocktakes yet." onRowClick={(c) => showCount(c.id)} columns={[
            { key: 'number', label: 'Number', render: (c) => <Typography variant="body2" fontWeight={800}>{c.number}</Typography> },
            { key: 'warehouse', label: 'Store', render: (c) => c.warehouse?.name || '—' },
            { key: 'status', label: 'Status', render: (c) => <Chip size="small" label={c.status === 'OPEN' ? 'Counting' : c.status === 'POSTED' ? 'Posted' : 'Cancelled'} color={c.status === 'POSTED' ? 'success' : c.status === 'OPEN' ? 'info' : 'default'} /> },
            { key: 'counted', label: 'Counted', render: (c) => `${c.counted} of ${c.lines.length}` },
            { key: 'varianceValue', label: 'Differences', align: 'right', render: (c) => money(c.varianceValue) },
            { key: 'createdAt', label: 'Opened', render: (c) => `${day(c.createdAt)} · ${c.createdByName || '—'}` },
          ]} />
        </Panel>
      )}

      {tab === 'stores' && (
        <Panel icon={WarehouseIcon} title="Stores" action={can.manage && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog({ type: 'warehouse' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Add a store</Button>}>
          {!warehouses.length && <Alert severity="info" sx={{ mb: 2 }}>The main store is created the first time stock is received or issued. Add more stores for a site, a yard or a service van.</Alert>}
          <ModernTable rows={warehouses} noun="stores" empty="No stores yet." columns={[
            { key: 'code', label: 'Code', render: (w) => <Typography variant="body2" fontWeight={800}>{w.code}</Typography> },
            { key: 'name', label: 'Name' },
            { key: 'kind', label: 'Type', render: (w) => ({ MAIN: 'Main store', WORKSHOP: 'Workshop store', SITE: 'Site store', MOBILE: 'Service van' }[w.kind] || w.kind) },
            { key: 'location', label: 'Location', render: (w) => w.location || '—' },
            { key: 'keeper', label: 'Store keeper', render: (w) => w.keeperName || '—' },
            { key: 'isActive', label: 'Status', render: (w) => <Chip size="small" label={w.isActive ? 'Open' : 'Closed'} color={w.isActive ? 'success' : 'default'} variant="outlined" /> },
            { key: 'act', label: '', align: 'right', render: (w) => (can.manage ? <Button size="small" onClick={() => setDialog({ type: 'warehouse', w })} sx={{ textTransform: 'none' }}>Edit</Button> : null) },
          ]} />
        </Panel>
      )}

      {dialog?.type === 'receive' && <ReceiveDialog warehouses={warehouses} items={items} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }} />}
      {dialog?.type === 'req' && warehouses.length > 0 && <RequisitionDialog initialPurpose={dialog.purpose || 'JOB'} warehouses={warehouses} items={items} jobs={jobs} vehicles={vehicles.data || []} onClose={() => setDialog(null)} onDone={(r) => { setDialog(null); refreshAll(); setTab('requisitions'); showReq(r.id); }} />}
      {dialog?.type === 'transfer' && <TransferDialog warehouses={warehouses} items={items} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }} />}
      {dialog?.type === 'adjust' && <AdjustDialog item={dialog.item} warehouses={warehouses} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }} />}
      {dialog?.type === 'item' && (
        <SimpleForm title="New stock item" submitLabel="Add item" onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }}
          intro="Opening stock is recorded as an opening balance in the chosen store, at the unit cost."
          fields={[
            { name: 'name', label: 'Name', required: true },
            { name: 'sku', label: 'SKU / part number', required: true },
            { name: 'category', label: 'Category', required: true, initial: 'SPARE_PART', options: m.categories.map((c) => ({ value: c.value, label: c.label })) },
            { name: 'unit', label: 'Unit', initial: 'pcs', help: 'pcs, L, set, pair, kg…' },
            { name: 'reorderLevel', label: 'Reorder level', type: 'number', initial: '5' },
            ...(warehouses.length ? [{ name: 'warehouseId', label: 'Store', initial: warehouses.find((w) => w.isActive)?.id || '', options: warehouses.filter((w) => w.isActive).map((w) => ({ value: w.id, label: w.name })) }] : []),
            { name: 'bin', label: 'Bin / shelf' },
            { name: 'openingQuantity', label: 'Opening quantity', type: 'number', initial: '0' },
            { name: 'unitCost', label: 'Unit cost', type: 'number' },
          ]}
          submit={(v) => api.post('/workshop/stores/items', v)}
        />
      )}
      {dialog?.type === 'warehouse' && (
        <SimpleForm title={dialog.w ? `Edit ${dialog.w.name}` : 'Add a store'} submitLabel="Save" onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }}
          fields={[
            ...(dialog.w ? [] : [{ name: 'code', label: 'Code', required: true, help: 'Short, e.g. MAIN, YARD, VAN1' }]),
            { name: 'name', label: 'Name', required: true, initial: dialog.w?.name || '' },
            { name: 'kind', label: 'Type', initial: dialog.w?.kind || 'MAIN', options: [{ value: 'MAIN', label: 'Main store' }, { value: 'WORKSHOP', label: 'Workshop store' }, { value: 'SITE', label: 'Site store' }, { value: 'MOBILE', label: 'Service van' }] },
            { name: 'location', label: 'Location', initial: dialog.w?.location || '' },
            ...(dialog.w ? [{ name: 'isActive', label: 'Open', type: 'check', initial: dialog.w.isActive }] : []),
          ]}
          submit={(v) => (dialog.w ? api.patch(`/workshop/stores/warehouses/${dialog.w.id}`, v) : api.post('/workshop/stores/warehouses', v))}
        />
      )}
      {dialog?.type === 'count' && (
        <SimpleForm title="Start a stocktake" submitLabel="Start" onClose={() => setDialog(null)} onDone={() => { setDialog(null); counts.refresh(); }}
          intro="Lists every item the store holds with its quantity now. Enter what is on the shelf; posting adjusts the differences."
          fields={[
            { name: 'warehouseId', label: 'Store', required: true, initial: warehouses.find((w) => w.isActive)?.id || '', options: warehouses.filter((w) => w.isActive).map((w) => ({ value: w.id, label: w.name })) },
            { name: 'category', label: 'Only one category (optional)', options: [{ value: '', label: 'All categories' }, ...m.categories.map((c) => ({ value: c.value, label: c.label }))] },
            { name: 'notes', label: 'Notes', multiline: true },
          ]}
          submit={async (v) => { const { data } = await api.post('/workshop/stores/counts', v); setOpenCount(data.data); }}
        />
      )}
      {openReq && <RequisitionDrawer requisition={openReq} can={can} userId={user?.id} onBuyShortage={can.request ? buyShortage : null} onClose={() => setOpenReq(null)} onChanged={(r) => { refreshAll(); if (r) showReq(r.id); }} />}
      {dialog?.type === 'pr' && <PurchaseRequisitionDialog items={items} warehouses={warehouses} prefill={dialog.prefill || null} onClose={() => setDialog(null)} onDone={(r) => { setDialog(null); refreshAll(); setTab('purchasing'); setBuyView('prs'); setOpenPr(r); }} />}
      {dialog?.type === 'po' && <PurchaseOrderDialog pr={dialog.pr} suppliers={pc.suppliers || []} serviceAccounts={pc.serviceAccounts || []} tolerancePct={pc.priceTolerancePct ?? 10} onClose={() => setDialog(null)} onDone={(po) => { setDialog(null); setOpenPr(null); refreshAll(); setTab('purchasing'); setBuyView('pos'); showPo(po.id); }} />}
      {openPr && <PurchaseRequisitionDrawer pr={openPr} can={pc.can || {}} userId={user?.id} onClose={() => setOpenPr(null)} onChanged={(id) => { refreshAll(); showPr(id); }} onOrder={(p) => setDialog({ type: 'po', pr: p })} />}
      {openPo && <PurchaseOrderDrawer po={openPo} can={pc.can || {}} onClose={() => setOpenPo(null)} onChanged={(id) => { refreshAll(); showPo(id); }} />}
      {openCount && <CountDrawer count={openCount} can={can} userId={user?.id} onClose={() => setOpenCount(null)} onChanged={(c) => { counts.refresh(); stock.refresh(); setOpenCount(c); }} />}
    </Box>
  );
}

function Row({ left, right, tone }) {
  return (
    <Stack direction="row" spacing={1} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" fontWeight={700} sx={{ flex: 1, minWidth: 0 }} noWrap>{left}</Typography>
      <Typography variant="body2" color={tone || 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>{right}</Typography>
    </Stack>
  );
}
function Empty({ text }) {
  return <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{text}</Typography>;
}
