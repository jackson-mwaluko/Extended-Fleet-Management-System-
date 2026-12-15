import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Box, Card, CardActionArea, Button, Stack, Typography, Grid, Avatar, IconButton, DialogContent, Drawer, Divider, ToggleButton, ToggleButtonGroup, Chip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import RestoreIcon from '@mui/icons-material/RestoreOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import CloseIcon from '@mui/icons-material/Close';
import DeactivateIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import ReactivateIcon from '@mui/icons-material/PlayCircleOutlineRounded';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import { api, ACTING_COMPANY_KEY } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';
import { companySvg } from '../assets/categoryIcons.js';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import CompanyFormDialog from './CompanyFormDialog.jsx';

const BRAND_FIELDS = ['brandPrimary', 'brandSecondary', 'brandAccent'];
const CONTACT_FIELDS = ['addressLine1', 'addressLine2', 'street', 'city', 'country', 'poBox', 'telephone', 'email', 'website', 'facebookUrl', 'instagramUrl', 'linkedinUrl'];
const COMPANY_PROFILE = [
  ['legalEntityType', 'Legal entity type'], ['registrationNumber', 'Registration number'],
  ['businessType', 'Industry / business type'], ['currency', 'Company currency'], ['tin', 'TIN'], ['vrn', 'VRN'],
];
const OPTIONAL_FIELDS = [...COMPANY_PROFILE.map(([field]) => field), 'description', ...CONTACT_FIELDS];

// Sensible defaults so a company without branding still looks intentional.
const DEFAULT_BRAND = { brandPrimary: '#6366f1', brandSecondary: '#f472b6', brandAccent: '#38bdf8' };

const emptyForm = {
  name: '', shortName: '', code: '', tin: '', vrn: '',
  legalEntityType: '', registrationNumber: '', businessType: '', currency: 'TZS', description: '',
  ...DEFAULT_BRAND,
  addressLine1: '', addressLine2: '', street: '', city: '', country: '',
  poBox: '', telephone: '', email: '', website: '',
  facebookUrl: '', instagramUrl: '', linkedinUrl: '',
};

export default function Companies() {
  const { toast } = useToast();
  const { user, refreshUser } = useAuth();
  const canManage = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(user?.role);

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('active');
  const [view, setView] = useState(() => localStorage.getItem('fleetops.companyView') || 'cards');
  const [detail, setDetail] = useState(null);
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [logoFile, setLogoFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [confirmStatus, setConfirmStatus] = useState(null);
  const [changingStatus, setChangingStatus] = useState(false);
  const listRequest = useRef(0);
  const companyProfile = detail ? COMPANY_PROFILE.filter(([field]) => detail[field]) : [];

  useEffect(() => { localStorage.setItem('fleetops.companyView', view); }, [view]);

  const load = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    try {
      const params = tab === 'history' ? { archived: '1' } : tab === 'inactive' ? { inactive: '1' } : undefined;
      const { data } = await api.get('/companies', { params });
      if (request === listRequest.current) setRows(data.data);
    } catch {
      if (request === listRequest.current) setRows([]);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [tab]);
  useEffect(() => {
    load();
    return () => { listRequest.current += 1; };
  }, [load]);

  const openCreate = () => { setForm(emptyForm); setLogoFile(null); setDialog('create'); };
  const openEdit = (row) => {
    const f = { id: row.id, name: row.name, shortName: row.shortName || '', code: row.code || '' };
    BRAND_FIELDS.forEach((k) => { f[k] = row[k] || DEFAULT_BRAND[k]; });
    OPTIONAL_FIELDS.forEach((k) => { f[k] = row[k] || ''; });
    f.logoUrl = row.logoUrl || '';
    setForm(f); setLogoFile(null); setDialog('edit');
  };

  // Only send fields the API knows about.
  const buildPayload = () => {
    const p = { name: form.name, shortName: form.shortName, code: form.code };
    [...BRAND_FIELDS, ...OPTIONAL_FIELDS].forEach((k) => { p[k] = form[k] || null; });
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

  const changeStatus = async () => {
    const { id, name, isActive } = confirmStatus;
    setChangingStatus(true);
    try {
      await api.patch(`/companies/${id}/status`, { isActive: !isActive }, { _silent: true });
      if (isActive && localStorage.getItem(ACTING_COMPANY_KEY) === id) localStorage.removeItem(ACTING_COMPANY_KEY);
      toast.success(isActive ? `${name} deactivated.` : `${name} reactivated.`);
      setConfirmStatus(null);
      setDetail(null);
      load();
      window.dispatchEvent(new Event('fleetops:acting-company-changed'));
      await refreshUser();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not change company status.');
    } finally {
      setChangingStatus(false);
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
        lede={tab === 'history' ? 'Restore deleted companies and reconnect their linked users and assets.'
          : tab === 'inactive' ? 'Reactivate a company to make it available in company selections again.'
            : 'Manage the group’s companies, branding, and contact details.'}
        status={!loading && <StatusPill label="Ready" tone="info" />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh companies"
        actions={(
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            {canManage && (
              <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_e, v) => v && setTab(v)}>
                <ToggleButton value="active">Active</ToggleButton>
                <ToggleButton value="inactive">Inactive</ToggleButton>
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
            title={tab === 'history' ? 'No deleted companies' : tab === 'inactive' ? 'No inactive companies' : 'No active companies'}
            subtitle={tab === 'active' ? 'Add or reactivate a company to make it available in the app.' : undefined}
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
                {detail.isActive === false && !detail.deletedAt && <Chip size="small" variant="outlined" color="warning" label="Inactive" />}
              </Stack>
              {(companyProfile.length > 0 || detail.description) && (
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5, mb: 2 }}>
                  {companyProfile.map(([field, label]) => (
                    <Box key={field} sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{detail[field]}</Typography>
                    </Box>
                  ))}
                  {detail.description && (
                    <Box sx={{ gridColumn: '1 / -1' }}>
                      <Typography variant="caption" color="text.secondary" display="block">Company description</Typography>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{detail.description}</Typography>
                    </Box>
                  )}
                </Box>
              )}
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
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {tab === 'active' ? (
                    <>
                      <Button variant="outlined" startIcon={<EditIcon />} onClick={() => { setDetail(null); openEdit(detail); }}>Edit</Button>
                      <Button variant="outlined" color="warning" startIcon={<DeactivateIcon />} onClick={() => setConfirmStatus(detail)}>Deactivate company</Button>
                      <Button variant="outlined" color="error" startIcon={<DeleteIcon />} onClick={() => setConfirmDel(detail)}>Delete</Button>
                    </>
                  ) : tab === 'inactive' ? (
                    <Button variant="contained" color="success" startIcon={<ReactivateIcon />} onClick={() => setConfirmStatus(detail)}>Reactivate company</Button>
                  ) : (
                    <Button variant="contained" color="success" startIcon={<RestoreIcon />} onClick={() => doRestore(detail)}>Restore</Button>
                  )}
                </Stack>
              )}
            </Box>
          </Box>
        )}
      </Drawer>

      {dialog && <CompanyFormDialog mode={dialog} form={form} setForm={setForm} logoFile={logoFile} setLogoFile={setLogoFile}
        saving={saving} onClose={() => setDialog(null)} onSave={save} />}

      <Dialog open={!!confirmStatus} onClose={changingStatus ? undefined : () => setConfirmStatus(null)} maxWidth="xs" fullWidth>
        <DialogTitle icon={confirmStatus?.isActive ? DeactivateIcon : ReactivateIcon}>
          {confirmStatus?.isActive ? 'Deactivate company?' : 'Reactivate company?'}
        </DialogTitle>
        <DialogContent>
          {confirmStatus?.isActive
            ? <Typography variant="body2"><strong>{confirmStatus.name}</strong> will be hidden from active company selections. Its records and links to users and assets will be kept.</Typography>
            : <Typography variant="body2"><strong>{confirmStatus?.name}</strong> will be available in company selections again.</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmStatus(null)} disabled={changingStatus}>Cancel</Button>
          <Button variant="contained" color={confirmStatus?.isActive ? 'warning' : 'success'} disabled={changingStatus} onClick={changeStatus}>
            {changingStatus ? 'Updating…' : confirmStatus?.isActive ? 'Deactivate company' : 'Reactivate company'}
          </Button>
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
