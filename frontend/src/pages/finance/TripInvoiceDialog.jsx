/*
 * Bill a customer for offloaded trucks. Pick the customer, tick the trucks
 * offloaded for them, and each line is the trip's agreed rate × offloaded
 * tonnes (or per container). A trip without a rate asks for it right here.
 * Choose the currency to bill in: every line converts to it at Finance's
 * exchange rate, and the invoice is created for the full amount.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog } from '../../components/common/ModernDialog.jsx';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import CoinsIcon from '@mui/icons-material/PaymentsOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import RateIcon from '@mui/icons-material/MonetizationOnOutlined';
import SwapIcon from '@mui/icons-material/SwapHorizRounded';
import PercentIcon from '@mui/icons-material/PercentRounded';
import TagIcon from '@mui/icons-material/LocalOfferOutlined';
import AddIcon from '@mui/icons-material/AddCircleOutlineRounded';
import NoteIcon from '@mui/icons-material/DescriptionOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import SearchIcon from '@mui/icons-material/SearchRounded';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import InvoiceIcon from '@mui/icons-material/ReceiptLongOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS, errorText, fmt, fmtDate, isoDay } from './_ui.jsx';
import { useFxStatus } from './fxRates.jsx';

const NO_CLIENT = '__none__';
const basisText = (b) => ({ PER_CONTAINER: 'container', PER_TRIP: 'trip', PER_KM: 'km' }[b] || 't');
// Tonnes exactly as recorded (29.2 t, not 29 t): they are what is billed.
const fmtT = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
const fmtRate = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 4 });
// Longest waiting first: the trucks offloaded longest ago are billed first.
const byWaiting = (a, b) => (b.daysWaiting ?? -1) - (a.daysWaiting ?? -1) || String(a.vehicle || '').localeCompare(String(b.vehicle || ''));
const waitTone = (d) => (d == null ? 'default' : d > 30 ? 'error' : d > 7 ? 'warning' : 'success');
const waitText = (d) => (d == null ? '' : d === 0 ? 'offloaded today' : `waiting ${d} day${d === 1 ? '' : 's'}`);

/** Convert with Finance's rates (TZS per unit); null when a rate is missing. */
const makeFx = (status) => {
  const tzs = { TZS: 1, ...Object.fromEntries((status?.rates || []).map((r) => [r.currency, Number(r.tzsPerUnit)])) };
  return (amount, from, to) => {
    const f = String(from || 'TZS').toUpperCase();
    const t = String(to || 'TZS').toUpperCase();
    if (f === t) return Number(amount);
    if (!(tzs[f] > 0) || !(tzs[t] > 0)) return null;
    return (Number(amount) * tzs[f]) / tzs[t];
  };
};

function RateForm({ row, onSaved }) {
  const { toast } = useToast();
  const [rate, setRate] = useState('');
  const [basis, setBasis] = useState(row.rateBasis || 'PER_TON');
  const [currency, setCurrency] = useState(row.currency || 'USD');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.patch(`/finance/receivables/trips/${row.tripId}/rate`, { rate: Number(rate), rateBasis: basis, currency }, { _silent: true });
      toast.success(`Rate added to ${row.vehicle || row.number}`);
      onSaved(r.data.data);
    } catch (e) { toast.error(errorText(e, 'Could not save the rate')); } finally { setSaving(false); }
  };
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" onClick={(e) => e.stopPropagation()}>
      <TextField size="small" type="number" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Rate" inputProps={{ min: 0, 'aria-label': `Rate for ${row.vehicle || row.number}` }} sx={{ width: 96 }} />
      <TextField select size="small" value={currency} onChange={(e) => setCurrency(e.target.value)} sx={{ width: 82 }} inputProps={{ 'aria-label': 'Rate currency' }}>
        {CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
      </TextField>
      <TextField select size="small" value={basis} onChange={(e) => setBasis(e.target.value)} sx={{ width: 118 }} inputProps={{ 'aria-label': 'Rate basis' }}>
        <MenuItem value="PER_TON">per tonne</MenuItem>
        <MenuItem value="PER_CONTAINER">per container</MenuItem>
        <MenuItem value="PER_TRIP">per trip</MenuItem>
        <MenuItem value="PER_KM">per km</MenuItem>
      </TextField>
      <Button size="small" variant="contained" disableElevation disabled={!(Number(rate) > 0) || saving} onClick={save} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '8px' }}>
        {saving ? <CircularProgress size={14} color="inherit" /> : 'Add rate'}
      </Button>
    </Stack>
  );
}

export default function TripInvoiceDialog({ open, ready, initialSelected = [], customers = [], defaultCurrency = 'TZS', onClose, onCreated, onRatesChanged }) {
  const { toast } = useToast();
  const fxStatus = useFxStatus();
  const fx = useMemo(() => makeFx(fxStatus), [fxStatus]);
  const [overrides, setOverrides] = useState({});
  const [clientId, setClientId] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');

  const rows = useMemo(() => (ready || []).map((r) => overrides[r.tripId] || r), [ready, overrides]);
  // Customers with trucks waiting to be billed, most trucks first.
  const waiting = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      const k = r.clientId || NO_CLIENT;
      const cur = m.get(k) || { id: k, name: r.customer || 'No customer on the trip', trips: 0, oldest: null };
      cur.trips += 1;
      if (r.daysWaiting != null && (cur.oldest == null || r.daysWaiting > cur.oldest)) cur.oldest = r.daysWaiting;
      m.set(k, cur);
    }
    // The customer whose trucks have waited longest comes first.
    return [...m.values()].sort((a, b) => (b.oldest ?? -1) - (a.oldest ?? -1) || b.trips - a.trips);
  }, [rows]);

  useEffect(() => {
    if (!open) return;
    const first = rows.find((r) => initialSelected.includes(r.tripId));
    const client = first ? (first.clientId || NO_CLIENT) : (waiting[0]?.id || '');
    setClientId(client);
    setPicked(new Set(initialSelected.length ? initialSelected : rows.filter((r) => (r.clientId || NO_CLIENT) === client).map((r) => r.tripId)));
    setForm({ currency: first?.currency || defaultCurrency || 'TZS', issueDate: isoDay(), paymentTermsDays: 30, taxRatePct: 0, notes: '', extraDescription: '', extraAmount: '', customerName: '', discountType: '', discountValue: '', discountReason: '' });
    setOverrides({});
    setQ('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = rows.filter((r) => (r.clientId || NO_CLIENT) === clientId).sort(byWaiting);
  const needle = q.trim().toLowerCase();
  // The search narrows what is shown; trucks already ticked stay on the invoice.
  const list = needle ? all.filter((r) => [r.vehicle, r.shipmentNumber, r.number, r.route].some((v) => String(v || '').toLowerCase().includes(needle))) : all;
  const chosen = all.filter((r) => picked.has(r.tripId));
  const cur = form.currency || 'TZS';
  const lineOf = (r) => {
    const blocked = r.needsRate ? 'needs a rate' : r.needsTonnes ? 'no offloaded tonnes' : null;
    const converted = blocked ? null : fx(r.amount, r.currency, cur);
    return { blocked, converted, missingFx: !blocked && converted == null };
  };
  const problems = chosen.map((r) => ({ r, ...lineOf(r) })).filter((x) => x.blocked || x.missingFx);
  const extra = Number(form.extraAmount || 0);
  const subtotal = chosen.reduce((s, r) => s + (lineOf(r).converted || 0), 0) + extra;
  // Discount: a % or an amount off the subtotal; tax is on what is left.
  const dv = Number(form.discountValue || 0);
  const discount = !form.discountType || !(dv > 0) ? 0
    : form.discountType === 'PERCENT' ? Math.round(subtotal * Math.min(dv, 100)) / 100
      : Math.min(dv, subtotal);
  const net = subtotal - discount;
  const tax = (net * Number(form.taxRatePct || 0)) / 100;
  const discountProblem = form.discountType && dv > 0 && (
    (form.discountType === 'PERCENT' && dv > 100) ? 'A discount cannot be more than 100%'
      : (form.discountType === 'AMOUNT' && dv > subtotal) ? 'The discount is more than the invoice'
        : !String(form.discountReason || '').trim() ? 'Give the reason for the discount' : null);
  const tonnes = chosen.reduce((s, r) => s + (r.rateBasis === 'PER_CONTAINER' ? 0 : Number(r.tonnes || 0)), 0);
  const allOn = list.length > 0 && list.every((r) => picked.has(r.tripId));
  const setMany = (ids, on) => setPicked((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const noClient = clientId === NO_CLIENT;

  const submit = async () => {
    setSaving(true);
    try {
      const { data } = await api.post('/finance/invoices', {
        tripIds: chosen.map((r) => r.tripId), clientId: noClient ? undefined : clientId, customerName: noClient ? form.customerName : undefined,
        currency: cur, issueDate: form.issueDate, paymentTermsDays: Number(form.paymentTermsDays), taxRatePct: Number(form.taxRatePct || 0), notes: form.notes,
        lines: form.extraDescription && extra ? [{ description: form.extraDescription, unitPrice: extra, quantity: 1 }] : [],
        ...(discount > 0 ? { discountType: form.discountType, discountValue: dv, discountReason: form.discountReason.trim() } : {}),
      }, { _silent: true });
      toast.success(`Draft invoice ${data.data.number} created: ${cur} ${fmt(data.data.total)}`);
      onCreated(data.data.id, data.data.number);
    } catch (e) { toast.error(errorText(e, 'Could not create the invoice')); } finally { setSaving(false); }
  };

  const byCurrency = chosen.filter((r) => !lineOf(r).blocked).reduce((m, r) => ({ ...m, [r.currency]: (m[r.currency] || 0) + Number(r.amount || 0) }), {});
  const originalText = Object.entries(byCurrency).map(([c, v]) => `${c} ${fmt(v, Number.isInteger(v) ? 0 : 2)}`).join(' + ');
  const converted = Object.keys(byCurrency).some((c) => c !== cur);
  const total = net + tax;

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '22px', overflow: 'hidden', bgcolor: 'background.default' } }}>
      {/* Header */}
      <Box sx={{
        position: 'relative', px: { xs: 2, sm: 3 }, py: 2.25, minHeight: 96, overflow: 'hidden',
        background: (t) => `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.08)} 0%, ${alpha(t.palette.primary.main, 0.14)} 55%, ${alpha(t.palette.primary.main, 0.22)} 100%)`,
      }}>
        <Box component="img" src={HOWO_PICTURE} alt="" sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: 90, bottom: -6, height: 104, opacity: 0.95, pointerEvents: 'none' }} />
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', pr: 6 }}>
          <Box sx={{ width: 56, height: 56, borderRadius: '16px', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff', background: (t) => `linear-gradient(135deg, ${t.palette.primary.light || t.palette.primary.main}, ${t.palette.primary.main})`, boxShadow: (t) => `0 8px 20px ${alpha(t.palette.primary.main, 0.3)}` }}>
            <InvoiceIcon sx={{ fontSize: 30 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h2" sx={{ fontWeight: 900, fontSize: { xs: 20, sm: 24 }, letterSpacing: '-0.02em', lineHeight: 1.2 }}>Create offload invoice</Typography>
            <Typography variant="body2" color="text.secondary">Bill trucks for offloaded cargo based on the agreed rate, offloaded tonnage and currency.</Typography>
          </Box>
        </Stack>
        <IconButton onClick={onClose} disabled={saving} aria-label="Close" sx={{ position: 'absolute', top: 16, right: 16, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
      </Box>

      <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
        {/* 1 · Invoice details */}
        <StepTitle n={1} title="Invoice details" />
        <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
          <Grid item xs={12} md={noClient ? 4 : 5}>
            <FieldCard icon={PeopleIcon}>
              <TextField
                select fullWidth variant="standard" label="Customer *" value={clientId} InputProps={{ disableUnderline: true }}
                onChange={(e) => { const k = e.target.value; setClientId(k); setPicked(new Set(rows.filter((r) => (r.clientId || NO_CLIENT) === k).map((r) => r.tripId))); }}
              >
                {waiting.map((w) => <MenuItem key={w.id} value={w.id}>{w.name} · {w.trips} truck{w.trips === 1 ? '' : 's'} to bill{w.oldest ? ` · oldest ${w.oldest} d` : ''}</MenuItem>)}
                {!waiting.length && <MenuItem value="" disabled>No offloaded trucks waiting to be billed</MenuItem>}
              </TextField>
            </FieldCard>
          </Grid>
          {noClient && (
            <Grid item xs={12} md={3}>
              <FieldCard icon={PeopleIcon}><TextField fullWidth variant="standard" label="Bill to (name) *" value={form.customerName || ''} onChange={set('customerName')} InputProps={{ disableUnderline: true }} /></FieldCard>
            </Grid>
          )}
          <Grid item xs={6} md={noClient ? 2 : 3}>
            <FieldCard icon={CoinsIcon}>
              <TextField select fullWidth variant="standard" label="Bill in *" value={cur} onChange={set('currency')} InputProps={{ disableUnderline: true }}>
                {CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
              </TextField>
            </FieldCard>
          </Grid>
          <Grid item xs={6} md={noClient ? 3 : 4}>
            <FieldCard icon={CalendarIcon}>
              <TextField fullWidth variant="standard" type="date" label="Issue date *" value={form.issueDate || ''} onChange={set('issueDate')} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }} />
            </FieldCard>
          </Grid>
        </Grid>

        {/* 2 · Trucks & offload details */}
        <StepTitle n={2} title="Trucks & offload details" />
        {all.length > 5 && (
          <TextField
            size="small" fullWidth placeholder="Find a truck, shipment or route" value={q} onChange={(e) => setQ(e.target.value)}
            sx={{ mb: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
        )}
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '16px', overflow: 'hidden', bgcolor: 'background.paper', mb: 1.5 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} spacing={1} sx={{ px: 1.5, py: 1, bgcolor: (t) => alpha(t.palette.primary.main, 0.035), borderBottom: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
              <Checkbox checked={allOn} indeterminate={!allOn && list.some((r) => picked.has(r.tripId))} disabled={!list.length} onChange={() => setMany(list.map((r) => r.tripId), !allOn)} inputProps={{ 'aria-label': needle ? 'Select all trucks shown' : 'Select all trucks' }} />
              <Typography fontWeight={800} fontSize={14}>
                {chosen.length} of {all.length} truck{all.length === 1 ? '' : 's'} selected
                <Typography component="span" color="text.secondary" fontSize={14}>{needle ? ` · ${list.length} shown` : ''} · longest waiting first</Typography>
              </Typography>
            </Stack>
            <Stack direction="row" alignItems="center" spacing={1.5} divider={<Box sx={{ width: '1px', height: 22, bgcolor: 'divider' }} />} sx={{ pl: { xs: 1, md: 0 } }}>
              <Stack direction="row" alignItems="center" spacing={0.75}><TruckIcon fontSize="small" sx={{ color: 'text.secondary' }} /><Typography fontSize={14} color="text.secondary">Total offloaded:</Typography><Typography fontWeight={900} fontSize={15}>{fmtT(tonnes)} t</Typography></Stack>
              <Stack direction="row" alignItems="center" spacing={0.75}>
                <SwapIcon fontSize="small" sx={{ color: 'text.secondary' }} /><Typography fontSize={14} color="text.secondary">Total:</Typography>
                <Box sx={{ px: 1, py: 0.25, borderRadius: '8px', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Typography fontWeight={900} fontSize={15} color="primary.main">{cur} {fmt(subtotal, 2)}</Typography></Box>
              </Stack>
            </Stack>
          </Stack>

          <Box sx={{ maxHeight: { md: 360 }, overflowY: 'auto' }}>
            {!list.length ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 3, textAlign: 'center' }}>{needle ? 'No truck matches.' : 'No offloaded trucks waiting to be billed for this customer.'}</Typography>
            ) : list.map((r, i) => {
              const l = lineOf(r);
              const on = picked.has(r.tripId);
              return (
                <Stack
                  key={r.tripId} direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} spacing={1.5} onClick={() => toggle(r.tripId)}
                  sx={{ px: 1.5, py: 1.25, borderTop: i ? '1px solid' : 0, borderColor: 'divider', cursor: 'pointer', bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.025) : 'transparent'), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}
                >
                  <Stack direction="row" alignItems="center" spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
                    <Checkbox checked={on} tabIndex={-1} inputProps={{ 'aria-label': `Bill ${r.vehicle || r.number}` }} />
                    <Box sx={{ width: 84, height: 52, flexShrink: 0, borderRadius: '10px', display: { xs: 'none', sm: 'grid' }, placeItems: 'center', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                      <Box component="img" src={HOWO_PICTURE} alt="" sx={{ maxWidth: 78, maxHeight: 48 }} />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, flexWrap: 'wrap', rowGap: 0.5 }}>
                        <Typography fontWeight={900} fontSize={16}>{r.vehicle || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.shipmentNumber || r.number} · offloaded {fmtDate(r.deliveredAt)}</Typography>
                        {r.daysWaiting != null && (
                          <Chip size="small" color={waitTone(r.daysWaiting)} icon={r.daysWaiting <= 7 ? <CheckIcon /> : undefined} label={waitText(r.daysWaiting)}
                            sx={{ height: 22, fontSize: 11.5, fontWeight: 800, bgcolor: (t) => alpha(t.palette[waitTone(r.daysWaiting) === 'default' ? 'primary' : waitTone(r.daysWaiting)].main, 0.12), color: (t) => t.palette[waitTone(r.daysWaiting) === 'default' ? 'primary' : waitTone(r.daysWaiting)].dark, '& .MuiChip-icon': { color: 'inherit', fontSize: 15 } }} />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" display="block" noWrap>
                        {r.route}{r.tonnes ? ` · ${fmtT(r.tonnes)} t ${r.tonnesSource === 'LOADED' ? 'loaded (offloaded not recorded)' : 'offloaded'}` : ' · tonnes not recorded'}
                        {r.loadedTonnes && r.offloadedTonnes && r.loadedTonnes !== r.offloadedTonnes ? ` (loaded ${fmtT(r.loadedTonnes)} t)` : ''}
                        {r.rate ? ` · Rate: ${r.currency} ${fmtRate(r.rate)}/${basisText(r.rateBasis)}` : ''}
                      </Typography>
                    </Box>
                  </Stack>
                  {r.needsRate ? (
                    <Box sx={{ pl: { xs: 6, md: 0 } }}><RateForm row={r} onSaved={(row) => { setOverrides((o) => ({ ...o, [row.tripId]: row })); onRatesChanged?.(); }} /></Box>
                  ) : (
                    <Stack direction="row" alignItems="center" spacing={{ xs: 1.5, md: 2.5 }} sx={{ pl: { xs: 6, md: 0 }, flexWrap: 'wrap', rowGap: 1 }}>
                      <Metric icon={ScaleIcon} label={r.rateBasis === 'PER_CONTAINER' ? 'Containers' : 'Offloaded (t)'} value={r.rateBasis === 'PER_CONTAINER' ? '1' : r.tonnes ? fmtT(r.tonnes) : '—'} />
                      <Metric icon={RateIcon} label={`Rate (${r.currency}/${basisText(r.rateBasis)})`} value={r.rate ? fmtRate(r.rate) : '—'} />
                      <Metric icon={CoinsIcon} label={`Amount (${r.currency})`} value={l.blocked ? <Typography component="span" fontWeight={800} fontSize={13} color="error.main">{l.blocked}</Typography> : `${r.currency} ${fmt(r.amount, Number.isInteger(Number(r.amount)) ? 0 : 2)}`} />
                      <Box sx={{ px: 1.5, py: 0.75, minWidth: 170, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
                        <Stack direction="row" spacing={0.5} alignItems="center"><CoinsIcon sx={{ fontSize: 15, color: 'primary.main' }} /><Typography variant="caption" fontWeight={800} color="primary.main">Amount ({cur})</Typography></Stack>
                        <Typography fontWeight={900} fontSize={16} color="primary.main" sx={{ whiteSpace: 'nowrap' }}>
                          {l.converted != null ? `${cur} ${fmt(l.converted, 2)}` : l.missingFx ? <Typography component="span" variant="caption" fontWeight={800} color="warning.main">no {r.currency}→{cur} rate</Typography> : '—'}
                        </Typography>
                      </Box>
                    </Stack>
                  )}
                </Stack>
              );
            })}
          </Box>
        </Box>

        {problems.length > 0 && (
          <Alert severity="warning" icon={<WarnIcon />} sx={{ mb: 1.5, borderRadius: '12px' }}>
            {problems.some((p) => p.blocked === 'needs a rate') && <Typography variant="body2">Add the agreed rate on the trucks marked above, or untick them.</Typography>}
            {problems.some((p) => p.blocked === 'no offloaded tonnes') && <Typography variant="body2">Some trucks have no offloaded tonnes recorded: record the offloading first, or untick them.</Typography>}
            {problems.some((p) => p.missingFx) && <Typography variant="body2">No exchange rate between {[...new Set(problems.filter((p) => p.missingFx).map((p) => p.r.currency))].join(', ')} and {cur}: Finance sets it under Settings → Revenue currency.</Typography>}
          </Alert>
        )}

        {/* 3 · Additional charges & terms */}
        <StepTitle n={3} title="Additional charges & terms" />
        <Grid container spacing={1.5}>
          <Grid item xs={6} md={2}>
            <FieldCard icon={CalendarIcon}><TextField fullWidth variant="standard" type="number" label="Terms (days)" value={form.paymentTermsDays ?? ''} onChange={set('paymentTermsDays')} InputProps={{ disableUnderline: true }} /></FieldCard>
          </Grid>
          <Grid item xs={6} md={2}>
            <FieldCard icon={PercentIcon}><TextField fullWidth variant="standard" type="number" label="Tax (%)" value={form.taxRatePct ?? ''} onChange={set('taxRatePct')} InputProps={{ disableUnderline: true }} /></FieldCard>
          </Grid>
          <Grid item xs={12} md={2.5}>
            <FieldCard icon={TagIcon}>
              <TextField select fullWidth variant="standard" label="Discount" value={form.discountType || ''} onChange={set('discountType')} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }}>
                <MenuItem value="">No discount</MenuItem>
                <MenuItem value="PERCENT">Percentage (%)</MenuItem>
                <MenuItem value="AMOUNT">Amount ({cur})</MenuItem>
              </TextField>
            </FieldCard>
          </Grid>
          <Grid item xs={8} md={3.5}>
            <FieldCard icon={AddIcon}><TextField fullWidth variant="standard" label="Extra line (detention, demurrage…)" placeholder="e.g. Detention, Demurrage, Handling" value={form.extraDescription || ''} onChange={set('extraDescription')} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }} /></FieldCard>
          </Grid>
          <Grid item xs={4} md={2}>
            <FieldCard icon={CoinsIcon}><TextField fullWidth variant="standard" type="number" label={`Amount (${cur})`} placeholder="e.g. 0.00" value={form.extraAmount || ''} onChange={set('extraAmount')} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }} /></FieldCard>
          </Grid>
          {form.discountType && (<>
            <Grid item xs={12} md={3}>
              <FieldCard icon={form.discountType === 'PERCENT' ? PercentIcon : CoinsIcon} error={!!discountProblem && discountProblem !== 'Give the reason for the discount'}>
                <TextField
                  fullWidth variant="standard" type="number" label={form.discountType === 'PERCENT' ? 'Discount %' : `Discount (${cur})`} value={form.discountValue || ''} onChange={set('discountValue')}
                  inputProps={{ min: 0, step: 'any' }} InputProps={{ disableUnderline: true }}
                />
              </FieldCard>
            </Grid>
            <Grid item xs={12} md={9}>
              <FieldCard icon={NoteIcon} error={discountProblem === 'Give the reason for the discount'} help={discount > 0 ? `− ${cur} ${fmt(discount, 2)}, shared across the trucks in proportion; Finance approves it with the invoice` : null}>
                <TextField fullWidth variant="standard" required label="Reason for the discount" placeholder="e.g. agreed volume discount, shortage claim, late delivery" value={form.discountReason || ''} onChange={set('discountReason')} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }} />
              </FieldCard>
            </Grid>
          </>)}
          <Grid item xs={12}>
            <FieldCard icon={NoteIcon}><TextField fullWidth variant="standard" multiline label="Notes" placeholder="Add any additional notes for this invoice (optional)" value={form.notes || ''} onChange={set('notes')} InputLabelProps={{ shrink: true }} InputProps={{ disableUnderline: true }} /></FieldCard>
          </Grid>
        </Grid>
      </DialogContent>

      {/* Footer */}
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} spacing={2} sx={{ px: { xs: 2, sm: 3 }, py: 2, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 2, py: 1.25, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), flexShrink: 0 }}>
          <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><InvoiceIcon /></Box>
          <Box>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Invoice total</Typography>
            <Typography aria-label="Invoice total" sx={{ fontWeight: 900, fontSize: 22, lineHeight: 1.15, whiteSpace: 'nowrap' }}>{cur} {fmt(total, 2)}</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1.5} alignItems="center" divider={<Box sx={{ width: '1px', height: 18, bgcolor: 'divider' }} />} sx={{ flex: 1, minWidth: 0, flexWrap: 'wrap', rowGap: 0.5 }}>
          <Stack direction="row" spacing={0.5} alignItems="center"><TruckIcon fontSize="small" sx={{ color: 'text.secondary' }} /><Typography fontSize={14} fontWeight={700}>{chosen.length} truck{chosen.length === 1 ? '' : 's'}</Typography></Stack>
          {tonnes > 0 && <Stack direction="row" spacing={0.5} alignItems="center"><ScaleIcon fontSize="small" sx={{ color: 'text.secondary' }} /><Typography fontSize={14} fontWeight={700}>{fmtT(tonnes)} t</Typography></Stack>}
          {originalText && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <SwapIcon fontSize="small" sx={{ color: 'text.secondary' }} />
              <Typography fontSize={14}><b>{originalText}</b>{converted ? <Typography component="span" fontSize={14} color="text.secondary"> (converted at Finance&apos;s rate)</Typography> : null}</Typography>
            </Stack>
          )}
          {(discount > 0 || tax > 0) && (
            <Typography fontSize={13} color="text.secondary">
              subtotal {fmt(subtotal, 2)}{discount ? ` − discount ${fmt(discount, 2)}` : ''}{tax ? ` + tax ${fmt(tax, 2)}` : ''}
            </Typography>
          )}
        </Stack>
        <Stack direction="row" spacing={1.25} sx={{ flexShrink: 0 }}>
          <Button variant="outlined" color="inherit" onClick={onClose} disabled={saving} sx={{ borderRadius: '999px', px: 3, textTransform: 'none', fontWeight: 800, borderColor: 'divider', bgcolor: 'background.paper' }}>Cancel</Button>
          <Button
            variant="contained" disableElevation onClick={submit} startIcon={saving ? null : <CheckIcon />}
            disabled={saving || !chosen.length || problems.length > 0 || !!discountProblem || (noClient && !form.customerName)}
            sx={{ borderRadius: '999px', px: 3, py: 1.1, textTransform: 'none', fontWeight: 850, boxShadow: (t) => `0 8px 20px ${alpha(t.palette.primary.main, 0.3)}` }}
          >
            {saving ? 'Creating…' : `Create invoice · ${cur} ${fmt(total, 2)}`}
          </Button>
        </Stack>
      </Stack>
    </Dialog>
  );
}

/* ── Pieces ───────────────────────────────────────────────────────────────── */

function StepTitle({ n, title }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
      <Box sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', border: '2px solid', borderColor: 'primary.main', color: 'primary.main', fontWeight: 900, fontSize: 13 }}>{n}</Box>
      <Typography sx={{ fontWeight: 900, fontSize: 17 }}>{title}</Typography>
    </Stack>
  );
}

/** A field in a card with its icon, like the rest of the window. */
function FieldCard({ icon: Icon, children, error = false, help = null }) {
  return (
    <Box>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{
        px: 1.5, py: 0.9, minHeight: 58, borderRadius: '14px', border: '1px solid', borderColor: error ? 'error.main' : 'divider', bgcolor: 'background.paper',
        transition: 'border-color .15s', '&:focus-within': { borderColor: error ? 'error.main' : 'primary.main' },
        '& .MuiInputLabel-root': { fontSize: 13, fontWeight: 700, color: 'text.secondary' }, '& .MuiInputBase-input': { fontWeight: 600 },
      }}>
        <Box sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}><Icon fontSize="small" /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
      </Stack>
      {help && <Typography variant="caption" color="text.secondary" sx={{ pl: 1.5 }}>{help}</Typography>}
    </Box>
  );
}

function Metric({ icon: Icon, label, value }) {
  return (
    <Box sx={{ minWidth: 92 }}>
      <Stack direction="row" spacing={0.5} alignItems="center"><Icon sx={{ fontSize: 15, color: 'text.secondary' }} /><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{label}</Typography></Stack>
      <Typography fontWeight={850} fontSize={16} sx={{ whiteSpace: 'nowrap' }}>{value}</Typography>
    </Box>
  );
}
