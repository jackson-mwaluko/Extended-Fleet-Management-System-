import { useNavigate } from 'react-router-dom';
import { Table, TableHead, TableRow, TableCell, TableBody, Chip, Box, Typography } from '@mui/material';
import { EmptyState } from '../../components/common/ui.jsx';
import { money, STATUS_COLOR, PRIORITY_COLOR, pretty } from './_shared.js';

export default function PaymentTable({ rows, loading, emptyTitle = 'No payments', emptySubtitle }) {
  const nav = useNavigate();
  if (loading) return <Typography color="text.secondary" sx={{ p: 2 }}>Loading…</Typography>;
  if (!rows?.length) return <EmptyState title={emptyTitle} subtitle={emptySubtitle} />;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Number</TableCell>
            <TableCell>Source</TableCell>
            <TableCell>Beneficiary</TableCell>
            <TableCell>Description</TableCell>
            <TableCell align="right">Amount</TableCell>
            <TableCell>Due</TableCell>
            <TableCell>Priority</TableCell>
            <TableCell>Status</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/treasury/payments/${r.id}`)}>
              <TableCell><Typography variant="body2" fontWeight={700}>{r.number}</Typography></TableCell>
              <TableCell><Chip size="small" variant="outlined" label={pretty(r.sourceModule)} /></TableCell>
              <TableCell>{r.beneficiary?.name || '—'}</TableCell>
              <TableCell sx={{ maxWidth: 260, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.description}</TableCell>
              <TableCell align="right"><Typography variant="body2" fontWeight={700}>{money(r.totalAmount, r.currency)}</Typography></TableCell>
              <TableCell>{r.dueDate ? new Date(r.dueDate).toLocaleDateString() : '—'}</TableCell>
              <TableCell><Chip size="small" label={pretty(r.priority)} color={PRIORITY_COLOR[r.priority] || 'default'} /></TableCell>
              <TableCell><Chip size="small" label={pretty(r.status)} color={STATUS_COLOR[r.status] || 'default'} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}
