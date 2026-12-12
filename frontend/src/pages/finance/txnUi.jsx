/** Shared pieces for transaction lists (dashboard and All Transactions). */
import { Chip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { fmt } from './_ui.jsx';

export const TXN_STATUS = {
  COMPLETED: { label: 'Completed', tone: 'success' },
  PENDING: { label: 'Pending', tone: 'warning' },
  INVOICED: { label: 'Invoiced', tone: 'info' },
  NOT_BILLED: { label: 'Not billed', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'success' },
  PAID: { label: 'Paid', tone: 'success' },
};

export const txnDate = (d) => new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const two = (n) => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "+1,011.00" for money in, "−1,011.00" for money out; the original amount when it could not be converted. */
export function TxnAmount({ row }) {
  if (row.amount == null) return <Typography fontSize="inherit" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{`${row.original?.currency} ${fmt(row.original?.amount, 2)}`}</Typography>;
  const isIn = row.direction === 'IN';
  return <Typography fontSize="inherit" fontWeight={800} sx={{ whiteSpace: 'nowrap', color: isIn ? 'success.main' : 'text.primary' }}>{`${isIn ? '+' : '−'}${two(row.amount)}`}</Typography>;
}

export function TxnStatus({ status }) {
  const st = TXN_STATUS[status] || { label: status, tone: 'default' };
  return <Chip size="small" label={st.label} color={st.tone} variant="outlined" sx={{ fontWeight: 700, borderRadius: '8px', bgcolor: (t) => (st.tone === 'default' ? undefined : alpha(t.palette[st.tone].main, 0.1)) }} />;
}

