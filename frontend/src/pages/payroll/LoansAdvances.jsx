import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Chip, Tabs, Tab } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const money = (n) => Number(n || 0).toLocaleString();
const name = (e, id) => (e ? `${e.firstName} ${e.lastName}` : id);

export default function LoansAdvances() {
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [tab, setTab] = useState(0);
  const [loans, setLoans] = useState([]);
  const [advances, setAdvances] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', type: 'INTEREST_FREE', principal: '', amount: '', installment: '' });

  const load = () => {
    api.get('/payroll/loans').then((r) => setLoans(r.data?.data || [])).catch(() => {});
    api.get('/payroll/advances').then((r) => setAdvances(r.data?.data || [])).catch(() => {});
  };
  useEffect(load, []);

  const create = async () => {
    try {
      if (tab === 0) await api.post('/payroll/loans', { employeeId: form.employeeId, type: form.type, principal: form.principal, installment: form.installment });
      else await api.post('/payroll/advances', { employeeId: form.employeeId, amount: form.amount, installment: form.installment });
      toast('Created', 'success'); setOpen(false); setForm({ employeeId: '', type: 'INTEREST_FREE', principal: '', amount: '', installment: '' }); load();
    } catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); }
  };

  return (
    <Box>
      <PageHeader title="Loans & Advances" subtitle="Staff loans and salary advances recovered through payroll"
        action={can('payroll.salary.manage') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New {tab === 0 ? 'loan' : 'advance'}</Button>} />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ px: 2, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
          <Tab label={`Loans (${loans.length})`} /><Tab label={`Advances (${advances.length})`} />
        </Tabs>
        <CardContent>
          {tab === 0 ? (
            loans.length === 0 ? <EmptyState title="No loans" />
              : <Table size="small"><TableHead><TableRow><TableCell>Ref</TableCell><TableCell>Employee</TableCell><TableCell>Type</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Installment</TableCell><TableCell align="right">Outstanding</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{loans.map((l) => <TableRow key={l.id}><TableCell>{l.reference}</TableCell><TableCell>{name(l.employee, l.employeeId)}</TableCell><TableCell>{l.type}</TableCell><TableCell align="right">{money(l.principal)}</TableCell><TableCell align="right">{money(l.installment)}</TableCell><TableCell align="right"><b>{money(l.outstanding)}</b></TableCell><TableCell><Chip size="small" label={l.status} /></TableCell></TableRow>)}</TableBody></Table>
          ) : (
            advances.length === 0 ? <EmptyState title="No advances" />
              : <Table size="small"><TableHead><TableRow><TableCell>Ref</TableCell><TableCell>Employee</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Installment</TableCell><TableCell align="right">Outstanding</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{advances.map((a) => <TableRow key={a.id}><TableCell>{a.reference}</TableCell><TableCell>{name(a.employee, a.employeeId)}</TableCell><TableCell align="right">{money(a.amount)}</TableCell><TableCell align="right">{money(a.installment)}</TableCell><TableCell align="right"><b>{money(a.outstanding)}</b></TableCell><TableCell><Chip size="small" label={a.status} /></TableCell></TableRow>)}</TableBody></Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>New {tab === 0 ? 'loan' : 'salary advance'}</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Employee ID" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
          {tab === 0 && <TextField select fullWidth margin="normal" label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{['INTEREST_FREE', 'FLAT_RATE', 'REDUCING_BALANCE'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>}
          <TextField fullWidth margin="normal" type="number" label={tab === 0 ? 'Principal' : 'Amount'} value={tab === 0 ? form.principal : form.amount} onChange={(e) => setForm({ ...form, [tab === 0 ? 'principal' : 'amount']: e.target.value })} />
          <TextField fullWidth margin="normal" type="number" label="Monthly installment" value={form.installment} onChange={(e) => setForm({ ...form, installment: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={create}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
