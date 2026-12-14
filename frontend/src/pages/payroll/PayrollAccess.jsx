import { useEffect, useState } from 'react';
import { Box, Card, Table, TableHead, TableRow, TableCell, TableBody, Button, DialogContent, TextField, MenuItem, Alert } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import LockPersonIcon from '@mui/icons-material/LockPersonOutlined';
import ActiveIcon from '@mui/icons-material/VerifiedUserOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import GroupIcon from '@mui/icons-material/PublicOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Foot, HR, HrPageHeader, Kpi, Pill, fit, hrButtonSx, hrFieldSx, hrPanel, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PayEmpty, dialogPaper, dialogTitleSx } from './payrollUi.jsx';

export default function PayrollAccess() {
  const { toast } = useToast();
  const [grants, setGrants] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [users, setUsers] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ userId: '', permission: '', companyId: '', reason: '' });

  const load = () => api.get('/payroll/grants').then((r) => setGrants(r.data?.data || [])).catch(() => setGrants([]));
  useEffect(() => {
    load();
    api.get('/payroll/permissions').then((r) => setCatalog(r.data?.data || [])).catch(() => {});
    api.get('/users').then((r) => setUsers(r.data?.data || r.data?.data?.items || [])).catch(() => {});
  }, []);

  const create = async () => {
    try { await api.post('/payroll/grants', { ...form, companyId: form.companyId || null }); toast.success('Access granted'); setOpen(false); setForm({ userId: '', permission: '', companyId: '', reason: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const revoke = async (id) => { try { await api.delete(`/payroll/grants/${id}`); toast.success('Revoked'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const active = grants.filter((g) => g.isActive);
  const people = new Set(active.map((g) => g.userId)).size;
  const groupWide = active.filter((g) => !g.companyId).length;

  return (
    <Box>
      <HrPageHeader icon={LockPersonIcon} title="Payroll Access" subtitle="Confidential payroll access is granted explicitly — not by system role"
        actions={<Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setOpen(true)}>Grant access</Button>} />

      <Box sx={fit(220)}>
        <Kpi icon={ActiveIcon} color={HR.green} label="Active grants" value={active.length}><Foot>{`${grants.length - active.length} revoked`}</Foot></Kpi>
        <Kpi icon={PeopleIcon} color={HR.primary} label="People with access" value={people}><Foot>Holding at least one active grant</Foot></Kpi>
        <Kpi icon={GroupIcon} color={HR.blue} label="Group-wide grants" value={groupWide}><Foot>Not limited to one company</Foot></Kpi>
      </Box>

      <Alert severity="info" icon={<LockPersonIcon />} sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>
        Payroll, salary, bank and statutory access is separated from system administration. Business roles see payroll only when explicitly granted here. Super Admins have full visibility by configuration.
      </Alert>

      <Card sx={{ ...hrPanel, height: 'auto' }}>
        {grants.length === 0 ? <PayEmpty icon={LockPersonIcon} title="No grants yet" subtitle="Grant payroll access to designated payroll/finance staff." />
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>User</TableCell><TableCell>Permission</TableCell><TableCell>Scope</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {grants.map((g) => (
                    <TableRow key={g.id} hover>
                      <TableCell sx={{ fontWeight: 700 }}>{users.find((u) => u.id === g.userId)?.name || users.find((u) => u.id === g.userId)?.email || g.userId}</TableCell>
                      <TableCell><Box component="code" sx={{ fontSize: TYPE.small, px: 0.75, py: 0.25, borderRadius: '6px', bgcolor: 'action.hover' }}>{g.permission}</Box></TableCell>
                      <TableCell>{g.companyId ? 'Company' : <Pill tone="primary">Group-wide</Pill>}</TableCell>
                      <TableCell><Pill tone={g.isActive ? 'success' : 'error'}>{g.isActive ? 'Active' : 'Revoked'}</Pill></TableCell>
                      <TableCell align="right">{g.isActive && <Button size="small" color="error" sx={{ ...hrButtonSx, height: 32, fontSize: TYPE.small }} onClick={() => revoke(g.id)}>Revoke</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" PaperProps={dialogPaper}>
        <DialogTitle sx={dialogTitleSx}>Grant payroll access</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="User" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} sx={hrFieldSx}>
            {users.map((u) => <MenuItem key={u.id} value={u.id} sx={{ fontSize: TYPE.body }}>{u.name || u.email}</MenuItem>)}
          </TextField>
          <TextField select fullWidth margin="normal" label="Permission" value={form.permission} onChange={(e) => setForm({ ...form, permission: e.target.value })} sx={hrFieldSx}>
            {catalog.map((p) => <MenuItem key={p.key} value={p.key} sx={{ fontSize: TYPE.body, whiteSpace: 'normal' }}>{p.key} — {p.description}</MenuItem>)}
          </TextField>
          <TextField fullWidth margin="normal" label="Company ID (blank = group-wide)" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} sx={hrFieldSx} />
          <TextField fullWidth margin="normal" label="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} sx={hrFieldSx} />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" sx={hrButtonSx} disabled={!form.userId || !form.permission} onClick={create}>Grant</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
