import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Chip, Alert } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import LockPersonIcon from '@mui/icons-material/LockPersonOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

export default function TreasuryAccess() {
  const { toast } = useToast();
  const [grants, setGrants] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [users, setUsers] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ userId: '', permission: '', companyId: '', reason: '' });

  const load = () => api.get('/treasury/grants').then((r) => setGrants(r.data?.data || [])).catch(() => setGrants([]));
  useEffect(() => {
    load();
    api.get('/treasury/permissions').then((r) => setCatalog(r.data?.data || [])).catch(() => {});
    api.get('/users').then((r) => setUsers(r.data?.data || r.data?.data?.items || [])).catch(() => {});
  }, []);

  const nameFor = (id) => { const u = users.find((x) => x.id === id); return u?.name || u?.fullName || u?.email || id; };

  const create = async () => {
    try { await api.post('/treasury/grants', { ...form, companyId: form.companyId || null }); toast.success('Access granted'); setOpen(false); setForm({ userId: '', permission: '', companyId: '', reason: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const revoke = async (id) => { try { await api.delete(`/treasury/grants/${id}`); toast.success('Revoked'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  return (
    <Box>
      <PageHeader title="Treasury Access" subtitle="Confidential treasury access is granted explicitly — not by system role"
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Grant access</Button>} />

      <Alert severity="info" icon={<LockPersonIcon />} sx={{ mb: 2 }}>
        Bank accounts, balances, payment execution and reversals are separated from system administration. Business and IT roles see treasury only when explicitly granted here. Super Admins have full visibility by configuration.
      </Alert>

      <Card variant="outlined"><CardContent>
        {grants.length === 0 ? <EmptyState title="No grants yet" subtitle="Grant treasury access to designated treasury/finance staff." />
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>User</TableCell><TableCell>Permission</TableCell><TableCell>Scope</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {grants.map((g) => (
                    <TableRow key={g.id}>
                      <TableCell>{nameFor(g.userId)}</TableCell>
                      <TableCell><code>{g.permission}</code></TableCell>
                      <TableCell>{g.companyId ? 'Company' : <Chip size="small" label="Group-wide" />}</TableCell>
                      <TableCell><Chip size="small" color={g.isActive ? 'success' : 'default'} label={g.isActive ? 'Active' : 'Revoked'} /></TableCell>
                      <TableCell align="right">{g.isActive && <Button size="small" color="error" onClick={() => revoke(g.id)}>Revoke</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </CardContent></Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Grant treasury access</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="User" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
            {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name || u.fullName || u.email}</MenuItem>)}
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
