import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, TextField, MenuItem, Button, Table, TableHead, TableRow,
  TableCell, TableBody, Dialog, DialogTitle, DialogContent, DialogActions, Switch, FormControlLabel, Divider, Stack,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const BLANK = {
  name: 'Default advance policy', isActive: true,
  maxPercentBasic: 50, maxPercentNet: 40, maxFixedAmount: 1000000,
  minServiceMonths: 6, maxAdvancesPerYear: 2, waitingPeriodDays: 30,
  allowDuringProbation: false, allowWithOutstanding: false, allowDuringNotice: false, minRemainingNet: 100000,
  allowOneTimeRecovery: true, allowMultiPeriodRecovery: true, maxRecoveryPeriods: 6,
  adminFeePercent: 0, adminFeeFixed: 0, requireManager: true, requireHr: true, requireFinance: true, gceoThreshold: 5000000,
};
const NUM = ['maxPercentBasic', 'maxPercentNet', 'maxFixedAmount', 'minServiceMonths', 'maxAdvancesPerYear', 'waitingPeriodDays', 'minRemainingNet', 'maxRecoveryPeriods', 'adminFeePercent', 'adminFeeFixed', 'gceoThreshold'];
const BOOL = ['isActive', 'allowDuringProbation', 'allowWithOutstanding', 'allowDuringNotice', 'allowOneTimeRecovery', 'allowMultiPeriodRecovery', 'requireManager', 'requireHr', 'requireFinance'];

export default function AdvancePolicy() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dlg, setDlg] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/advances/policies').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    const payload = { ...dlg };
    NUM.forEach((k) => { payload[k] = payload[k] === '' || payload[k] == null ? null : Number(payload[k]); });
    try {
      if (dlg.id) await api.patch(`/advances/policies/${dlg.id}`, payload);
      else await api.post('/advances/policies', payload);
      toast.success('Policy saved'); setDlg(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Save failed'); }
  };

  const field = (k, label, props = {}) => (
    <Grid item xs={12} sm={6} md={4}>
      <TextField label={label} size="small" type={NUM.includes(k) ? 'number' : 'text'} value={dlg[k] ?? ''} onChange={(e) => setDlg({ ...dlg, [k]: e.target.value })} fullWidth {...props} />
    </Grid>
  );
  const toggle = (k, label) => (
    <Grid item xs={12} sm={6} md={4}>
      <FormControlLabel control={<Switch checked={!!dlg[k]} onChange={(e) => setDlg({ ...dlg, [k]: e.target.checked })} />} label={label} />
    </Grid>
  );

  return (
    <Box>
      <PageHeader title="Advance Policy" subtitle="Ceilings, eligibility gates, recovery and workflow rules" action={<Button variant="contained" onClick={() => setDlg({ ...BLANK })}>New policy</Button>} />
      <Card variant="outlined">
        <CardContent>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : rows.length === 0 ? <EmptyState title="No policies yet" subtitle="Create a policy to enable salary advances." />
              : (
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Name</TableCell><TableCell align="right">% Basic</TableCell><TableCell align="right">% Net</TableCell>
                    <TableCell align="right">Max fixed</TableCell><TableCell align="right">Min service</TableCell><TableCell align="right">Max recov.</TableCell>
                    <TableCell>Active</TableCell><TableCell align="right" />
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell>{p.name}{p.companyId ? '' : ' (global)'}</TableCell>
                        <TableCell align="right">{p.maxPercentBasic ?? '—'}</TableCell>
                        <TableCell align="right">{p.maxPercentNet ?? '—'}</TableCell>
                        <TableCell align="right">{Number(p.maxFixedAmount || 0).toLocaleString()}</TableCell>
                        <TableCell align="right">{p.minServiceMonths}m</TableCell>
                        <TableCell align="right">{p.maxRecoveryPeriods}</TableCell>
                        <TableCell>{p.isActive ? 'Yes' : 'No'}</TableCell>
                        <TableCell align="right"><Button size="small" onClick={() => setDlg({ ...p })}>Edit</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
        </CardContent>
      </Card>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="md" fullWidth>
        <DialogTitle>{dlg?.id ? 'Edit' : 'New'} advance policy</DialogTitle>
        <DialogContent dividers>
          {dlg && (
            <Stack spacing={2}>
              <Grid container spacing={2}>{field('name', 'Policy name', { sm: 12, md: 6 })}{toggle('isActive', 'Active')}</Grid>
              <Typography variant="overline" color="text.secondary">Ceilings</Typography>
              <Grid container spacing={2}>{field('maxPercentBasic', 'Max % of basic')}{field('maxPercentNet', 'Max % of net')}{field('maxFixedAmount', 'Max fixed amount')}</Grid>
              <Divider />
              <Typography variant="overline" color="text.secondary">Eligibility gates</Typography>
              <Grid container spacing={2}>
                {field('minServiceMonths', 'Min service (months)')}{field('maxAdvancesPerYear', 'Max advances / year')}{field('waitingPeriodDays', 'Waiting period (days)')}
                {field('minRemainingNet', 'Min remaining net')}
                {toggle('allowDuringProbation', 'Allow during probation')}{toggle('allowWithOutstanding', 'Allow with outstanding')}{toggle('allowDuringNotice', 'Allow during notice')}
              </Grid>
              <Divider />
              <Typography variant="overline" color="text.secondary">Recovery & fees</Typography>
              <Grid container spacing={2}>
                {field('maxRecoveryPeriods', 'Max recovery periods')}{field('adminFeePercent', 'Admin fee %')}{field('adminFeeFixed', 'Admin fee fixed')}
                {toggle('allowOneTimeRecovery', 'Allow one-time')}{toggle('allowMultiPeriodRecovery', 'Allow multi-period')}
              </Grid>
              <Divider />
              <Typography variant="overline" color="text.secondary">Workflow</Typography>
              <Grid container spacing={2}>
                {toggle('requireManager', 'Require manager')}{toggle('requireHr', 'Require HR')}{toggle('requireFinance', 'Require finance')}
                {field('gceoThreshold', 'GCEO threshold (amount)')}
              </Grid>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDlg(null)}>Cancel</Button>
          <Button variant="contained" onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
