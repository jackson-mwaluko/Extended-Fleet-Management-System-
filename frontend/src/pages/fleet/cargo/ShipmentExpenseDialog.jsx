/*
 * Record a shipment's trip expenses without leaving it: weighbridges, road
 * tolls, toll gates, border fees, parking, police and other charges. The
 * route's own standard charges are offered as ready lines (one click each,
 * amount filled in). Every line is a trip expense linked to the shipment —
 * its truck, driver and route come with it.
 *
 * A planned route charge was approved with the route: tapping it only asks
 * to confirm it was paid, and it posts straight to the trip's costs as paid.
 * Anything else (or a charge paid at a different amount) goes for approval.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import PendingIcon from '@mui/icons-material/HourglassTopRounded';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import TollIcon from '@mui/icons-material/TollOutlined';
import BorderIcon from '@mui/icons-material/FenceOutlined';
import ParkingIcon from '@mui/icons-material/LocalParkingOutlined';
import PoliceIcon from '@mui/icons-material/LocalPoliceOutlined';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';

const CURRENCIES = ['TZS', 'USD', 'ZMW', 'KES', 'CDF', 'MWK', 'UGX'];
const METHODS = [['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['CARD', 'Card'], ['BANK', 'Bank'], ['VOUCHER', 'Voucher'], ['COMPANY_ACCOUNT', 'Company account']];
const QUICK = [
  ['WEIGHBRIDGE', 'Weighbridge', ScaleIcon], ['TOLL', 'Road toll', TollIcon], ['TOLL_GATE', 'Toll gate', TollIcon], ['BORDER_FEE', 'Border fee', BorderIcon],
  ['PARKING', 'Parking', ParkingIcon], ['POLICE_CHARGE', 'Police charge', PoliceIcon], ['OTHER', 'Other', MoreIcon],
];
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
let seq = 0;
const blankLine = (over = {}) => ({ key: `l${(seq += 1)}`, categoryCode: 'OTHER', description: '', amount: '', currency: 'TZS', receiptKey: '', receiptName: '', ...over });

export default function ShipmentExpenseDialog({ open, trip, onClose, onSaved }) {
  const { toast } = useToast();
  const [categories, setCategories] = useState([]);
  const [charges, setCharges] = useState([]);
  const [lines, setLines] = useState([]);
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState('CASH');
  const [payee, setPayee] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [paying, setPaying] = useState(false);

  const loadCharges = (live = { current: true }) => {
    if (!trip?.routeId) { setCharges([]); return; }
    api.get(`/fleet/routes/${trip.routeId}/charges`, { params: { tripId: trip.id }, _silent: true })
      .then((r) => { if (live.current) setCharges(r.data.data || []); })
      .catch(() => { if (live.current) setCharges([]); });
  };

  useEffect(() => {
    if (!open) return undefined;
    const live = { current: true };
    setLines([]); setDate(today()); setMethod('CASH'); setPayee(''); setConfirm(null);
    api.get('/fleet/expense-categories', { _silent: true }).then((r) => { if (live.current) setCategories((r.data.data || []).filter((c) => c.isActive !== false)); }).catch(() => {});
    loadCharges(live);
    return () => { live.current = false; };
  }, [open, trip?.routeId, trip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const known = useMemo(() => new Set(categories.map((c) => c.code)), [categories]);
  // A category the company has switched off falls back to "Other".
  const codeFor = (code) => (!categories.length || known.has(code) ? code : 'OTHER');
  const labelFor = (code) => categories.find((c) => c.code === code)?.label || String(code).replace(/_/g, ' ').toLowerCase();
  const needsReceipt = (code) => categories.find((c) => c.code === code)?.requiresReceipt;
  // New lines start in shillings; a route charge brings its own currency.
  const add = (over) => setLines((ls) => [...ls, blankLine(over)]);
  const set = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const added = (c) => lines.some((l) => l.fromCharge === c.id);
  const chargeText = (c) => [c.label, c.location && c.location !== c.label ? c.location : null].filter(Boolean).join(' · ');
  // A fixed planned charge only needs confirming; others become an editable line.
  const tapCharge = (c) => (c.fixed !== false ? setConfirm(c) : addCharge(c));
  const payPlanned = async () => {
    const c = confirm;
    setPaying(true);
    try {
      await api.post('/fleet/expenses', {
        tripId: trip.id, routeChargeId: c.id, categoryCode: codeFor(c.code), description: chargeText(c) || labelFor(c.code),
        amount: Number(c.amount), currency: c.currency || 'TZS', expenseDate: date, paymentMethod: method, payee: payee || undefined, submit: true,
      }, { _silent: true });
      toast.success(`${c.label || labelFor(c.code)} posted as paid`);
      setConfirm(null);
      loadCharges();
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not record the charge');
    } finally { setPaying(false); }
  };
  const addCharge = (c) => add({ fromCharge: c.id, categoryCode: codeFor(c.code), description: [c.label, c.location && c.location !== c.label ? c.location : null].filter(Boolean).join(' · '), amount: String(c.amount ?? ''), currency: c.currency || 'TZS' });

  const upload = async (key, file) => {
    if (!file) return;
    setUploading(key);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      set(key, { receiptKey: r.data.data.key, receiptName: file.name });
    } catch (e) { toast.error(e.response?.data?.message || 'Upload failed'); } finally { setUploading(null); }
  };

  const valid = lines.filter((l) => Number(l.amount) > 0);
  const totals = valid.reduce((m, l) => ({ ...m, [l.currency]: (m[l.currency] || 0) + Number(l.amount) }), {});
  const save = async (submit) => {
    if (!valid.length) return toast.error('Add at least one expense with an amount');
    if (valid.length < lines.length) return toast.error('Every line needs an amount above zero (or remove it)');
    setSaving(true);
    let done = 0;
    const failed = [];
    for (const l of valid) {
      try {
        await api.post('/fleet/expenses', {
          tripId: trip.id, routeChargeId: l.fromCharge || undefined, categoryCode: l.categoryCode, description: l.description || labelFor(l.categoryCode), amount: Number(l.amount), currency: l.currency,
          expenseDate: date, paymentMethod: method, payee: payee || undefined, receiptKey: l.receiptKey || undefined, submit,
        }, { _silent: true });
        done += 1;
      } catch (e) { failed.push({ key: l.key, message: e.response?.data?.message || 'Could not save' }); }
    }
    setSaving(false);
    if (done) toast.success(`${done} expense${done === 1 ? '' : 's'} ${submit ? 'sent for approval' : 'saved as draft'}`);
    if (failed.length) {
      toast.error(`${failed.length} not saved: ${failed[0].message}`);
      // Keep only the lines that failed, so they can be fixed and sent again.
      setLines((ls) => ls.filter((l) => failed.some((f) => f.key === l.key)));
      if (done) onSaved?.();
      return;
    }
    onSaved?.();
    onClose?.();
  };
  const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
  const paidState = (rec) => (rec.status === 'PAID' ? `Paid ${fmtDay(rec.date)}` : rec.status === 'DRAFT' ? 'Saved as draft' : 'Waiting for approval');

  const number = trip?.shipmentNumber || trip?.number;
  return (
    <Dialog open={open} onClose={() => !saving && onClose?.()} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><ReceiptIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 850, fontSize: 17 }}>Add trip expenses{number ? ` · ${number}` : ''}</Typography>
          <Typography variant="caption" color="text.secondary">
            {[trip?.vehicle?.registrationNumber, trip?.driver?.displayName || trip?.driverName, trip?.loadingPoint && trip?.offloadingPoint ? `${trip.loadingPoint} → ${trip.offloadingPoint}` : null].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <IconButton onClick={onClose} disabled={saving} aria-label="Close"><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {/* The route's standard charges */}
        {charges.length > 0 && (
          <Box sx={{ mb: 2.5 }}>
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
              <RouteIcon sx={{ fontSize: 19, color: 'primary.main' }} />
              <Typography sx={{ fontWeight: 850, fontSize: 14 }}>Charges on this route</Typography>
              <Typography variant="caption" color="text.secondary">already planned and approved with the route · tap one when it is paid</Typography>
            </Stack>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {charges.map((c) => {
                const rec = c.recorded;
                const on = !!rec || added(c);
                const paid = rec?.status === 'PAID';
                return (
                  <ButtonBase
                    key={c.id} disabled={on} onClick={() => tapCharge(c)}
                    aria-label={`${c.label || labelFor(c.code)} ${c.currency} ${fmt(c.amount)}${rec ? ` · ${paidState(rec)}` : ''}`}
                    sx={{
                      px: 1.25, py: 0.75, borderRadius: '10px', border: '1px solid', textAlign: 'left', gap: 0.75,
                      borderColor: (t) => (paid ? alpha(t.palette.success.main, 0.5) : on ? alpha(t.palette.warning.main, 0.5) : t.palette.divider),
                      bgcolor: (t) => (paid ? alpha(t.palette.success.main, 0.08) : on ? alpha(t.palette.warning.main, 0.08) : t.palette.background.paper),
                      '&:hover': { borderColor: 'primary.main' },
                    }}
                  >
                    {paid ? <CheckIcon sx={{ fontSize: 17, color: 'success.main' }} /> : on ? <PendingIcon sx={{ fontSize: 17, color: 'warning.main' }} /> : <AddIcon sx={{ fontSize: 17, color: 'primary.main' }} />}
                    <Box>
                      <Typography sx={{ fontSize: 13, fontWeight: 800, lineHeight: 1.25 }}>{c.label || labelFor(c.code)}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.25 }}>
                        {labelFor(c.code)}{c.location && c.location !== c.label ? ` · ${c.location}` : ''} · {c.currency} {fmt(rec ? rec.amount : c.amount)}
                        {c.fixed === false && !on ? ` · per ${String(c.basis || '').replace('PER_', '').toLowerCase()}` : ''}
                      </Typography>
                      {rec && <Typography sx={{ fontSize: 11.5, fontWeight: 800, lineHeight: 1.25, color: paid ? 'success.main' : 'warning.main' }}>{paidState(rec)}</Typography>}
                    </Box>
                  </ButtonBase>
                );
              })}
            </Stack>
          </Box>
        )}
        {trip && !trip.routeId && <Alert severity="info" sx={{ mb: 2, borderRadius: '10px' }}>This shipment has no route yet, so there are no standard charges to offer. Add the expenses below.</Alert>}

        {/* Anything else */}
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
          <AddIcon sx={{ fontSize: 19, color: 'primary.main' }} />
          <Typography sx={{ fontWeight: 850, fontSize: 14 }}>Add an expense</Typography>
        </Stack>
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
          {QUICK.map(([code, label, Icon]) => (
            <Button key={code} size="small" variant="outlined" startIcon={<Icon />} onClick={() => add({ categoryCode: codeFor(code) })} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}>
              {label}
            </Button>
          ))}
        </Stack>

        {!lines.length ? (
          <Box sx={{ py: 3, textAlign: 'center', borderRadius: '12px', border: '1.5px dashed', borderColor: 'divider' }}>
            <Typography variant="body2" color="text.secondary">Pick a route charge or an expense type above to add a line.</Typography>
          </Box>
        ) : (
          <Stack spacing={1.25}>
            {lines.map((l, i) => (
              <Grid container spacing={1.25} key={l.key} alignItems="center" sx={{ p: 1.25, pt: 0.25, ml: 0, width: '100%', borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                <Grid item xs={12} sm={6} md={3}>
                  <TextField select fullWidth size="small" label="Type" value={l.categoryCode} onChange={(e) => set(l.key, { categoryCode: e.target.value })} inputProps={{ 'aria-label': `Type of expense ${i + 1}` }}>
                    {(categories.length ? categories : QUICK.map(([code, label]) => ({ code, label }))).map((c) => <MenuItem key={c.code} value={c.code}>{c.label}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6} md={3.4}>
                  <TextField fullWidth size="small" label="Place / detail" placeholder="e.g. Mikese weighbridge" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })} />
                </Grid>
                <Grid item xs={6} sm={3} md={2}>
                  <TextField fullWidth size="small" type="number" label="Amount *" value={l.amount} onChange={(e) => set(l.key, { amount: e.target.value })} inputProps={{ min: 0, 'aria-label': `Amount of expense ${i + 1}` }} />
                </Grid>
                <Grid item xs={6} sm={3} md={1.4}>
                  <TextField select fullWidth size="small" label="Currency" value={l.currency} onChange={(e) => set(l.key, { currency: e.target.value })}>
                    {CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={10} sm={5} md={1.6}>
                  <Tooltip title={l.receiptName || (needsReceipt(l.categoryCode) ? 'A receipt is required for this type before it can be reconciled' : 'Attach the receipt')}>
                    <Button
                      component="label" fullWidth size="small" variant="outlined" color={l.receiptKey ? 'success' : needsReceipt(l.categoryCode) ? 'warning' : 'primary'} disabled={uploading === l.key}
                      startIcon={l.receiptKey ? <CheckIcon /> : <UploadIcon />} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap' }}
                    >
                      {uploading === l.key ? '…' : l.receiptKey ? 'Receipt' : 'Receipt'}
                      <input hidden type="file" accept="image/*,.pdf" onChange={(e) => upload(l.key, e.target.files?.[0])} />
                    </Button>
                  </Tooltip>
                </Grid>
                <Grid item xs={2} sm={1} md={0.6} sx={{ textAlign: 'right' }}>
                  <IconButton size="small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove expense ${i + 1}`}><DeleteIcon fontSize="small" /></IconButton>
                </Grid>
              </Grid>
            ))}
          </Stack>
        )}

        <Grid container spacing={1.5} sx={{ mt: 1.5 }}>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" type="date" label="Date paid" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: today() }} /></Grid>
          <Grid item xs={12} sm={4}>
            <TextField select fullWidth size="small" label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Paid to (optional)" value={payee} onChange={(e) => setPayee(e.target.value)} /></Grid>
        </Grid>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
          Planned route charges post as paid once you confirm them. Other lines are linked to this shipment, its truck and driver, and count as a cost in Finance once Finance approves them; until then they show on the trip as pending.
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1 }}>
        <Typography sx={{ flex: 1, fontWeight: 850 }}>
          {Object.keys(totals).length ? `Total: ${Object.entries(totals).map(([c, v]) => `${c} ${fmt(v)}`).join(' + ')}` : ''}
        </Typography>
        <Button onClick={() => save(false)} disabled={saving || !lines.length} sx={{ textTransform: 'none', fontWeight: 700 }}>Save as draft</Button>
        <Button variant="contained" disableElevation onClick={() => save(true)} disabled={saving || !lines.length} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
          {saving ? 'Saving…' : `Submit ${valid.length || ''} for approval`}
        </Button>
      </DialogActions>

      {/* A planned charge: confirm it was paid, nothing else to fill in */}
      <Dialog open={!!confirm} onClose={() => !paying && setConfirm(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        {confirm && (<>
          <DialogTitle sx={{ fontWeight: 850, pb: 0.5 }}>Mark as paid?</DialogTitle>
          <DialogContent>
            <Box sx={{ p: 1.5, my: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.success.main, 0.07), border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3) }}>
              <Typography sx={{ fontWeight: 850 }}>{confirm.label || labelFor(confirm.code)}</Typography>
              <Typography variant="body2" color="text.secondary">{labelFor(confirm.code)}{confirm.location && confirm.location !== confirm.label ? ` · ${confirm.location}` : ''}</Typography>
              <Typography sx={{ fontWeight: 900, fontSize: 20, mt: 0.5 }}>{confirm.currency} {fmt(confirm.amount)}</Typography>
            </Box>
            <Typography variant="body2" color="text.secondary">
              Paid {date === today() ? 'today' : `on ${new Date(date).toLocaleDateString('en-GB')}`} by {METHODS.find(([v]) => v === method)?.[1].toLowerCase() || 'cash'}{payee ? ` to ${payee}` : ''}. This charge is planned on the route, so it posts straight to the shipment&apos;s costs: no approval needed.
            </Typography>
            <Button size="small" onClick={() => { addCharge(confirm); setConfirm(null); }} sx={{ mt: 1, px: 0, textTransform: 'none', fontWeight: 700 }}>
              Paid a different amount? Add it as a line for approval
            </Button>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button color="inherit" onClick={() => setConfirm(null)} disabled={paying}>Cancel</Button>
            <Button variant="contained" color="success" disableElevation onClick={payPlanned} disabled={paying} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
              {paying ? 'Posting…' : 'Yes, it is paid'}
            </Button>
          </DialogActions>
        </>)}
      </Dialog>
    </Dialog>
  );
}
