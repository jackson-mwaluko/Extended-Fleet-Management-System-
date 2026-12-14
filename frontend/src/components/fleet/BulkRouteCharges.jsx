/*
 * Post planned route charges for many trucks at once. Every active trip is
 * listed with its route's planned charges; pick a charge type (say every
 * weighbridge on the Dar–Tunduma route), select all, confirm once, and each
 * posts to its shipment as paid at the planned amount — no approval, since
 * the charges were approved with the route. Charges already recorded show
 * as paid (or waiting) and cannot be picked again.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Checkbox, CircularProgress, DialogContent, IconButton, InputAdornment, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import PendingIcon from '@mui/icons-material/HourglassTopRounded';
import PlaylistIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const METHODS = [['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['CARD', 'Card'], ['BANK', 'Bank'], ['VOUCHER', 'Voucher'], ['COMPANY_ACCOUNT', 'Company account']];
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const keyOf = (tripId, chargeId) => `${tripId}|${chargeId}`;
// The same kind of charge across routes: same category and name.
const typeOf = (c) => `${c.code}|${String(c.label || '').trim().toLowerCase()}`;
const sumText = (list) => Object.entries(list.reduce((m, c) => ({ ...m, [c.currency]: (m[c.currency] || 0) + c.amount }), {})).map(([cur, v]) => `${cur} ${fmt(v)}`).join(' + ');

export default function BulkRouteCharges({ open, onClose, onPosted }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [routeId, setRouteId] = useState('');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState('CASH');
  const [payee, setPayee] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [posting, setPosting] = useState(false);
  const [result, setResult] = useState(null);

  const load = () => {
    setError('');
    return api.get('/fleet/expenses/planned-charges', { _silent: true })
      .then((r) => setData(r.data.data || { trips: [], routes: [] }))
      .catch((e) => { setData({ trips: [], routes: [] }); setError(e.response?.data?.message || 'Could not load the planned charges'); });
  };
  useEffect(() => {
    if (!open) return;
    setData(null); setPicked(new Set()); setRouteId(''); setType(''); setQ(''); setResult(null); setConfirm(false);
    setDate(today()); setMethod('CASH'); setPayee('');
    load();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const trips = data?.trips || [];
  const types = useMemo(() => {
    const m = new Map();
    for (const t of trips) for (const c of t.charges) if (!m.has(typeOf(c))) m.set(typeOf(c), c);
    return [...m.entries()].map(([k, c]) => ({ key: k, label: c.label, code: c.code }));
  }, [trips]);
  const needle = q.trim().toLowerCase();
  const visible = trips
    .filter((t) => !routeId || t.route?.id === routeId)
    .filter((t) => !needle || [t.truck, t.shipmentNumber, t.number, t.driver, t.route?.name].some((v) => String(v || '').toLowerCase().includes(needle)))
    .map((t) => ({ ...t, shown: t.charges.filter((c) => !type || typeOf(c) === type) }))
    .filter((t) => t.shown.length);
  const open_ = (c) => !c.recorded && c.fixed !== false;
  const openKeys = visible.flatMap((t) => t.shown.filter(open_).map((c) => keyOf(t.id, c.id)));
  const allPicked = openKeys.length > 0 && openKeys.every((k) => picked.has(k));

  const toggle = (keys, on) => setPicked((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; });
  const selection = trips.flatMap((t) => t.charges.filter((c) => picked.has(keyOf(t.id, c.id))).map((c) => ({ trip: t, charge: c, currency: c.currency, amount: c.amount })));
  const truckCount = new Set(selection.map((s) => s.trip.id)).size;

  const post = async () => {
    setPosting(true);
    try {
      const r = await api.post('/fleet/expenses/planned-charges', {
        items: selection.map((s) => ({ tripId: s.trip.id, routeChargeId: s.charge.id })), expenseDate: date, paymentMethod: method, payee: payee || undefined,
      }, { _silent: true });
      const { posted = [], skipped = [] } = r.data.data || {};
      setResult({ posted, skipped });
      setConfirm(false);
      setPicked(new Set());
      if (posted.length) { toast.success(`${posted.length} charge${posted.length === 1 ? '' : 's'} posted as paid`); onPosted?.(); }
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not post the charges');
    } finally { setPosting(false); }
  };

  const labelOfSkip = (s) => {
    const t = trips.find((x) => x.id === s.tripId);
    const c = t?.charges.find((x) => x.id === s.routeChargeId);
    return `${t?.truck || t?.shipmentNumber || 'Trip'}${c ? ` · ${c.label}` : ''}: ${s.reason}`;
  };

  return (
    <Dialog open={open} onClose={() => !posting && onClose?.()} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '16px', height: { md: '88vh' } } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><PlaylistIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 850, fontSize: 17 }}>Post route charges for many trucks</Typography>
          <Typography variant="caption" color="text.secondary">Planned charges were approved with the route: pick them across trucks and post them as paid in one go.</Typography>
        </Box>
        <IconButton onClick={onClose} disabled={posting} aria-label="Close"><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }}>
          <TextField select size="small" label="Route" value={routeId} onChange={(e) => setRouteId(e.target.value)} sx={{ minWidth: 220 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">All routes</MenuItem>
            {(data?.routes || []).map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Charge" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 220 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">All charges</MenuItem>
            {types.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
          </TextField>
          <TextField size="small" placeholder="Truck, shipment or driver" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1 }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <Button variant="outlined" disabled={!openKeys.length} onClick={() => toggle(openKeys, !allPicked)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
            {allPicked ? 'Clear selection' : `Select all ${openKeys.length} unpaid`}
          </Button>
        </Stack>

        {error && <Alert severity="error" sx={{ borderRadius: '10px' }}>{error}</Alert>}
        {result && (
          <Alert severity={result.skipped.length ? 'warning' : 'success'} onClose={() => setResult(null)} sx={{ borderRadius: '10px' }}>
            {result.posted.length} posted as paid{result.skipped.length ? `, ${result.skipped.length} not posted:` : '.'}
            {result.skipped.slice(0, 6).map((s) => <Typography key={`${s.tripId}|${s.routeChargeId}`} variant="caption" display="block">{labelOfSkip(s)}</Typography>)}
          </Alert>
        )}

        <Box sx={{ flex: 1, overflow: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}>
          {!data ? <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={26} /></Box>
            : !visible.length ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>
                {trips.length ? 'No trucks match these filters.' : 'No active trips with planned route charges. Add charges to a route under Routes.'}
              </Typography>
            ) : visible.map((t, i) => {
              const keys = t.shown.filter(open_).map((c) => keyOf(t.id, c.id));
              const rowAll = keys.length > 0 && keys.every((k) => picked.has(k));
              const rowSome = keys.some((k) => picked.has(k));
              return (
                <Stack key={t.id} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ px: 1.25, py: 1, borderTop: i ? '1px solid' : 0, borderColor: 'divider' }}>
                  <Stack direction="row" alignItems="center" spacing={0.5} sx={{ width: { md: 280 }, flexShrink: 0 }}>
                    <Checkbox size="small" checked={rowAll} indeterminate={!rowAll && rowSome} disabled={!keys.length} onChange={() => toggle(keys, !rowAll)} inputProps={{ 'aria-label': `Select ${t.truck || t.number}` }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 850, fontSize: 14 }} noWrap>{t.truck || '—'} <Typography component="span" variant="caption" color="text.secondary">· {t.shipmentNumber || t.number}</Typography></Typography>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">{[t.driver, t.route?.name].filter(Boolean).join(' · ')}</Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ flex: 1 }}>
                    {t.shown.map((c) => {
                      const k = keyOf(t.id, c.id);
                      const on = picked.has(k);
                      const rec = c.recorded;
                      const paid = rec?.status === 'PAID';
                      const blocked = !!rec || c.fixed === false;
                      const chip = (
                        <ButtonBase
                          key={c.id} disabled={blocked} onClick={() => toggle([k], !on)} aria-pressed={on}
                          aria-label={`${t.truck || t.number} ${c.label} ${c.currency} ${fmt(c.amount)}${rec ? (paid ? ' paid' : ' waiting') : ''}`}
                          sx={{
                            px: 1, py: 0.5, borderRadius: '9px', border: '1px solid', gap: 0.5, textAlign: 'left',
                            borderColor: (th) => (paid ? alpha(th.palette.success.main, 0.5) : rec ? alpha(th.palette.warning.main, 0.5) : on ? th.palette.primary.main : th.palette.divider),
                            bgcolor: (th) => (paid ? alpha(th.palette.success.main, 0.08) : rec ? alpha(th.palette.warning.main, 0.08) : on ? alpha(th.palette.primary.main, 0.1) : 'transparent'),
                            opacity: c.fixed === false && !rec ? 0.55 : 1,
                          }}
                        >
                          {paid ? <CheckIcon sx={{ fontSize: 15, color: 'success.main' }} /> : rec ? <PendingIcon sx={{ fontSize: 15, color: 'warning.main' }} /> : <Checkbox size="small" checked={on} tabIndex={-1} sx={{ p: 0, '& svg': { fontSize: 17 } }} />}
                          <Box>
                            <Typography sx={{ fontSize: 12.5, fontWeight: 800, lineHeight: 1.2 }}>{c.label}</Typography>
                            <Typography sx={{ fontSize: 11, color: paid ? 'success.main' : rec ? 'warning.main' : 'text.secondary', lineHeight: 1.2, fontWeight: rec ? 800 : 400 }}>
                              {c.currency} {fmt(rec ? rec.amount : c.amount)}{paid ? ` · paid ${fmtDay(rec.date)}` : rec ? ' · waiting approval' : ''}
                            </Typography>
                          </Box>
                        </ButtonBase>
                      );
                      return c.fixed === false && !rec
                        ? <Tooltip key={c.id} title="Priced per tonne, km or day: add it on the shipment with the amount paid"><span>{chip}</span></Tooltip>
                        : chip;
                    })}
                  </Stack>
                </Stack>
              );
            })}
        </Box>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          <TextField size="small" type="date" label="Date paid" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: today() }} sx={{ minWidth: 170 }} />
          <TextField select size="small" label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)} sx={{ minWidth: 170 }}>
            {METHODS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Paid to (optional)" value={payee} onChange={(e) => setPayee(e.target.value)} sx={{ flex: 1 }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1 }}>
        <Typography sx={{ flex: 1, fontWeight: 850 }}>
          {selection.length ? `${selection.length} charge${selection.length === 1 ? '' : 's'} on ${truckCount} truck${truckCount === 1 ? '' : 's'} · ${sumText(selection)}` : 'Nothing selected'}
        </Typography>
        <Button onClick={onClose} disabled={posting} sx={{ textTransform: 'none', fontWeight: 700 }}>Close</Button>
        <Button variant="contained" color="success" disableElevation disabled={!selection.length || posting} onClick={() => setConfirm(true)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
          Post {selection.length || ''} as paid
        </Button>
      </DialogActions>

      <Dialog open={confirm} onClose={() => !posting && setConfirm(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 850, pb: 0.5 }}>Post {selection.length} charge{selection.length === 1 ? '' : 's'} as paid?</DialogTitle>
        <DialogContent>
          <Box sx={{ p: 1.5, my: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.success.main, 0.07), border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3) }}>
            <Typography sx={{ fontWeight: 900, fontSize: 19 }}>{sumText(selection)}</Typography>
            <Typography variant="body2" color="text.secondary">{selection.length} planned charge{selection.length === 1 ? '' : 's'} on {truckCount} truck{truckCount === 1 ? '' : 's'}</Typography>
          </Box>
          <Typography variant="body2" color="text.secondary">
            Paid {date === today() ? 'today' : `on ${new Date(date).toLocaleDateString('en-GB')}`} by {METHODS.find(([v]) => v === method)?.[1].toLowerCase()}{payee ? ` to ${payee}` : ''}. Each posts to its shipment at the planned amount, with no approval needed.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button color="inherit" onClick={() => setConfirm(false)} disabled={posting}>Cancel</Button>
          <Button variant="contained" color="success" disableElevation onClick={post} disabled={posting} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
            {posting ? 'Posting…' : 'Yes, post them'}
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
