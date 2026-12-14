/*
 * TC Teams: Transport Coordinators who share their trucks.
 *
 * Every member of a team sees and runs every member's trucks and drivers
 * (trips, loading, fuel, fines, overstay…). Each truck keeps its own TC for
 * capacity, reports and handovers. A TC is in one team at most.
 * Set up here by Transport / Operations Managers. Reads /fleet/coordinator-teams.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, DialogContent, IconButton, Stack, Switch, TextField, Tooltip, Typography, FormControlLabel,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { pageSx } from './_ui.jsx';

const blank = { id: null, name: '', memberIds: [], isActive: true };

export default function CoordinatorTeams() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    try { const r = await api.get('/fleet/coordinator-teams', { _silent: true }); setData(r.data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load coordinator teams'); setData({ teams: [], coordinators: [] }); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const coordinators = data?.coordinators || [];
  const teamOf = new Map((data?.teams || []).flatMap((t) => t.members.map((m) => [m.employeeId, t])));

  const save = async () => {
    setSaving(true);
    try {
      const body = { name: form.name, memberIds: form.memberIds, isActive: form.isActive };
      if (form.id) await api.patch(`/fleet/coordinator-teams/${form.id}`, body, { _silent: true });
      else await api.post('/fleet/coordinator-teams', body, { _silent: true });
      toast.success(form.id ? 'Team updated' : 'Team created: its coordinators now share their trucks');
      setForm(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the team'); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    try { await api.delete(`/fleet/coordinator-teams/${removing.id}`, { _silent: true }); toast.success('Team removed: each coordinator keeps their own trucks'); setRemoving(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not remove the team'); }
  };

  return (
    <Box sx={pageSx}>
      <PageTitle icon={GroupsIcon} title="TC Teams" lede="Transport Coordinators who share their trucks: everyone in a team sees and runs every member's trucks and drivers.">
        <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setForm({ ...blank })} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>New team</Button>
      </PageTitle>

      <Alert severity="info" sx={{ borderRadius: '14px', mb: 2 }}>
        Each truck still belongs to its own coordinator (for capacity, reports and handovers). A coordinator can be in one team only. Removing a team ends the sharing; nobody loses their own trucks.
      </Alert>

      {!data ? <Typography sx={{ color: 'text.secondary' }}>Loading…</Typography> : !data.teams.length ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 6, textAlign: 'center', borderRadius: '20px', border: '1px dashed', borderColor: 'divider', bgcolor: 'background.paper' }}>
          <GroupsIcon sx={{ fontSize: 40, color: 'text.disabled' }} />
          <Typography sx={{ fontWeight: 800 }}>No coordinator teams yet</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 460 }}>Create a team to let two or more coordinators look after their trucks together.</Typography>
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setForm({ ...blank })} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>New team</Button>
        </Stack>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } }}>
          {data.teams.map((t) => (
            <Box key={t.id} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', opacity: t.isActive ? 1 : 0.6 }}>
              <Stack direction="row" spacing={1.25} alignItems="center">
                <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.1) }}><GroupsIcon /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 900 }} noWrap>{t.name}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{t.members.length} coordinators · {t.trucks} trucks shared{t.isActive ? '' : ' · paused'}</Typography>
                </Box>
                <Tooltip title="Edit team"><IconButton aria-label={`Edit ${t.name}`} onClick={() => setForm({ id: t.id, name: t.name, memberIds: t.members.map((m) => m.employeeId), isActive: t.isActive })}><EditIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title="Remove team"><IconButton aria-label={`Remove ${t.name}`} onClick={() => setRemoving(t)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
              </Stack>
              <Stack spacing={0.75} sx={{ mt: 1.5 }}>
                {t.members.map((m) => (
                  <Stack key={m.employeeId} direction="row" alignItems="center" spacing={1} sx={{ px: 1.25, py: 0.75, borderRadius: '12px', bgcolor: (th) => alpha(th.palette.text.primary, 0.03) }}>
                    <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 750 }} noWrap>{m.name}</Typography>
                    <Chip size="small" icon={<LocalShippingIcon />} label={`${m.trucks} own`} variant="outlined" />
                  </Stack>
                ))}
              </Stack>
            </Box>
          ))}
        </Box>
      )}

      <Dialog open={!!form} onClose={() => !saving && setForm(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{form?.id ? 'Edit team' : 'New coordinator team'}</DialogTitle>
        {form && (
          <DialogContent dividers>
            <Stack spacing={2} sx={{ pt: 0.5 }}>
              <TextField label="Team name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Dar North team" fullWidth />
              <Autocomplete
                multiple
                options={coordinators}
                value={coordinators.filter((c) => form.memberIds.includes(c.employeeId))}
                onChange={(_e, v) => setForm({ ...form, memberIds: v.map((c) => c.employeeId) })}
                getOptionLabel={(c) => c.name}
                isOptionEqualToValue={(a, b) => a.employeeId === b.employeeId}
                getOptionDisabled={(c) => { const t = teamOf.get(c.employeeId); return Boolean(t && t.id !== form.id); }}
                renderOption={(props, c) => {
                  const t = teamOf.get(c.employeeId);
                  return <li {...props} key={c.employeeId}><Box><Typography sx={{ fontSize: 14 }}>{c.name}</Typography>{t && t.id !== form.id && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Already in {t.name}</Typography>}</Box></li>;
                }}
                renderInput={(params) => <TextField {...params} label="Coordinators (2 or more)" helperText="They will all see and run each other's trucks and drivers." />}
              />
              {form.id && <FormControlLabel control={<Switch checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />} label={form.isActive ? 'Sharing is on' : 'Sharing is paused'} />}
            </Stack>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setForm(null)} disabled={saving}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} disabled={saving || !form?.name?.trim() || (form?.memberIds?.length || 0) < 2}>{saving ? 'Saving…' : 'Save team'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!removing} onClose={() => setRemoving(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Remove {removing?.name}?</DialogTitle>
        <DialogContent><Typography>The coordinators stop sharing trucks. Each keeps their own trucks and drivers.</Typography></DialogContent>
        <DialogActions><Button onClick={() => setRemoving(null)}>Cancel</Button><Button color="error" variant="contained" disableElevation onClick={remove}>Remove team</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
