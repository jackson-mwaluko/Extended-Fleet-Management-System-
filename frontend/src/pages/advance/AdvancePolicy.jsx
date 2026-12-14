import { useEffect, useState, useCallback } from 'react';
import {
  Box, Grid, Typography, TextField, Button, Table, TableHead, TableRow, TableCell, TableBody, DialogContent, Switch, FormControlLabel, Divider, Stack, Autocomplete, InputAdornment, IconButton, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import EditIcon from '@mui/icons-material/EditOutlined';
import PolicyIcon from '@mui/icons-material/GavelRounded';
import RuleIcon from '@mui/icons-material/RuleRounded';
import ActiveIcon from '@mui/icons-material/CheckCircleOutline';
import PercentIcon from '@mui/icons-material/PercentRounded';
import CeilingIcon from '@mui/icons-material/PaymentsOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { useEmployeeOptions, empName } from '../payroll/payrollLookups.js';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  Empty, Foot, HR, HrPageHeader, HrPanel, Kpi, PanelTitle, Pill, fit, hrButtonSx, hrFieldSx, hrTableSx,
} from '../../components/hr/hrUi.jsx';

const BLANK = {
  name: 'Default advance policy', isActive: true,
  maxPercentBasic: 50, maxPercentNet: 40, maxFixedAmount: 1000000,
  minServiceMonths: 6, maxAdvancesPerYear: 2, waitingPeriodDays: 30,
  allowDuringProbation: false, allowWithOutstanding: false, allowDuringNotice: false, minRemainingNet: 100000,
  allowOneTimeRecovery: true, allowMultiPeriodRecovery: true, maxRecoveryPeriods: 6,
  adminFeePercent: 0, adminFeeFixed: 0, requireManager: true, requireHr: true, requireFinance: true, gceoThreshold: 5000000,
};
const NUM = ['maxPercentBasic', 'maxPercentNet', 'maxFixedAmount', 'minServiceMonths', 'maxAdvancesPerYear', 'waitingPeriodDays', 'minRemainingNet', 'maxRecoveryPeriods', 'adminFeePercent', 'adminFeeFixed', 'gceoThreshold'];
const body = { fontSize: TYPE.body };
const groupSx = { fontSize: TYPE.tiny, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' };
const dialogPaper = { sx: { borderRadius: '16px' } };
/** A quiet empty card: a title and a line under it. */
function Nothing({ title, subtitle }) {
  return (
    <Box sx={{ py: 2, textAlign: 'center' }}>
      <Typography component="h3" sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{title}</Typography>
      <Empty>{subtitle}</Empty>
    </Box>
  );
}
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
    <HrPanel
      icon={PersonIcon}
      title="Limit per employee"
      subtitle="How much of their salary one person may take as an advance. This replaces the policy's percentages for them; the policy's fixed maximum still applies."
      action={<Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setDlg({ employee: null, percent: '', note: '' })}>Set a limit</Button>}
      sx={{ mt: 2, height: 'auto' }}
    >
        {loading ? <Typography color="text.secondary" sx={body}>Loading…</Typography>
          : rows.length === 0 ? <Nothing title="Everyone follows the policy" subtitle="Set a limit to give one employee a different percentage." />
            : (
              <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={{ ...hrTableSx, minWidth: 640 }}>
                <TableHead><TableRow>
                  <TableCell>Employee</TableCell><TableCell>Department</TableCell><TableCell align="right">% of salary</TableCell><TableCell>Note</TableCell><TableCell>Set on</TableCell><TableCell align="right" />
                </TableRow></TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.employeeId} hover>
                      <TableCell>{r.name}{r.employeeNo ? ` · ${r.employeeNo}` : ''}</TableCell>
                      <TableCell>{r.department || '—'}</TableCell>
                      <TableCell align="right"><Pill tone="primary">{`${r.percent}%`}</Pill></TableCell>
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
              </Box>
            )}

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="xs" fullWidth PaperProps={dialogPaper}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{dlg?.editing ? 'Change limit' : 'Set a limit for an employee'}</DialogTitle>
        <DialogContent dividers>
          {dlg && (
            <Stack spacing={2}>
              <Autocomplete
                options={employees.filter((e) => !taken.has(e.id) || e.id === dlg.employee?.id)} value={dlg.employee} disabled={dlg.editing}
                getOptionLabel={(e) => `${empName(e)}${e.employeeNo ? ` · ${e.employeeNo}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_e, v) => setDlg({ ...dlg, employee: v })}
                renderInput={(params) => <TextField {...params} label="Employee" size="small" sx={hrFieldSx} />}
              />
              <TextField label="Most they can take" type="number" size="small" sx={hrFieldSx} value={dlg.percent} onChange={(e) => setDlg({ ...dlg, percent: e.target.value })}
                inputProps={{ min: 1, max: 100, step: 1 }} InputProps={{ endAdornment: <InputAdornment position="end" disableTypography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>% of salary</InputAdornment> }}
                error={dlg.percent !== '' && !(pct > 0 && pct <= 100)} helperText={dlg.percent !== '' && !(pct > 0 && pct <= 100) ? 'Between 1 and 100.' : ' '} />
              <TextField label="Note (optional)" size="small" sx={hrFieldSx} value={dlg.note} onChange={(e) => setDlg({ ...dlg, note: e.target.value.slice(0, 200) })} placeholder="e.g. Approved by HR committee" />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button sx={hrButtonSx} onClick={() => setDlg(null)}>Cancel</Button>
          <Button variant="contained" sx={hrButtonSx} disabled={!ready || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </HrPanel>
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
      <TextField label={label} size="small" sx={hrFieldSx} type={NUM.includes(k) ? 'number' : 'text'} value={dlg[k] ?? ''} onChange={(e) => setDlg({ ...dlg, [k]: e.target.value })} fullWidth {...props} />
    </Grid>
  );
  const toggle = (k, label) => (
    <Grid item xs={12} sm={6} md={4}>
      <FormControlLabel control={<Switch checked={!!dlg[k]} onChange={(e) => setDlg({ ...dlg, [k]: e.target.checked })} />} label={label} componentsProps={{ typography: { sx: body } }} />
    </Grid>
  );

  const active = rows.filter((p) => p.isActive);
  const most = (k) => Math.max(0, ...active.map((p) => Number(p[k]) || 0));

  return (
    <Box>
      <HrPageHeader
        icon={PolicyIcon}
        title="Advance Policy"
        subtitle="Ceilings, eligibility gates, recovery and workflow rules"
        actions={<Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setDlg({ ...BLANK })}>New policy</Button>}
      />

      {!loading && rows.length > 0 && (
        <Box sx={fit(220)}>
          <Kpi icon={RuleIcon} color={HR.primary} label="Policies" value={rows.length} />
          <Kpi icon={ActiveIcon} color={HR.green} label="Active Policies" value={active.length}>
            <Foot>{rows.length - active.length ? `${rows.length - active.length} switched off` : 'All switched on'}</Foot>
          </Kpi>
          <Kpi icon={PercentIcon} color={HR.blue} label="Highest % of Basic" value={`${most('maxPercentBasic')}%`}>
            <Foot>Across active policies</Foot>
          </Kpi>
          <Kpi icon={CeilingIcon} color={HR.orange} label="Highest Fixed Ceiling" value={most('maxFixedAmount').toLocaleString()}>
            <Foot>{`Up to ${most('maxRecoveryPeriods')} recovery periods`}</Foot>
          </Kpi>
        </Box>
      )}

      <HrPanel icon={RuleIcon} title="All Policies" subtitle="The rule set used when an employee asks for an advance." sx={{ height: 'auto' }}>
          {loading ? <Typography color="text.secondary" sx={body}>Loading…</Typography>
            : rows.length === 0 ? <Nothing title="No policies yet" subtitle="Create a policy to enable salary advances." />
              : (
                <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ ...hrTableSx, minWidth: 720 }}>
                  <TableHead><TableRow>
                    <TableCell>Name</TableCell><TableCell align="right">% Basic</TableCell><TableCell align="right">% Net</TableCell>
                    <TableCell align="right">Max fixed</TableCell><TableCell align="right">Min service</TableCell><TableCell align="right">Max recov.</TableCell>
                    <TableCell>Active</TableCell><TableCell align="right" />
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell sx={{ fontWeight: 750 }}>{p.name}{p.companyId ? '' : ' (global)'}</TableCell>
                        <TableCell align="right">{p.maxPercentBasic ?? '—'}</TableCell>
                        <TableCell align="right">{p.maxPercentNet ?? '—'}</TableCell>
                        <TableCell align="right">{Number(p.maxFixedAmount || 0).toLocaleString()}</TableCell>
                        <TableCell align="right">{p.minServiceMonths}m</TableCell>
                        <TableCell align="right">{p.maxRecoveryPeriods}</TableCell>
                        <TableCell><Pill tone={p.isActive ? 'success' : 'info'}>{p.isActive ? 'Yes' : 'No'}</Pill></TableCell>
                        <TableCell align="right"><Button size="small" startIcon={<EditIcon />} sx={{ ...hrButtonSx, height: 32 }} onClick={() => setDlg({ ...p })}>Edit</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </Box>
              )}
      </HrPanel>

      <EmployeeLimits />

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="md" fullWidth PaperProps={dialogPaper}>
        <DialogTitle component="div" sx={{ pb: 1 }}><PanelTitle icon={PolicyIcon} title={`${dlg?.id ? 'Edit' : 'New'} advance policy`} /></DialogTitle>
        <DialogContent dividers>
          {dlg && (
            <Stack spacing={2}>
              <Grid container spacing={2}>{field('name', 'Policy name', { sm: 12, md: 6 })}{toggle('isActive', 'Active')}</Grid>
              <Typography sx={groupSx}>Ceilings</Typography>
              <Grid container spacing={2}>{field('maxPercentBasic', 'Max % of basic')}{field('maxPercentNet', 'Max % of net')}{field('maxFixedAmount', 'Max fixed amount')}</Grid>
              <Divider />
              <Typography sx={groupSx}>Eligibility gates</Typography>
              <Grid container spacing={2}>
                {field('minServiceMonths', 'Min service (months)')}{field('maxAdvancesPerYear', 'Max advances / year')}{field('waitingPeriodDays', 'Waiting period (days)')}
                {field('minRemainingNet', 'Min remaining net')}
                {toggle('allowDuringProbation', 'Allow during probation')}{toggle('allowWithOutstanding', 'Allow with outstanding')}{toggle('allowDuringNotice', 'Allow during notice')}
              </Grid>
              <Divider />
              <Typography sx={groupSx}>Recovery & fees</Typography>
              <Grid container spacing={2}>
                {field('maxRecoveryPeriods', 'Max recovery periods')}{field('adminFeePercent', 'Admin fee %')}{field('adminFeeFixed', 'Admin fee fixed')}
                {toggle('allowOneTimeRecovery', 'Allow one-time')}{toggle('allowMultiPeriodRecovery', 'Allow multi-period')}
              </Grid>
              <Divider />
              <Typography sx={groupSx}>Workflow</Typography>
              <Grid container spacing={2}>
                {toggle('requireManager', 'Require manager')}{toggle('requireHr', 'Require HR')}{toggle('requireFinance', 'Require finance')}
                {field('gceoThreshold', 'GCEO threshold (amount)')}
              </Grid>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button sx={hrButtonSx} onClick={() => setDlg(null)}>Cancel</Button>
          <Button variant="contained" sx={hrButtonSx} onClick={save}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
