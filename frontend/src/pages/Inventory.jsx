import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Button, Stack, TextField, InputAdornment, Dialog, DialogTitle,
  DialogContent, DialogActions, MenuItem, Chip, FormControlLabel, Switch,
  IconButton, Tooltip, Typography, Grid,
  ToggleButton, ToggleButtonGroup, Collapse,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMoreOutlined';
import ExpandLessIcon from '@mui/icons-material/ExpandLessOutlined';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function Inventory() {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const [confirmDel, setConfirmDel] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [moveItem, setMoveItem] = useState(null);
  const [form, setForm] = useState({});
  const [move, setMove] = useState({ type: 'IN', quantity: '', reason: '' });
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState(() => localStorage.getItem('fleetops.inventoryView') || 'cards');
  const [expandedId, setExpandedId] = useState(null);

  useEffect(() => { localStorage.setItem('fleetops.inventoryView', view); }, [view]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/inventory', { params: { search: search || undefined, lowOnly: lowOnly || undefined } });
      setRows(data.data);
    } finally {
      setLoading(false);
    }
  }, [search, lowOnly]);
  useEffect(() => { load(); }, [load]);

  const runCheck = async () => { await api.post('/inventory/run-check'); load(); };

  const openCreate = () => { setForm({ sku: '', name: '', category: 'CONSUMABLE', quantity: 0, reorderLevel: 5, unit: 'pcs', location: '' }); setCreateOpen(true); };
  const openEdit = (row) => { setForm({ id: row.id, sku: row.sku, name: row.name, category: row.category, reorderLevel: row.reorderLevel, unit: row.unit, location: row.location || '' }); setCreateOpen(true); };
  const create = async () => {
    setSaving(true);
    try {
      if (form.id) {
        const { id, ...payload } = form;
        await api.patch(`/inventory/${id}`, payload, { _silent: true });
        toast.success('Item updated');
      } else {
        await api.post('/inventory', form, { _silent: true });
        toast.success('Item created');
      }
      setCreateOpen(false); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save item');
    } finally { setSaving(false); }
  };
  const doDelete = async () => {
    try { await api.delete(`/inventory/${confirmDel.id}`); toast.success(`Deleted ${confirmDel.name}`); setConfirmDel(null); load(); }
    catch { setConfirmDel(null); }
  };

  const openMove = (row) => { setMove({ type: 'IN', quantity: '', reason: '' }); setMoveItem(row); };
  const submitMove = async () => {
    setSaving(true);
    try { await api.post(`/inventory/${moveItem.id}/movements`, move); setMoveItem(null); load(); }
    finally { setSaving(false); }
  };

  const toggleExpand = (id, e) => {
    e.stopPropagation();
    setExpandedId(expandedId === id ? null : id);
  };

  const handleCardClick = (item) => {
    if (canManage) {
      openEdit(item);
    }
  };

  const columns = [
    { field: 'sku', headerName: 'SKU', width: 150, renderCell: (p) => <Typography variant="body2" fontWeight={700} fontFamily="monospace">{p.value}</Typography> },
    { field: 'name', headerName: 'Name', flex: 1, minWidth: 200 },
    { field: 'category', headerName: 'Category', width: 140, valueGetter: (v) => (v ? String(v).replace(/_/g, ' ') : '—') },
    {
      field: 'quantity', headerName: 'In stock', width: 130,
      renderCell: (p) => (
        <Stack direction="row" spacing={1} alignItems="center">
          <span>{p.value} {p.row.unit}</span>
          {p.row.isLow && <Chip size="small" label="Low" sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.error.main, 0.15), color: 'error.main' }} />}
        </Stack>
      ),
    },
    { field: 'reorderLevel', headerName: 'Reorder at', width: 110 },
    ...(canManage ? [{
      field: 'actions', headerName: '', width: 200, sortable: false,
      renderCell: (p) => (
        <Stack direction="row" alignItems="center">
          <Button size="small" startIcon={<SwapVertIcon />} onClick={() => openMove(p.row)} sx={btnSx}>Movement</Button>
          <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>
          {canDelete && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
        </Stack>
      ),
    }] : []),
  ];

  // Card view renderer
  const renderCard = (item) => {
    const isExpanded = expandedId === item.id;
    const isLow = item.isLow;
    
    return (
      <Card
        key={item.id}
        onClick={() => handleCardClick(item)}
        sx={{
          ...softCard,
          cursor: canManage ? 'pointer' : 'default',
          height: '100%',
          position: 'relative',
          overflow: 'hidden',
          transition: '.22s ease',
          borderColor: isLow ? (t) => alpha(t.palette.error.main, 0.5) : (t) => alpha(t.palette.divider, 0.7),
          '&:hover': {
            transform: 'translateY(-4px)',
            boxShadow: (t) => `0 20px 40px -22px ${alpha(t.palette.primary.main, 0.35)}`,
            borderColor: (t) => alpha(t.palette.primary.main, 0.4),
          },
          ...(isLow && {
            '&:hover': {
              transform: 'translateY(-4px)',
              boxShadow: (t) => `0 20px 40px -22px ${alpha(t.palette.error.main, 0.35)}`,
              borderColor: (t) => alpha(t.palette.error.main, 0.5),
            },
          }),
        }}
      >
        {/* Priority-like stripe for low stock */}
        {isLow && (
          <Box sx={{ 
            position: 'absolute', 
            top: 0, 
            bottom: 0, 
            left: 0, 
            width: 5, 
            bgcolor: 'error.main' 
          }} />
        )}
        
        <CardContent sx={{ p: 2.25, pl: isLow ? 3 : 2.25 }}>
          {/* Header with SKU and status */}
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
            <Typography variant="caption" color="text.secondary" fontFamily="monospace" fontWeight={700}>
              {item.sku}
            </Typography>
            {isLow && (
              <Chip
                size="small"
                label="Low Stock"
                sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.error.main, 0.15), color: 'error.main' }}
              />
            )}
          </Stack>

          {/* Name */}
          <Typography fontWeight={800} fontSize="1rem" sx={{ mb: 1 }}>
            {item.name}
          </Typography>

          {/* Quick stats */}
          <Stack direction="row" spacing={2} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography variant="caption" color="text.secondary">Stock:</Typography>
              <Typography fontWeight={700}>{item.quantity} {item.unit}</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography variant="caption" color="text.secondary">Reorder:</Typography>
              <Typography fontWeight={600}>{item.reorderLevel}</Typography>
            </Stack>
            <Chip
              size="small"
              label={item.category?.replace(/_/g, ' ') || '—'}
              variant="outlined"
              sx={{ borderRadius: 1.5, fontSize: '0.65rem' }}
            />
          </Stack>

          {/* Expand/collapse section */}
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="caption" color="text.secondary">
              {item.location || 'No location set'}
            </Typography>
            <IconButton
              size="small"
              onClick={(e) => toggleExpand(item.id, e)}
              sx={{ borderRadius: 2 }}
            >
              {isExpanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
            </IconButton>
          </Stack>

          {/* Expanded content */}
          <Collapse in={isExpanded} timeout="auto" unmountOnExit>
            <Box sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={2} justifyContent="space-between">
                  <Typography variant="body2" color="text.secondary">Created:</Typography>
                  <Typography variant="body2">{new Date(item.createdAt).toLocaleDateString()}</Typography>
                </Stack>
                <Stack direction="row" spacing={2} justifyContent="space-between">
                  <Typography variant="body2" color="text.secondary">Last Updated:</Typography>
                  <Typography variant="body2">{new Date(item.updatedAt).toLocaleDateString()}</Typography>
                </Stack>
                {canManage && (
                  <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<SwapVertIcon />}
                      onClick={(e) => {
                        e.stopPropagation();
                        openMove(item);
                      }}
                      sx={{ borderRadius: 2, textTransform: 'none' }}
                    >
                      Movement
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<EditIcon />}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(item);
                      }}
                      sx={{ borderRadius: 2, textTransform: 'none' }}
                    >
                      Edit
                    </Button>
                    {canDelete && (
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        startIcon={<DeleteIcon />}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDel(item);
                        }}
                        sx={{ borderRadius: 2, textTransform: 'none' }}
                      >
                        Delete
                      </Button>
                    )}
                  </Stack>
                )}
              </Stack>
            </Box>
          </Collapse>
        </CardContent>
      </Card>
    );
  };

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><Inventory2Icon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">Inventory</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 560 }}>ICT consumables and spare parts with stock movements and low-stock alerts.</Typography>
              </Box>
            </Stack>
            {canManage && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button 
                  variant="outlined" 
                  startIcon={<NotificationsActiveIcon />} 
                  onClick={runCheck} 
                  sx={{ 
                    ...btnSx, 
                    bgcolor: (t) => alpha(t.palette.common.white, 0.16), 
                    color: 'common.white', 
                    borderColor: (t) => alpha(t.palette.common.white, 0.4), 
                    '&:hover': { 
                      bgcolor: (t) => alpha(t.palette.common.white, 0.26), 
                      borderColor: 'common.white' 
                    } 
                  }}
                >
                  Low-stock check
                </Button>
                <Button 
                  variant="contained" 
                  disableElevation 
                  startIcon={<AddIcon />} 
                  onClick={openCreate} 
                  sx={{ 
                    borderRadius: 2, 
                    textTransform: 'none', 
                    fontWeight: 800, 
                    bgcolor: 'common.white', 
                    color: 'common.white',
                    '&:hover': { 
                      bgcolor: (t) => alpha(t.palette.common.white, 0.9) 
                    } 
                  }}
                >
                  New Item
                </Button>
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      {/* Filters with view toggle */}
      <Card sx={{ ...softCard, p: 2, mb: 2.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <TextField
            size="small"
            placeholder="Search by name or SKU…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ flex: 1 }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
              sx: { borderRadius: 2.5 }
            }}
          />
          <FormControlLabel
            control={<Switch checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />}
            label="Low stock only"
          />
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_e, v) => v && setView(v)}
            sx={{ '& .MuiToggleButton-root': { borderRadius: 2.5, px: 1.5 } }}
          >
            <ToggleButton value="cards" aria-label="Card view">
              <ViewModuleIcon fontSize="small" />
            </ToggleButton>
            <ToggleButton value="table" aria-label="Table view">
              <ViewListIcon fontSize="small" />
            </ToggleButton>
          </ToggleButtonGroup>
        </Stack>
      </Card>

      {/* View renderer */}
      {view === 'cards' ? (
        <Box>
          {loading ? (
            <Grid container spacing={2}>
              {[...Array(6)].map((_, i) => (
                <Grid item xs={12} sm={6} lg={4} key={i}>
                  <Card sx={{ ...softCard, height: 180 }} />
                </Grid>
              ))}
            </Grid>
          ) : rows.length === 0 ? (
            <Card sx={{ ...softCard, p: 6, textAlign: 'center' }}>
              <Typography color="text.secondary">No inventory items match your filters.</Typography>
            </Card>
          ) : (
            <Grid container spacing={2}>
              {rows.map((item) => (
                <Grid item xs={12} sm={6} lg={4} key={item.id}>
                  {renderCard(item)}
                </Grid>
              ))}
            </Grid>
          )}
        </Box>
      ) : (
        <Card sx={{ ...softCard, height: 600 }}>
          <DataGrid
            rows={rows}
            columns={columns}
            loading={loading}
            disableRowSelectionOnClick
            getRowClassName={(p) => (p.row.isLow ? 'low-row' : '')}
            pageSizeOptions={[10, 25, 50]}
            initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
            sx={{
              border: 0, borderRadius: 4,
              '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.02) },
              '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800 },
              '& .MuiDataGrid-cell': { borderColor: (t) => alpha(t.palette.divider, 0.5) },
              '& .low-row': { bgcolor: (t) => alpha(t.palette.error.main, 0.06), '&:hover': { bgcolor: (t) => alpha(t.palette.error.main, 0.1) } },
            }}
          />
        </Card>
      )}

      {/* Create/Edit Dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{form.id ? `Edit — ${form.name}` : 'New Inventory Item'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="SKU" value={form.sku || ''} onChange={(e) => setForm({ ...form, sku: e.target.value })} required />
            <TextField label="Name" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <TextField select label="Category" value={form.category || 'CONSUMABLE'} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {['CONSUMABLE', 'SPARE_PART', 'ACCESSORY'].map((c) => <MenuItem key={c} value={c}>{c.replace('_', ' ')}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={2}>
              {!form.id && <TextField label="Quantity" type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} fullWidth />}
              <TextField label="Reorder level" type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} fullWidth />
            </Stack>
            <TextField label="Location" value={form.location || ''} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            <TextField label="Unit" value={form.unit || 'pcs'} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            {form.id && <Typography variant="caption" color="text.secondary">Quantity is changed via stock movements, not here.</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={create} disabled={saving || !form.sku || !form.name} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{form.id ? 'Save' : 'Create'}</Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Delete item?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{confirmDel?.name}</b> and its movement history. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation color="error" onClick={doDelete} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Delete</Button>
        </DialogActions>
      </Dialog>

      {/* Stock movement */}
      <Dialog open={!!moveItem} onClose={() => setMoveItem(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Stock Movement — {moveItem?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Type" value={move.type} onChange={(e) => setMove({ ...move, type: e.target.value })}>
              <MenuItem value="IN">Stock in (+)</MenuItem>
              <MenuItem value="OUT">Stock out (−)</MenuItem>
              <MenuItem value="ADJUSTMENT">Adjustment (set level)</MenuItem>
            </TextField>
            <TextField label={move.type === 'ADJUSTMENT' ? 'New level' : 'Quantity'} type="number" value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value })} required />
            <TextField label="Reason / reference" value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setMoveItem(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submitMove} disabled={saving || !move.quantity} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Record</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}