import { useEffect, useState, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Box, Button, Stack, TextField, MenuItem, DialogContent, Grid, InputAdornment, IconButton, Tooltip, Typography, Drawer, Chip, ToggleButton, ToggleButtonGroup, Skeleton,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/EditOutlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import CloseIcon from '@mui/icons-material/Close';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import DevicesOtherIcon from '@mui/icons-material/DevicesOtherOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import { AppDatePicker } from '../components/common/DatePickers.jsx';
import { api } from '../api/client.js';
import { StatusChip } from '../components/common/ui.jsx';
import ImportExportBar from '../components/common/ImportExportBar.jsx';
import AssetQrDialog from '../components/common/AssetQrDialog.jsx';
import BulkQrDialog from '../components/common/BulkQrDialog.jsx';
import { svgFor } from '../assets/categoryIcons.js';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { usePermissions } from '../utils/permissions.js';
import AssetBrowse from './AssetBrowse.jsx';
import { IctShell, IctMiniCard, IctStatRow, ictPanelSx, ictActionBtnSx } from './ict/_ui.jsx';

const TYPES = ['LAPTOP', 'DESKTOP', 'PRINTER', 'ROUTER', 'SWITCH', 'UPS', 'MOBILE_PHONE', 'CCTV_DEVICE', 'OTHER'];
const STATUSES = ['IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'RETIRED', 'DISPOSED', 'LOST'];
const emptyForm = { assetCode: '', serialNumber: '', site: '', name: '', type: 'OTHER', model: '', manufacturer: '', location: '', status: 'IN_STOCK', companyId: '', categoryId: '', purchaseDate: '', warrantyStart: '', warrantyEnd: '' };

const btnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 800 };
const dialogPaper = { sx: { borderRadius: '18px', backgroundImage: 'none' } };
const TYPE_LABEL = { LAPTOP: 'Laptops', DESKTOP: 'Desktops', PRINTER: 'Printers', ROUTER: 'Routers', SWITCH: 'Switches', UPS: 'UPS', MOBILE_PHONE: 'Mobile phones', CCTV_DEVICE: 'CCTV devices', OTHER: 'Other' };
const typeLabel = (v) => v.split(',').map((t) => TYPE_LABEL[t] || t).join(' & ');
// The status tiles: each filters the list; Retired also stands for disposed and lost in the count.
const STATUS_TILES = [
  { key: 'IN_STOCK', label: 'In stock', tone: 'info', icon: Inventory2Icon, sub: 'Free to assign' },
  { key: 'ASSIGNED', label: 'Assigned', tone: 'success', icon: AssignmentIndIcon, sub: 'With a person' },
  { key: 'IN_REPAIR', label: 'In repair', tone: 'warning', icon: BuildIcon, sub: 'Out of service' },
  { key: 'RETIRED', label: 'Retired', tone: 'secondary', icon: ArchiveIcon, sub: 'Disposed and lost too', also: ['DISPOSED', 'LOST'] },
];
const tablePanelHeight = { height: 'calc(100vh - 320px)', minHeight: 420, display: 'flex', flexDirection: 'column' };

// Role-aware: staff get full management, everyone else gets the request catalog.
export default function Assets() {
  const { hasRole } = useAuth();
  const { can } = usePermissions();
  if (!hasRole('ICT_TECHNICIAN') && !can('ict.asset.view')) return <AssetBrowse />;
  return <StaffAssets />;
}

function StaffAssets() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const canManage = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const [params] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [categories, setCategories] = useState([]);
  const [detail, setDetail] = useState(null);
  const [qrAsset, setQrAsset] = useState(null);
  const [bulkQr, setBulkQr] = useState(false);
  const [view, setView] = useState(() => {
    const saved = localStorage.getItem('fleetops.assetView') || 'table';
    return saved === 'cards' ? 'list' : saved;
  });
  useEffect(() => { localStorage.setItem('fleetops.assetView', view === 'list' ? 'list' : 'table'); }, [view]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ search: params.get('q') || '', categoryId: '', status: params.get('status') || '', type: params.get('type') || '' });
  const [byStatus, setByStatus] = useState({});
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [imageFile, setImageFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
      const { data } = await api.get('/assets', { params: { ...params, limit: 100 } });
      setRows(data.data);
      setByStatus(data.meta?.byStatus || {});
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);
  // The ICT dashboard's "Register new asset" opens the form straight away.
  useEffect(() => { if (params.get('new') === '1' && canManage) openCreate(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api.get('/companies', { params: { view: 'switcher' }, _silent: true }).then(({ data }) => setCompanies(data.data)).catch(() => {});
    api.get('/asset-categories', { _silent: true }).then(({ data }) => setCategories(data.data)).catch(() => {});
  }, []);

  const openCreate = () => { setForm(emptyForm); setImageFile(null); setDialog('create'); };
  const openEdit = (row) => {
    const toDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    setForm({
      id: row.id, assetCode: row.assetCode, serialNumber: row.serialNumber || '', site: row.site || '', name: row.name, type: row.type,
      model: row.model || '', manufacturer: row.manufacturer || '', location: row.location || '', status: row.status,
      imageUrl: row.imageUrl || '', companyId: row.companyId || row.company?.id || '', categoryId: row.categoryId || row.category?.id || '',
      purchaseDate: toDate(row.purchaseDate), warrantyStart: toDate(row.warrantyStart), warrantyEnd: toDate(row.warrantyEnd),
    });
    setImageFile(null);
    setDialog('edit');
  };

  const save = async () => {
    setSaving(true);
    try {
      let assetId = form.id;
      if (dialog === 'create') {
        const { imageUrl, ...payload } = form;
        const { data } = await api.post('/assets', payload, { _silent: true });
        assetId = data.data.id;
        toast.success('Asset created');
      } else {
        const { id, imageUrl, ...payload } = form;
        await api.patch(`/assets/${id}`, payload, { _silent: true });
        toast.success('Asset updated');
      }
      // Upload the photo (if chosen) against the asset id.
      if (imageFile && assetId) {
        const fd = new FormData();
        fd.append('image', imageFile);
        await api.post(`/assets/${assetId}/image`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true })
          .catch(() => toast.error('Asset saved, but the image failed to upload'));
      }
      setDialog(null); setImageFile(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save asset');
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    try {
      await api.delete(`/assets/${confirmDel.id}`);
      toast.success(`Deleted ${confirmDel.assetCode}`);
      setConfirmDel(null); load();
    } catch {
      setConfirmDel(null);
    }
  };

  const columns = [
    { field: 'assetCode', headerName: 'Asset Code', width: 170, renderCell: (p) => <Typography variant="body2" fontWeight={700} fontFamily="monospace">{p.value}</Typography> },
    { field: 'serialNumber', headerName: 'Serial No.', width: 140, renderCell: (p) => p.value ? <Typography variant="body2" color="text.secondary">{p.value}</Typography> : <Typography variant="caption" color="text.disabled">—</Typography> },
    { field: 'name', headerName: 'Name', flex: 1, minWidth: 180 },
    { field: 'category', headerName: 'Category', width: 170, valueGetter: (v) => v?.name || '—',
      renderCell: (p) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ width: 22, height: 22, color: 'primary.main', flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: svgFor(p.row.category) }} />
          <Typography variant="body2">{p.row.category?.name || 'Uncategorised'}</Typography>
        </Box>
      ) },
    { field: 'model', headerName: 'Model', width: 150, valueGetter: (v) => v || '—' },
    { field: 'status', headerName: 'Status', width: 130, renderCell: (p) => <StatusChip value={p.value} /> },
    { field: 'company', headerName: 'Company', width: 150, valueGetter: (v) => v?.shortName || v?.name || '—' },
    {
      field: 'assignments', headerName: 'Assigned to', width: 160,
      valueGetter: (v) => (v?.[0]?.employee ? `${v[0].employee.firstName} ${v[0].employee.lastName}` : '—'),
    },
    ...(canManage ? [{
      field: 'actions', headerName: '', width: 140, sortable: false, filterable: false,
      renderCell: (p) => (
        <Stack direction="row">
          <Tooltip title="QR label"><IconButton size="small" onClick={(e) => { e.stopPropagation(); setQrAsset(p.row); }}><QrCode2Icon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>
          {canDelete && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
        </Stack>
      ),
    }] : []),
  ];

  const totalAssets = Object.values(byStatus).reduce((n, v) => n + v, 0);

  const openPublic = (row) => {
    const url = `${window.location.origin}/a/${encodeURIComponent(row.assetCode)}`;
    // Copy the shareable link, and open the public page in a new tab.
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(
        () => toast.success('Public link copied to clipboard'),
        () => {}
      );
    }
    window.open(url, '_blank', 'noopener');
  };

  return (
    <IctShell
      icon={DevicesOtherIcon}
      title="Asset Management"
      subtitle="Every ICT device: who has it, where it is and what state it is in"
      action={(
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
          <ImportExportBar exportUrl="/assets/export.xlsx" importUrl={canDelete ? '/assets/import' : undefined} entity="assets" sampleColumns={['assetCode', 'serialNumber', 'name', 'type', 'status', 'site', 'model', 'manufacturer', 'location']} onImported={load} />
          <Button variant="outlined" size="small" startIcon={<QrCode2Icon />} onClick={() => setBulkQr(true)} sx={ictActionBtnSx}>QR sheet</Button>
          {canManage && <Button variant="contained" disableElevation size="small" startIcon={<AddIcon />} onClick={openCreate} sx={ictActionBtnSx}>New Asset</Button>}
        </Stack>
      )}
    >
      <IctStatRow columns={5}>
        <IctMiniCard icon={DevicesOtherIcon} color="primary" label="All assets" value={totalAssets} sub={filters.type ? typeLabel(filters.type) : 'In your companies'}
          selected={!filters.status} onClick={() => setFilters((f) => ({ ...f, status: '' }))} />
        {STATUS_TILES.map((t) => (
          <IctMiniCard key={t.key} icon={t.icon} color={t.tone} label={t.label} sub={t.sub}
            value={[t.key, ...(t.also || [])].reduce((n, k) => n + (byStatus[k] || 0), 0)}
            selected={filters.status === t.key} onClick={() => setFilters((f) => ({ ...f, status: f.status === t.key ? '' : t.key }))} />
        ))}
      </IctStatRow>

      <Box sx={{ ...ictPanelSx, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ p: 1.5 }}>
          <TextField size="small" placeholder="Search by code, name, serial, model…" value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} sx={{ flex: 1 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Category" value={filters.categoryId || ''} onChange={(e) => setFilters((f) => ({ ...f, categoryId: e.target.value }))} sx={{ minWidth: 150 }}>
            <MenuItem value="">All categories</MenuItem>
            {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Type" value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))} sx={{ minWidth: 150 }}>
            <MenuItem value="">All types</MenuItem>
            {filters.type.includes(',') && <MenuItem value={filters.type}>{typeLabel(filters.type)}</MenuItem>}
            {TYPES.map((t) => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)} sx={{ flexShrink: 0, '& .MuiToggleButton-root': { px: 1.25 } }}>
            <ToggleButton value="list" aria-label="List view"><ViewModuleIcon fontSize="small" /></ToggleButton>
            <ToggleButton value="table" aria-label="Table view"><ViewListIcon fontSize="small" /></ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Box sx={{ px: 1.5, py: 1, borderTop: 1, borderColor: 'divider' }}>
          <Chip size="small" label={`${rows.length} asset${rows.length === 1 ? '' : 's'}`} sx={{ fontWeight: 700 }} />
        </Box>
      </Box>

      {view === 'list' ? (
        <Box sx={{ ...ictPanelSx, ...tablePanelHeight, overflow: 'auto' }}>
          <AssetFlatList rows={rows} loading={loading} onOpen={setDetail} embedded />
        </Box>
      ) : (
        <Box sx={{ ...ictPanelSx, ...tablePanelHeight }}>
          <DataGrid rows={rows} columns={columns} loading={loading} disableRowSelectionOnClick
            onRowClick={(p) => setDetail(p.row)}
            sx={{
              border: 0, flex: 1,
              '& .MuiDataGrid-row': { cursor: 'pointer' },
              '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03), fontWeight: 800 },
              '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800, fontSize: 11 },
              '& .MuiDataGrid-cell': { borderColor: (t) => alpha(t.palette.divider, 0.5), fontSize: 13 },
            }}
            pageSizeOptions={[10, 25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 50 } } }} />
        </Box>
      )}

      <AssetDetailDrawer
        asset={detail} open={!!detail} onClose={() => setDetail(null)}
        canManage={canManage}
        onEdit={(row) => { setDetail(null); openEdit(row); }}
        onAssign={(row) => navigate('/assignments', { state: { assetSerial: row.assetCode } })}
        onPublic={(row) => openPublic(row)}
        onQr={(row) => setQrAsset(row)}
      />

      <AssetQrDialog open={!!qrAsset} asset={qrAsset} onClose={() => setQrAsset(null)} />
      <BulkQrDialog open={bulkQr} assets={rows} onClose={() => setBulkQr(false)} />

      {/* Create / Edit */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth PaperProps={dialogPaper}>
        <DialogTitle sx={{ fontWeight: 900 }}>{dialog === 'create' ? 'New Asset' : `Edit — ${form.assetCode || form.name}`}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}><TextField label="Name" fullWidth value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Grid>
            <Grid item xs={6}>
              <TextField label="Asset Code" fullWidth value={form.assetCode}
                onChange={(e) => setForm({ ...form, assetCode: e.target.value })}
                placeholder={dialog === 'create' ? 'Auto-generated' : undefined}
                helperText={dialog === 'create' ? 'Leave blank to auto-generate (COMPANY-SITE-CATEGORY-000)' : 'Change with care — this is the QR identifier'}
                InputProps={{ sx: { fontFamily: 'monospace' } }} />
            </Grid>
            <Grid item xs={6}><TextField label="Serial Number" fullWidth value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} helperText="Manufacturer serial — optional, leave blank if none" /></Grid>
            <Grid item xs={6}><TextField label="Site / Location code" fullWidth value={form.site} onChange={(e) => setForm({ ...form, site: e.target.value })} placeholder="e.g. HQ, DSM, WH2" helperText="Optional — used in the asset code" /></Grid>
            <Grid item xs={6}><TextField label="Manufacturer" fullWidth value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Model" fullWidth value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} /></Grid>
            <Grid item xs={6}>
              <TextField select label="Status" fullWidth value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={12}><TextField label="Location" fullWidth value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid>
            <Grid item xs={6}>
              <TextField select label="Company" fullWidth value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}
                helperText="Owner (shown on QR page)">
                <MenuItem value=""><em>— None —</em></MenuItem>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}{c.shortName ? ` (${c.shortName})` : ''}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6}>
              <TextField select label="Category" fullWidth value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                helperText="What kind of asset — sets the default icon">
                <MenuItem value=""><em>— None —</em></MenuItem>
                {categories.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                      <Box component="span" sx={{ width: 18, height: 18, display: 'inline-flex', color: 'primary.main' }} dangerouslySetInnerHTML={{ __html: svgFor(c) }} />
                      {c.name}
                    </Box>
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={6}><AppDatePicker label="Purchase / in-service date" value={form.purchaseDate} onChange={(v) => setForm({ ...form, purchaseDate: v })} /></Grid>
            <Grid item xs={6}><AppDatePicker label="Warranty ends" value={form.warrantyEnd} onChange={(v) => setForm({ ...form, warrantyEnd: v })} /></Grid>
            <Grid item xs={12}>
              <Stack direction="row" spacing={2} alignItems="center">
                {(imageFile || form.imageUrl) && (
                  <Box
                    component="img"
                    src={imageFile ? URL.createObjectURL(imageFile) : form.imageUrl.replace(/^\/api/, '/api')}
                    alt="Asset"
                    sx={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 2, border: '1px solid', borderColor: 'divider' }}
                  />
                )}
                <Button component="label" variant="outlined" startIcon={<ImageIcon />} sx={{ ...btnSx, borderStyle: 'dashed' }}>
                  {imageFile ? imageFile.name : (form.imageUrl ? 'Replace photo' : 'Add asset photo')}
                  <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => setImageFile(e.target.files?.[0] || null)} />
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">Shown on the asset's public QR page. PNG/JPG/GIF/WEBP, max 5MB.</Typography>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} disabled={saving || !form.name} sx={btnSx}>
            {saving ? 'Saving…' : dialog === 'create' ? 'Create asset' : 'Save changes'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth PaperProps={dialogPaper}>
        <DialogTitle sx={{ fontWeight: 900 }}>Delete asset?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            This permanently removes <b>{confirmDel?.assetCode}</b> ({confirmDel?.name}) and its history. This action is logged.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation color="error" onClick={doDelete} sx={btnSx}>Delete</Button>
        </DialogActions>
      </Dialog>
    </IctShell>
  );
}

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

function DetailRow({ label, value }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ py: 1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), gap: 2 }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right' }}>{value ?? '—'}</Typography>
    </Stack>
  );
}

// Click-to-expand asset detail. Shows the photo full and offers quick actions
// (Assign, Edit, Public page) without leaving the assets list.
function AssetDetailDrawer({ asset, open, onClose, canManage, onEdit, onAssign, onPublic, onQr }) {
  if (!asset) return null;
  const assignee = asset.assignments?.[0]?.employee;
  const img = asset.imageUrl ? asset.imageUrl.replace(/^\/api/, '/api') : null;

  return (
    <Drawer anchor="right" open={open} onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, borderTopLeftRadius: 24, borderBottomLeftRadius: 24, backgroundImage: 'none' } }}>
      <Box sx={{ position: 'relative' }}>
        {/* Hero image — fixed height, clipped, image contained so it never spills */}
        <Box sx={{ height: 240, overflow: 'hidden', background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.light, 0.18)}, ${alpha(t.palette.primary.dark, 0.22)})`, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
          {img ? (
            <Box component="img" src={img} alt={asset.name}
              sx={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain', p: 2, boxSizing: 'border-box' }}
              onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          ) : (
            <Box sx={{ width: 130, height: 130, color: 'primary.main', opacity: 0.85 }} dangerouslySetInnerHTML={{ __html: svgFor(asset.category) }} />
          )}
          <IconButton onClick={onClose} sx={{ position: 'absolute', top: 10, right: 10, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}>
            <CloseIcon fontSize="small" />
          </IconButton>
          {asset.category && (
            <Chip label={asset.category.name} size="small" sx={{ position: 'absolute', bottom: 12, left: 14, bgcolor: 'background.paper', fontWeight: 700, borderRadius: 1.5 }} />
          )}
        </Box>
      </Box>

      <Box sx={{ p: 3 }}>
        <Stack direction="row" spacing={1} sx={{ mb: 0.5 }} alignItems="center">
          <Typography variant="caption" color="text.secondary" fontFamily="monospace">{asset.assetCode}</Typography>
          <StatusChip value={asset.status} />
        </Stack>
        <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{asset.name}</Typography>
        {asset.company && <Typography variant="body2" color="text.secondary">{asset.company.name}</Typography>}

        {/* Quick actions */}
        <Stack direction="row" spacing={1} sx={{ my: 2.5 }} flexWrap="wrap" useFlexGap>
          {canManage && asset.status === 'IN_STOCK' && (
            <Button variant="contained" disableElevation startIcon={<AssignmentIndIcon />} onClick={() => onAssign(asset)} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Assign</Button>
          )}
          {canManage && <Button variant="outlined" startIcon={<EditIcon />} onClick={() => onEdit(asset)} sx={btnSx}>Edit</Button>}
          <Button variant="outlined" startIcon={<QrCode2Icon />} onClick={() => onQr(asset)} sx={btnSx}>QR label</Button>
          <Button variant="text" size="small" onClick={() => onPublic(asset)} sx={btnSx}>Copy link</Button>
        </Stack>

        <Box>
          <DetailRow label="Category" value={asset.category?.name} />
          <DetailRow label="Serial number" value={asset.serialNumber || '—'} />
          <DetailRow label="Site" value={asset.site || '—'} />
          <DetailRow label="Model" value={asset.model} />
          <DetailRow label="Manufacturer" value={asset.manufacturer} />
          <DetailRow label="Location" value={asset.location} />
          <DetailRow label="Company" value={asset.company?.name} />
          <DetailRow label="In service since" value={fmtDate(asset.purchaseDate)} />
          <DetailRow label="Warranty ends" value={fmtDate(asset.warrantyEnd)} />
          <DetailRow
            label="Assigned to"
            value={assignee ? `${assignee.firstName} ${assignee.lastName}` : 'Unassigned'}
          />
        </Box>
      </Box>
    </Drawer>
  );
}

// Compact flat list — one panel, divider rows (no round cards).
function AssetFlatList({ rows, loading, onOpen, embedded = false }) {
  if (loading) {
    return <Stack spacing={0.75}>{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} variant="rectangular" height={56} sx={{ borderRadius: '14px' }} />)}</Stack>;
  }
  if (!rows.length) {
    return <Box sx={{ ...(embedded ? {} : ictPanelSx), p: 3, textAlign: 'center' }}><Typography color="text.secondary">No assets match your filters.</Typography></Box>;
  }
  return (
    <Box sx={embedded ? undefined : ictPanelSx}>
      {rows.map((a, i) => (
        <Stack
          key={a.id}
          direction="row"
          spacing={1.25}
          alignItems="center"
          onClick={() => onOpen(a)}
          sx={{
            px: 1.25, py: 0.9, cursor: 'pointer',
            borderBottom: i < rows.length - 1 ? 1 : 0, borderColor: 'divider',
            '&:hover': { bgcolor: 'action.hover' },
          }}
        >
          <Box sx={{ width: 28, height: 28, color: 'primary.main', flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: svgFor(a.category) }} />
          <Box sx={{ width: 130, flexShrink: 0 }}>
            <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 11.5 }}>{a.assetCode}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 11 }}>{a.serialNumber || '—'}</Typography>
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} sx={{ fontSize: 13, lineHeight: 1.35 }} noWrap>{a.name}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>{a.category?.name || 'Uncategorised'}{a.model ? ` · ${a.model}` : ''}</Typography>
          </Box>
          <StatusChip value={a.status} />
          <Typography variant="caption" color="text.secondary" sx={{ width: 90, flexShrink: 0, fontSize: 11.5, display: { xs: 'none', sm: 'block' } }}>{a.company?.shortName || a.company?.name || '—'}</Typography>
        </Stack>
      ))}
    </Box>
  );
}
