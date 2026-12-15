/*
 * Workshop → Assets: the stores and the registers.
 *
 * Six tabs: stock & spares, drivers' requests for stock, tyres, batteries,
 * tools, and parts taken off trucks. Tyres and batteries open their full history. Each tab has tiles that count and filter it, a
 * search, and rows that say what each item is and what can be done with it.
 * Rejecting and issuing a driver's request use proper dialogs, not browser prompts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, CircularProgress, DialogContent, IconButton, InputAdornment, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import RemoveShoppingCartIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import HandymanIcon from '@mui/icons-material/HandymanOutlined';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import TireRepairIcon from '@mui/icons-material/TireRepairOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import WaterDropIcon from '@mui/icons-material/WaterDropOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import RecyclingIcon from '@mui/icons-material/RecyclingOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { useBrand } from '../../theme/brand.js';
import { ComponentHistoryDialog } from './JobCardParts.jsx';
import BatteryIcon from '@mui/icons-material/BatteryChargingFullOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';

const CATEGORY = {
  SPARE_PART: { label: 'Spare part', icon: HandymanIcon, color: '#4f46e5' },
  WORKSHOP_ASSET: { label: 'Workshop asset', icon: Inventory2Icon, color: '#0891b2' },
  WORKSHOP_CONSUMABLE: { label: 'Consumable', icon: WaterDropIcon, color: '#0ea5e9' },
  SAFETY_ITEM: { label: 'Safety item', icon: HealthAndSafetyIcon, color: '#16a34a' },
  TOOL: { label: 'Tool', icon: ConstructionIcon, color: '#d97706' },
  TYRE: { label: 'Tyre', icon: TireRepairIcon, color: '#7c3aed' },
  LUBRICANT: { label: 'Lubricant', icon: WaterDropIcon, color: '#b45309' },
  BATTERY: { label: 'Battery', icon: Inventory2Icon, color: '#0f766e' },
  PPE: { label: 'PPE', icon: HealthAndSafetyIcon, color: '#15803d' },
  OTHER_WORKSHOP: { label: 'Other', icon: CategoryIcon, color: '#64748b' },
};
const CATEGORIES = Object.keys(CATEGORY);

const REQUEST_LOOK = { PENDING: '#d97706', APPROVED: '#2563eb', PARTIALLY_FULFILLED: '#7c3aed', FULFILLED: '#16a34a', REJECTED: '#dc2626', RETURNED: '#64748b' };
const TYRE_LOOK = { NEW: '#16a34a', IN_USE: '#4f46e5', SPARE: '#0891b2', RETREAD: '#d97706', SCRAP: '#64748b' };
const BATTERY_LOOK = { NEW: '#16a34a', IN_USE: '#4f46e5', SPARE: '#0891b2', CHARGING: '#d97706', SCRAP: '#64748b' };
const TOOL_LOOK = { AVAILABLE: '#16a34a', CHECKED_OUT: '#d97706', IN_MAINTENANCE: '#2563eb', LOST: '#dc2626', RETIRED: '#64748b' };
const PART_LOOK = { AWAITING_DECISION: '#d97706', RETURNED_TO_STORE: '#16a34a', SCRAPPED: '#64748b', WARRANTY_RETURN: '#2563eb', QUARANTINE: '#dc2626' };

const TABS = [
  { value: 'stock', label: 'Stock & Spares', icon: Inventory2Icon, lede: 'Parts and consumables in the workshop store.' },
  { value: 'requests', label: 'Driver Requests', icon: AssignmentIcon, lede: 'What drivers have asked the store for.' },
  { value: 'tyres', label: 'Tyres', icon: TireRepairIcon, lede: 'Every tyre by serial, where it is and its state.' },
  { value: 'batteries', label: 'Batteries', icon: BatteryIcon, lede: 'Every battery by serial, where it is fitted and its warranty.' },
  { value: 'tools', label: 'Tools', icon: ConstructionIcon, lede: 'Workshop tools and who holds them.' },
  { value: 'removed-parts', label: 'Removed Parts', icon: RecyclingIcon, lede: 'Parts taken off trucks and what happens to them.' },
];

/** Where a stock line stands against its reorder level. Exported for the tests. */
export function stockState(item) {
  const q = Number(item.quantity || 0);
  if (q <= 0) return 'OUT';
  if (q <= Number(item.reorderLevel || 0)) return 'LOW';
  return 'OK';
}

/** The store in figures. Exported for the tests. */
export function stockSummary(stock = []) {
  return {
    lines: stock.length,
    units: stock.reduce((s, x) => s + Number(x.quantity || 0), 0),
    low: stock.filter((x) => stockState(x) === 'LOW').length,
    out: stock.filter((x) => stockState(x) === 'OUT').length,
    value: stock.reduce((s, x) => s + Number(x.quantity || 0) * Number(x.unitCost || 0), 0),
  };
}

const compact = (n) => { const v = Number(n || 0); if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`; if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`; return v.toLocaleString(); };
const nameOfDriver = (r) => (r.driver?.employee ? `${r.driver.employee.firstName} ${r.driver.employee.lastName}` : r.driver?.externalName || 'Driver');
const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const countBy = (rows, key) => rows.reduce((m, r) => { m[r[key]] = (m[r[key]] || 0) + 1; return m; }, {});
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

function Row({ children, tone }) {
  return (
    <Box sx={{ display: 'grid', alignItems: 'center', gap: { xs: 1, md: 2 }, p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: tone ? alpha(tone, 0.35) : 'divider', bgcolor: 'background.paper', gridTemplateColumns: { xs: 'auto 1fr', md: 'auto minmax(0,1.6fr) minmax(0,1fr) minmax(0,1.2fr) auto' } }}>
      {children}
    </Box>
  );
}

function Lead({ icon: Icon, color }) {
  return <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.1) }}><Icon /></Box>;
}

function Cell({ label, children, span }) {
  return (
    <Box sx={{ minWidth: 0, gridColumn: span ? { xs: '1 / -1', md: 'auto' } : { xs: '2', md: 'auto' } }}>
      {label && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>}
      {children}
    </Box>
  );
}

function Empty({ icon: Icon, title, text, action }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 6, px: 2, borderRadius: '22px', border: '1px dashed', borderColor: 'divider', bgcolor: 'background.paper', textAlign: 'center' }}>
      <Box sx={{ width: 58, height: 58, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 28 }} /></Box>
      <Typography sx={{ fontWeight: 900, fontSize: 17 }}>{title}</Typography>
      <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 440 }}>{text}</Typography>
      {action}
    </Stack>
  );
}

function Tabs({ value, onChange }) {
  return (
    <Stack direction="row" spacing={0.6} sx={{ mb: 1.75, overflowX: 'auto', pb: 0.25 }} role="tablist" aria-label="Workshop assets">
      {TABS.map((t) => {
        const on = value === t.value;
        return (
          <ButtonBase key={t.value} role="tab" aria-selected={on} onClick={() => onChange(t.value)}
            sx={{ flexShrink: 0, gap: 0.85, px: 1.5, py: 0.9, borderRadius: '12px', fontSize: 13.5, fontWeight: on ? 800 : 700, border: '1.5px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper', boxShadow: on ? (th) => `0 10px 20px -14px ${th.palette.primary.main}` : 'none', '&:hover': { borderColor: 'primary.main' } }}>
            <t.icon sx={{ fontSize: 18 }} />{t.label}
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

export default function WorkshopAssets() {
  const B = useBrand();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can } = useFleetPermissions(user);
  const canStock = can('fleet.workshop.job.manage');
  const canRegister = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'GENERAL_MANAGER'].includes(user?.role);
  const [tab, setTab] = useState('stock');
  const [stock, setStock] = useState([]);
  const [requests, setRequests] = useState([]);
  const [registerRows, setRegisterRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(null);
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'stock') { const { data } = await api.get('/fleet/workshop/catalog', { _silent: true }); setStock(data.data || []); }
      else if (tab === 'requests') { const { data } = await api.get('/fleet/workshop/stock-requests', { _silent: true }); setRequests(data.data || []); }
      else { const { data } = await api.get(`/workshop/${tab}`, { _silent: true }); setRegisterRows(data.data || []); }
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load workshop assets'); }
    finally { setLoading(false); }
  }, [tab, toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setFilter(null); setQuery(''); }, [tab]);

  const summary = useMemo(() => stockSummary(stock), [stock]);
  const q = query.trim().toLowerCase();
  const has = (text) => !q || String(text || '').toLowerCase().includes(q);
  const pick = (v) => setFilter((f) => (f === v ? null : v));
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  // ── Stock ──
  const openStock = () => { setForm({ sku: '', name: '', category: 'SPARE_PART', unit: 'pcs', quantity: 0, reorderLevel: 5, unitCost: '', location: '' }); setDialog('stock'); };
  const saveStock = async () => {
    if (!form.sku?.trim() || !form.name?.trim()) { toast.error('Give the item a part number and a name'); return; }
    setSaving(true);
    try { await api.post('/fleet/workshop/catalog', form, { _silent: true }); toast.success(`${form.name} added to the store`); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not add the item'); }
    finally { setSaving(false); }
  };
  const openAdjust = (item) => { setSelected(item); setForm({ quantity: item.quantity, reorderLevel: item.reorderLevel, unitCost: item.unitCost ?? '', location: item.location || '', reason: '' }); setDialog('adjust'); };
  const adjustStock = async () => {
    if (Number(form.quantity) !== Number(selected.quantity) && !form.reason?.trim()) { toast.error('Say why the quantity changed'); return; }
    setSaving(true);
    try { await api.patch(`/fleet/workshop/catalog/${selected.id}`, form, { _silent: true }); toast.success(`${selected.name} updated`); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not update the stock'); }
    finally { setSaving(false); }
  };

  // ── Driver requests ──
  const decide = async (request, action, extra = {}) => {
    setSaving(true);
    try {
      const response = await api.post(`/fleet/workshop/stock-requests/${request.id}/decide`, { action, note: '', ...extra }, { _silent: true });
      const pending = response?.data?.data?.status === 'PENDING';
      toast.success({ APPROVE: pending ? 'Level approved' : 'Request approved', REJECT: 'Request rejected', FULFIL: 'Stock issued', RETURN: 'Marked as returned' }[action] || 'Request updated');
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update the request'); }
    finally { setSaving(false); }
  };
  const openReject = (r) => { setSelected(r); setForm({ note: '' }); setDialog('reject'); };
  const openIssue = (r) => { setSelected(r); setForm({ quantity: r.quantityApproved || r.quantityRequested }); setDialog('issue'); };

  // ── Registers ──
  const openRegister = () => {
    if (tab === 'tyres') setForm({ serialNumber: '', brand: '', size: '', treadDepthMm: '', status: 'NEW' });
    if (tab === 'batteries') setForm({ serialNumber: '', brand: '', model: '', voltage: '', capacityAh: '', warrantyUntil: '', cost: '', status: 'NEW' });
    if (tab === 'tools') setForm({ name: '', code: '', category: '', calibrationDue: '' });
    if (tab === 'removed-parts') setForm({ partName: '', partNumber: '', quantity: 1, reason: '', disposition: 'AWAITING_DECISION' });
    setDialog('register');
  };
  const createRegister = async () => {
    setSaving(true);
    try { await api.post(`/workshop/${tab}`, form, { _silent: true }); toast.success('Record added'); setDialog(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not add the record'); }
    finally { setSaving(false); }
  };

  const meta = TABS.find((t) => t.value === tab);
  const addButton = tab === 'stock' && canStock
    ? <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openStock} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>Add stock / spare</Button>
    : canRegister && ['tyres', 'batteries', 'tools', 'removed-parts'].includes(tab)
      ? <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openRegister} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>Add {tab === 'tyres' ? 'tyre' : tab === 'batteries' ? 'battery' : tab === 'tools' ? 'tool' : 'removed part'}</Button>
      : null;

  // What each tab shows, after the tiles and search.
  const stockRows = stock.filter((x) => (!filter || (filter.startsWith('cat:') ? x.category === filter.slice(4) : stockState(x) === filter)) && has(`${x.name} ${x.sku} ${x.location} ${x.category}`))
    .sort((a, b) => ({ OUT: 0, LOW: 1, OK: 2 }[stockState(a)] - { OUT: 0, LOW: 1, OK: 2 }[stockState(b)]) || a.name.localeCompare(b.name));
  const reqCounts = countBy(requests, 'status');
  const requestRows = requests.filter((r) => (!filter || r.status === filter) && has(`${nameOfDriver(r)} ${r.item?.name} ${r.reason}`));
  const regKey = tab === 'removed-parts' ? 'disposition' : 'status';
  const regLook = tab === 'tyres' ? TYRE_LOOK : tab === 'batteries' ? BATTERY_LOOK : tab === 'tools' ? TOOL_LOOK : PART_LOOK;
  const regCounts = countBy(registerRows, regKey);
  const regRows = registerRows.filter((r) => (!filter || r[regKey] === filter) && has(Object.values(r).filter((v) => typeof v === 'string').join(' ')));
  const usedCategories = [...new Set(stock.map((x) => x.category))];

  return (
    <Deck label="Workshop assets">
      <PageTitle icon={meta.icon} title="Workshop Assets" lede={meta.lede}>
        <Tooltip title="Refresh"><IconButton aria-label="Refresh" onClick={load} sx={{ borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', width: 40, height: 40 }}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
        {addButton}
      </PageTitle>

      <Tabs value={tab} onChange={setTab} />

      {/* ── Tiles ── */}
      {tab === 'stock' && (
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' }, mb: 1.5 }}>
          <FigureTile icon={LayersIcon} color={B.main} value={loading ? null : summary.lines} label="Stock lines" active={!filter} onClick={() => setFilter(null)} />
          <FigureTile icon={Inventory2Icon} color="#0891b2" value={loading ? null : summary.units.toLocaleString()} label="Total units" hint="Units on the shelf across every line" />
          <FigureTile icon={WarningIcon} color="#d97706" value={loading ? null : summary.low} label="Low stock" hint="At or below the reorder level" active={filter === 'LOW'} onClick={() => pick('LOW')} />
          <FigureTile icon={RemoveShoppingCartIcon} color="#dc2626" value={loading ? null : summary.out} label="Out of stock" active={filter === 'OUT'} onClick={() => pick('OUT')} />
          <FigureTile icon={PaidIcon} color="#16a34a" value={loading ? null : `TZS ${compact(summary.value)}`} label="Stock value" hint={`TZS ${summary.value.toLocaleString()} at unit cost`} />
        </Box>
      )}
      {tab === 'requests' && (
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))' }, mb: 1.5 }}>
          <FigureTile icon={HourglassIcon} color={REQUEST_LOOK.PENDING} value={loading ? null : reqCounts.PENDING || 0} label="Waiting" active={filter === 'PENDING'} onClick={() => pick('PENDING')} />
          <FigureTile icon={TaskAltIcon} color={REQUEST_LOOK.APPROVED} value={loading ? null : (reqCounts.APPROVED || 0) + (reqCounts.PARTIALLY_FULFILLED || 0)} label="Approved, to issue" active={filter === 'APPROVED'} onClick={() => pick('APPROVED')} />
          <FigureTile icon={Inventory2Icon} color={REQUEST_LOOK.FULFILLED} value={loading ? null : reqCounts.FULFILLED || 0} label="Issued" active={filter === 'FULFILLED'} onClick={() => pick('FULFILLED')} />
          <FigureTile icon={BlockIcon} color={REQUEST_LOOK.REJECTED} value={loading ? null : reqCounts.REJECTED || 0} label="Rejected" active={filter === 'REJECTED'} onClick={() => pick('REJECTED')} />
        </Box>
      )}
      {['tyres', 'batteries', 'tools', 'removed-parts'].includes(tab) && (
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: `repeat(${Object.keys(regLook).length + 1}, minmax(0,1fr))` }, mb: 1.5 }}>
          <FigureTile icon={meta.icon} color={B.main} value={loading ? null : registerRows.length} label="All" active={!filter} onClick={() => setFilter(null)} />
          {Object.entries(regLook).map(([k, c]) => <FigureTile key={k} icon={meta.icon} color={c} value={loading ? null : regCounts[k] || 0} label={pretty(k)} active={filter === k} onClick={() => pick(k)} />)}
        </Box>
      )}

      {/* ── Search, and categories for the store ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 1.25 }}>
        <TextField size="small" fullWidth placeholder={tab === 'stock' ? 'Search an item, part number or location…' : tab === 'requests' ? 'Search a driver, item or reason…' : 'Search…'} value={query} onChange={(e) => setQuery(e.target.value)}
          inputProps={{ 'aria-label': 'Search' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', bgcolor: 'background.paper', height: 42 } }} />
        {tab === 'stock' && usedCategories.length > 1 && (
          <Stack direction="row" spacing={0.6} sx={{ overflowX: 'auto', flexShrink: 0 }}>
            {usedCategories.map((c) => {
              const look = CATEGORY[c] || CATEGORY.OTHER_WORKSHOP;
              const on = filter === `cat:${c}`;
              return <ButtonBase key={c} onClick={() => pick(`cat:${c}`)} aria-pressed={on} sx={{ flexShrink: 0, gap: 0.5, px: 1.1, height: 34, borderRadius: '10px', fontSize: 12.5, fontWeight: 750, border: '1px solid', borderColor: on ? look.color : 'divider', color: on ? look.color : 'text.primary', bgcolor: on ? alpha(look.color, 0.08) : 'background.paper' }}><look.icon sx={{ fontSize: 16 }} />{look.label}</ButtonBase>;
            })}
          </Stack>
        )}
      </Stack>

      {/* ── Lists ── */}
      {loading ? (
        <Stack spacing={1}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={74} animation="wave" sx={{ borderRadius: '16px' }} />)}</Stack>
      ) : tab === 'stock' ? (
        !stock.length ? (
          <Empty icon={Inventory2Icon} title="The store is empty" text="Add the spare parts, consumables and safety items the workshop keeps, with a reorder level so low stock shows up here and on the dashboard."
            action={canStock && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openStock} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Add the first item</Button>} />
        ) : (
          <Stack spacing={1}>
            {stockRows.map((x) => {
              const look = CATEGORY[x.category] || CATEGORY.OTHER_WORKSHOP;
              const state = stockState(x);
              const tone = state === 'OUT' ? '#dc2626' : state === 'LOW' ? '#d97706' : '#16a34a';
              const pct = Math.min(100, Math.round((Number(x.quantity || 0) / Math.max(Number(x.reorderLevel || 0) * 2, 1)) * 100));
              return (
                <Row key={x.id} tone={state === 'OK' ? null : tone}>
                  <Lead icon={look.icon} color={look.color} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 14.5, fontWeight: 850 }} noWrap>{x.name}</Typography>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary', fontFamily: 'ui-monospace, monospace' }} noWrap>{x.sku}</Typography>
                      <SoftPill label={look.label} color={look.color} />
                    </Stack>
                  </Box>
                  <Cell label="Where">
                    <Stack direction="row" spacing={0.5} alignItems="center"><PlaceIcon sx={{ fontSize: 16, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 650 }} noWrap>{x.location || '—'}</Typography></Stack>
                  </Cell>
                  <Cell span>
                    <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                      <Typography sx={{ fontSize: 18, fontWeight: 900 }}>{Number(x.quantity || 0).toLocaleString()} <Box component="span" sx={{ fontSize: 12.5, fontWeight: 650, color: 'text.secondary' }}>{x.unit}</Box></Typography>
                      <Typography sx={{ fontSize: 12, fontWeight: 750, color: state === 'OK' ? 'text.secondary' : tone }}>{state === 'OUT' ? 'Out of stock' : state === 'LOW' ? `Reorder · level ${x.reorderLevel}` : `Reorder at ${x.reorderLevel}`}</Typography>
                    </Stack>
                    <Box role="progressbar" aria-label={`${x.name} stock level`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} sx={{ mt: 0.6, height: 8, borderRadius: 99, bgcolor: alpha(tone, 0.12), overflow: 'hidden' }}>
                      <Box sx={{ width: `${pct}%`, height: '100%', borderRadius: 99, bgcolor: tone }} />
                    </Box>
                  </Cell>
                  {canStock ? (
                    <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' }, justifySelf: { md: 'end' } }}>
                      <Button size="small" variant="outlined" startIcon={<EditIcon />} onClick={() => openAdjust(x)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Adjust</Button>
                    </Box>
                  ) : <span />}
                </Row>
              );
            })}
            {!stockRows.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>Nothing matches.</Typography>}
          </Stack>
        )
      ) : tab === 'requests' ? (
        !requests.length ? (
          <Empty icon={AssignmentIcon} title="No requests from drivers" text="When a driver asks the store for something from their app (a part, a consumable, safety gear), it lands here to approve and issue." />
        ) : (
          <Stack spacing={1}>
            {requestRows.map((r) => {
              const c = REQUEST_LOOK[r.status] || '#64748b';
              const name = nameOfDriver(r);
              const canIssue = canStock && (['APPROVED', 'PARTIALLY_FULFILLED'].includes(r.status) || (r.status === 'PENDING' && !r.approval));
              const canReview = canStock && r.status === 'PENDING' && (r.approval?.canAct ?? true);
              return (
                <Row key={r.id} tone={r.status === 'PENDING' ? c : null}>
                  <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 850, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{initials(name)}</Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 14.5, fontWeight: 850 }} noWrap>{name}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap title={r.reason}>{r.reason || 'No reason given'}</Typography>
                  </Box>
                  <Cell label="Item">
                    <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{r.item?.name || '—'}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{r.quantityRequested} {r.item?.unit} asked · {r.quantityIssued || 0} issued</Typography>
                  </Cell>
                  <Cell span>
                    <SoftPill label={pretty(r.status)} color={c} />
                    {r.status === 'PENDING' && r.approval?.next && <Typography variant="caption" display="block">Level {r.approval.done + 1} of {r.approval.total} · {r.approval.next}</Typography>}
                    {r.workshopNote && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }} noWrap title={r.workshopNote}>Workshop: {r.workshopNote}</Typography>}
                  </Cell>
                  <Stack direction="row" spacing={0.5} sx={{ gridColumn: { xs: '1 / -1', md: 'auto' }, justifySelf: { md: 'end' } }}>
                    {canReview && <Button size="small" color="error" onClick={() => openReject(r)} sx={{ textTransform: 'none', fontWeight: 750 }}>Reject</Button>}
                    {canReview && <Button size="small" variant="outlined" disabled={saving} onClick={() => decide(r, 'APPROVE')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Approve</Button>}
                    {canIssue && <Button size="small" variant="contained" disableElevation onClick={() => openIssue(r)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Issue</Button>}
                    {canStock && r.returnRequired && ['FULFILLED', 'PARTIALLY_FULFILLED'].includes(r.status) && <Button size="small" variant="outlined" disabled={saving} onClick={() => decide(r, 'RETURN')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Returned</Button>}
                  </Stack>
                </Row>
              );
            })}
            {!requestRows.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>Nothing matches.</Typography>}
          </Stack>
        )
      ) : (
        !registerRows.length ? (
          <Empty icon={meta.icon} title={`No ${meta.label.toLowerCase()} recorded`} text={meta.lede}
            action={canRegister && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openRegister} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Add the first</Button>} />
        ) : (
          <Stack spacing={1}>
            {regRows.map((r) => {
              const status = r[regKey];
              const c = regLook[status] || '#64748b';
              const [title, sub, where] = tab === 'tyres'
                ? [r.serialNumber, [r.brand, r.size].filter(Boolean).join(' · ') || '—', ['Position', r.position || '—']]
                : tab === 'batteries'
                  ? [r.serialNumber, [r.brand, r.model, r.voltage && `${r.voltage} V`, r.capacityAh && `${r.capacityAh} Ah`].filter(Boolean).join(' · ') || '—', ['Warranty until', r.warrantyUntil ? new Date(r.warrantyUntil).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—']]
                : tab === 'tools'
                  ? [r.name, [r.code, r.category].filter(Boolean).join(' · ') || '—', ['Calibration due', r.calibrationDue ? new Date(r.calibrationDue).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—']]
                  : [r.partName, r.partNumber || '—', ['Quantity', r.quantity]];
              return (
                <Row key={r.id} tone={['LOST', 'QUARANTINE', 'AWAITING_DECISION'].includes(status) ? c : null}>
                  <Lead icon={meta.icon} color={c} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 14.5, fontWeight: 850 }} noWrap>{title}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{sub}</Typography>
                  </Box>
                  <Cell label={where[0]}><Typography sx={{ fontSize: 13.5, fontWeight: 700 }} noWrap>{where[1]}</Typography></Cell>
                  <Cell span>
                    <SoftPill label={pretty(status)} color={c} />
                    {tab === 'removed-parts' && r.reason && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }} noWrap title={r.reason}>{r.reason}</Typography>}
                    {tab === 'tyres' && r.treadDepthMm != null && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>Tread {r.treadDepthMm} mm</Typography>}
                    {tab === 'batteries' && r.underWarranty === false && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>Out of warranty</Typography>}
                  </Cell>
                  {['tyres', 'batteries'].includes(tab)
                    ? <Tooltip title="History"><IconButton size="small" aria-label={`History of ${r.serialNumber}`} onClick={() => setHistory({ type: tab === 'tyres' ? 'tyre' : 'battery', id: r.id })}><HistoryIcon fontSize="small" /></IconButton></Tooltip>
                    : <span />}
                </Row>
              );
            })}
            {!regRows.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>Nothing matches.</Typography>}
          </Stack>
        )
      )}

      {/* ── Add a stock line ── */}
      <Dialog open={dialog === 'stock'} onClose={() => !saving && setDialog(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Add stock or spare</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>What is it?</Typography>
              <Box sx={{ display: 'grid', gap: 0.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0,1fr))' } }} role="radiogroup" aria-label="Category">
                {CATEGORIES.map((c) => {
                  const look = CATEGORY[c];
                  const on = form.category === c;
                  return <ButtonBase key={c} role="radio" aria-checked={on} onClick={() => set({ category: c })} sx={{ gap: 0.6, py: 0.9, px: 1, borderRadius: '12px', fontSize: 12.5, fontWeight: 750, border: '1.5px solid', borderColor: on ? look.color : 'divider', color: on ? look.color : 'text.primary', bgcolor: on ? alpha(look.color, 0.07) : 'transparent' }}><look.icon sx={{ fontSize: 17 }} />{look.label}</ButtonBase>;
                })}
              </Box>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField sx={fieldSx} fullWidth label="Part number / SKU" value={form.sku || ''} onChange={(e) => set({ sku: e.target.value })} />
              <TextField sx={fieldSx} fullWidth label="Name" placeholder="Oil filter HOWO 430" value={form.name || ''} onChange={(e) => set({ name: e.target.value })} />
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField sx={fieldSx} fullWidth type="number" label="Opening quantity" value={form.quantity ?? 0} onChange={(e) => set({ quantity: Number(e.target.value) })} />
              <TextField sx={fieldSx} fullWidth label="Unit" value={form.unit || 'pcs'} onChange={(e) => set({ unit: e.target.value })} />
              <TextField sx={fieldSx} fullWidth type="number" label="Reorder at" value={form.reorderLevel ?? 5} onChange={(e) => set({ reorderLevel: Number(e.target.value) })} />
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField sx={fieldSx} fullWidth type="number" label="Unit cost" value={form.unitCost ?? ''} onChange={(e) => set({ unitCost: e.target.value })} InputProps={{ startAdornment: <InputAdornment position="start">TZS</InputAdornment> }} />
              <TextField sx={fieldSx} fullWidth label="Location" placeholder="Shelf B3" value={form.location || ''} onChange={(e) => set({ location: e.target.value })} />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={saving} onClick={saveStock} startIcon={saving ? <CircularProgress size={14} color="inherit" /> : null} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Add item</Button>
        </DialogActions>
      </Dialog>

      {/* ── Adjust a stock line ── */}
      <Dialog open={dialog === 'adjust'} onClose={() => !saving && setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Adjust {selected?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
              <Inventory2Icon sx={{ color: 'primary.main' }} />
              <Typography sx={{ fontSize: 13.5 }}>On the shelf now: <b>{selected?.quantity} {selected?.unit}</b></Typography>
            </Stack>
            <Stack direction="row" spacing={1.5}>
              <TextField sx={fieldSx} fullWidth type="number" label="New quantity" value={form.quantity ?? 0} onChange={(e) => set({ quantity: Number(e.target.value) })} />
              <TextField sx={fieldSx} fullWidth type="number" label="Reorder at" value={form.reorderLevel ?? 0} onChange={(e) => set({ reorderLevel: Number(e.target.value) })} />
            </Stack>
            <TextField sx={fieldSx} label="Location" value={form.location || ''} onChange={(e) => set({ location: e.target.value })} />
            <TextField sx={fieldSx} label="Why the change" placeholder="Stock count, delivery, damage…" value={form.reason || ''} onChange={(e) => set({ reason: e.target.value })} helperText={selected && Number(form.quantity) !== Number(selected.quantity) ? 'Needed when the quantity changes.' : ' '} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={saving} onClick={adjustStock} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Update stock</Button>
        </DialogActions>
      </Dialog>

      {/* ── Reject / issue a driver's request ── */}
      <Dialog open={dialog === 'reject'} onClose={() => !saving && setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Reject the request?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2 }}>{selected && `${nameOfDriver(selected)} asked for ${selected.quantityRequested} ${selected.item?.unit || ''} ${selected.item?.name || ''}.`} The driver sees your reason.</Typography>
          <TextField sx={fieldSx} autoFocus fullWidth multiline minRows={2} label="Reason" value={form.note || ''} onChange={(e) => set({ note: e.target.value })} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" color="error" disableElevation disabled={saving || !form.note?.trim()} onClick={() => decide(selected, 'REJECT', { note: form.note.trim() })} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Reject</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={dialog === 'issue'} onClose={() => !saving && setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Issue {selected?.item?.name}</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2 }}>{selected && `${nameOfDriver(selected)} asked for ${selected.quantityRequested}. ${selected.item?.quantity ?? 0} ${selected.item?.unit || ''} on the shelf.`}</Typography>
          <TextField sx={fieldSx} autoFocus fullWidth type="number" label="Quantity to issue" value={form.quantity ?? ''} onChange={(e) => set({ quantity: e.target.value })} inputProps={{ min: 1, max: selected?.item?.quantity }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={saving || !(Number(form.quantity) >= 1)} onClick={() => decide(selected, 'FULFIL', { quantityIssued: Number(form.quantity) })} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Issue</Button>
        </DialogActions>
      </Dialog>

      {/* ── Add a tyre, tool or removed part ── */}
      <Dialog open={dialog === 'register'} onClose={() => !saving && setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Add {tab === 'tyres' ? 'a tyre' : tab === 'batteries' ? 'a battery' : tab === 'tools' ? 'a tool' : 'a removed part'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            {tab === 'tyres' && <>
              <TextField sx={fieldSx} label="Serial number" value={form.serialNumber || ''} onChange={(e) => set({ serialNumber: e.target.value })} />
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth label="Brand" value={form.brand || ''} onChange={(e) => set({ brand: e.target.value })} />
                <TextField sx={fieldSx} fullWidth label="Size" placeholder="315/80R22.5" value={form.size || ''} onChange={(e) => set({ size: e.target.value })} />
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth type="number" label="Tread depth" value={form.treadDepthMm || ''} onChange={(e) => set({ treadDepthMm: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">mm</InputAdornment> }} />
                <TextField sx={fieldSx} fullWidth select label="State" value={form.status || 'NEW'} onChange={(e) => set({ status: e.target.value })}>{Object.keys(TYRE_LOOK).map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField>
              </Stack>
            </>}
            {tab === 'batteries' && <>
              <TextField sx={fieldSx} label="Serial number" value={form.serialNumber || ''} onChange={(e) => set({ serialNumber: e.target.value })} />
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth label="Brand" value={form.brand || ''} onChange={(e) => set({ brand: e.target.value })} />
                <TextField sx={fieldSx} fullWidth label="Model" value={form.model || ''} onChange={(e) => set({ model: e.target.value })} />
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth type="number" label="Voltage" value={form.voltage || ''} onChange={(e) => set({ voltage: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">V</InputAdornment> }} />
                <TextField sx={fieldSx} fullWidth type="number" label="Capacity" value={form.capacityAh || ''} onChange={(e) => set({ capacityAh: e.target.value })} InputProps={{ endAdornment: <InputAdornment position="end">Ah</InputAdornment> }} />
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth type="date" label="Warranty until" InputLabelProps={{ shrink: true }} value={form.warrantyUntil || ''} onChange={(e) => set({ warrantyUntil: e.target.value })} />
                <TextField sx={fieldSx} fullWidth type="number" label="Cost" value={form.cost || ''} onChange={(e) => set({ cost: e.target.value })} />
              </Stack>
              <TextField sx={fieldSx} select label="State" value={form.status || 'NEW'} onChange={(e) => set({ status: e.target.value })}>{Object.keys(BATTERY_LOOK).filter((k) => k !== 'IN_USE').map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField>
            </>}
            {tab === 'tools' && <>
              <TextField sx={fieldSx} label="Tool name" value={form.name || ''} onChange={(e) => set({ name: e.target.value })} />
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth label="Code" value={form.code || ''} onChange={(e) => set({ code: e.target.value })} />
                <TextField sx={fieldSx} fullWidth label="Category" value={form.category || ''} onChange={(e) => set({ category: e.target.value })} />
              </Stack>
              <TextField sx={fieldSx} type="date" label="Calibration due" InputLabelProps={{ shrink: true }} value={form.calibrationDue || ''} onChange={(e) => set({ calibrationDue: e.target.value })} />
            </>}
            {tab === 'removed-parts' && <>
              <Stack direction="row" spacing={1.5}>
                <TextField sx={fieldSx} fullWidth label="Part name" value={form.partName || ''} onChange={(e) => set({ partName: e.target.value })} />
                <TextField sx={{ ...fieldSx, width: 110, flexShrink: 0 }} type="number" label="Qty" value={form.quantity || 1} onChange={(e) => set({ quantity: Number(e.target.value) })} />
              </Stack>
              <TextField sx={fieldSx} label="Part number" value={form.partNumber || ''} onChange={(e) => set({ partNumber: e.target.value })} />
              <TextField sx={fieldSx} multiline minRows={2} label="Why it was removed" value={form.reason || ''} onChange={(e) => set({ reason: e.target.value })} />
              <TextField sx={fieldSx} select label="What happens to it" value={form.disposition || 'AWAITING_DECISION'} onChange={(e) => set({ disposition: e.target.value })}>{Object.keys(PART_LOOK).map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField>
            </>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={saving} onClick={createRegister} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Save</Button>
        </DialogActions>
      </Dialog>
      {history && <ComponentHistoryDialog type={history.type} id={history.id} onClose={() => setHistory(null)} />}
    </Deck>
  );
}
