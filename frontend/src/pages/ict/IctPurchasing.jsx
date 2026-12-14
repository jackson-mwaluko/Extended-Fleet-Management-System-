/*
 * ICT → Purchasing: buying laptops, network kit, licences and ICT services through the
 * shared purchase flow (requisition → ICT purchase approval chain → purchase order →
 * goods received → Finance bills it). Equipment received is added to the asset register
 * and capitalised as IT equipment; software and services are expensed.
 * API: /api/ict/purchasing (ICT purchases only).
 */
import { useMemo, useState } from 'react';
import { Box, Chip, Grid, Stack, Typography, Button } from '@mui/material';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { CountPills, KpiCard, ModernTable, Panel } from '../finance/modernUi.jsx';
import {
  PO_STATUS, PR_STATUS, PurchaseOrderDialog, PurchaseOrderDrawer, PurchaseRequisitionDialog, PurchaseRequisitionDrawer, StatusChip, UrgencyChip,
} from '../workshop/ProcurementParts.jsx';

const BASE = '/ict/purchasing';
const PR_FILTERS = { OPEN: ['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'], SUBMITTED: ['SUBMITTED', 'RETURNED'], TO_ORDER: ['APPROVED', 'PARTIALLY_ORDERED'], DONE: ['ORDERED', 'REJECTED', 'CANCELLED', 'CLOSED'] };
const PO_FILTERS = { OPEN: ['ISSUED', 'PARTIALLY_RECEIVED'], DONE: ['RECEIVED', 'CANCELLED', 'CLOSED'], ALL: ['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED', 'CLOSED'] };
const errText = (e, fallback) => e?.response?.data?.message || fallback;
const qty = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

export default function IctPurchasing() {
  const { user } = useAuth();
  const { toast } = useToast();
  const meta = useApiData(`${BASE}/meta`);
  const prs = useApiData(`${BASE}/purchase-requisitions`);
  const pos = useApiData(`${BASE}/purchase-orders`);
  const grns = useApiData(`${BASE}/goods-receipts`);
  const [view, setView] = useState('prs');
  const [prFilter, setPrFilter] = useState('OPEN');
  const [poFilter, setPoFilter] = useState('OPEN');
  const [dialog, setDialog] = useState(null);
  const [openPr, setOpenPr] = useState(null);
  const [openPo, setOpenPo] = useState(null);
  const m = meta.data || { can: {}, suppliers: [], accounts: [], assetCategories: [] };
  const can = { request: !!m.can.request, buy: !!m.can.buy, receive: !!m.can.buy };
  const accounts = (m.accounts || []).map((a) => ({ value: a.key, label: a.label }));

  const refreshAll = () => { prs.refresh?.(); pos.refresh?.(); grns.refresh?.(); };
  const showPr = async (id) => {
    try { const { data } = await api.get(`${BASE}/purchase-requisitions/${id}`); setOpenPr(data.data); } catch (e) { toast.error(errText(e, 'Could not open the purchase request')); }
  };
  const showPo = async (id) => {
    try { const { data } = await api.get(`${BASE}/purchase-orders/${id}`); setOpenPo(data.data); } catch (e) { toast.error(errText(e, 'Could not open the purchase order')); }
  };

  const prRows = useMemo(() => (prs.data || []).filter((r) => PR_FILTERS[prFilter].includes(r.status)), [prs.data, prFilter]);
  const poRows = useMemo(() => (pos.data || []).filter((r) => PO_FILTERS[poFilter].includes(r.status)), [pos.data, poFilter]);
  const prCount = (k) => (prs.data || []).filter((r) => PR_FILTERS[k].includes(r.status)).length;
  const poCount = (k) => (pos.data || []).filter((r) => PO_FILTERS[k].includes(r.status)).length;
  const onOrder = (pos.data || []).filter((o) => PO_FILTERS.OPEN.includes(o.status)).reduce((s, o) => s + Number(o.outstandingValue || 0), 0);

  return (
    <Box>
      <PageTitle icon={CartIcon} title="ICT Purchasing" lede="Laptops, network equipment, licences and ICT services: requested, approved by ICT and Finance, ordered, received and billed.">
        {can.request && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog({ type: 'pr' })} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>New purchase request</Button>}
      </PageTitle>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={HourglassIcon} color="#d97706" label="Waiting for approval" value={prCount('SUBMITTED')} loading={prs.loading} onClick={() => { setView('prs'); setPrFilter('SUBMITTED'); }} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={AssignmentIcon} color="#4f46e5" label="Approved, to order" value={prCount('TO_ORDER')} loading={prs.loading} onClick={() => { setView('prs'); setPrFilter('TO_ORDER'); }} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={PaidIcon} color="#0891b2" label="On order (still due)" value={money(onOrder)} loading={pos.loading} onClick={() => { setView('pos'); setPoFilter('OPEN'); }} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={ReceiptIcon} color="#16a34a" label="Receipts not yet billed" value={(grns.data || []).filter((g) => !g.bill).length} loading={grns.loading} onClick={() => setView('grns')} /></Grid>
      </Grid>

      <Panel icon={CartIcon} title="Purchases" hint="Request → ICT purchase approval chain → order → goods received → Finance bills it. Equipment received is added to the asset register (capitalised); software and services are expensed.">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
          <CountPills value={view} onChange={setView} items={[['prs', 'Purchase requests', 'primary', (prs.data || []).length], ['pos', 'Purchase orders', 'info', (pos.data || []).length], ['grns', 'Goods received', 'success', (grns.data || []).length]]} />
          <Box sx={{ flex: 1 }} />
          {view === 'prs' && <CountPills value={prFilter} onChange={setPrFilter} items={[['OPEN', 'Open', 'primary', prCount('OPEN')], ['SUBMITTED', 'In approval', 'warning', prCount('SUBMITTED')], ['TO_ORDER', 'To order', 'info', prCount('TO_ORDER')], ['DONE', 'Closed', 'success', prCount('DONE')]]} />}
          {view === 'pos' && <CountPills value={poFilter} onChange={setPoFilter} items={[['OPEN', 'Open', 'primary', poCount('OPEN')], ['DONE', 'Closed', 'success', poCount('DONE')], ['ALL', 'All', 'info', poCount('ALL')]]} />}
        </Stack>
        {view === 'prs' && (
          <ModernTable loading={prs.loading} rows={prRows} noun="purchase requests" empty="No ICT purchase requests here." onRowClick={(r) => showPr(r.id)} columns={[
            { key: 'number', label: 'Number', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
            { key: 'what', label: 'What', render: (r) => <Typography variant="body2">{r.lines.map((l) => `${qty(l.quantity)} × ${l.description}`).join(', ')}</Typography> },
            { key: 'estimatedTotal', label: 'Estimated', align: 'right', render: (r) => money(r.estimatedTotal, r.currency) },
            { key: 'status', label: 'Status', render: (r) => <Stack direction="row" spacing={0.5} alignItems="center"><StatusChip map={PR_STATUS} status={r.status} /><UrgencyChip urgency={r.urgency} /></Stack> },
            { key: 'waiting', label: 'Waiting for', render: (r) => (r.status === 'SUBMITTED' && r.approval?.waitingFor ? <Typography variant="body2" color={r.approval.yourTurn ? 'warning.dark' : 'text.secondary'} fontWeight={r.approval.yourTurn ? 800 : 400}>{r.approval.yourTurn ? 'You' : r.approval.waitingFor}</Typography> : '—') },
            { key: 'by', label: 'Raised by', render: (r) => `${r.requestedByName || '—'} · ${day(r.createdAt)}` },
          ]} />
        )}
        {view === 'pos' && (
          <ModernTable loading={pos.loading} rows={poRows} noun="purchase orders" empty="No ICT purchase orders here." onRowClick={(r) => showPo(r.id)} columns={[
            { key: 'number', label: 'Number', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
            { key: 'supplierName', label: 'Supplier' },
            { key: 'for', label: 'For', render: (r) => r.requisition?.number || '—' },
            { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total, r.currency) },
            { key: 'outstandingValue', label: 'Still due', align: 'right', render: (r) => (r.outstandingValue ? money(r.outstandingValue, r.currency) : '—') },
            { key: 'status', label: 'Status', render: (r) => <StatusChip map={PO_STATUS} status={r.status} /> },
            { key: 'expectedAt', label: 'Expected', render: (r) => (r.expectedAt ? day(r.expectedAt) : '—') },
          ]} />
        )}
        {view === 'grns' && (
          <ModernTable loading={grns.loading} rows={grns.data || []} noun="receipts" empty="Nothing received yet." columns={[
            { key: 'number', label: 'Receipt', render: (r) => <Typography variant="body2" fontWeight={800}>{r.number}</Typography> },
            { key: 'receivedAt', label: 'Date', render: (r) => day(r.receivedAt) },
            { key: 'supplier', label: 'Supplier', render: (r) => `${r.order?.supplierName || '—'}${r.supplierRef ? ` · ${r.supplierRef}` : ''}` },
            { key: 'order', label: 'Order', render: (r) => r.order?.number || '—' },
            { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value, r.currency) },
            { key: 'bill', label: 'Supplier bill', render: (r) => (r.bill ? <Chip size="small" color="success" variant="outlined" label={`${r.bill.number} · ${String(r.bill.status).toLowerCase().replace(/_/g, ' ')}`} /> : <Chip size="small" color="warning" variant="outlined" label="Not billed yet" />) },
          ]} />
        )}
      </Panel>

      {dialog?.type === 'pr' && <PurchaseRequisitionDialog ict base={BASE} items={[]} warehouses={[]} onClose={() => setDialog(null)} onDone={(r) => { setDialog(null); refreshAll(); setView('prs'); showPr(r.id); }} />}
      {dialog?.type === 'po' && <PurchaseOrderDialog base={BASE} pr={dialog.pr} suppliers={m.suppliers || []} serviceAccounts={accounts} onClose={() => setDialog(null)} onDone={(o) => { setDialog(null); setOpenPr(null); refreshAll(); setView('pos'); showPo(o.id); }} />}
      {openPr && <PurchaseRequisitionDrawer base={BASE} pr={openPr} can={can} userId={user?.id} onClose={() => setOpenPr(null)} onChanged={(id) => { refreshAll(); showPr(id); }} onOrder={(p) => setDialog({ type: 'po', pr: p })} />}
      {openPo && <PurchaseOrderDrawer base={BASE} po={openPo} can={can} assetCategories={m.assetCategories || []} onClose={() => setOpenPo(null)} onChanged={(id) => { refreshAll(); showPo(id); }} />}
    </Box>
  );
}
