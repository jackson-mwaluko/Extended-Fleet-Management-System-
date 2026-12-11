import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, TextField, MenuItem, Button, Table, TableHead, TableRow,
  TableCell, TableBody, Dialog, DialogTitle, DialogContent, DialogActions, Switch, FormControlLabel, Divider, Stack,
  Autocomplete, InputAdornment, IconButton, Tooltip,
} from '@mui/material';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { useEmployeeOptions, empName } from '../payroll/payrollLookups.js';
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

/**
 * HR's percentage of salary for one employee. It replaces the policy's
 * "% of basic" and "% of net" for that person; the fixed maximum still applies.
 */
export function EmployeeLimits() {
  const { toast } = useToast();
  const employees = useEmployeeOptions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dlg, setDlg] = useState(null); // { employee, percent, note, editing }
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/advances/employee-limits', { _silent: true }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/advances/employee-limits/${dlg.employee.id}`, { percent: Number(dlg.percent), note: dlg.note }, { _silent: true });
      toast.success('Limit saved'); setDlg(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the limit'); } finally { setSaving(false); }
  };
  const remove = async (row) => {
    try { await api.delete(`/advances/employee-limits/${row.employeeId}`, { _silent: true }); toast.success(`${row.name} now follows the policy`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not remove the limit'); }
  };

  const taken = new Set(rows.map((r) => r.employeeId));
  const pct = Number(dlg?.percent);
  const ready = dlg?.employee && pct > 0 && pct <= 100;

  return (
    <Card variant="outlined" sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1.5 }}>
          <Box>
            <Typography variant="subtitle1" fontWeight={800}>Limit per employee</Typography>
            <Typography variant="body2" color="text.secondary">How much of their salary one person may take as an advance. This replaces the policy's percentages for them; the policy's fixed maximum still applies.</Typography>
          </Box>
          <Button variant="contained" onClick={() => setDlg({ employee: null, percent: '', note: '' })}>Set a limit</Button>
        </Stack>
        {loading ? <Typography color="text.secondary">Loading…</Typography>
          : rows.length === 0 ? <EmptyState title="Everyone follows the policy" subtitle="Set a limit to give one employee a different percentage." />
            : (
              <Table size="small">
                <TableHead><TableRow>
                  <TableCell>Employee</TableCell><TableCell>Department</TableCell><TableCell align="right">% of salary</TableCell><TableCell>Note</TableCell><TableCell>Set on</TableCell><TableCell align="right" />
                </TableRow></TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.employeeId} hover>
                      <TableCell>{r.name}{r.employeeNo ? ` · ${r.employeeNo}` : ''}</TableCell>
                      <TableCell>{r.department || '—'}</TableCell>
                      <TableCell align="right"><b>{r.percent}%</b></TableCell>
                      <TableCell>{r.note || '—'}</TableCell>
                      <TableCell>{r.setAt ? new Date(r.setAt).toLocaleDateString() : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title="Change"><IconButton size="small" aria-label={`Change limit for ${r.name}`} onClick={() => setDlg({ employee: { id: r.employeeId, firstName: r.name, lastName: '', employeeNo: r.employeeNo }, percent: r.percent, note: r.note || '', editing: true })}><EditIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title="Follow the policy again"><IconButton size="small" aria-label={`Remove limit for ${r.name}`} onClick={() => remove(r)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
      </CardContent>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{dlg?.editing ? 'Change limit' : 'Set a limit for an employee'}</DialogTitle>
        <DialogContent dividers>
          {dlg && (
            <Stack spacing={2}>
              <Autocomplete
                options={employees.filter((e) => !taken.has(e.id) || e.id === dlg.employee?.id)} value={dlg.employee} disabled={dlg.editing}
                getOptionLabel={(e) => `${empName(e)}${e.employeeNo ? ` · ${e.employeeNo}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_e, v) => setDlg({ ...dlg, employee: v })}
                renderInput={(params) => <TextField {...params} label="Employee" size="small" />}
              />
              <TextField label="Most they can take" type="number" size="small" value={dlg.percent} onChange={(e) => setDlg({ ...dlg, percent: e.target.value })}
                inputProps={{ min: 1, max: 100, step: 1 }} InputProps={{ endAdornment: <InputAdornment position="end">% of salary</InputAdornment> }}
                error={dlg.percent !== '' && !(pct > 0 && pct <= 100)} helperText={dlg.percent !== '' && !(pct > 0 && pct <= 100) ? 'Between 1 and 100.' : ' '} />
              <TextField label="Note (optional)" size="small" value={dlg.note} onChange={(e) => setDlg({ ...dlg, note: e.target.value.slice(0, 200) })} placeholder="e.g. Approved by HR committee" />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDlg(null)}>Cancel</Button>
          <Button variant="contained" disabled={!ready || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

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

      <EmployeeLimits />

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
