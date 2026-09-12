import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Chip, Stack, Alert } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import LockPersonIcon from '@mui/icons-material/LockPersonOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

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
    try { await api.post('/payroll/grants', { ...form, companyId: form.companyId || null }); toast('Access granted', 'success'); setOpen(false); setForm({ userId: '', permission: '', companyId: '', reason: '' }); load(); }
    catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); }
  };
  const revoke = async (id) => { try { await api.delete(`/payroll/grants/${id}`); toast('Revoked', 'success'); load(); } catch (e) { toast(e.response?.data?.message || 'Failed', 'error'); } };

  return (
    <Box>
      <PageHeader title="Payroll Access" subtitle="Confidential payroll access is granted explicitly — not by system role"
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Grant access</Button>} />

      <Alert severity="info" icon={<LockPersonIcon />} sx={{ mb: 2 }}>
        Payroll, salary, bank and statutory access is separated from system administration. Business roles see payroll only when explicitly granted here. Super Admins have full visibility by configuration.
      </Alert>

      <Card variant="outlined">
        <CardContent>
          {grants.length === 0 ? <EmptyState title="No grants yet" subtitle="Grant payroll access to designated payroll/finance staff." />
            : (
              <Table size="small">
                <TableHead><TableRow><TableCell>User</TableCell><TableCell>Permission</TableCell><TableCell>Scope</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {grants.map((g) => (
                    <TableRow key={g.id}>
                      <TableCell>{users.find((u) => u.id === g.userId)?.name || users.find((u) => u.id === g.userId)?.email || g.userId}</TableCell>
                      <TableCell><code>{g.permission}</code></TableCell>
                      <TableCell>{g.companyId ? 'Company' : <Chip size="small" label="Group-wide" />}</TableCell>
                      <TableCell><Chip size="small" color={g.isActive ? 'success' : 'default'} label={g.isActive ? 'Active' : 'Revoked'} /></TableCell>
                      <TableCell align="right">{g.isActive && <Button size="small" color="error" onClick={() => revoke(g.id)}>Revoke</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
        </CardContent>
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Grant payroll access</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="User" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
            {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name || u.email}</MenuItem>)}
          </TextField>
          <TextField select fullWidth margin="normal" label="Permission" value={form.permission} onChange={(e) => setForm({ ...form, permission: e.target.value })}>
            {catalog.map((p) => <MenuItem key={p.key} value={p.key}>{p.key} — {p.description}</MenuItem>)}
          </TextField>
          <TextField fullWidth margin="normal" label="Company ID (blank = group-wide)" value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} />
          <TextField fullWidth margin="normal" label="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.userId || !form.permission} onClick={create}>Grant</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
