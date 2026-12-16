/*
 * Advance Approvals: the salary advances waiting at each stage this person
 * may decide (manager, HR, finance, final), plus the approved ones finance
 * can pay out. Figure cards sum up the list on the open tab.
 *
 * Every text size is a plain number from the shared TYPE scale, so the page
 * follows the person's Text size setting.
 */
import { useEffect, useState, useCallback } from 'react';
import { isModuleEnabled } from '../../utils/moduleAccess.js';
import {
  Box, Card, Chip, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack, DialogContent, TextField, Typography, Divider, Skeleton,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import ApprovalIcon from '@mui/icons-material/FactCheckOutlined';
import QueueIcon from '@mui/icons-material/PendingActionsOutlined';
import MoneyIcon from '@mui/icons-material/PaymentsOutlined';
import AverageIcon from '@mui/icons-material/BarChartRounded';
import StarIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/advancePermissions.js';
import { TYPE } from '../../theme/typeScale.js';
import {
  Empty, Foot, HR, HrPageHeader, Kpi, PanelTitle, Pill, fit, hrButtonSx, hrCard, hrFieldSx, hrTableSx,
} from '../../components/hr/hrUi.jsx';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STAGES = [
  { key: 'MANAGER', label: 'Manager', perm: 'advance.team.review' },
  { key: 'HR', label: 'HR', perm: 'advance.hr.review' },
  { key: 'FINANCE', label: 'Finance', perm: 'advance.finance.review' },
  { key: 'FINAL', label: 'Final (GCFO/GCEO)', perm: 'advance.final.approve' },
];

const words = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
function toneOf(status) {
  if (['APPROVED', 'DISBURSED', 'RECOVERED', 'COMPLETED'].includes(status)) return 'success';
  if (['REJECTED', 'CANCELLED'].includes(status)) return 'error';
  if (String(status || '').startsWith('PENDING') || status === 'RETURNED' || status === 'SUBMITTED') return 'warning';
  return 'info';
}
const amountOf = (r) => Number(r.approvedAmount || r.requestedAmount || 0);
const detail = { fontSize: TYPE.body };

export default function AdvanceApprovals() {
  const { toast } = useToast();
  const { user, moduleVisibility } = useAuth();
  // With the Treasury module on, Treasury pays approved advances (they wait in its queue).
  const treasuryPays = isModuleEnabled(moduleVisibility, 'treasury');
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
  const total = rows.reduce((s, r) => s + amountOf(r), 0);
  const gceo = rows.filter((r) => r.requiresGceo).length;
  const stageName = tabs[tab] || '';
  const figure = (v) => (loading ? <Skeleton animation="wave" width={60} /> : v);

  return (
    <Box>
      <HrPageHeader icon={ApprovalIcon} title="Advance Approvals" subtitle="Review, approve and disburse salary advances" />

      <Box sx={fit(220)}>
        <Kpi icon={QueueIcon} color={HR.primary} label={disburseTab ? 'Ready to Pay Out' : 'Awaiting You'} value={figure(rows.length)}>
          <Foot>{stageName ? `${stageName} stage` : 'No stage'}</Foot>
        </Kpi>
        <Kpi icon={MoneyIcon} color={HR.blue} label="Amount in Queue" value={figure(money(total))}>
          <Foot>Approved or requested</Foot>
        </Kpi>
        <Kpi icon={AverageIcon} color={HR.teal} label="Average Request" value={figure(money(rows.length ? total / rows.length : 0))} />
        <Kpi icon={StarIcon} color={HR.orange} label="Need GCEO" value={figure(gceo)}>
          <Foot>Above the GCEO threshold</Foot>
        </Kpi>
      </Box>

      <Card sx={{ ...hrCard, overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable"
          sx={{ px: { xs: 1, md: 2 }, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, fontSize: TYPE.body, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
          {tabs.map((t) => <Tab key={t} label={t} />)}
        </Tabs>
        <Box sx={{ p: { xs: 2, md: 2.25 } }}>
          {loading ? <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>Loading…</Typography>
            : rows.length === 0 ? (
              <Box sx={{ py: 2 }}>
                <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850, textAlign: 'center' }}>Nothing awaiting you</Typography>
                <Empty>Requests appear here when they reach your stage.</Empty>
              </Box>
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ ...hrTableSx, minWidth: 760 }}>
                  <TableHead><TableRow>
                    <TableCell>Reference</TableCell><TableCell>Employee</TableCell><TableCell align="right">Amount</TableCell>
                    <TableCell align="right">Installment × n</TableCell><TableCell align="right">Est. net after</TableCell>
                    <TableCell>Status</TableCell><TableCell align="right">Action</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell sx={{ fontWeight: 750 }}>{r.reference}{r.requiresGceo && <Pill tone="warning" sx={{ ml: 0.75 }}>GCEO</Pill>}</TableCell>
                        <TableCell>{r.employee?.firstName} {r.employee?.lastName}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 750 }}>{money(r.approvedAmount || r.requestedAmount)}</TableCell>
                        <TableCell align="right">{money(r.installment)} × {r.numberOfInstallments}</TableCell>
                        <TableCell align="right">{money(r.remainingNetSnapshot)}</TableCell>
                        <TableCell>{r.status && <Pill tone={toneOf(r.status)}>{words(r.status)}</Pill>}</TableCell>
                        <TableCell align="right">
                          {disburseTab
                            ? (treasuryPays ? <Chip size="small" variant="outlined" label="Treasury pays" /> : <Button size="small" variant="contained" sx={{ ...hrButtonSx, height: 34 }} onClick={() => disburse(r)}>Disburse</Button>)
                            : <Button size="small" variant="outlined" sx={{ ...hrButtonSx, height: 34 }} onClick={() => { setDlg({ request: r, stage: stages[tab].key }); setComment(''); }}>Review</Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
        </Box>
      </Card>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle component="div" sx={{ pb: 0 }}>
          <PanelTitle icon={ApprovalIcon} title={`Review advance ${dlg?.request?.reference || ''}`.trim()} />
        </DialogTitle>
        <DialogContent>
          {dlg && (
            <Stack spacing={1} sx={{ mt: 1 }}>
              <Typography sx={detail}>Employee: <b>{dlg.request.employee?.firstName} {dlg.request.employee?.lastName}</b></Typography>
              <Typography sx={detail}>Amount: <b>{money(dlg.request.approvedAmount || dlg.request.requestedAmount)}</b> · Net disbursed {money(dlg.request.netDisbursed)}</Typography>
              <Typography sx={detail}>Recovery: {money(dlg.request.installment)} × {dlg.request.numberOfInstallments} ({dlg.request.firstRecoveryPeriod} → {dlg.request.lastRecoveryPeriod})</Typography>
              <Typography sx={detail}>Snapshots — basic {money(dlg.request.currentSalarySnapshot)}, est. net {money(dlg.request.estimatedNetSnapshot)}, max eligible {money(dlg.request.maxEligibleSnapshot)}</Typography>
              {dlg.request.reason && <><Divider /><Typography color="text.secondary" sx={detail}>Reason: {dlg.request.reason}</Typography></>}
              <TextField label="Comment (optional)" size="small" value={comment} onChange={(e) => setComment(e.target.value)} fullWidth multiline minRows={2} sx={{ ...hrFieldSx, mt: 1 }} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button color="error" sx={hrButtonSx} onClick={() => decide('REJECTED')}>Reject</Button>
          <Button color="warning" sx={hrButtonSx} onClick={() => decide('RETURNED')}>Return</Button>
          <Button variant="contained" sx={hrButtonSx} onClick={() => decide('APPROVED')}>Approve</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
