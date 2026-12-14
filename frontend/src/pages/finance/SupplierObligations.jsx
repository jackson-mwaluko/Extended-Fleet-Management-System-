/*
 * Finance → Supplier obligations: every purchase order still owing its supplier,
 * by the payment terms agreed in procurement (advances, on delivery, 30/60/90-day
 * credit, instalments), until settled: what is requested, paid, billed, due next
 * and overdue; advances held (paid, not yet set against a bill) and advances to
 * recover on cancelled orders. API: /finance/payables/supplier-obligations.
 */
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Chip, Grid, IconButton, Link, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/CloseRounded';
import ObligationIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LateIcon from '@mui/icons-material/AlarmRounded';
import AdvanceIcon from '@mui/icons-material/PaymentsOutlined';
import RecoverIcon from '@mui/icons-material/UndoRounded';
import { useApiData } from '../../api/useApiData.js';
import { money } from '../../components/payments/PaymentRequestParts.jsx';
import { PanelShell } from '../../components/common/FormShell.jsx';
import { CountPills, ModernTable } from './modernUi.jsx';
import { Stat, StatRow, StoresBanner, StoresCard } from '../workshop/StoresDashboard.jsx';
import { PlanSchedule, STATUS } from '../procurement/PaymentPlanParts.jsx';
import { TYPE } from '../../theme/typeScale.js';

const sum = (rows, key) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);
const DEPT = { WORKSHOP: 'Workshop', STORES: 'Stores', ICT: 'ICT', SHEQ: 'SHEQ', FLEET: 'Fleet', FUEL: 'Fuel', OPERATIONS: 'Operations', HR: 'HR', FINANCE: 'Finance', COMPLIANCE: 'Compliance', ADMINISTRATION: 'Administration', OTHER: 'Other' };

function ObligationPanel({ row, onClose }) {
  return (
    <PanelShell onClose={onClose}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{row.supplierName}</Typography>
          <Typography variant="h6" component="h2">{row.number}</Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Stack spacing={2}>
        <Box>
          <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Terms</Typography>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{row.terms || 'Not recorded (taken as 30 days after delivery)'}</Typography>
        </Box>
        <Grid container spacing={1.25}>
          {[['Order total', row.total], ['Paid', row.paid], ['Outstanding', row.outstanding], ['Overdue', row.overdue]].map(([k, v]) => (
            <Grid item xs={6} key={k}>
              <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{k}</Typography>
              <Typography sx={{ fontSize: TYPE.section, fontWeight: 800, color: k === 'Overdue' && v > 0 ? 'error.main' : 'text.primary' }}>{money(v, row.currency)}</Typography>
            </Grid>
          ))}
        </Grid>
        {row.toRecover > 0 && <Alert severity="warning" sx={{ borderRadius: '12px' }}>{`The order is cancelled but ${money(row.toRecover, row.currency)} was paid in advance: recover it from the supplier (refund or credit note).`}</Alert>}
        <Box>
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800, mb: 0.75 }}>Schedule</Typography>
          <PlanSchedule rows={row.rows} currency={row.currency} />
        </Box>
        <Box>
          <Typography sx={{ fontSize: TYPE.section, fontWeight: 800, mb: 0.75 }}>Payment requests and bills</Typography>
          <Stack spacing={0.5}>
            {row.rows.filter((r) => r.request).map((r) => (
              <Link key={r.request.id} component={RouterLink} to={`/finance/payment-requests?id=${r.request.id}`} sx={{ fontSize: TYPE.body }}>{`${r.request.number}: ${r.label} (${STATUS[r.status] || r.status})`}</Link>
            ))}
            {row.bills.map((b) => (
              <Link key={b.id} component={RouterLink} to={`/finance/payables?bill=${b.id}`} sx={{ fontSize: TYPE.body }}>{`${b.number}: ${money(b.amount, row.currency)}, ${money(b.amountPaid, row.currency)} paid`}</Link>
            ))}
            {!row.bills.length && !row.rows.some((r) => r.request) && <Typography sx={{ fontSize: TYPE.body }} color="text.secondary">No payment request or bill yet.</Typography>}
            {row.advanceApplied > 0 && <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`${money(row.advanceApplied, row.currency)} of advances set against the bill.`}</Typography>}
          </Stack>
        </Box>
        {row.requisition && <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`For ${row.requisition.number}${row.requisition.department ? ` · ${DEPT[row.requisition.department] || row.requisition.department}` : ''}`}</Typography>}
      </Stack>
    </PanelShell>
  );
}

export default function SupplierObligations() {
  const res = useApiData('/finance/payables/supplier-obligations');
  const rows = useMemo(() => res.data?.rows || [], [res.data]);
  const [filter, setFilter] = useState('ALL');
  const [open, setOpen] = useState(null);
  const currencies = Object.keys(res.data?.totals || {});
  const ccy = currencies[0] || 'TZS';
  const mine = rows.filter((r) => r.currency === ccy);
  const held = mine.reduce((t, r) => t + Math.max(0, r.advancePaid - r.advanceApplied), 0);
  const shown = rows.filter((r) => (filter === 'OVERDUE' ? r.overdue > 0 : filter === 'ADVANCE' ? r.rows.some((x) => x.kind === 'ADVANCE' && x.outstanding > 0) : filter === 'RECOVER' ? r.toRecover > 0 : true));
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <StoresBanner icon={ObligationIcon} title="Supplier obligations" subtitle="What each purchase order still owes its supplier, by the agreed payment terms, until it is settled." />
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {currencies.length > 1 && <Alert severity="info">{`Cards show ${ccy}; orders in ${currencies.slice(1).join(', ')} are in the list.`}</Alert>}
      <StatRow columns={4}>
        <Stat icon={ObligationIcon} tone="primary" label="Outstanding" value={money(sum(mine, 'outstanding'), ccy)} foot={<Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`${mine.length} order${mine.length === 1 ? '' : 's'}`}</Typography>} onClick={() => setFilter('ALL')} selected={filter === 'ALL'} />
        <Stat icon={LateIcon} tone="error" label="Overdue" value={money(sum(mine, 'overdue'), ccy)} onClick={() => setFilter('OVERDUE')} selected={filter === 'OVERDUE'} />
        <Stat icon={AdvanceIcon} tone="info" label="Advances held" value={money(held, ccy)} foot={<Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Paid, not yet set against a bill</Typography>} onClick={() => setFilter('ADVANCE')} selected={filter === 'ADVANCE'} />
        <Stat icon={RecoverIcon} tone="warning" label="To recover" value={money(sum(mine, 'toRecover'), ccy)} foot={<Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Advances on cancelled orders</Typography>} onClick={() => setFilter('RECOVER')} selected={filter === 'RECOVER'} />
      </StatRow>
      <StoresCard icon={ObligationIcon} title="Orders owing" hint="Advances become payment requests when the order is placed; the rest is paid against the supplier’s bill.">
        <Stack sx={{ mb: 1.5 }}>
          <CountPills value={filter} onChange={setFilter} items={[
            ['ALL', 'All', 'primary', rows.length],
            ['OVERDUE', 'Overdue', 'error', rows.filter((r) => r.overdue > 0).length],
            ['ADVANCE', 'Advance to pay', 'info', rows.filter((r) => r.rows.some((x) => x.kind === 'ADVANCE' && x.outstanding > 0)).length],
            ['RECOVER', 'To recover', 'warning', rows.filter((r) => r.toRecover > 0).length],
          ]} />
        </Stack>
        <ModernTable rows={shown} rowKey="orderId" loading={res.loading} noun="orders" empty="No supplier is owed anything on a purchase order." onRowClick={(r) => setOpen(r)} columns={[
          { key: 'number', label: 'Order', render: (r) => <Box><Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{r.number}</Typography><Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{r.supplierName}</Typography></Box> },
          { key: 'terms', label: 'Terms', render: (r) => <Typography sx={{ fontSize: TYPE.small, maxWidth: 260 }}>{r.terms || 'Not recorded'}</Typography> },
          { key: 'total', label: 'Total', align: 'right', render: (r) => money(r.total, r.currency) },
          { key: 'paid', label: 'Paid', align: 'right', render: (r) => money(r.paid, r.currency) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', render: (r) => <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{money(r.status === 'CANCELLED' ? r.toRecover : r.outstanding, r.currency)}</Typography> },
          { key: 'next', label: 'Next due', render: (r) => (r.status === 'CANCELLED' ? <Chip size="small" color="warning" label="Advance to recover" />
            : r.nextDue ? <Box><Typography sx={{ fontSize: TYPE.body, color: r.overdue > 0 ? 'error.main' : 'text.primary', fontWeight: r.overdue > 0 ? 800 : 400 }}>{r.nextDue.dueDate || '—'}</Typography><Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`${r.nextDue.label} · ${STATUS[r.nextDue.status] || r.nextDue.status}`}</Typography></Box> : '—') },
        ]} />
      </StoresCard>
      {open && <ObligationPanel row={open} onClose={() => setOpen(null)} />}
    </Box>
  );
}
