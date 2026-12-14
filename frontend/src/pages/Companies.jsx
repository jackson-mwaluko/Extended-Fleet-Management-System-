import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardActionArea, Button, Stack, Typography, Grid, Avatar, IconButton, DialogContent, TextField, Drawer, Divider, ToggleButton, ToggleButtonGroup, Tooltip, Chip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import RestoreIcon from '@mui/icons-material/RestoreOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';
import { companySvg } from '../assets/categoryIcons.js';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const BRAND_FIELDS = ['brandPrimary', 'brandSecondary', 'brandAccent'];
const CONTACT_FIELDS = ['addressLine1', 'addressLine2', 'street', 'city', 'country', 'poBox', 'telephone', 'email', 'website', 'facebookUrl', 'instagramUrl', 'linkedinUrl'];

// Sensible defaults so a company without branding still looks intentional.
const DEFAULT_BRAND = { brandPrimary: '#6366f1', brandSecondary: '#f472b6', brandAccent: '#38bdf8' };

const emptyForm = {
  name: '', shortName: '', code: '',
  ...DEFAULT_BRAND,
  addressLine1: '', addressLine2: '', street: '', city: '', country: '',
  poBox: '', telephone: '', email: '', website: '',
  facebookUrl: '', instagramUrl: '', linkedinUrl: '',
};

export default function Companies() {
  const { toast } = useToast();
  const { hasRole, refreshUser } = useAuth();
  const canManage = hasRole('ICT_ADMIN');

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('active'); // 'active' | 'history'
  const [view, setView] = useState(() => localStorage.getItem('fleetops.companyView') || 'cards');
  const [detail, setDetail] = useState(null);
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [logoFile, setLogoFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  useEffect(() => { localStorage.setItem('fleetops.companyView', view); }, [view]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = tab === 'history' ? { archived: '1' } : undefined;
      const { data } = await api.get('/companies', { params });
      setRows(data.data);
    } finally { setLoading(false); }
  }, [tab]);
  useEffect(() => { load(); }, [load]);

  const openCreate = () => { setForm(emptyForm); setLogoFile(null); setDialog('create'); };
  const openEdit = (row) => {
    const f = { id: row.id, name: row.name, shortName: row.shortName || '', code: row.code || '' };
    BRAND_FIELDS.forEach((k) => { f[k] = row[k] || DEFAULT_BRAND[k]; });
    CONTACT_FIELDS.forEach((k) => { f[k] = row[k] || ''; });
    f.logoUrl = row.logoUrl || '';
    setForm(f); setLogoFile(null); setDialog('edit');
  };

  // Only send fields the API knows about.
  const buildPayload = () => {
    const p = { name: form.name, shortName: form.shortName, code: form.code };
    [...BRAND_FIELDS, ...CONTACT_FIELDS].forEach((k) => { p[k] = form[k] || null; });
    return p;
  };

  const save = async () => {
    if (!form.name.trim()) { toast.error('Company name is required.'); return; }
    setSaving(true);
    try {
      let id = form.id;
      if (dialog === 'create') {
        const { data } = await api.post('/companies', buildPayload(), { _silent: true });
        id = data.data.id;
        toast.success('Company created.');
      } else {
        await api.patch(`/companies/${id}`, buildPayload(), { _silent: true });
        toast.success('Company saved.');
      }
      if (logoFile && id) {
        try {
          const fd = new FormData();
          fd.append('logo', logoFile);
          await api.post(`/companies/${id}/logo`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        } catch { toast.warning('Saved, but the logo upload failed.'); }
      }
      setDialog(null); load();
      // If brand colours changed, refresh the user so their company brand
      // updates, then nudge BrandSync to re-apply the theme live.
      try {
        await refreshUser();
        window.dispatchEvent(new Event('fleetops:acting-company-changed'));
      } catch { /* ignore */ }
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save.');
    } finally { setSaving(false); }
  };

  const doDelete = async () => {
    try {
      await api.delete(`/companies/${confirmDel.id}`, { _silent: true });
      toast.success('Company deleted.');
      setConfirmDel(null); setDetail(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not delete.');
    }
  };

  const doRestore = async (company) => {
    try {
      await api.post(`/companies/${company.id}/restore`, {}, { _silent: true });
      toast.success(`${company.name} restored.`);
      setDetail(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not restore.');
    }
  };

  const deletedLabel = (row) => {
    if (!row.deletedAt) return null;
    const by = row.deletedBy ? `${row.deletedBy.firstName} ${row.deletedBy.lastName}` : null;
    const when = new Date(row.deletedAt).toLocaleString();
    return by ? `Deleted ${when} by ${by}` : `Deleted ${when}`;
  };

  const columns = [
    { field: 'name', headerName: 'Company', flex: 1, minWidth: 200, renderCell: (p) => (
      <Stack direction="row" spacing={1.5} alignItems="center">
        <CompanyBadge company={p.row} size={30} />
        <Typography variant="body2" fontWeight={600}>{p.row.name}</Typography>
      </Stack>
    ) },
    { field: 'shortName', headerName: 'Short', width: 120, valueGetter: (v) => v || '—' },
    { field: 'code', headerName: 'Code', width: 110, valueGetter: (v) => v || '—' },
    { field: 'users', headerName: 'Users', width: 90, valueGetter: (_v, row) => row._count?.users ?? 0 },
    { field: 'assets', headerName: 'Assets', width: 90, valueGetter: (_v, row) => row._count?.assets ?? 0 },
    ...(tab === 'history' ? [{
      field: 'deletedAt', headerName: 'Deleted', flex: 1, minWidth: 180,
      valueGetter: (_v, row) => deletedLabel(row) || '—',
    }] : []),
  ];

  return (
    <Box>
      <Deck label="Companies">
      <Hero
        compact
        kicker="Governance"
        title="Companies"
        lede={tab === 'history'
          ? 'Companies removed from the system are kept here. Restore any time — linked users and assets are reconnected automatically.'
          : 'The group companies. Assets and staff are tagged to a company; the public asset page shows the company logo and name.'}
        status={!loading && <StatusPill label="Ready" tone="info" />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh companies"
        actions={(
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            {canManage && (
              <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_e, v) => v && setTab(v)}>
                <ToggleButton value="active">Active</ToggleButton>
                <ToggleButton value="history">History</ToggleButton>
              </ToggleButtonGroup>
            )}
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)}>
              <ToggleButton value="cards"><ViewModuleIcon fontSize="small" /></ToggleButton>
              <ToggleButton value="table"><ViewListIcon fontSize="small" /></ToggleButton>
            </ToggleButtonGroup>
            {canManage && tab === 'active' && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>New Company</Button>}
          </Stack>
        )}
      />
      </Deck>

      {view === 'cards' ? (
        loading ? (
          <Grid container spacing={2}>{[...Array(6)].map((_, i) => <Grid item xs={12} sm={6} md={4} lg={3} key={i}><Card sx={{ height: 200 }} /></Grid>)}</Grid>
        ) : rows.length === 0 ? (
          <EmptyState
            title={tab === 'history' ? 'No deleted companies' : 'No companies yet'}
            subtitle={tab === 'history' ? 'Deleted companies appear here with who removed them and when.' : 'Add your first company to start tagging assets and staff.'}
          />
        ) : (
          <Grid container spacing={2}>
            {rows.map((c) => <Grid item xs={12} sm={6} md={4} lg={3} key={c.id}><CompanyCard company={c} onOpen={() => setDetail(c)} /></Grid>)}
          </Grid>
        )
      ) : (
        <Card sx={{ height: 560 }}>
          <DataGrid rows={rows} columns={columns} loading={loading} disableRowSelectionOnClick
            onRowClick={(p) => setDetail(p.row)} getRowHeight={() => 56}
            sx={{ border: 0, '& .MuiDataGrid-row': { cursor: 'pointer' } }}
            pageSizeOptions={[10, 25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} />
        </Card>
      )}

      {/* Detail drawer */}
      <Drawer anchor="right" open={!!detail} onClose={() => setDetail(null)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 420 }, borderTopLeftRadius: 20, borderBottomLeftRadius: 20 } }}>
        {detail && (
          <Box>
            <Box sx={{ height: 180, overflow: 'hidden', background: (t) => `linear-gradient(135deg, ${t.palette.primary.light}22, ${t.palette.primary.dark}22)`, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
              <CompanyBadge company={detail} size={96} rounded />
              <IconButton onClick={() => setDetail(null)} sx={{ position: 'absolute', top: 10, right: 10, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
            <Box sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={800}>{detail.name}</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 0.5, mb: 2 }}>
                {detail.shortName && <Chip size="small" label={detail.shortName} />}
                {detail.code && <Chip size="small" variant="outlined" label={detail.code} />}
              </Stack>
              <Grid container spacing={1.5} sx={{ mb: 2 }}>
                <Grid item xs={6}>
                  <Card variant="outlined" sx={{ p: 1.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <PeopleIcon color="primary" fontSize="small" />
                      <Box><Typography variant="h6" fontWeight={800} lineHeight={1}>{detail._count?.users ?? 0}</Typography><Typography variant="caption" color="text.secondary">Users</Typography></Box>
                    </Stack>
                  </Card>
                </Grid>
                <Grid item xs={6}>
                  <Card variant="outlined" sx={{ p: 1.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <DevicesIcon color="primary" fontSize="small" />
                      <Box><Typography variant="h6" fontWeight={800} lineHeight={1}>{detail._count?.assets ?? 0}</Typography><Typography variant="caption" color="text.secondary">Assets</Typography></Box>
                    </Stack>
                  </Card>
                </Grid>
              </Grid>
              {detail.deletedAt && (
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
                  <HistoryIcon fontSize="small" color="action" />
                  <Typography variant="caption" color="text.secondary">{deletedLabel(detail)}</Typography>
                </Stack>
              )}
              {canManage && (
                <Stack direction="row" spacing={1}>
                  {tab === 'active' ? (
                    <>
                      <Button variant="outlined" startIcon={<EditIcon />} onClick={() => { setDetail(null); openEdit(detail); }}>Edit</Button>
                      <Button variant="outlined" color="error" startIcon={<DeleteIcon />} onClick={() => setConfirmDel(detail)}>Delete</Button>
                    </>
                  ) : (
                    <Button variant="contained" color="success" startIcon={<RestoreIcon />} onClick={() => doRestore(detail)}>Restore</Button>
                  )}
                </Stack>
              )}
            </Box>
          </Box>
        )}
      </Drawer>

      {/* Create / Edit */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'create' ? 'New Company' : `Edit — ${form.name}`}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
              <Avatar variant="rounded" src={logoFile ? URL.createObjectURL(logoFile) : (form.logoUrl || undefined)}
                sx={{ width: 72, height: 72, bgcolor: 'action.hover', '& img': { objectFit: 'contain' } }}>
                <Box sx={{ width: 44, height: 44, color: 'primary.main' }} dangerouslySetInnerHTML={{ __html: companySvg() }} />
              </Avatar>
              <Button component="label" size="small" startIcon={<AddPhotoIcon />}>
                {logoFile ? 'Change logo' : 'Upload logo (optional)'}
                <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
              </Button>
            </Box>
            <TextField label="Company name" fullWidth value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
            <Stack direction="row" spacing={2}>
              <TextField label="Short name (e.g. SCG)" fullWidth value={form.shortName} onChange={(e) => setForm({ ...form, shortName: e.target.value })} />
              <TextField label="Code" fullWidth value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            </Stack>

            <Divider><Chip size="small" label="Brand colours" /></Divider>
            <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
              Optional. Used for this company's report headers, and for the app theme when you focus on it. Defaults apply if left as-is.
            </Typography>
            <Stack direction="row" spacing={2}>
              <ColorField label="Primary" value={form.brandPrimary} onChange={(v) => setForm({ ...form, brandPrimary: v })} />
              <ColorField label="Secondary" value={form.brandSecondary} onChange={(v) => setForm({ ...form, brandSecondary: v })} />
              <ColorField label="Accent" value={form.brandAccent} onChange={(v) => setForm({ ...form, brandAccent: v })} />
            </Stack>

            <Divider><Chip size="small" label="Address & contact" /></Divider>
            <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
              Optional. Printed in the header/footer of Word, PDF and Excel reports.
            </Typography>
            <TextField label="Address line 1" placeholder="Garden Avenue Tower, Level 8, Wing 803" fullWidth value={form.addressLine1} onChange={(e) => setForm({ ...form, addressLine1: e.target.value })} />
            <TextField label="Address line 2" fullWidth value={form.addressLine2} onChange={(e) => setForm({ ...form, addressLine2: e.target.value })} />
            <Stack direction="row" spacing={2}>
              <TextField label="Street" placeholder="Ohio Street, Posta" fullWidth value={form.street} onChange={(e) => setForm({ ...form, street: e.target.value })} />
              <TextField label="P.O. Box" placeholder="11277" fullWidth value={form.poBox} onChange={(e) => setForm({ ...form, poBox: e.target.value })} />
            </Stack>
            <Stack direction="row" spacing={2}>
              <TextField label="City" placeholder="Dar Es Salaam" fullWidth value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              <TextField label="Country" placeholder="Tanzania" fullWidth value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
            </Stack>
            <Stack direction="row" spacing={2}>
              <TextField label="Telephone" placeholder="+255 797 170 336" fullWidth value={form.telephone} onChange={(e) => setForm({ ...form, telephone: e.target.value })} />
              <TextField label="Email" fullWidth value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Stack>
            <TextField label="Website" fullWidth value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
            <Divider textAlign="left" sx={{ pt: 0.5 }}><Typography variant="caption" color="text.secondary">Social profiles (shown on the public QR page)</Typography></Divider>
            <Stack direction="row" spacing={2}>
              <TextField label="Facebook URL" placeholder="https://www.facebook.com/ssngroupltd/" fullWidth value={form.facebookUrl} onChange={(e) => setForm({ ...form, facebookUrl: e.target.value })} />
              <TextField label="Instagram URL" placeholder="https://www.instagram.com/ssngroupltd/" fullWidth value={form.instagramUrl} onChange={(e) => setForm({ ...form, instagramUrl: e.target.value })} />
            </Stack>
            <TextField label="LinkedIn URL (optional)" placeholder="https://www.linkedin.com/company/…" fullWidth value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete company?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            <b>{confirmDel?.name}</b> will be removed from the database. A history record is kept so you can restore it later from the History tab.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// Logo (or default building SVG), used at various sizes.
function CompanyBadge({ company, size = 40, rounded }) {
  if (company.logoUrl) {
    return <Avatar variant={rounded ? 'rounded' : 'rounded'} src={company.logoUrl} sx={{ width: size, height: size, bgcolor: '#fff', border: '1px solid', borderColor: 'divider', '& img': { objectFit: 'contain' } }} />;
  }
  return (
    <Box sx={{ width: size, height: size, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: 'action.hover', color: 'primary.main' }}>
      <Box sx={{ width: size * 0.6, height: size * 0.6 }} dangerouslySetInnerHTML={{ __html: companySvg() }} />
    </Box>
  );
}

// Split card: logo band on top, name/stats on the bottom. Click to expand.
function CompanyCard({ company, onOpen }) {
  return (
    <Card sx={{ height: '100%', '&:hover': { transform: 'translateY(-4px)', boxShadow: 6 }, transition: 'transform .18s ease, box-shadow .18s ease' }}>
      <CardActionArea onClick={onOpen} sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
        {/* TOP — logo (or default building SVG) */}
        <Box sx={{ height: 120, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: (t) => `linear-gradient(135deg, ${t.palette.primary.light}1f, ${t.palette.primary.dark}1f)` }}>
          {company.logoUrl ? (
            <Box component="img" src={company.logoUrl} alt={company.name} sx={{ maxWidth: '72%', maxHeight: '72%', objectFit: 'contain' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          ) : (
            <Box sx={{ width: 60, height: 60, color: 'primary.main', opacity: 0.85 }} dangerouslySetInnerHTML={{ __html: companySvg() }} />
          )}
        </Box>
        <Divider />
        {/* BOTTOM — name + quick stats */}
        <Box sx={{ p: 2, width: '100%' }}>
          <Typography fontWeight={700} noWrap>{company.name}</Typography>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
            {company.shortName && <Typography variant="caption" color="text.secondary">{company.shortName}</Typography>}
            {company.code && <Chip size="small" variant="outlined" label={company.code} sx={{ height: 18 }} />}
          </Stack>
          <Stack direction="row" spacing={2} sx={{ mt: 1.25 }}>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <PeopleIcon sx={{ fontSize: 15, color: 'text.secondary' }} />
              <Typography variant="caption" color="text.secondary">{company._count?.users ?? 0} users</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <DevicesIcon sx={{ fontSize: 15, color: 'text.secondary' }} />
              <Typography variant="caption" color="text.secondary">{company._count?.assets ?? 0} assets</Typography>
            </Stack>
          </Stack>
        </Box>
      </CardActionArea>
    </Card>
  );
}

// A curated palette so people who don't know hex codes can just tap a colour.
// Spread across the wheel; each is a pleasant, accessible mid-tone.
const PRESET_COLORS = [
  '#6366f1', '#4f46e5', '#7c3aed', '#a855f7', '#d946ef', '#ec4899',
  '#f472b6', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16',
  '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#38bdf8', '#3b82f6',
  '#2563eb', '#1e3a8a', '#0f172a', '#334155', '#64748b', '#78716c',
];

// Compact colour picker: tappable presets + a native swatch + the hex, all in sync.
function ColorField({ label, value, onChange }) {
  const safe = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value || '') ? value : '#6366f1';
  const current = (value || '').toLowerCase();
  return (
    <Box sx={{ flex: 1 }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>

      {/* Preset swatches — tap to pick, no hex knowledge needed */}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: 0.5, mt: 0.5, mb: 1 }}>
        {PRESET_COLORS.map((c) => {
          const selected = current === c.toLowerCase();
          return (
            <Tooltip key={c} title={c} arrow>
              <Box
                onClick={() => onChange(c)}
                sx={{
                  width: '100%', aspectRatio: '1', borderRadius: '50%', cursor: 'pointer',
                  bgcolor: c, transition: 'transform .12s',
                  boxShadow: selected ? (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 4px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,0.12)',
                  transform: selected ? 'scale(1.15)' : 'none',
                  '&:hover': { transform: 'scale(1.15)' },
                }}
              />
            </Tooltip>
          );
        })}
      </Box>

      {/* Power-user row: native picker for any custom colour + editable hex */}
      <Stack direction="row" spacing={1} alignItems="center">
        <Box
          component="input" type="color" value={safe}
          onChange={(e) => onChange(e.target.value)}
          sx={{
            width: 40, height: 38, p: 0, border: '1px solid', borderColor: 'divider',
            borderRadius: 1.5, cursor: 'pointer', bgcolor: 'transparent', flexShrink: 0,
          }}
        />
        <TextField size="small" value={value || ''} onChange={(e) => onChange(e.target.value)}
          placeholder="#6366f1" sx={{ flex: 1 }} inputProps={{ style: { fontFamily: 'monospace' } }}
          helperText="Tap a colour above, or type/pick a custom one" />
      </Stack>
    </Box>
  );
}
