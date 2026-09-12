import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Typography, Chip, Divider,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState, StatusChip } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/advancePermissions.js';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STAGES = [
  { key: 'MANAGER', label: 'Manager', perm: 'advance.team.review' },
  { key: 'HR', label: 'HR', perm: 'advance.hr.review' },
  { key: 'FINANCE', label: 'Finance', perm: 'advance.finance.review' },
  { key: 'FINAL', label: 'Final (GCFO/GCEO)', perm: 'advance.final.approve' },
];

export default function AdvanceApprovals() {
  const { toast } = useToast();
  const { user } = useAuth();
  const stages = STAGES.filter((s) => can(user, s.perm));
  const canDisburse = can(user, 'advance.disburse');
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dlg, setDlg] = useState(null); // { request, stage }
  const [comment, setComment] = useState('');

  const activeStage = stages[tab]?.key || (canDisburse ? 'DISBURSE' : null);

  const load = useCallback(() => {
    if (!activeStage) { setRows([]); setLoading(false); return; }
    setLoading(true);
    const url = activeStage === 'DISBURSE' ? '/advances/reports/approved' : `/advances/queue?stage=${activeStage}`;
    api.get(url)
      .then((r) => setRows((r.data?.data || []).filter((x) => (activeStage === 'DISBURSE' ? x.status === 'APPROVED' : true))))
      .catch(() => setRows([])).finally(() => setLoading(false));
  }, [activeStage]);
  useEffect(load, [load]);

  const decide = async (decision) => {
    try {
      await api.post(`/advances/${dlg.request.id}/decide`, { stage: dlg.stage, decision, comment });
      toast.success(`Advance ${decision.toLowerCase()}`); setDlg(null); setComment(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
  };
  const disburse = async (r) => {
    try { await api.post(`/advances/${r.id}/disburse`, { method: 'BANK_TRANSFER' }); toast.success('Advance disbursed'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Disbursement failed'); }
  };

  const tabs = [...stages.map((s) => s.label), ...(canDisburse ? ['Disburse'] : [])];
  const disburseTab = canDisburse && tab === stages.length;

  return (
    <Box>
      <PageHeader title="Advance Approvals" subtitle="Review, approve and disburse salary advances" />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: 1, borderColor: 'divider' }}>
          {tabs.map((t) => <Tab key={t} label={t} />)}
        </Tabs>
        <CardContent>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : rows.length === 0 ? <EmptyState title="Nothing awaiting you" subtitle="Requests appear here when they reach your stage." />
              : (
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Reference</TableCell><TableCell>Employee</TableCell><TableCell align="right">Amount</TableCell>
                    <TableCell align="right">Installment × n</TableCell><TableCell align="right">Est. net after</TableCell>
                    <TableCell>Status</TableCell><TableCell align="right">Action</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>{r.reference}{r.requiresGceo && <Chip size="small" color="warning" label="GCEO" sx={{ ml: 0.5 }} />}</TableCell>
                        <TableCell>{r.employee?.firstName} {r.employee?.lastName}</TableCell>
                        <TableCell align="right">{money(r.approvedAmount || r.requestedAmount)}</TableCell>
                        <TableCell align="right">{money(r.installment)} × {r.numberOfInstallments}</TableCell>
                        <TableCell align="right">{money(r.remainingNetSnapshot)}</TableCell>
                        <TableCell><StatusChip value={r.status} /></TableCell>
                        <TableCell align="right">
                          {disburseTab
                            ? <Button size="small" variant="contained" onClick={() => disburse(r)}>Disburse</Button>
                            : <Button size="small" variant="outlined" onClick={() => { setDlg({ request: r, stage: stages[tab].key }); setComment(''); }}>Review</Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
        </CardContent>
      </Card>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Review advance {dlg?.request?.reference}</DialogTitle>
        <DialogContent>
          {dlg && (
            <Stack spacing={1} sx={{ mt: 1 }}>
              <Typography variant="body2">Employee: <b>{dlg.request.employee?.firstName} {dlg.request.employee?.lastName}</b></Typography>
              <Typography variant="body2">Amount: <b>{money(dlg.request.approvedAmount || dlg.request.requestedAmount)}</b> · Net disbursed {money(dlg.request.netDisbursed)}</Typography>
              <Typography variant="body2">Recovery: {money(dlg.request.installment)} × {dlg.request.numberOfInstallments} ({dlg.request.firstRecoveryPeriod} → {dlg.request.lastRecoveryPeriod})</Typography>
              <Typography variant="body2">Snapshots — basic {money(dlg.request.currentSalarySnapshot)}, est. net {money(dlg.request.estimatedNetSnapshot)}, max eligible {money(dlg.request.maxEligibleSnapshot)}</Typography>
              {dlg.request.reason && <><Divider /><Typography variant="body2" color="text.secondary">Reason: {dlg.request.reason}</Typography></>}
              <TextField label="Comment (optional)" size="small" value={comment} onChange={(e) => setComment(e.target.value)} fullWidth multiline minRows={2} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button color="error" onClick={() => decide('REJECTED')}>Reject</Button>
          <Button color="warning" onClick={() => decide('RETURNED')}>Return</Button>
          <Button variant="contained" onClick={() => decide('APPROVED')}>Approve</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
