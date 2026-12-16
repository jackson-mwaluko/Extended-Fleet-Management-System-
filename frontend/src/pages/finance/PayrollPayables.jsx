/*
 * Finance → Payables → Payroll: what locked payroll runs owe. Statutory
 * amounts (PAYE, SDL, NSSF, WCF, HESLB, health) go to the authorities by their
 * due date; net salaries go out in the bank / mobile money batches payroll
 * generated. Paying one takes the money out of a Cash & bank account.
 */
import { useState } from 'react';
import { Alert, Box, Button, Card, Chip, Stack, Typography } from '@mui/material';
import PayrollIcon from '@mui/icons-material/BadgeOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { FormDialog, StatusChip, fmt, fmtDate, isoDay } from './_ui.jsx';
import { ModernTable, cardSx } from './modernUi.jsx';
import PayrollInsights from './PayrollInsights.jsx';

const LABEL = { PAYE: 'PAYE', SDL: 'SDL', NSSF: 'NSSF', WCF: 'WCF', HESLB: 'HESLB', NHIF: 'Health insurance' };

export default function PayrollPayables({ canPay, treasuryPays = false, accounts = [] }) {
  const { toast } = useToast();
  const data = useApiData('/finance/payroll/payables');
  const [paying, setPaying] = useState(null); // { kind: 'liability' | 'batch', row }
  const liabilities = data.data?.liabilities || [];
  const batches = data.data?.batches || [];
  const today = isoDay();
  // With the Treasury module on, Treasury pays payroll from its queue.
  const payBtn = (kind, row) => (treasuryPays ? <Chip size="small" variant="outlined" label="Treasury pays" sx={{ fontWeight: 700 }} /> : canPay && (
    <Button size="small" variant="outlined" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setPaying({ kind, row })}>Pay</Button>
  ));
  const row = paying?.row;
  const amount = paying ? Number(paying.kind === 'batch' ? row.totalAmount : row.amount) : 0;

  return (
    <Stack spacing={2}>
      <PayrollInsights />
      {data.error && <Alert severity="error">Could not load payroll payables.</Alert>}
      <Card sx={{ ...cardSx, p: 2.25 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
          <PayrollIcon sx={{ color: 'primary.main' }} />
          <Box sx={{ flex: 1 }}>
            <Typography fontWeight={850} sx={{ fontSize: 16 }}>Statutory payments due</Typography>
            <Typography variant="caption" color="text.secondary">Raised when a payroll is locked. Paying one posts it against the payroll payable in the accounting export.</Typography>
          </Box>
        </Stack>
        <ModernTable
          rows={liabilities}
          noun="payments"
          empty="No statutory amounts waiting to be paid."
          columns={[
            { key: 'type', label: 'Type', render: (r) => <Typography fontWeight={800} fontSize="inherit">{LABEL[r.type] || r.type}</Typography> },
            { key: 'payee', label: 'Pay to' },
            { key: 'periodCode', label: 'Month' },
            { key: 'runReference', label: 'Payroll' },
            { key: 'dueDate', label: 'Due', render: (r) => <Typography fontSize="inherit" color={r.dueDate && isoDay(r.dueDate) < today && r.status === 'PENDING' ? 'error.main' : 'inherit'}>{fmtDate(r.dueDate)}</Typography> },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.amount, 2)}</Typography> },
            { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} overdue={r.status === 'PENDING' && r.dueDate && isoDay(r.dueDate) < today} /> },
            { key: 'go', label: '', align: 'right', render: (r) => payBtn('liability', r) },
          ]}
        />
      </Card>
      <Card sx={{ ...cardSx, p: 2.25 }}>
        <Typography fontWeight={850} sx={{ fontSize: 16, mb: 0.5 }}>Net salaries to pay</Typography>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1.5 }}>Bank and mobile money batches generated from locked payroll. The payroll is marked paid once every batch is paid.</Typography>
        <ModernTable
          rows={batches}
          noun="batches"
          empty="No salary batches waiting to be paid."
          columns={[
            { key: 'reference', label: 'Batch', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.reference}</Typography> },
            { key: 'runReference', label: 'Payroll' },
            { key: 'method', label: 'Method', render: (r) => String(r.method || '').replace(/_/g, ' ').toLowerCase() },
            { key: 'count', label: 'Employees', align: 'right' },
            { key: 'totalAmount', label: 'Amount', align: 'right', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.currency} {fmt(r.totalAmount, 2)}</Typography> },
            { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
            { key: 'go', label: '', align: 'right', render: (r) => payBtn('batch', r) },
          ]}
        />
      </Card>
      <FormDialog
        open={!!paying}
        title={paying?.kind === 'batch' ? `Pay salaries — ${row?.reference || ''}` : `Pay ${LABEL[row?.type] || ''} to ${row?.payee || ''}`}
        intro={paying ? `${row.currency || 'TZS'} ${fmt(amount, 2)}` : ''}
        initial={{ paidAt: isoDay() }}
        fields={[
          { name: 'accountId', label: 'Paid from', type: 'select', required: true, options: accounts.filter((a) => a.currency === (row?.currency || 'TZS')).map((a) => ({ value: a.id, label: a.name })), help: 'Takes the money out of this account in Cash & bank' },
          { name: 'paidAt', label: 'Date paid', type: 'date', required: true, xs: 6 },
          { name: 'reference', label: 'Payment reference', xs: 6 },
        ]}
        submitLabel="Record payment"
        onClose={() => setPaying(null)}
        onSubmit={async (v) => {
          const url = paying.kind === 'batch' ? `/finance/payroll/batches/${row.id}/pay` : `/finance/payroll/liabilities/${row.id}/pay`;
          await api.post(url, v, { _silent: true });
          toast.success('Payment recorded');
          data.refresh();
        }}
      />
    </Stack>
  );
}
