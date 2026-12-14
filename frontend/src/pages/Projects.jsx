import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Stack, LinearProgress, Chip, Avatar, Button, DialogContent, TextField, MenuItem, Skeleton, ToggleButton, ToggleButtonGroup, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import ViewKanbanIcon from '@mui/icons-material/ViewKanbanOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';
import { api } from '../api/client.js';
import { StatusChip, EmptyState } from '../components/common/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { AppDatePicker } from '../components/common/DatePickers.jsx';
import { IctShell, IctStatStrip, IctDeskTable, ictPanelSx, ictActionBtnSx } from './ict/_ui.jsx';

const COLUMNS = [
  { key: 'PLANNING', label: 'Planning', color: '#8b5cf6' },
  { key: 'ACTIVE', label: 'Active', color: '#3b82f6' },
  { key: 'ON_HOLD', label: 'On hold', color: '#f59e0b' },
  { key: 'COMPLETED', label: 'Completed', color: '#22c55e' },
  { key: 'CANCELLED', label: 'Cancelled', color: '#ef4444' },
];
const STATUS_LIST = COLUMNS.map((c) => c.key);
const initials = (u) => (u ? `${u.firstName?.[0] || ''}${u.lastName?.[0] || ''}`.toUpperCase() : '');
const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 700 };
const boardHeight = { height: 'calc(100vh - 188px)', minHeight: 360 };

export default function Projects() {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN');

  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState(() => localStorage.getItem('fleetops.projectView') || 'board');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', code: '', status: 'PLANNING', startDate: '', endDate: '' });
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/projects'); setProjects(data.data); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const setViewPref = (v) => { if (v) { setView(v); localStorage.setItem('fleetops.projectView', v); } };

  const create = async () => {
    setSaving(true);
    try { const { data } = await api.post('/projects', form); setOpen(false); navigate(`/projects/${data.data.id}`); }
    finally { setSaving(false); }
  };

  const moveTo = async (id, status) => {
    const proj = projects.find((p) => p.id === id);
    if (!proj || proj.status === status) return;
    const prev = projects;
    setProjects((list) => list.map((p) => (p.id === id ? { ...p, status } : p)));
    try {
      await api.patch(`/projects/${id}`, { status }, { _silent: true });
    } catch (e) {
      setProjects(prev);
      toast.error(e.response?.data?.message || 'Could not update status.');
    }
  };

  const onDrop = (status) => {
    if (dragId) moveTo(dragId, status);
    setDragId(null); setOverCol(null);
  };

  const countBy = (status) => projects.filter((p) => p.status === status).length;

  const headerAction = (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => setViewPref(v)}
        sx={{ '& .MuiToggleButton-root': { px: 1.15 } }}>
        <ToggleButton value="board" aria-label="Board"><Tooltip title="Board"><ViewKanbanIcon fontSize="small" /></Tooltip></ToggleButton>
        <ToggleButton value="table" aria-label="Table"><Tooltip title="Table"><ViewListIcon fontSize="small" /></Tooltip></ToggleButton>
      </ToggleButtonGroup>
      {canManage && (
        <Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={ictActionBtnSx}>
          New Project
        </Button>
      )}
    </Stack>
  );

  return (
    <IctShell icon={AccountTreeIcon} title="ICT Projects" subtitle="ICT improvement and rollout projects, from planning to done" action={headerAction}>
      <IctStatStrip items={[
        { label: 'Planning', value: countBy('PLANNING') },
        { label: 'Active', value: countBy('ACTIVE') },
        { label: 'On hold', value: countBy('ON_HOLD') },
        { label: 'Completed', value: countBy('COMPLETED') },
        { label: 'Total', value: projects.length },
      ]} />

      {loading ? (
        <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', ...boardHeight }}>
          {COLUMNS.map((c) => <Skeleton key={c.key} variant="rectangular" width={232} height="100%" sx={{ flexShrink: 0, borderRadius: '14px' }} />)}
        </Stack>
      ) : projects.length === 0 ? (
        <Box sx={{ ...ictPanelSx, p: 3 }}>
          <EmptyState icon={FolderIcon} title="No projects yet" subtitle="Create a project to track tasks and milestones."
            action={canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={ictActionBtnSx}>New Project</Button>} />
        </Box>
      ) : view === 'board' ? (
        <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', overflowY: 'hidden', ...boardHeight }}>
          {COLUMNS.map((col) => {
            const items = projects.filter((p) => p.status === col.key);
            const isOver = overCol === col.key;
            return (
              <Box
                key={col.key}
                onDragOver={(e) => { e.preventDefault(); setOverCol(col.key); }}
                onDragLeave={() => setOverCol((c) => (c === col.key ? null : c))}
                onDrop={() => onDrop(col.key)}
                sx={{
                  width: 232, flexShrink: 0, display: 'flex', flexDirection: 'column',
                  ...ictPanelSx,
                  bgcolor: (t) => (isOver ? alpha(col.color, 0.06) : t.palette.background.paper),
                  borderColor: isOver ? col.color : (t) => alpha(t.palette.divider, 0.9),
                }}
              >
                <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, py: 0.65, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                  <Box sx={{ width: 6, height: 6, borderRadius: '2px', bgcolor: col.color }} />
                  <Typography fontWeight={800} variant="body2" sx={{ fontSize: 11.5, flex: 1 }}>{col.label}</Typography>
                  <Chip size="small" label={items.length} sx={{ height: 16, borderRadius: '8px', fontWeight: 700, fontSize: 10, bgcolor: alpha(col.color, 0.12), color: col.color }} />
                </Stack>

                <Stack spacing={0.5} sx={{ flex: 1, overflowY: 'auto', p: 0.5 }}>
                  {items.map((p) => (
                    <Box
                      key={p.id}
                      draggable={canManage}
                      onDragStart={() => setDragId(p.id)}
                      onDragEnd={() => { setDragId(null); setOverCol(null); }}
                      onClick={() => navigate(`/projects/${p.id}`)}
                      sx={{
                        px: 0.85, py: 0.65, borderRadius: '10px', cursor: canManage ? 'grab' : 'pointer',
                        border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.85),
                        borderLeft: '2px solid', borderLeftColor: col.color,
                        bgcolor: 'background.paper',
                        opacity: dragId === p.id ? 0.55 : 1,
                        transition: 'border-color .12s, bgcolor .12s',
                        '&:hover': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderColor: alpha(col.color, 0.45) },
                        '&:active': { cursor: canManage ? 'grabbing' : 'pointer' },
                      }}
                    >
                      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.2 }}>
                        <Typography variant="caption" color="text.secondary" fontFamily="monospace" sx={{ fontSize: 9.5 }} noWrap>{p.code || '—'}</Typography>
                        {p.lead && (
                          <Tooltip title={`${p.lead.firstName} ${p.lead.lastName}`}>
                            <Avatar sx={{ width: 18, height: 18, fontSize: 8.5, fontWeight: 800, bgcolor: col.color }}>{initials(p.lead)}</Avatar>
                          </Tooltip>
                        )}
                      </Stack>
                      <Typography fontWeight={800} variant="body2" sx={{ fontSize: 12, lineHeight: 1.25, mb: 0.45 }} noWrap>{p.name}</Typography>
                      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.2 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>{p.progress}%</Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                          {p._count?.tasks ?? 0}t · {p._count?.milestones ?? 0}m
                        </Typography>
                      </Stack>
                      <LinearProgress variant="determinate" value={p.progress}
                        sx={{ height: 3, borderRadius: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), '& .MuiLinearProgress-bar': { bgcolor: col.color, borderRadius: 1 } }} />
                    </Box>
                  ))}
                  {items.length === 0 && (
                    <Box sx={{ py: 1.5, textAlign: 'center', color: 'text.disabled', fontSize: 11 }}>
                      {isOver ? 'Drop here' : '—'}
                    </Box>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Box>
      ) : (
        <Box sx={{ ...ictPanelSx, ...boardHeight, display: 'flex', flexDirection: 'column' }}>
          <IctDeskTable
            headers={['Code', 'Project', 'Status', 'Progress', 'Tasks', 'Milestones', 'Lead']}
            columnWidths={['12%', '28%', '12%', '10%', '8%', '10%', '20%']}
            rows={projects}
            wrapCells
            maxHeight="100%"
            onRowClick={(p) => navigate(`/projects/${p.id}`)}
            renderRow={(p) => [
              <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 11.5 }}>{p.code || '—'}</Typography>,
              <Typography variant="body2" sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.4 }}>{p.name}</Typography>,
              <StatusChip value={p.status} />,
              <Typography variant="caption" sx={{ fontSize: 11.5, fontWeight: 700 }}>{p.progress}%</Typography>,
              <Typography variant="caption" sx={{ fontSize: 11.5 }}>{p._count?.tasks ?? 0}</Typography>,
              <Typography variant="caption" sx={{ fontSize: 11.5 }}>{p._count?.milestones ?? 0}</Typography>,
              <Typography variant="body2" sx={{ fontSize: 12.5 }}>{p.lead ? `${p.lead.firstName} ${p.lead.lastName}` : '—'}</Typography>,
            ]}
          />
        </Box>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px', backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>New Project</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 2, mt: 0.5 }}>
            <TextField label="Name" fullWidth size="small" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <TextField label="Code" fullWidth size="small" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            <TextField select label="Status" fullWidth size="small" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} sx={{ gridColumn: '1 / -1' }}>
              {STATUS_LIST.map((s) => <MenuItem key={s} value={s}>{s.replace('_', ' ')}</MenuItem>)}
            </TextField>
            <AppDatePicker label="Start" value={form.startDate} onChange={(v) => setForm({ ...form, startDate: v })} />
            <AppDatePicker label="Deadline" value={form.endDate} onChange={(v) => setForm({ ...form, endDate: v })} />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}>
          <Button onClick={() => setOpen(false)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={create} disabled={saving || !form.name} sx={btnSx}>Create</Button>
        </DialogActions>
      </Dialog>
    </IctShell>
  );
}
