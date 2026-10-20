import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { api } from '../../api/client.js';
import { StatCard } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { WorkshopShell, WorkshopSection, WorkshopSubTabs, WorkshopRegisterTable, workshopDialogTitleSx } from './_ui.jsx';

const CATEGORIES = ['SPARE_PART', 'WORKSHOP_ASSET', 'WORKSHOP_CONSUMABLE', 'SAFETY_ITEM', 'TOOL', 'TYRE', 'OTHER_WORKSHOP'];
const requestColor = (s) => ({ PENDING: 'warning', APPROVED: 'info', PARTIALLY_FULFILLED: 'secondary', FULFILLED: 'success', REJECTED: 'error', RETURNED: 'default' }[s] || 'default');
const tyreColor = (s) => ({ NEW: 'success', IN_USE: 'primary', SPARE: 'info', RETREAD: 'warning', SCRAP: 'default' }[s] || 'default');
const toolColor = (s) => ({ AVAILABLE: 'success', CHECKED_OUT: 'warning', IN_MAINTENANCE: 'info', LOST: 'error', RETIRED: 'default' }[s] || 'default');
const partColor = (s) => ({ AWAITING_DECISION: 'warning', RETURNED_TO_STORE: 'success', SCRAPPED: 'default', WARRANTY_RETURN: 'info', QUARANTINE: 'error' }[s] || 'default');

const ASSET_TABS = [
  { value: 'stock', label: 'Stock & Spares' },
  { value: 'requests', label: 'Driver Requests' },
  { value: 'tyres', label: 'Tyres' },
  { value: 'tools', label: 'Tools' },
  { value: 'removed-parts', label: 'Removed Parts' },
];

const nameOfDriver = (r) => r.driver?.employee
  ? `${r.driver.employee.firstName} ${r.driver.employee.lastName} (${r.driver.employee.employeeNo})`
  : r.driver?.externalName || 'Driver';

export default function WorkshopAssets() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions(user);
  const canStock = can('fleet.workshop.job.manage');
  const canRegister = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER'].includes(user?.role);
  const [tab, setTab] = useState('stock');
  const [stock, setStock] = useState([]);
  const [requests, setRequests] = useState([]);
  const [registerRows, setRegisterRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'stock') {
        const { data } = await api.get('/fleet/workshop/catalog'); setStock(data.data || []);
      } else if (tab === 'requests') {
        const { data } = await api.get('/fleet/workshop/stock-requests'); setRequests(data.data || []);
      } else {
        const { data } = await api.get(`/workshop/${tab}`); setRegisterRows(data.data || []);
      }
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load Workshop assets'); }
    finally { setLoading(false); }
  }, [tab, toast]);
  useEffect(() => { load(); }, [load]);

  const stockSummary = useMemo(() => ({
    lines: stock.length,
    units: stock.reduce((sum, x) => sum + Number(x.quantity || 0), 0),
    low: stock.filter((x) => Number(x.quantity || 0) <= Number(x.reorderLevel || 0)).length,
    value: stock.reduce((sum, x) => sum + Number(x.quantity || 0) * Number(x.unitCost || 0), 0),
  }), [stock]);

  const openStock = () => { setForm({ sku: '', name: '', category: 'SPARE_PART', unit: 'pcs', quantity: 0, reorderLevel: 5, unitCost: '', location: '' }); setDialog('stock'); };
  const saveStock = async () => {
    setSaving(true);
    try { await api.post('/fleet/workshop/catalog', form, { _silent: true }); toast.success('Workshop stock item added'); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not add stock item'); }
    finally { setSaving(false); }
  };
  const openAdjust = (item) => { setSelected(item); setForm({ quantity: item.quantity, reorderLevel: item.reorderLevel, unitCost: item.unitCost ?? '', location: item.location || '', reason: '' }); setDialog('adjust'); };
  const adjustStock = async () => {
    setSaving(true);
    try { await api.patch(`/fleet/workshop/catalog/${selected.id}`, form, { _silent: true }); toast.success('Workshop stock updated'); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update stock'); }
    finally { setSaving(false); }
  };
  const decide = async (request, action) => {
    const note = action === 'REJECT' ? window.prompt('Reason for rejection') : '';
    if (action === 'REJECT' && !note) return;
    const quantity = action === 'FULFIL' ? Number(window.prompt(`Quantity to issue (available ${request.item?.quantity || 0})`, request.quantityApproved || request.quantityRequested) || 0) : undefined;
    if (action === 'FULFIL' && quantity < 1) return;
    try {
      await api.post(`/fleet/workshop/stock-requests/${request.id}/decide`, { action, note, ...(quantity ? { quantityIssued: quantity } : {}) }, { _silent: true });
      toast.success(`Request ${action.toLowerCase()}d`); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update request'); }
  };

  const createRegister = async () => {
    const endpoint = `/workshop/${tab}`;
    setSaving(true);
    try { await api.post(endpoint, form, { _silent: true }); toast.success('Workshop record added'); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not add Workshop record'); }
    finally { setSaving(false); }
  };
  const openRegister = () => {
    if (tab === 'tyres') setForm({ serialNumber: '', brand: '', size: '', treadDepthMm: '', status: 'NEW' });
    if (tab === 'tools') setForm({ name: '', code: '', category: '', calibrationDue: '' });
    if (tab === 'removed-parts') setForm({ partName: '', partNumber: '', quantity: 1, reason: '', disposition: 'AWAITING_DECISION' });
    setDialog('register');
  };

  const headerAction = tab === 'stock' && canStock
    ? <Button variant="contained" startIcon={<AddIcon />} onClick={openStock}>Add stock / spare</Button>
    : canRegister && ['tyres', 'tools', 'removed-parts'].includes(tab)
      ? <Button variant="contained" startIcon={<AddIcon />} onClick={openRegister}>Add record</Button>
      : null;

  return (
    <WorkshopShell
      icon={Inventory2Icon}
      title="Workshop Inventory"
      subtitle="Stock, spares and asset registers."
      action={headerAction}
    >
      <WorkshopSubTabs tabs={ASSET_TABS} value={tab} onChange={setTab} />

      {tab === 'stock' && <>
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          <Grid item xs={6} md={3}><StatCard label="Stock lines" value={stockSummary.lines} icon={Inventory2Icon} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Total units" value={stockSummary.units} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Low stock" value={stockSummary.low} color={stockSummary.low ? 'warning' : 'success'} /></Grid>
          <Grid item xs={6} md={3}><StatCard label="Stock value" value={`TZS ${stockSummary.value.toLocaleString()}`} /></Grid>
        </Grid>
        <WorkshopSection title={`Stock (${stock.length})`} dense>
          <WorkshopRegisterTable
            headers={['SKU / Item', 'Category', 'Location', 'Available', 'Stock level', '']}
            rows={stock}
            maxHeight={520}
            emptyMessage="No Workshop stock has been published yet."
            renderRow={(x) => {
              const pct = x.reorderLevel ? Math.min(100, Math.round((x.quantity / Math.max(x.reorderLevel * 2, 1)) * 100)) : 100;
              const low = x.quantity <= x.reorderLevel;
              return [
                <Box><Typography fontWeight={750}>{x.name}</Typography><Typography variant="caption" color="text.secondary">{x.sku}</Typography></Box>,
                <Chip size="small" label={pretty(x.category)} />,
                x.location || '—',
                `${x.quantity} ${x.unit}`,
                <Box sx={{ minWidth: 150 }}>
                  <LinearProgress variant="determinate" value={pct} color={low ? 'error' : 'success'} sx={{ height: 8, borderRadius: 4 }} />
                  <Typography variant="caption" color={low ? 'error.main' : 'text.secondary'}>{low ? `Reorder at ${x.reorderLevel}` : 'Healthy stock'}</Typography>
                </Box>,
                canStock && <Button size="small" onClick={() => openAdjust(x)}>Adjust</Button>,
              ];
            }}
          />
        </WorkshopSection>
      </>}

      {tab === 'requests' && (
        <WorkshopSection title={`Driver requests (${requests.length})`} dense>
          <WorkshopRegisterTable
            headers={['Driver', 'Item', 'Requested', 'Issued', 'Status', 'Reason', '']}
            rows={requests}
            maxHeight={520}
            emptyMessage="No driver Workshop requests yet."
            renderRow={(r) => [
              nameOfDriver(r),
              <Box><Typography fontWeight={700}>{r.item?.name}</Typography><Typography variant="caption">{pretty(r.item?.category)}</Typography></Box>,
              `${r.quantityRequested} ${r.item?.unit}`,
              r.quantityIssued || 0,
              <Chip size="small" color={requestColor(r.status)} label={pretty(r.status)} />,
              <Box sx={{ maxWidth: 260 }}><Typography variant="body2">{r.reason}</Typography>{r.workshopNote && <Typography variant="caption" color="text.secondary">Workshop: {r.workshopNote}</Typography>}</Box>,
              <Stack direction="row" justifyContent="flex-end" spacing={0.5}>
                {canStock && r.status === 'PENDING' && <><Button size="small" onClick={() => decide(r, 'APPROVE')}>Approve</Button><Button size="small" color="error" onClick={() => decide(r, 'REJECT')}>Reject</Button></>}
                {canStock && ['PENDING', 'APPROVED', 'PARTIALLY_FULFILLED'].includes(r.status) && <Button size="small" variant="contained" onClick={() => decide(r, 'FULFIL')}>Issue</Button>}
                {canStock && r.returnRequired && ['FULFILLED', 'PARTIALLY_FULFILLED'].includes(r.status) && <Button size="small" onClick={() => decide(r, 'RETURN')}>Returned</Button>}
              </Stack>,
            ]}
          />
        </WorkshopSection>
      )}

      {tab === 'tyres' && (
        <WorkshopSection title={`Tyres (${registerRows.length})`} dense>
          <WorkshopRegisterTable headers={['Serial', 'Brand', 'Size', 'Status', 'Position']} rows={registerRows} renderRow={(t) => [t.serialNumber, t.brand || '—', t.size || '—', <Chip size="small" color={tyreColor(t.status)} label={pretty(t.status)} />, t.position || '—']} />
        </WorkshopSection>
      )}
      {tab === 'tools' && (
        <WorkshopSection title={`Tools (${registerRows.length})`} dense>
          <WorkshopRegisterTable headers={['Name', 'Code', 'Category', 'Status', 'Holder']} rows={registerRows} renderRow={(t) => [t.name, t.code || '—', t.category || '—', <Chip size="small" color={toolColor(t.status)} label={pretty(t.status)} />, t.assignedToId || '—']} />
        </WorkshopSection>
      )}
      {tab === 'removed-parts' && (
        <WorkshopSection title={`Removed parts (${registerRows.length})`} dense>
          <WorkshopRegisterTable headers={['Part', 'Part no.', 'Quantity', 'Disposition', 'Reason']} rows={registerRows} renderRow={(t) => [t.partName, t.partNumber || '—', t.quantity, <Chip size="small" color={partColor(t.disposition)} label={pretty(t.disposition)} />, t.reason || '—']} />
        </WorkshopSection>
      )}

      <Dialog open={dialog === 'stock'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Add Workshop stock or asset</DialogTitle>
        <DialogContent dividers><Grid container spacing={2}>
          <Grid item xs={5}><TextField fullWidth size="small" label="SKU / part number" value={form.sku || ''} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} /></Grid><Grid item xs={7}><TextField fullWidth size="small" label="Item name" value={form.name || ''} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Grid>
          <Grid item xs={6}><TextField select fullWidth size="small" label="Category" value={form.category || 'SPARE_PART'} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{CATEGORIES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid><Grid item xs={3}><TextField fullWidth size="small" label="Unit" value={form.unit || 'pcs'} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></Grid><Grid item xs={3}><TextField fullWidth size="small" type="number" label="Opening qty" value={form.quantity ?? 0} onChange={(e) => setForm((f) => ({ ...f, quantity: Number(e.target.value) }))} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Reorder level" value={form.reorderLevel ?? 5} onChange={(e) => setForm((f) => ({ ...f, reorderLevel: Number(e.target.value) }))} /></Grid><Grid item xs={4}><TextField fullWidth size="small" type="number" label="Unit cost" value={form.unitCost ?? ''} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} /></Grid><Grid item xs={4}><TextField fullWidth size="small" label="Location" value={form.location || ''} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} /></Grid>
        </Grid></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={saveStock}>Save item</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'adjust'} onClose={() => setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Adjust {selected?.name}</DialogTitle>
        <DialogContent dividers><Stack spacing={2}><Alert severity="info">Current stock: {selected?.quantity} {selected?.unit}</Alert><TextField type="number" label="New quantity" value={form.quantity ?? 0} onChange={(e) => setForm((f) => ({ ...f, quantity: Number(e.target.value) }))} /><TextField type="number" label="Reorder level" value={form.reorderLevel ?? 0} onChange={(e) => setForm((f) => ({ ...f, reorderLevel: Number(e.target.value) }))} /><TextField label="Location" value={form.location || ''} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} /><TextField label="Adjustment reason" value={form.reason || ''} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></Stack></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={adjustStock}>Update stock</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'register'} onClose={() => setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Add {pretty(tab)}</DialogTitle>
        <DialogContent dividers><Stack spacing={2}>
          {tab === 'tyres' && <><TextField label="Serial number" value={form.serialNumber || ''} onChange={(e) => setForm((f) => ({ ...f, serialNumber: e.target.value }))} /><TextField label="Brand" value={form.brand || ''} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} /><TextField label="Size" value={form.size || ''} onChange={(e) => setForm((f) => ({ ...f, size: e.target.value }))} /><TextField type="number" label="Tread depth (mm)" value={form.treadDepthMm || ''} onChange={(e) => setForm((f) => ({ ...f, treadDepthMm: e.target.value }))} /></>}
          {tab === 'tools' && <><TextField label="Tool name" value={form.name || ''} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /><TextField label="Code" value={form.code || ''} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} /><TextField label="Category" value={form.category || ''} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} /></>}
          {tab === 'removed-parts' && <><TextField label="Part name" value={form.partName || ''} onChange={(e) => setForm((f) => ({ ...f, partName: e.target.value }))} /><TextField label="Part number" value={form.partNumber || ''} onChange={(e) => setForm((f) => ({ ...f, partNumber: e.target.value }))} /><TextField type="number" label="Quantity" value={form.quantity || 1} onChange={(e) => setForm((f) => ({ ...f, quantity: Number(e.target.value) }))} /><TextField label="Reason removed" value={form.reason || ''} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></>}
        </Stack></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={createRegister}>Save</Button></DialogActions>
      </Dialog>
    </WorkshopShell>
  );
}
