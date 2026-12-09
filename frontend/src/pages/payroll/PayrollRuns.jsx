import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Autocomplete, Box, Button, Card, CardContent, Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Stack, Typography, Table, TableHead, TableRow, TableCell, TableBody } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { useEmployeeOptions, useDepartments, empName } from './payrollLookups.js';

const money = (n) => Number(n || 0).toLocaleString();
const CATEGORIES = ['NORMAL_STAFF', 'DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_STAFF', 'MECHANIC', 'CASUAL_WORKER', 'MANAGEMENT', 'EXECUTIVE'];
const SCOPES = [['COMPANY', 'Whole company'], ['CATEGORY', 'One category'], ['DEPARTMENT', 'One department'], ['EMPLOYEES', 'Named employees']];
const scopeText = (r) => (r.employeeIds?.length ? `${r.employeeIds.length} named` : r.departmentId ? 'Department' : r.category ? r.category.replaceAll('_', ' ') : 'Whole company');

export default function PayrollRuns() {
  const nav = useNavigate();
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [runs, setRuns] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [runOpen, setRunOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [form, setForm] = useState({ periodId: '', scope: 'COMPANY', category: '', departmentId: '', employees: [] });
  const employees = useEmployeeOptions();
  const departments = useDepartments();
  const [pform, setPform] = useState({ name: '', periodCode: '', startDate: '', endDate: '', payDate: '' });

  const load = () => {
    api.get('/payroll/runs').then((r) => setRuns(r.data?.data || [])).catch(() => {});
    api.get('/payroll/periods').then((r) => setPeriods(r.data?.data || [])).catch(() => {});
  };
  useEffect(load, []);

  const createPeriod = async () => {
    try { await api.post('/payroll/periods', pform); toast.success('Period created'); setPeriodOpen(false); setPform({ name: '', periodCode: '', startDate: '', endDate: '', payDate: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const createRun = async () => {
    const body = { periodId: form.periodId };
    if (form.scope === 'CATEGORY') body.category = form.category;
    if (form.scope === 'DEPARTMENT') body.departmentId = form.departmentId;
    if (form.scope === 'EMPLOYEES') body.employeeIds = form.employees.map((e) => e.id);
    try { const r = await api.post('/payroll/runs', body); toast.success('Run created'); setRunOpen(false); nav(`/payroll/runs/${r.data.data.id}`); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <Box>
      <PageHeader title="Payroll Runs" subtitle="Create, calculate and process payroll periods"
        action={can('payroll.run.create') && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setPeriodOpen(true)}>New Period</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setRunOpen(true)}>New Run</Button>
          </Stack>
        )} />

      <Card variant="outlined">
        <CardContent>
          {runs.length === 0 ? <EmptyState title="No runs yet" subtitle="Create a payroll period, then a run." />
            : (
              <Table size="small">
                <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Covers</TableCell><TableCell align="right">Employees</TableCell><TableCell align="right">Gross</TableCell><TableCell align="right">Net</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {runs.map((r) => (
                    <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/payroll/runs/${r.id}`)}>
                      <TableCell>{r.reference}</TableCell>
                      <TableCell>{scopeText(r)}</TableCell>
                      <TableCell align="right">{r.employeeCount}</TableCell>
                      <TableCell align="right">{money(r.totalGross)}</TableCell>
                      <TableCell align="right">{money(r.totalNet)}</TableCell>
                      <TableCell><Chip size="small" label={r.status.replaceAll('_', ' ')} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
        </CardContent>
      </Card>

      <Dialog open={runOpen} onClose={() => setRunOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>New payroll run</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="Period" value={form.periodId} onChange={(e) => setForm({ ...form, periodId: e.target.value })}>
            {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.periodCode})</MenuItem>)}
          </TextField>
          <TextField select fullWidth margin="normal" label="Process" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
            {SCOPES.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}
          </TextField>
          {form.scope === 'CATEGORY' && (
            <TextField select fullWidth margin="normal" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{c.replaceAll('_', ' ')}</MenuItem>)}
            </TextField>
          )}
          {form.scope === 'DEPARTMENT' && (
            <TextField select fullWidth margin="normal" label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
              {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
          )}
          {form.scope === 'EMPLOYEES' && (
            <Autocomplete multiple options={employees} value={form.employees} onChange={(_e, v) => setForm({ ...form, employees: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} margin="normal" label="Employees" />} />
          )}
          <Typography variant="caption" color="text.secondary">Anyone already in another payroll for this period is left out, so nobody is paid twice.</Typography>
        </DialogContent>
        <DialogActions><Button onClick={() => setRunOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.periodId || (form.scope === 'CATEGORY' && !form.category) || (form.scope === 'DEPARTMENT' && !form.departmentId) || (form.scope === 'EMPLOYEES' && !form.employees.length)} onClick={createRun}>Create</Button></DialogActions>
      </Dialog>

      <Dialog open={periodOpen} onClose={() => setPeriodOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>New payroll period</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Name" placeholder="January 2026" value={pform.name} onChange={(e) => setPform({ ...pform, name: e.target.value })} />
          <TextField fullWidth margin="normal" label="Period code" placeholder="2026-01" value={pform.periodCode} onChange={(e) => setPform({ ...pform, periodCode: e.target.value })} />
          <TextField fullWidth margin="normal" type="date" label="Start" InputLabelProps={{ shrink: true }} value={pform.startDate} onChange={(e) => setPform({ ...pform, startDate: e.target.value })} />
          <TextField fullWidth margin="normal" type="date" label="End" InputLabelProps={{ shrink: true }} value={pform.endDate} onChange={(e) => setPform({ ...pform, endDate: e.target.value })} />
          <TextField fullWidth margin="normal" type="date" label="Pay date" InputLabelProps={{ shrink: true }} value={pform.payDate} onChange={(e) => setPform({ ...pform, payDate: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setPeriodOpen(false)}>Cancel</Button><Button variant="contained" disabled={!pform.periodCode || !pform.startDate || !pform.endDate} onClick={createPeriod}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
