import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const money = (n) => Number(n || 0).toLocaleString();

export default function SalaryStructures() {
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [structures, setStructures] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', basicSalary: '', effectiveFrom: '' });

  const load = () => api.get('/payroll/salary-structures').then((r) => setStructures(r.data?.data || [])).catch(() => setStructures([]));
  useEffect(load, []);

  const create = async () => {
    try { await api.post('/payroll/salary-structures', form); toast('Salary structure created', 'success'); setOpen(false); setForm({ employeeId: '', basicSalary: '', effectiveFrom: '' }); load(); }
    catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); }
  };

  return (
    <Box>
      <PageHeader title="Salary Structures" subtitle="Confidential — effective-dated basic pay and components"
        action={can('payroll.salary.manage') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New structure</Button>} />
      <Card variant="outlined"><CardContent>
        {structures.length === 0 ? <EmptyState title="No salary structures" subtitle="Add a structure or run the payroll seed for samples." />
          : (
            <Table size="small">
              <TableHead><TableRow><TableCell>Employee</TableCell><TableCell align="right">Basic</TableCell><TableCell>Effective from</TableCell><TableCell>Active</TableCell><TableCell align="right">Components</TableCell></TableRow></TableHead>
              <TableBody>
                {structures.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>{s.employee ? `${s.employee.firstName} ${s.employee.lastName}` : s.employeeId}</TableCell>
                    <TableCell align="right"><b>{money(s.basicSalary)}</b></TableCell>
                    <TableCell>{new Date(s.effectiveFrom).toLocaleDateString()}</TableCell>
                    <TableCell>{s.isActive ? 'Yes' : 'No'}</TableCell>
                    <TableCell align="right">{s.components?.length || 0}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
      </CardContent></Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>New salary structure</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Employee ID" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
          <TextField fullWidth margin="normal" type="number" label="Basic salary (TZS)" value={form.basicSalary} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} />
          <TextField fullWidth margin="normal" type="date" label="Effective from" InputLabelProps={{ shrink: true }} value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.employeeId || !form.basicSalary || !form.effectiveFrom} onClick={create}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
