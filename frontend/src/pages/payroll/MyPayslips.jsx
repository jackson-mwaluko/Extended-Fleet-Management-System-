import { useEffect, useState } from 'react';
import { Box, Card, Typography, Table, TableHead, TableRow, TableCell, TableBody, DialogContent, Button, Divider, Stack } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import SlipIcon from '@mui/icons-material/ReceiptLongOutlined';
import NetIcon from '@mui/icons-material/PaymentsOutlined';
import CountIcon from '@mui/icons-material/FolderCopyOutlined';
import { api, fetchBlobUrl, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Empty, Foot, HR, HrPageHeader, Kpi, Pill, fit, hrButtonSx, hrPanel, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { AmountRow, PayEmpty, SubHead, dialogPaper, dialogTitleSx } from './payrollUi.jsx';

const money = (n) => Number(n || 0).toLocaleString();
const small = { ...hrButtonSx, height: 32, px: 1.25, fontSize: TYPE.small };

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

  const latest = payslips[0];

  return (
    <Box>
      <HrPageHeader icon={SlipIcon} title="My Payslips" subtitle="Your payslip history" />
      {payslips.length > 0 && (
        <Box sx={fit(220)}>
          <Kpi icon={NetIcon} color={HR.green} label="Latest net pay" value={money(latest.netPay)}><Foot>{latest.data?.period || latest.number}</Foot></Kpi>
          <Kpi icon={CountIcon} color={HR.primary} label="Payslips" value={payslips.length}><Foot>Open any of them as a PDF</Foot></Kpi>
        </Box>
      )}
      <Card sx={{ ...hrPanel, height: 'auto' }}>
        {loading ? <Empty>Loading…</Empty>
          : payslips.length === 0 ? <PayEmpty icon={SlipIcon} title="No payslips yet" subtitle="Payslips appear here once payroll is processed." />
            : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={hrTableSx}>
                  <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Period</TableCell><TableCell align="right">Net pay</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {payslips.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{p.number}</TableCell>
                        <TableCell>{p.data?.period || '—'}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 850 }}>{money(p.netPay)}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Button size="small" sx={small} onClick={() => setOpen(p)}>View</Button>
                            <Button size="small" variant="outlined" sx={small} onClick={() => openPdf(p)}>PDF</Button>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
      </Card>

      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
        {open && <>
          <DialogTitle sx={{ ...dialogTitleSx, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>Payslip {open.number} {open.data?.period && <Pill tone="primary">{open.data.period}</Pill>}</DialogTitle>
          <DialogContent>
            <SubHead sx={{ mt: 0.5 }}>Earnings</SubHead>
            {(open.data?.earnings || []).map((e, i) => <AmountRow key={i} label={e.name} value={e.amount} />)}
            <Divider sx={{ my: 1 }} />
            <SubHead>Deductions</SubHead>
            {(open.data?.deductions || []).map((d, i) => <AmountRow key={i} label={d.name} value={d.amount} />)}
            <Divider sx={{ my: 1 }} />
            <AmountRow label="Gross" value={open.data?.gross} />
            <AmountRow label="Taxable income" value={open.data?.taxableIncome} />
            <AmountRow label="Net pay" value={open.data?.net} strong />
            {open.data?.ytd && <>
              <Divider sx={{ my: 1 }} />
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 700 }}>Year to date</Typography>
              <AmountRow label="YTD gross" value={open.data.ytd.gross} />
              <AmountRow label="YTD PAYE" value={open.data.ytd.paye} />
              <AmountRow label="YTD net" value={open.data.ytd.net} />
            </>}
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 2 }}>
            <Button variant="outlined" sx={hrButtonSx} onClick={() => downloadFile(`/payroll/payslips/${open.id}/pdf?download=1`, `${open.number}.pdf`).catch(() => toast.error('Download failed'))}>Download PDF</Button>
            <Button variant="contained" sx={hrButtonSx} onClick={() => setOpen(null)}>Close</Button>
          </DialogActions>
        </>}
      </Dialog>
    </Box>
  );
}
