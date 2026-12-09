import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Table, TableHead, TableRow, TableCell, TableBody, Dialog, DialogTitle, DialogContent, DialogActions, Button, Divider, Chip } from '@mui/material';
import { api, fetchBlobUrl, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';

const money = (n) => Number(n || 0).toLocaleString();

export default function MyPayslips() {
  const [payslips, setPayslips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const { toast } = useToast();
  const openPdf = async (p) => {
    try { const url = await fetchBlobUrl(`/payroll/payslips/${p.id}/pdf`); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    catch { toast.error('Could not open the payslip'); }
  };

  useEffect(() => { api.get('/payroll/payslips/me').then((r) => setPayslips(r.data?.data || [])).catch(() => setPayslips([])).finally(() => setLoading(false)); }, []);

  return (
    <Box>
      <PageHeader title="My Payslips" subtitle="Your payslip history" />
      <Card variant="outlined">
        <CardContent>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : payslips.length === 0 ? <EmptyState title="No payslips yet" subtitle="Payslips appear here once payroll is processed." />
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Period</TableCell><TableCell align="right">Net pay</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {payslips.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell>{p.number}</TableCell>
                        <TableCell>{p.data?.period || '—'}</TableCell>
                        <TableCell align="right"><b>{money(p.netPay)}</b></TableCell>
                        <TableCell align="right"><Button size="small" onClick={() => setOpen(p)}>View</Button><Button size="small" onClick={() => openPdf(p)}>PDF</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
        </CardContent>
      </Card>

      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="sm">
        {open && <>
          <DialogTitle>Payslip {open.number} <Chip size="small" label={open.data?.period} sx={{ ml: 1 }} /></DialogTitle>
          <DialogContent>
            <Typography variant="subtitle2" sx={{ mt: 1 }}>Earnings</Typography>
            {(open.data?.earnings || []).map((e, i) => <Line key={i} label={e.name} value={e.amount} />)}
            <Divider sx={{ my: 1 }} />
            <Typography variant="subtitle2">Deductions</Typography>
            {(open.data?.deductions || []).map((d, i) => <Line key={i} label={d.name} value={d.amount} />)}
            <Divider sx={{ my: 1 }} />
            <Line label="Gross" value={open.data?.gross} />
            <Line label="Taxable income" value={open.data?.taxableIncome} />
            <Line label="Net pay" value={open.data?.net} strong />
            {open.data?.ytd && <>
              <Divider sx={{ my: 1 }} />
              <Typography variant="caption" color="text.secondary">Year to date</Typography>
              <Line label="YTD gross" value={open.data.ytd.gross} />
              <Line label="YTD PAYE" value={open.data.ytd.paye} />
              <Line label="YTD net" value={open.data.ytd.net} />
            </>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => downloadFile(`/payroll/payslips/${open.id}/pdf?download=1`, `${open.number}.pdf`).catch(() => toast.error('Download failed'))}>Download PDF</Button>
            <Button onClick={() => setOpen(null)}>Close</Button>
          </DialogActions>
        </>}
      </Dialog>
    </Box>
  );
}

function Line({ label, value, strong }) {
  return <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
    <Typography variant="body2" fontWeight={strong ? 700 : 400}>{label}</Typography>
    <Typography variant="body2" fontWeight={strong ? 700 : 400}>{Number(value || 0).toLocaleString()}</Typography>
  </Box>;
}
