/*
 * Stores & Procurement → suppliers and sourcing.
 *  - SuppliersPanel: the supplier register (status, categories, terms, lead
 *    time) with performance from real orders: on-time delivery, fill rate,
 *    lead time, spend, quote win rate.
 *  - QuotationsPanel: requests for quotation. Record each supplier's prices,
 *    compare them side by side (lowest per line marked), score them on price,
 *    quality, delivery, warranty and terms, attach quotations and proformas,
 *    and recommend one with a justification: the best-scored quote within the
 *    approved amount is ordered at once, any other choice goes to the second
 *    approval (Approvals inbox) first.
 *  - NewRfqDialog: send an approved purchase requisition out for quotes.
 */
import { useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, ButtonBase, Card, Checkbox, Chip, DialogContent, FormControlLabel, IconButton, InputAdornment, Link, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../../components/common/ModernDialog.jsx';
import { FormShell, PanelShell } from '../../components/common/FormShell.jsx';
import RfqFormIcon from '@mui/icons-material/RequestQuoteOutlined';
import QuoteFormIcon from '@mui/icons-material/PriceCheckOutlined';
import AwardFormIcon from '@mui/icons-material/EmojiEventsOutlined';
import CancelRfqFormIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import { alpha, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import StarIcon from '@mui/icons-material/StarRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { ModernTable } from '../finance/modernUi.jsx';
import { errText, qty } from './StoresParts.jsx';
import { ApprovalButtons, ChainTrail } from '../../components/approvals/ApprovalChain.jsx';
import { PaymentPlanEditor, planError } from '../procurement/PaymentPlanParts.jsx';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import { TYPE } from '../../theme/typeScale.js';
import { Delta, SERIES, Stat, StatRow, StoresBanner, StoresCard } from './StoresDashboard.jsx';
import RfqIcon from '@mui/icons-material/RequestQuoteOutlined';
import AwardIcon from '@mui/icons-material/EmojiEventsOutlined';
import CancelIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import ListIcon from '@mui/icons-material/ListAltOutlined';
import HandshakeIcon from '@mui/icons-material/HandshakeOutlined';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutlineRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import BriefcaseIcon from '@mui/icons-material/BusinessCenterOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import NotesIcon from '@mui/icons-material/DescriptionOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import ShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import MoreIcon from '@mui/icons-material/MoreVert';
import PrevIcon from '@mui/icons-material/ChevronLeftRounded';
import NextIcon from '@mui/icons-material/ChevronRightRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import ActiveIcon from '@mui/icons-material/VerifiedOutlined';
import HoldIcon from '@mui/icons-material/PauseCircleOutline';
import BlockIcon from '@mui/icons-material/BlockOutlined';

const btn = { textTransform: 'none', fontWeight: 800 };
const dialogPaper = { sx: { borderRadius: '16px' } };
const STATUS_TONE = { ACTIVE: 'success', ON_HOLD: 'warning', BLOCKED: 'error' };
const STATUS_LABEL = { ACTIVE: 'Active', ON_HOLD: 'On hold', BLOCKED: 'Blocked' };
const RFQ_TONE = { OPEN: 'info', PENDING_APPROVAL: 'warning', AWARDED: 'success', CANCELLED: 'default' };
const RFQ_LABEL = { OPEN: 'Collecting quotes', PENDING_APPROVAL: 'Waiting for approval', AWARDED: 'Awarded', CANCELLED: 'Cancelled' };
const QUALITY = { 1: '1 · Poor', 2: '2 · Fair', 3: '3 · Good', 4: '4 · Very good', 5: '5 · Excellent' };
const QUOTE_LABEL = { INVITED: 'Waiting', RECEIVED: 'Received', DECLINED: 'Declined', AWARDED: 'Awarded', LOST: 'Not chosen' };
const pctText = (v) => (v == null ? '—' : `${v}%`);
const spendText = (spend) => (spend && Object.keys(spend).length ? Object.entries(spend).map(([c, v]) => money(v, c)).join(' + ') : '—');

/* ── Suppliers ───────────────────────────────────────────────────────────── */

const TERM_SUGGESTIONS = ['Cash on delivery', 'Prepaid', 'Net 7 days', 'Net 14 days', 'Net 30 days', 'Net 45 days', 'Net 60 days'];

/** A label above a field, with a star when it is required. */
function Label({ children, required }) {
  return <Typography sx={{ fontSize: TYPE.body, fontWeight: 600, mb: 0.75 }}>{children}{required && <Box component="span" sx={{ color: 'error.main', ml: 0.25 }}>*</Box>}</Typography>;
}
/** A field's icon in a soft tile, as its start adornment. */
const iconTile = (Icon) => ({
  startAdornment: (
    <InputAdornment position="start">
      <Box sx={{ width: 30, height: 30, borderRadius: '8px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }}><Icon sx={{ fontSize: 18 }} /></Box>
    </InputAdornment>
  ),
});
function Section({ icon: Icon, title, children }) {
  return (
    <Box>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}><Icon fontSize="small" /></Box>
        <Typography sx={{ fontSize: TYPE.section + 2, fontWeight: 850, color: 'primary.dark' }}>{title}</Typography>
      </Stack>
      {children}
    </Box>
  );
}

function SupplierDialog({ supplier, meta, onClose, onSaved }) {
  const theme = useTheme();
  const { toast } = useToast();
  const p = supplier?.profile || {};
  const [f, setF] = useState({
    name: supplier?.name || '', email: supplier?.email || '', phone: supplier?.phone || '', address: supplier?.address || '',
    status: supplier?.status || 'ACTIVE', statusReason: p.statusReason || '', categories: p.categories || [], paymentTerms: p.paymentTerms || '',
    leadTimeDays: p.leadTimeDays ?? '', taxNumber: p.taxNumber || '', notes: p.notes || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      if (supplier?.id) await api.patch(`/stores/suppliers/${supplier.id}`, f, { _silent: true });
      else await api.post('/stores/suppliers', f, { _silent: true });
      toast.success('Supplier saved');
      onSaved();
    } catch (e) { toast.error(errText(e, 'Could not save the supplier')); } finally { setBusy(false); }
  };
  const needsReason = f.status !== 'ACTIVE' && !f.statusReason.trim();
  const pc = theme.palette.primary.main;
  const field = { '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } };
  const dot = (s) => <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: theme.palette[STATUS_TONE[s] || 'success'].main, display: 'inline-block', mr: 1.25, flexShrink: 0 }} />;
  const catLabel = (v) => (meta.categories || []).find((c) => c.value === v)?.label || v;
  const editing = !!supplier?.id;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      {/* Header */}
      <Box sx={{ position: 'relative', px: { xs: 2.5, md: 3.5 }, py: 2.25, backgroundImage: `linear-gradient(110deg, ${alpha(pc, 0.12)} 0%, ${alpha(pc, 0.04)} 55%, ${alpha(pc, 0.16)} 100%)` }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', zIndex: 1, pr: 6 }}>
          <Box sx={{ width: 56, height: 56, borderRadius: '16px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${pc}, ${theme.palette.primary.dark})`, boxShadow: `0 8px 18px ${alpha(pc, 0.3)}`, flexShrink: 0 }}><StoreIcon sx={{ fontSize: 30 }} /></Box>
          <Box>
            <Typography component="h2" sx={{ fontSize: TYPE.pageTitle + 4, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{editing ? supplier.name : 'Add supplier'}</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{editing ? 'Update the supplier’s details and buying terms.' : 'Register a new supplier to buy from.'}</Typography>
          </Box>
        </Stack>
        <Box aria-hidden sx={{ position: 'absolute', right: 88, bottom: -8, display: { xs: 'none', md: 'flex' }, alignItems: 'flex-end', gap: 0.5, color: alpha(pc, 0.2), pointerEvents: 'none' }}>
          <ShippingIcon sx={{ fontSize: 44 }} /><WarehouseIcon sx={{ fontSize: 80 }} />
        </Box>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', top: 16, right: 16, bgcolor: 'background.paper', boxShadow: 1, zIndex: 2, '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
      </Box>

      <DialogContent sx={{ px: { xs: 2, md: 3.5 }, pt: 2.5 }}>
        <Stack spacing={2.5} divider={<Box sx={{ height: '1px', bgcolor: 'divider' }} />}>
          <Section icon={PersonIcon} title="Supplier information">
            <Stack spacing={1.75}>
              <Box><Label required>Supplier name</Label><TextField fullWidth size="small" placeholder="Enter supplier name" value={f.name} onChange={set('name')} inputProps={{ 'aria-label': 'Supplier name' }} InputProps={iconTile(StoreIcon)} sx={field} /></Box>
              <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <Box><Label>Phone</Label><TextField fullWidth size="small" placeholder="+255 …" value={f.phone} onChange={set('phone')} inputProps={{ 'aria-label': 'Phone', inputMode: 'tel' }} InputProps={iconTile(PhoneIcon)} sx={field} /></Box>
                <Box><Label>Email</Label><TextField fullWidth size="small" placeholder="supplier@email.com" value={f.email} onChange={set('email')} inputProps={{ 'aria-label': 'Email', inputMode: 'email' }} InputProps={iconTile(MailIcon)} sx={field} /></Box>
              </Box>
              <Box><Label>Address</Label><TextField fullWidth size="small" placeholder="Enter full address" value={f.address} onChange={set('address')} inputProps={{ 'aria-label': 'Address' }} InputProps={iconTile(PlaceIcon)} sx={field} /></Box>
            </Stack>
          </Section>

          <Section icon={BriefcaseIcon} title="Business details">
            <Stack spacing={1.75}>
              <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', sm: '1fr 1.3fr' } }}>
                <Box>
                  <Label required>Status</Label>
                  <TextField select fullWidth size="small" value={f.status} onChange={set('status')} inputProps={{ 'aria-label': 'Status' }} sx={{ ...field, '& .MuiSelect-select': { display: 'flex', alignItems: 'center', fontWeight: 700, fontSize: TYPE.body } }}>
                    {(meta.statuses || ['ACTIVE', 'ON_HOLD', 'BLOCKED']).map((s) => <MenuItem key={s} value={s} sx={{ fontSize: TYPE.body }}>{dot(s)}{STATUS_LABEL[s] || s}</MenuItem>)}
                  </TextField>
                </Box>
                <Box>
                  <Label>Supplies / category</Label>
                  <Autocomplete
                    multiple size="small" options={(meta.categories || []).map((c) => c.value)} value={f.categories}
                    getOptionLabel={catLabel} onChange={(_, v) => setF({ ...f, categories: v })} ListboxProps={{ sx: { fontSize: TYPE.body } }}
                    renderInput={(params) => <TextField {...params} placeholder={f.categories.length ? '' : 'Select supplies / category'} inputProps={{ ...params.inputProps, 'aria-label': 'Supplies' }} InputProps={{ ...params.InputProps, startAdornment: <>{iconTile(LayersIcon).startAdornment}{params.InputProps.startAdornment}</> }} sx={field} />}
                  />
                </Box>
              </Box>
              {f.status !== 'ACTIVE' && (
                <Box>
                  <Label required>{f.status === 'BLOCKED' ? 'Why is it blocked?' : 'Why is it on hold?'}</Label>
                  <TextField fullWidth size="small" value={f.statusReason} onChange={set('statusReason')} error={needsReason} inputProps={{ 'aria-label': 'Why' }} sx={field}
                    helperText={f.status === 'BLOCKED' ? 'A blocked supplier gets no new orders or awards.' : 'Buyers see this before ordering.'} />
                </Box>
              )}
              <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', sm: '1.2fr 0.9fr 1fr' } }}>
                <Box>
                  <Label>Payment terms</Label>
                  <Autocomplete freeSolo size="small" options={TERM_SUGGESTIONS} value={f.paymentTerms} onInputChange={(_, v) => setF((x) => ({ ...x, paymentTerms: v }))} ListboxProps={{ sx: { fontSize: TYPE.body } }}
                    renderInput={(params) => <TextField {...params} placeholder="e.g. Net 30 days" inputProps={{ ...params.inputProps, 'aria-label': 'Payment terms' }} InputProps={{ ...params.InputProps, startAdornment: iconTile(CardIcon).startAdornment }} sx={field} />} />
                </Box>
                <Box><Label>Lead time (days)</Label><TextField fullWidth size="small" type="number" placeholder="e.g. 7" value={f.leadTimeDays} onChange={set('leadTimeDays')} inputProps={{ min: 0, max: 365, 'aria-label': 'Lead time (days)' }} InputProps={iconTile(CalendarIcon)} sx={field} /></Box>
                <Box><Label>Tax number (TIN)</Label><TextField fullWidth size="small" placeholder="Enter TIN (optional)" value={f.taxNumber} onChange={set('taxNumber')} inputProps={{ 'aria-label': 'Tax number (TIN)' }} InputProps={iconTile(BadgeIcon)} sx={field} /></Box>
              </Box>
            </Stack>
          </Section>

          <Section icon={NotesIcon} title="Additional notes">
            <TextField fullWidth multiline minRows={3} placeholder="Add any relevant notes (e.g. contract, special terms, contacts)" value={f.notes} onChange={set('notes')} inputProps={{ 'aria-label': 'Notes' }} sx={field} />
          </Section>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, md: 3.5 }, py: 2, borderTop: 1, borderColor: 'divider' }}>
        <Button variant="outlined" onClick={onClose} sx={{ ...btn, fontSize: TYPE.body, borderRadius: '12px', px: 3 }}>Cancel</Button>
        <Button variant="contained" disableElevation startIcon={<CheckIcon />} disabled={busy || !f.name.trim() || needsReason} onClick={save} sx={{ ...btn, fontSize: TYPE.body, borderRadius: '12px', px: 3, py: 1.1 }}>Save supplier</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Suppliers added this month against those the company had before it (pure):
 * the growth shown on the Total suppliers card.
 */
export function supplierGrowth(suppliers, now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const added = suppliers.filter((s) => s.addedAt && new Date(s.addedAt) >= monthStart).length;
  const before = suppliers.length - added;
  return { added, before, changePct: before > 0 ? Math.round((added / before) * 1000) / 10 : null };
}

const PAGE = 10;
/** Initials for a supplier's badge (pure). */
export const initials = (name) => String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
/** A stable badge colour per supplier, from the validated palette (pure). */
const badgeColor = (name, palette) => palette[[...String(name)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % palette.length];
/** Spend in one line: the main currency first (pure). */
const spendLine = (spend, main = 'TZS') => {
  const entries = Object.entries(spend || {}).filter(([, v]) => v > 0).sort(([a], [b]) => (a === main ? -1 : b === main ? 1 : 0));
  return entries.length ? entries.map(([c, v]) => `${c} ${Math.round(v).toLocaleString()}`).join(' + ') : `${main} 0`;
};
/** Suppliers that match the status filter and the search words, sorted by name (pure). */
export function filterSuppliers(rows, { status = 'ALL', query = '', desc = false, catLabel = (v) => v }) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out = rows.filter((s) => (status === 'ALL' || s.status === status) && words.every((w) => [s.name, s.phone, s.email, s.profile?.paymentTerms, ...(s.profile?.categories || []).map(catLabel)].filter(Boolean).join(' ').toLowerCase().includes(w)));
  return out.sort((a, b) => a.name.localeCompare(b.name) * (desc ? -1 : 1));
}

function OnTimeBar({ pct }) {
  const theme = useTheme();
  if (pct == null) return <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>—</Typography>;
  const c = pct >= 90 ? theme.palette.success.main : pct >= 75 ? theme.palette.warning.main : theme.palette.error.main;
  return (
    <Box sx={{ minWidth: 90 }}>
      <Typography sx={{ fontSize: TYPE.small, fontWeight: 700 }}>{`${pct}%`}</Typography>
      <Box sx={{ height: 6, borderRadius: '4px', bgcolor: alpha(theme.palette.text.primary, 0.08), mt: 0.25 }}>
        <Box sx={{ height: 6, borderRadius: '4px', width: `${Math.max(3, pct)}%`, bgcolor: c }} />
      </Box>
    </Box>
  );
}

function StatusDot({ status }) {
  const theme = useTheme();
  const c = theme.palette[STATUS_TONE[status] || 'success'].main;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 1, py: 0.25, borderRadius: '999px', bgcolor: alpha(c, 0.1), color: c, fontWeight: 800, fontSize: TYPE.small, whiteSpace: 'nowrap' }}>
      <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: c }} />{STATUS_LABEL[status] || status}
    </Box>
  );
}

/** One supplier: terms, contacts, performance and their recent purchase orders. */
function SupplierDrawer({ supplier: s, catLabel, onClose, onEdit }) {
  const orders = useApiData('/stores/purchase-orders');
  const mine = (orders.data || []).filter((o) => (s.id && o.vendorId === s.id) || String(o.supplierName).toLowerCase() === s.name.toLowerCase()).slice(0, 8);
  const p = s.performance || {};
  const fact = (label, value) => (
    <Box sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
      <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{label}</Typography>
      <Typography fontWeight={800} sx={{ fontSize: TYPE.cardTitle }}>{value}</Typography>
    </Box>
  );
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', sm: 520 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={900} sx={{ fontSize: TYPE.pageTitle - 4 }}>{s.name}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{[s.phone, s.email, s.address].filter(Boolean).join(' · ') || 'No contact details'}</Typography>
        </Box>
        <StatusDot status={s.status} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {s.profile?.statusReason && <Alert severity={s.status === 'BLOCKED' ? 'error' : 'warning'} sx={{ mb: 1.5 }}>{s.profile.statusReason}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 2 }}>
        {fact('Supplies', (s.profile?.categories || []).map(catLabel).join(', ') || '—')}
        {fact('Payment terms', s.profile?.paymentTerms || '—')}
        {fact('Lead time (agreed)', s.profile?.leadTimeDays != null ? `${s.profile.leadTimeDays} days` : '—')}
        {fact('Tax number (TIN)', s.profile?.taxNumber || '—')}
      </Box>
      <Typography fontWeight={850} sx={{ fontSize: TYPE.section, mb: 1 }}>Performance</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1, mb: 2 }}>
        {fact('Orders', p.orders ?? 0)}
        {fact('Open orders', p.openOrders ?? 0)}
        {fact('On time', p.onTimePct == null ? '—' : `${p.onTimePct}%`)}
        {fact('Fill rate', p.fillRatePct == null ? '—' : `${p.fillRatePct}%`)}
        {fact('Lead time (actual)', p.avgLeadDays == null ? '—' : `${p.avgLeadDays} days`)}
        {fact('Quotes won', p.quotesReceived ? `${p.quotesWon} of ${p.quotesReceived}` : '—')}
      </Box>
      {fact('Spend (goods received)', spendLine(p.spend))}
      {s.contacts?.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography fontWeight={850} sx={{ fontSize: TYPE.section, mb: 1 }}>Contacts</Typography>
          {s.contacts.map((c) => <Typography key={`${c.name}${c.phone}`} sx={{ fontSize: TYPE.body }}>{[c.name, c.title, c.phone, c.email].filter(Boolean).join(' · ')}</Typography>)}
        </Box>
      )}
      <Typography fontWeight={850} sx={{ fontSize: TYPE.section, mt: 2, mb: 1 }}>Recent purchase orders</Typography>
      {mine.length ? mine.map((o) => (
        <Stack key={o.id} direction="row" justifyContent="space-between" sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{o.number}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`${day(o.issuedAt || o.createdAt)} · ${o.status.toLowerCase().replace(/_/g, ' ')}`}</Typography>
          <Typography sx={{ fontSize: TYPE.body }}>{money(o.total, o.currency)}</Typography>
        </Stack>
      )) : <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{orders.loading ? 'Loading…' : 'No purchase orders yet.'}</Typography>}
      {onEdit && <Button variant="outlined" onClick={() => onEdit(s)} sx={{ ...btn, mt: 2.5 }}>Edit supplier</Button>}
    </PanelShell>
  );
}

export function SuppliersPanel({ pageActions = null }) {
  const theme = useTheme();
  const palette = SERIES[theme.palette.mode] || SERIES.light;
  const { toast } = useToast();
  const res = useApiData('/stores/suppliers');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [menu, setMenu] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [desc, setDesc] = useState(false);
  const [page, setPage] = useState(1);
  const d = res.data || { suppliers: [], unregistered: [], statuses: [], categories: [] };
  const catLabel = (v) => d.categories.find((c) => c.value === v)?.label || v;
  const count = (k) => d.suppliers.filter((s) => k === 'ALL' || s.status === k).length;
  const rows = filterSuppliers(d.suppliers, { status: filter, query, desc, catLabel });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages);
  const shown = rows.slice((at - 1) * PAGE, at * PAGE);
  const growth = supplierGrowth(d.suppliers);
  const choose = (k) => { setFilter(k); setPage(1); };
  const activate = async (s) => {
    try { await api.patch(`/stores/suppliers/${s.id}`, { status: 'ACTIVE' }, { _silent: true }); toast.success(`${s.name} is active again`); res.refresh(); } catch (e) { toast.error(errText(e, 'Could not change the status')); }
  };
  const pill = (k, label, tone) => {
    const on = filter === k;
    const c = theme.palette[tone].main;
    return (
      <ButtonBase key={k} onClick={() => choose(k)} aria-pressed={on}
        sx={{ borderRadius: '12px', px: 1.75, py: 0.9, gap: 1, fontWeight: 800, fontSize: TYPE.body, border: 1, borderColor: on ? c : 'divider', bgcolor: on ? c : 'background.paper', color: on ? theme.palette.getContrastText(c) : 'text.primary' }}>
        {label}
        <Box component="span" sx={{ px: 0.9, borderRadius: '999px', fontSize: TYPE.small, fontWeight: 800, bgcolor: on ? alpha('#fff', 0.25) : alpha(c, 0.12), color: on ? 'inherit' : c }}>{count(k)}</Box>
      </ButtonBase>
    );
  };
  const pageNumbers = () => {
    if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
    const set = new Set([1, pages, at - 1, at, at + 1].filter((n) => n >= 1 && n <= pages));
    const list = [...set].sort((a, b) => a - b);
    return list.flatMap((n, i) => (i && n - list[i - 1] > 1 ? ['…', n] : [n]));
  };
  const headSx = { fontWeight: 800, fontSize: TYPE.small, color: 'text.secondary', whiteSpace: 'nowrap', bgcolor: alpha(theme.palette.text.primary, 0.03), borderBottom: 0 };

  return (
    <Stack spacing={1.5}>
      <StoresBanner icon={HandshakeIcon} title="Suppliers" subtitle="Supplier records, performance and buying terms."
        actions={(
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            {pageActions}
            {d.canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setEditing({})} sx={btn}>Add supplier</Button>}
          </Stack>
        )} />

      {/* The four cards are also the filter: click one to list those suppliers, again for all. */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' } }}>
        <Stat icon={PeopleIcon} tone="primary" label="Total suppliers" value={count('ALL')} selected={filter === 'ALL'} onClick={() => choose('ALL')}
          foot={growth.added > 0 ? <Delta value={growth.changePct} suffix={`${growth.added} added this month`} /> : <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>None added this month</Typography>} />
        <Stat icon={ActiveIcon} tone="success" label="Active suppliers" value={count('ACTIVE')} selected={filter === 'ACTIVE'} onClick={() => choose(filter === 'ACTIVE' ? 'ALL' : 'ACTIVE')} />
        <Stat icon={HoldIcon} tone="warning" label="On hold" value={count('ON_HOLD')} selected={filter === 'ON_HOLD'} onClick={() => choose(filter === 'ON_HOLD' ? 'ALL' : 'ON_HOLD')} />
        <Stat icon={BlockIcon} tone="error" label="Blocked" value={count('BLOCKED')} selected={filter === 'BLOCKED'} onClick={() => choose(filter === 'BLOCKED' ? 'ALL' : 'BLOCKED')} />
      </Box>
      {res.error && <Alert severity="error">{res.error}</Alert>}

      <Card sx={{ borderRadius: '18px', border: 1, borderColor: 'divider', boxShadow: 'none', p: { xs: 1.5, md: 2 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flex: 1 }}>
            {pill('ALL', 'All suppliers', 'primary')}{pill('ACTIVE', 'Active', 'success')}{pill('ON_HOLD', 'On hold', 'warning')}{pill('BLOCKED', 'Blocked', 'error')}
          </Stack>
          <TextField size="small" placeholder="Search suppliers…" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            inputProps={{ 'aria-label': 'Search suppliers' }} sx={{ width: { xs: '100%', md: 300 }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
        </Stack>
        <TableContainer>
          <Table size="small" sx={{ '& td': { fontSize: TYPE.body, py: 1.1, px: 1.25 }, '& th': { px: 1.25 } }}>
            <TableHead>
              <TableRow>
                <TableCell sx={headSx}><ButtonBase onClick={() => setDesc((v) => !v)} sx={{ fontWeight: 800, fontSize: TYPE.small, gap: 0.5 }} aria-label={`Sort by supplier ${desc ? 'A to Z' : 'Z to A'}`}>Supplier {desc ? <DownIcon sx={{ fontSize: 14 }} /> : <UpIcon sx={{ fontSize: 14 }} />}</ButtonBase></TableCell>
                {['Status', 'Supplies', 'Terms', 'Orders', 'On time', 'Fill rate', 'Lead time', 'Spend', 'Quotes won', ''].map((h) => <TableCell key={h || 'actions'} sx={headSx} align={['Orders', 'Spend', 'Quotes won'].includes(h) ? 'right' : h ? 'left' : 'right'}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((s) => {
                const p = s.performance || {};
                return (
                  <TableRow key={s.id} hover>
                    <TableCell>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <Box aria-hidden sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: TYPE.small, color: '#fff', bgcolor: badgeColor(s.name, palette), flexShrink: 0 }}>{initials(s.name)}</Box>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography fontWeight={800} sx={{ fontSize: TYPE.cardTitle }} noWrap>{s.name}</Typography>
                          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }} noWrap>{s.phone || s.email || 'No contact yet'}</Typography>
                        </Box>
                      </Stack>
                    </TableCell>
                    <TableCell><Tooltip title={s.profile?.statusReason || ''}><span><StatusDot status={s.status} /></span></Tooltip></TableCell>
                    <TableCell>{(s.profile?.categories || []).map(catLabel).join(', ') || '—'}</TableCell>
                    <TableCell>{s.profile?.paymentTerms || '—'}</TableCell>
                    <TableCell align="right">{p.orders ?? 0}</TableCell>
                    <TableCell><Tooltip title={p.onTimeBasis ? `${p.onTimeBasis} orders with a due date` : 'No orders with a due date yet'}><span><OnTimeBar pct={p.onTimePct ?? null} /></span></Tooltip></TableCell>
                    <TableCell>{p.fillRatePct == null ? '—' : `${p.fillRatePct}%`}</TableCell>
                    <TableCell>{p.avgLeadDays == null ? '—' : `${p.avgLeadDays} days`}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{spendLine(p.spend)}</TableCell>
                    <TableCell align="right">{p.quotesReceived ? `${p.quotesWon}/${p.quotesReceived}` : '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title="View"><IconButton size="small" aria-label={`View ${s.name}`} onClick={() => setViewing(s)} sx={{ border: 1, borderColor: 'divider', mr: 0.5 }}><ViewIcon fontSize="small" /></IconButton></Tooltip>
                      {d.canManage && <Tooltip title="More"><IconButton size="small" aria-label={`More for ${s.name}`} onClick={(e) => setMenu({ anchor: e.currentTarget, s })} sx={{ border: 1, borderColor: 'divider' }}><MoreIcon fontSize="small" /></IconButton></Tooltip>}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!shown.length && (
                <TableRow><TableCell colSpan={11} sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>{res.loading ? 'Loading…' : d.suppliers.length ? 'No supplier matches.' : 'No suppliers yet.'}</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" justifyContent="space-between" spacing={1} sx={{ mt: 1.5 }}>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{rows.length ? `Showing ${(at - 1) * PAGE + 1}–${Math.min(at * PAGE, rows.length)} of ${rows.length} supplier${rows.length === 1 ? '' : 's'}` : ' '}</Typography>
          {pages > 1 && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <IconButton size="small" aria-label="Previous page" disabled={at === 1} onClick={() => setPage(at - 1)} sx={{ border: 1, borderColor: 'divider' }}><PrevIcon fontSize="small" /></IconButton>
              {pageNumbers().map((n, i) => (n === '…' ? <Typography key={`gap${i}`} sx={{ px: 0.5, fontSize: TYPE.body }}>…</Typography> : (
                <ButtonBase key={n} onClick={() => setPage(n)} aria-current={n === at ? 'page' : undefined} aria-label={`Page ${n}`}
                  sx={{ minWidth: 32, height: 32, borderRadius: '10px', fontWeight: 800, fontSize: TYPE.body, bgcolor: n === at ? 'primary.main' : 'transparent', color: n === at ? 'primary.contrastText' : 'text.primary' }}>{n}</ButtonBase>
              )))}
              <IconButton size="small" aria-label="Next page" disabled={at === pages} onClick={() => setPage(at + 1)} sx={{ border: 1, borderColor: 'divider' }}><NextIcon fontSize="small" /></IconButton>
            </Stack>
          )}
        </Stack>
        {d.unregistered.length > 0 && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            {`Ordered from but not in the register: ${d.unregistered.map((u) => u.name).join(', ')}.`}
            {d.canManage && <Button size="small" onClick={() => setEditing({ name: d.unregistered[0].name })} sx={{ ml: 1, ...btn }}>Add {d.unregistered[0].name}</Button>}
          </Alert>
        )}
      </Card>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { setEditing(menu.s); setMenu(null); }}>Edit details</MenuItem>
        {menu?.s.status !== 'ON_HOLD' && <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { setEditing({ ...menu.s, status: 'ON_HOLD' }); setMenu(null); }}>Put on hold…</MenuItem>}
        {menu?.s.status !== 'BLOCKED' && <MenuItem sx={{ fontSize: TYPE.body, color: 'error.main' }} onClick={() => { setEditing({ ...menu.s, status: 'BLOCKED' }); setMenu(null); }}>Block…</MenuItem>}
        {menu && menu.s.status !== 'ACTIVE' && <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { activate(menu.s); setMenu(null); }}>Make active</MenuItem>}
      </Menu>
      {viewing && <SupplierDrawer supplier={viewing} catLabel={catLabel} onClose={() => setViewing(null)} onEdit={d.canManage ? (s) => { setViewing(null); setEditing(s); } : null} />}
      {editing && <SupplierDialog supplier={editing.id ? editing : (editing.name ? { name: editing.name } : null)} meta={d} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); res.refresh(); }} />}
    </Stack>
  );
}

/* ── Requests for quotation ──────────────────────────────────────────────── */

/** Send an approved purchase requisition out for quotes. */
export function NewRfqDialog({ pr, onClose, onDone }) {
  const { toast } = useToast();
  const sup = useApiData('/stores/suppliers');
  const options = (sup.data?.suppliers || []).filter((s) => s.status !== 'BLOCKED');
  const [chosen, setChosen] = useState([]);
  const [typed, setTyped] = useState('');
  const [extra, setExtra] = useState([]);
  const [dueAt, setDueAt] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const left = pr.lines.filter((l) => l.remaining > 0);
  const send = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/stores/rfqs', {
        requisitionId: pr.id, dueAt: dueAt || null, notes: notes || null,
        suppliers: [...chosen.map((s) => ({ vendorId: s.id })), ...extra.map((n) => ({ supplierName: n }))],
      }, { _silent: true });
      toast.success(`${data.data.number} created: record each supplier's quote as it comes in`);
      onDone(data.data);
    } catch (e) { toast.error(errText(e, 'Could not create the request')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="sm" icon={RfqFormIcon} title={<>{`Request quotes for ${pr.number}`}</>} subtitle="Send what is still to order to several suppliers, then compare their prices.">
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">{`Suppliers quote for what is still to order: ${left.map((l) => `${qty(l.remaining, l.unit)} ${l.description}`).join(', ')}.`}</Typography>
          <Autocomplete
            multiple size="small" options={options} value={chosen} onChange={(_, v) => setChosen(v)}
            getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, o) => <li {...props} key={o.id}><Stack><span>{o.name}</span><Typography variant="caption" color="text.secondary">{[o.status === 'ON_HOLD' ? 'On hold' : null, o.performance?.onTimePct != null ? `${o.performance.onTimePct}% on time` : null, o.profile?.leadTimeDays != null ? `${o.profile.leadTimeDays} days lead time` : null].filter(Boolean).join(' · ')}</Typography></Stack></li>}
            renderInput={(params) => <TextField {...params} label="Suppliers from the register" />}
          />
          <Stack direction="row" spacing={1}>
            <TextField size="small" label="Or a supplier not in the register" value={typed} onChange={(e) => setTyped(e.target.value)} sx={{ flex: 1 }} />
            <Button disabled={!typed.trim()} onClick={() => { setExtra([...extra, typed.trim()]); setTyped(''); }} sx={btn}>Add</Button>
          </Stack>
          {extra.length > 0 && <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>{extra.map((n) => <Chip key={n} label={n} onDelete={() => setExtra(extra.filter((x) => x !== n))} />)}</Stack>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" type="date" label="Quotes due by" InputLabelProps={{ shrink: true }} value={dueAt} onChange={(e) => setDueAt(e.target.value)} sx={{ flex: 1 }} />
            <TextField size="small" label="Notes for suppliers" value={notes} onChange={(e) => setNotes(e.target.value)} sx={{ flex: 2 }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || chosen.length + extra.length < 1} onClick={send} sx={btn}>Create request</Button>
      </DialogActions>
    </FormShell>
  );
}

function QuoteDialog({ rfq, quote, onClose, onSaved }) {
  const { toast } = useToast();
  const lines = rfq.comparison.lines;
  const [prices, setPrices] = useState(() => Object.fromEntries(lines.map((l) => [l.id, quote.prices[l.id] != null ? String(quote.prices[l.id]) : ''])));
  const [missing, setMissing] = useState(() => Object.fromEntries(lines.map((l) => [l.id, quote.status === 'RECEIVED' && quote.prices[l.id] == null])));
  const [f, setF] = useState({ deliveryDays: quote.deliveryDays ?? '', validUntil: quote.validUntil ? day(quote.validUntil) : '', paymentTerms: quote.paymentTerms || '', reference: quote.reference || '', notes: quote.notes || '', warrantyMonths: quote.warrantyMonths ?? '', qualityScore: quote.qualityScore ?? '', qualityNotes: quote.qualityNotes || '' });
  const [plan, setPlan] = useState(quote.paymentPlan || null);
  const [busy, setBusy] = useState(false);
  const total = lines.reduce((t, l) => t + (!missing[l.id] && prices[l.id] !== '' ? Number(prices[l.id]) * l.quantity : 0), 0);
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.put(`/stores/rfqs/${rfq.id}/quotes/${quote.id}`, {
        ...f, paymentPlan: plan, lines: lines.map((l) => ({ rfqLineId: l.id, available: !missing[l.id] && prices[l.id] !== '', unitCost: missing[l.id] || prices[l.id] === '' ? null : Number(prices[l.id]) })),
      }, { _silent: true });
      toast.success(`${quote.supplierName}'s quote recorded`);
      onSaved(data.data);
    } catch (e) { toast.error(errText(e, 'Could not record the quote')); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="sm" icon={QuoteFormIcon} title={<>{`Quote from ${quote.supplierName}`}</>} subtitle="Enter the supplier’s price for each line, or mark what they cannot supply.">
      <DialogContent>
        <Stack spacing={1.25} sx={{ pt: 1 }}>
          {lines.map((l) => (
            <Stack key={l.id} direction="row" spacing={1} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} noWrap>{l.description}</Typography>
                <Typography variant="caption" color="text.secondary">{qty(l.quantity, l.unit)}</Typography>
              </Box>
              <TextField size="small" type="number" label={`Unit price (${rfq.currency})`} value={prices[l.id]} disabled={missing[l.id]} onChange={(e) => setPrices({ ...prices, [l.id]: e.target.value })} sx={{ width: 160 }} inputProps={{ min: 0, step: 'any', 'aria-label': `${l.description} unit price` }} />
              <FormControlLabel control={<Checkbox size="small" checked={missing[l.id]} onChange={(e) => setMissing({ ...missing, [l.id]: e.target.checked })} />} label={<Typography variant="caption">Can&apos;t supply</Typography>} />
            </Stack>
          ))}
          <Typography variant="body2" fontWeight={800} sx={{ textAlign: 'right' }}>{`Quote total: ${money(total, rfq.currency)}`}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" type="number" label="Delivery (days)" value={f.deliveryDays} onChange={(e) => setF({ ...f, deliveryDays: e.target.value })} sx={{ flex: 1 }} inputProps={{ min: 0, max: 365 }} />
            <TextField size="small" type="date" label="Valid until" InputLabelProps={{ shrink: true }} value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField size="small" label="Their quote number" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          <PaymentPlanEditor value={plan} onChange={setPlan} text={f.paymentTerms} onText={(v) => setF({ ...f, paymentTerms: v })} total={total || null} currency={rfq.currency} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" type="number" label="Warranty (months)" value={f.warrantyMonths} onChange={(e) => setF({ ...f, warrantyMonths: e.target.value })} sx={{ flex: 1 }} inputProps={{ min: 0, max: 120 }} />
            <TextField select size="small" label="Quality" value={f.qualityScore} onChange={(e) => setF({ ...f, qualityScore: e.target.value })} sx={{ flex: 1 }} helperText="Brand, specification, past experience">
              <MenuItem value="">Not scored</MenuItem>
              {Object.entries(QUALITY).map(([k, v]) => <MenuItem key={k} value={Number(k)}>{v}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" label="Quality notes" value={f.qualityNotes} onChange={(e) => setF({ ...f, qualityNotes: e.target.value })} />
          <TextField size="small" label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !!planError(plan) || !lines.some((l) => !missing[l.id] && prices[l.id] !== '')} onClick={save} sx={btn}>Save quote</Button>
      </DialogActions>
    </FormShell>
  );
}

/** One request: the side-by-side comparison and scores, quotes and their documents, the recommendation and its approval. */
export function RfqDrawer({ rfq: initial, canBuy, canQuote = canBuy, onClose, onChanged }) {
  const { toast } = useToast();
  const [rfq, setRfq] = useState(initial);
  const [recording, setRecording] = useState(null);
  const [recommending, setRecommending] = useState(null);
  const [why, setWhy] = useState('');
  const [expectedAt, setExpectedAt] = useState('');
  const [adding, setAdding] = useState('');
  const [cancelling, setCancelling] = useState(null);
  const [attachFor, setAttachFor] = useState(null); // { quote, anchor }
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const pendingDoc = useRef(null);
  const c = rfq.comparison;
  const ev = rfq.evaluation || { rows: [], bestQuoteId: null, weights: {} };
  const scoreOf = (id) => ev.rows.find((r) => r.quoteId === id);
  const best = c.quotes.find((q) => q.id === ev.bestQuoteId);
  const open = rfq.status === 'OPEN' && canBuy;
  // Recording quotes (prices, terms, documents) is open to the Procurement Trainee too.
  const quoting = rfq.status === 'OPEN' && canQuote;
  const shown = c.quotes.filter((q) => q.status !== 'DECLINED');
  const approvedTotal = rfq.requisition?.estimatedTotal ?? null;
  const update = (next) => { setRfq(next); onChanged?.(); };
  const reload = async () => { try { const { data } = await api.get(`/stores/rfqs/${rfq.id}`, { _silent: true }); update(data.data); } catch { onChanged?.(); } };
  const act = async (fn, done) => {
    setBusy(true);
    try { const { data } = await fn(); if (data.data?.comparison) update(data.data); else if (data.data?.rfq) update(data.data.rfq); toast.success(typeof done === 'function' ? done(data.data) : done); return true; } catch (e) { toast.error(errText(e, 'Could not do that')); return false; } finally { setBusy(false); }
  };
  // Whether the choice will need the second approval (the server decides; this tells the officer beforehand).
  const needsApproval = (q) => !!q && (q.id !== ev.bestQuoteId || (approvedTotal != null && q.total > approvedTotal + 0.005));
  const recommend = async () => {
    const q = recommending;
    const ok = await act(() => api.post(`/stores/rfqs/${rfq.id}/recommend`, { quoteId: q.id, justification: why.trim(), expectedAt: expectedAt || null }, { _silent: true }),
      (d) => (d.approvalNeeded ? `${q.supplierName} recommended: sent for approval` : `Ordered from ${q.supplierName}: ${d.order.number} raised`));
    if (ok) { setRecommending(null); setWhy(''); setExpectedAt(''); }
  };
  const attach = (quote, docType) => { pendingDoc.current = { quote, docType }; setAttachFor(null); fileRef.current?.click(); };
  const upload = async (file) => {
    const p = pendingDoc.current;
    if (!file || !p) return;
    const fd = new FormData();
    fd.append('file', file); fd.append('docType', p.docType);
    await act(() => api.post(`/stores/rfqs/${rfq.id}/quotes/${p.quote.id}/documents`, fd, { _silent: true }), `${file.name} attached to ${p.quote.supplierName}’s quote`);
    if (fileRef.current) fileRef.current.value = '';
  };
  const lowestCell = (lineId, price) => price != null && c.lowest[lineId] === price;
  const approvalItem = rfq.approval ? { ...rfq.approval, id: rfq.id, kind: 'PURCHASE_AWARD', actionPath: rfq.approval.actionPath } : null;
  const recQuote = rfq.recommendation ? c.quotes.find((q) => q.id === rfq.recommendation.quoteId) : null;
  const small = { fontSize: TYPE.small };
  return (
    <PanelShell onClose={onClose} width={{ xs: '100%', md: 900 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
        <Typography variant="h6" fontWeight={850} sx={{ flex: 1 }}>{rfq.number}</Typography>
        <Chip size="small" color={RFQ_TONE[rfq.status]} label={RFQ_LABEL[rfq.status] || rfq.status} />
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Typography sx={{ fontSize: TYPE.body }} color="text.secondary">{[rfq.title, rfq.requisition && `for ${rfq.requisition.number}`, rfq.requisition?.categoryLabel, rfq.dueAt && `quotes due ${day(rfq.dueAt)}`].filter(Boolean).join(' · ')}</Typography>
      {rfq.status === 'AWARDED' && <Alert severity="success" sx={{ mt: 1.5 }}>{`Awarded to ${c.quotes.find((q) => q.id === rfq.awardedQuoteId)?.supplierName || '—'}${rfq.order ? `: ${rfq.order.number}` : ''}${rfq.awardReason ? `. Why: ${rfq.awardReason}` : ''}${rfq.recommendation?.approvedAt ? ' (approved by management)' : ''}`}</Alert>}
      {rfq.status === 'CANCELLED' && <Alert severity="info" sx={{ mt: 1.5 }}>{`Cancelled: ${rfq.cancelReason || ''}`}</Alert>}

      {rfq.status === 'PENDING_APPROVAL' && approvalItem && (
        <Box sx={{ mt: 1.5, p: 1.75, borderRadius: '16px', border: 1, borderColor: (t) => alpha(t.palette.warning.main, 0.4), bgcolor: (t) => alpha(t.palette.warning.main, 0.05) }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
            <GavelIcon color="warning" fontSize="small" />
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, flex: 1 }}>{`Recommended: ${recQuote?.supplierName || '—'}, ${money(recQuote?.total, rfq.currency)}`}</Typography>
          </Stack>
          {rfq.recommendation?.justification && <Typography sx={{ fontSize: TYPE.body, mb: 0.75 }}>{rfq.recommendation.justification}</Typography>}
          {!!approvalItem.reasonText?.length && <Typography sx={{ ...small, mb: 1 }} color="text.secondary">{`Needs management approval: ${approvalItem.reasonText.join(' and ')}${approvedTotal != null ? ` (approved ${money(approvedTotal, rfq.currency)})` : ''}.`}</Typography>}
          <ChainTrail item={approvalItem} dense />
          <Box sx={{ mt: 1.25 }}><ApprovalButtons item={approvalItem} onDone={reload} /></Box>
        </Box>
      )}

      <TableContainer sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: '12px' }}>
        <Table size="small" sx={{ '& td, & th': { px: 1.25 } }}>
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell>
              {shown.map((q) => (
                <TableCell key={q.id} align="right" sx={{ minWidth: 140, bgcolor: q.id === ev.bestQuoteId ? (t) => alpha(t.palette.success.main, 0.08) : undefined }}>
                  <Stack alignItems="flex-end">
                    <Stack direction="row" spacing={0.5} alignItems="center">{q.id === ev.bestQuoteId && <StarIcon fontSize="small" color="success" aria-label="Best value" />}<Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{q.supplierName}</Typography></Stack>
                    <Typography sx={small} color="text.secondary">{QUOTE_LABEL[q.status]}</Typography>
                  </Stack>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {c.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{l.description}</Typography><Typography sx={small} color="text.secondary">{qty(l.quantity, l.unit)}</Typography></TableCell>
                {shown.map((q) => {
                  const pr = q.prices[l.id];
                  return (
                    <TableCell key={q.id} align="right" sx={{ fontSize: TYPE.body, fontWeight: lowestCell(l.id, pr) ? 800 : 400, color: lowestCell(l.id, pr) ? 'success.main' : pr == null ? 'text.disabled' : 'text.primary' }}>
                      {pr == null ? (q.status === 'INVITED' ? '…' : 'n/a') : money(pr, rfq.currency)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            <TableRow>
              <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Total</Typography></TableCell>
              {shown.map((q) => <TableCell key={q.id} align="right"><Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{q.pricedLines ? money(q.total, rfq.currency) : '—'}</Typography>{q.pricedLines > 0 && !q.complete && <Typography sx={small} color="warning.main">incomplete</Typography>}</TableCell>)}
            </TableRow>
            {[
              ['Delivery', (q) => (q.deliveryDays != null ? `${q.deliveryDays} days` : '—')],
              ['Warranty', (q) => (q.warrantyMonths ? `${q.warrantyMonths} months` : q.status === 'INVITED' ? '…' : 'None')],
              ['Quality', (q) => (q.qualityScore ? QUALITY[q.qualityScore] : '—')],
              ['Payment terms', (q) => q.paymentTerms || '—'],
            ].map(([label, text]) => (
              <TableRow key={label}>
                <TableCell><Typography sx={small} color="text.secondary">{label}</Typography></TableCell>
                {shown.map((q) => <TableCell key={q.id} align="right"><Typography sx={small}>{text(q)}</Typography></TableCell>)}
              </TableRow>
            ))}
            <TableRow>
              <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Score</Typography><Typography sx={small} color="text.secondary">out of 100</Typography></TableCell>
              {shown.map((q) => {
                const sc = scoreOf(q.id);
                return (
                  <TableCell key={q.id} align="right">
                    {sc ? (
                      <Tooltip title={Object.entries(rfq.criteria || {}).map(([k, label]) => `${label} ${sc.scores[k]} (weight ${ev.weights[k]}%)`).join(' · ')}>
                        <Box>
                          <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, color: q.id === ev.bestQuoteId ? 'success.main' : 'text.primary' }}>{sc.score}</Typography>
                          <Typography sx={small} color="text.secondary">{`Rank ${sc.rank}`}</Typography>
                        </Box>
                      </Tooltip>
                    ) : <Typography sx={small} color="text.disabled">{q.pricedLines ? 'Not every line priced' : '—'}</Typography>}
                  </TableCell>
                );
              })}
            </TableRow>
            <TableRow>
              <TableCell><Typography sx={small} color="text.secondary">Documents</Typography></TableCell>
              {shown.map((q) => (
                <TableCell key={q.id} align="right">
                  <Stack alignItems="flex-end" spacing={0.25}>
                    {(q.documents || []).map((d) => <Link key={d.url} href={d.url} target="_blank" rel="noreferrer" sx={small}>{`${rfq.documentTypes?.[d.docType] || 'Document'}: ${d.name}`}</Link>)}
                    {canQuote && rfq.status !== 'CANCELLED' && <Button size="small" startIcon={<AttachIcon />} onClick={(e) => setAttachFor({ quote: q, anchor: e.currentTarget })} sx={btn}>Attach</Button>}
                  </Stack>
                </TableCell>
              ))}
            </TableRow>
            {quoting && (
              <TableRow>
                <TableCell />
                {shown.map((q) => (
                  <TableCell key={q.id} align="right">
                    <Stack spacing={0.5} alignItems="flex-end">
                      <Button size="small" onClick={() => setRecording(q)} sx={btn}>{q.status === 'RECEIVED' ? 'Edit quote' : 'Record quote'}</Button>
                      {open && q.status === 'RECEIVED' && <Button size="small" variant={q.id === ev.bestQuoteId ? 'contained' : 'outlined'} disableElevation onClick={() => setRecommending(q)} sx={btn}>Recommend</Button>}
                      {q.status === 'INVITED' && <Button size="small" color="inherit" onClick={() => act(() => api.post(`/stores/rfqs/${rfq.id}/quotes/${q.id}/decline`, {}, { _silent: true }), `${q.supplierName} marked as declined`)} sx={{ textTransform: 'none' }}>Declined</Button>}
                    </Stack>
                  </TableCell>
                ))}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {best && (
        <Typography sx={{ fontSize: TYPE.body, mt: 1.5 }}>
          {`Best value: ${best.supplierName}, scoring ${scoreOf(best.id)?.score} at ${money(best.total, rfq.currency)}.`}
          {c.cheapestPossible > 0 && c.cheapestPossible < best.total - 0.005 ? ` Buying each line at its lowest price from different suppliers would cost ${money(c.cheapestPossible, rfq.currency)}.` : ''}
        </Typography>
      )}
      <Typography sx={small} color="text.secondary" display="block">
        {`Scored on ${Object.entries(rfq.criteria || {}).map(([k, label]) => `${label.toLowerCase()} ${ev.weights[k] ?? 0}%`).join(', ')}.`}
        {approvedTotal != null ? ` The best-scored quote within the approved ${money(approvedTotal, rfq.currency)} is ordered at once; any other choice needs management approval first.` : ''}
      </Typography>
      {c.quotes.some((q) => q.status === 'DECLINED') && <Typography sx={small} color="text.secondary" display="block">{`Declined: ${c.quotes.filter((q) => q.status === 'DECLINED').map((q) => q.supplierName).join(', ')}`}</Typography>}

      {open && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
          <TextField size="small" label="Invite another supplier" value={adding} onChange={(e) => setAdding(e.target.value)} sx={{ flex: 1 }} />
          <Button disabled={!adding.trim() || busy} onClick={async () => { if (await act(() => api.post(`/stores/rfqs/${rfq.id}/quotes`, { supplierName: adding.trim() }, { _silent: true }), `${adding.trim()} invited`)) setAdding(''); }} sx={btn}>Invite</Button>
          <Box sx={{ flex: 1 }} />
          <Button color="inherit" onClick={() => setCancelling('')} sx={{ textTransform: 'none' }}>Cancel request</Button>
        </Stack>
      )}

      <Menu open={!!attachFor} anchorEl={attachFor?.anchor} onClose={() => setAttachFor(null)}>
        {Object.entries(rfq.documentTypes || { QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice' }).map(([k, label]) => <MenuItem key={k} onClick={() => attach(attachFor.quote, k)} sx={{ fontSize: TYPE.body }}>{label}</MenuItem>)}
      </Menu>
      <input ref={fileRef} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" aria-label="Attach a supplier document" onChange={(e) => upload(e.target.files?.[0])} />

      {recording && <QuoteDialog rfq={rfq} quote={recording} onClose={() => setRecording(null)} onSaved={(next) => { setRecording(null); update(next); }} />}
      {recommending && (
        <FormShell onClose={() => setRecommending(null)} maxWidth="sm" icon={AwardFormIcon} eyebrow={rfq.number} title={<>{`Recommend ${recommending.supplierName}`}</>}
          subtitle={`${money(recommending.total, rfq.currency)}${scoreOf(recommending.id) ? ` · score ${scoreOf(recommending.id).score}, rank ${scoreOf(recommending.id).rank}` : ''}`}>
          <DialogContent>
            <Stack spacing={1.5}>
              {needsApproval(recommending)
                ? <Alert severity="warning" sx={{ borderRadius: '12px' }}>{`This goes to management for approval first: ${[recommending.id !== ev.bestQuoteId && 'it is not the best-scored quote', approvedTotal != null && recommending.total > approvedTotal + 0.005 && `it costs more than the approved ${money(approvedTotal, rfq.currency)}`].filter(Boolean).join(' and ')}. The order is raised when they approve.`}</Alert>
                : <Alert severity="success" sx={{ borderRadius: '12px' }}>Best value and within the approved amount: the purchase order is raised now.</Alert>}
              {!recommending.complete && <Alert severity="info" sx={{ borderRadius: '12px' }}>They did not price every line: only the lines they priced are ordered; the rest stays on the requisition.</Alert>}
              <TextField autoFocus fullWidth multiline minRows={3} size="small" label="Why this supplier" required value={why} onChange={(e) => setWhy(e.target.value)}
                helperText="Price, quality, warranty, delivery and terms: what decided it. Approvers and the requesting department see this." />
              <TextField size="small" type="date" label="Expected delivery (optional)" InputLabelProps={{ shrink: true }} value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)}
                helperText={recommending.deliveryDays != null ? `Otherwise ${recommending.deliveryDays} days from the order` : ' '} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRecommending(null)}>Back</Button>
            <Button variant="contained" disableElevation disabled={busy || why.trim().length < 5} onClick={recommend}>{needsApproval(recommending) ? 'Send for approval' : 'Recommend and order'}</Button>
          </DialogActions>
        </FormShell>
      )}
      {cancelling !== null && (
        <FormShell onClose={() => setCancelling(null)} maxWidth="xs" icon={CancelRfqFormIcon} title={<>{`Cancel ${rfq.number}`}</>}>
          <DialogContent><TextField autoFocus fullWidth size="small" label="Reason" value={cancelling} onChange={(e) => setCancelling(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setCancelling(null)} sx={{ textTransform: 'none' }}>Back</Button>
            <Button color="error" variant="contained" disableElevation disabled={busy || !cancelling.trim()} onClick={async () => { if (await act(() => api.post(`/stores/rfqs/${rfq.id}/cancel`, { reason: cancelling }, { _silent: true }), 'Request cancelled')) setCancelling(null); }} sx={btn}>Cancel request</Button>
          </DialogActions>
        </FormShell>
      )}
    </PanelShell>
  );
}

export function QuotationsPanel({ canBuy, canQuote = canBuy }) {
  const res = useApiData('/stores/rfqs');
  const [filter, setFilter] = useState('OPEN');
  const [openId, setOpenId] = useState(null);
  const all = res.data || [];
  const rows = useMemo(() => all.filter((r) => filter === 'ALL' || r.status === filter), [all, filter]);
  const count = (k) => all.filter((r) => k === 'ALL' || r.status === k).length;
  const opened = all.find((r) => r.id === openId);
  return (
    <Box>
      <StatRow columns={5}>
        <Stat icon={RfqIcon} tone="primary" label="Collecting quotes" value={count('OPEN')} selected={filter === 'OPEN'} onClick={() => setFilter('OPEN')} />
        <Stat icon={GavelIcon} tone="warning" label="Waiting for approval" value={count('PENDING_APPROVAL')} selected={filter === 'PENDING_APPROVAL'} onClick={() => setFilter('PENDING_APPROVAL')} />
        <Stat icon={AwardIcon} tone="success" label="Awarded" value={count('AWARDED')} selected={filter === 'AWARDED'} onClick={() => setFilter('AWARDED')} />
        <Stat icon={CancelIcon} tone="warning" label="Cancelled" value={count('CANCELLED')} selected={filter === 'CANCELLED'} onClick={() => setFilter('CANCELLED')} />
        <Stat icon={ListIcon} tone="info" label="All requests" value={count('ALL')} selected={filter === 'ALL'} onClick={() => setFilter('ALL')} />
      </StatRow>
      {res.error && <Alert severity="error" sx={{ mb: 1.5 }}>{res.error}</Alert>}
      <StoresCard icon={RfqIcon} title="Requests for quotation" hint="From Purchasing: open an approved requisition, then Request quotes. Record the prices, compare the scores and recommend a supplier.">
      <ModernTable
        rows={rows} noun="requests" loading={res.loading} empty="No requests for quotation."
        onRowClick={(r) => setOpenId(r.id)}
        columns={[
          { key: 'number', label: 'Request', render: (r) => <Stack><Typography fontWeight={800} fontSize={TYPE.body}>{r.number}</Typography><Typography variant="caption" color="text.secondary">{r.title}</Typography></Stack> },
          { key: 'pr', label: 'Requisition', render: (r) => r.requisition?.number || '—' },
          { key: 'quotes', label: 'Quotes', align: 'right', render: (r) => `${r.comparison.quotes.filter((q) => ['RECEIVED', 'AWARDED', 'LOST'].includes(q.status)).length} of ${r.comparison.quotes.length}` },
          { key: 'best', label: 'Best value', align: 'right', render: (r) => { const q = r.comparison.quotes.find((x) => x.id === r.evaluation?.bestQuoteId); return q ? `${money(q.total, r.currency)} · ${q.supplierName}` : '—'; } },
          { key: 'due', label: 'Due', render: (r) => (r.dueAt ? day(r.dueAt) : '—') },
          { key: 'status', label: 'Status', render: (r) => <Chip size="small" variant="outlined" color={RFQ_TONE[r.status]} label={r.status === 'AWARDED' ? `Awarded${r.order ? ` · ${r.order.number}` : ''}` : RFQ_LABEL[r.status] || r.status} /> },
        ]}
      />
      </StoresCard>
      {opened && <RfqDrawer key={opened.id} rfq={opened} canBuy={canBuy} canQuote={canQuote} onClose={() => setOpenId(null)} onChanged={res.refresh} />}
    </Box>
  );
}
