/*
 * Issue fuel: record the actual fill (litres, price, how it was paid, the
 * station and the receipt). This is what puts fuel on the truck's and the
 * trip's cost and on Finance → Fuel. Opened from an approved fuel request
 * (it then closes the request) or straight from a shipment.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import StationPicker, { PAID_BY_TERM, creditText, loadStationOptions, stationPrice } from './StationPicker.jsx';
import { MoneyField } from '../common/MoneyField.jsx';
import { priceBlocked, priceStatusText } from '../../pages/fuel/stationPricing.js';
import {
  convertMoney, fuelCurrencies, rateLine, roundMoney, useFuelRates,
} from './fuelFx.js';

export const FUEL_PAID_BY = [
  ['FUEL_CARD', 'Fuel card'], ['VOUCHER', 'Voucher'], ['CASH', 'Cash'], ['ACCOUNT', 'Supplier account'],
];
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Where a refuelling point fills: the station, or the place when no station is named. */
export const pointPlace = (p) => p?.stationName || p?.locationName || '';
const samePlace = (a, b) => Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * @param request      an approved fuel request (its trip, truck, driver and station come with it)
 * @param trip         or a trip/shipment to fill for: { id, vehicleId, driverId, number, vehicle, routeId }
 * @param routeId      the route whose refuelling points (station, price per litre) are offered
 * @param presetPoint  a refuelling point to start from
 */
export default function IssueFuelDialog({ open, request = null, trip = null, routeId = null, presetPoint = null, truckLabel = '', onClose, onSaved }) {
  const { toast } = useToast();
  const [f, setF] = useState({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [points, setPoints] = useState([]);
  const [pointId, setPointId] = useState(null);
  const [requestRoute, setRequestRoute] = useState(null);
  const [station, setStation] = useState(null); // the picked petrol station, with credit and prices
  const [stationList, setStationList] = useState([]);
  const rates = useFuelRates(open);
  const blockedIds = new Set(stationList.filter(priceBlocked).map((x) => x.id));
  const route = routeId || trip?.routeId || requestRoute || null;
  // A request only knows its trip: find the trip's route for its refuelling points.
  useEffect(() => {
    setRequestRoute(null);
    if (!open || routeId || trip?.routeId || !request?.tripId) return undefined;
    let live = true;
    api.get(`/fleet/trips/${request.tripId}/timeline`, { _silent: true })
      .then((r) => { if (live) setRequestRoute(r.data.data?.route?.id || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [open, routeId, trip?.routeId, request?.tripId]);

  // Fill the form from a refuelling point: its station, price and the litres planned there.
  const applyPoint = (p, base) => ({
    ...base,
    stationName: pointPlace(p) || base.stationName,
    stationId: p.stationId || null,
    pricePerLitre: p.pricePerLitre != null ? String(p.pricePerLitre) : base.pricePerLitre,
    currency: p.currency || base.currency,
    basePrice: p.pricePerLitre != null ? { amount: Number(p.pricePerLitre), currency: p.currency || base.currency || 'TZS', from: 'route' } : base.basePrice,
    litres: base.litres || (p.expectedLitres != null ? String(p.expectedLitres) : ''),
  });

  useEffect(() => {
    if (!open) return;
    const base = {
      litres: String(request?.approvedLitres ?? request?.requestedLitres ?? ''),
      pricePerLitre: '', currency: 'TZS', paymentMethod: request?.paymentMethod || 'FUEL_CARD',
      fuelCardNumber: '', voucherNumber: '', stationName: request?.stationName || '', stationId: request?.stationId || null, odometer: '', filledAt: nowLocal(), receiptKey: '', receiptName: '',
    };
    setF(presetPoint ? applyPoint(presetPoint, base) : base);
    setPointId(presetPoint?.id || null);
    setStation(null);
  }, [open, request, presetPoint]);

  // Keep the picked station in step with the form: by id, else by the typed / requested name.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    loadStationOptions().then((list) => {
      if (!live) return;
      setStationList(list);
      const name = String(f.stationName || '').trim().toLowerCase();
      const hit = list.find((s) => s.id === f.stationId) || (name ? list.find((s) => String(s.name || '').toLowerCase() === name) : null) || null;
      setStation(hit);
      if (hit && !f.stationId) setF((x) => ({ ...x, stationId: hit.id }));
    });
    return () => { live = false; };
  }, [open, f.stationId, f.stationName]);

  // Picking a station fills its price, currency and how it is usually paid.
  const pickStation = (s, typed) => {
    if (!s) { setStation(null); setF((x) => ({ ...x, stationId: null, stationName: typed })); return; }
    const price = stationPrice(s);
    setStation(s);
    setPointId((id) => (points.find((p) => p.id === id)?.stationId === s.id ? id : null));
    setF((x) => ({
      ...x, stationId: s.id, stationName: s.name,
      pricePerLitre: price ? String(price.pricePerLitre) : x.pricePerLitre,
      currency: price?.currency || s.currency || x.currency,
      basePrice: price ? { amount: Number(price.pricePerLitre), currency: price.currency || s.currency || 'TZS', from: price.agreed != null && price.agreed === price.pricePerLitre ? 'agreed' : 'station' } : x.basePrice,
      paymentMethod: PAID_BY_TERM[s.defaultPaymentTerm] || x.paymentMethod,
    }));
  };

  // The route's refuelling points, with their prices.
  useEffect(() => {
    if (!open || !route) { setPoints([]); return undefined; }
    let live = true;
    api.get(`/fleet/routes/${route}/refuel-points`, { _silent: true })
      .then((r) => {
        if (!live) return;
        const list = r.data.data || [];
        setPoints(list);
        // A request at a known station takes that station's price.
        if (!presetPoint && request?.stationName) {
          const match = list.find((p) => samePlace(pointPlace(p), request.stationName) || samePlace(p.locationName, request.stationName));
          if (match) { setPointId(match.id); setF((x) => applyPoint(match, x)); }
        }
      })
      .catch(() => { if (live) setPoints([]); });
    return () => { live = false; };
  }, [open, route]);
  const pick = (p) => {
    const before = points.find((x) => x.id === pointId);
    // Litres still at the last point's planned amount follow the new point; typed litres stay.
    const keep = before && before.expectedLitres != null && Number(f.litres) === Number(before.expectedLitres) ? '' : f.litres;
    setPointId(p.id);
    setF((x) => applyPoint(p, { ...x, litres: keep }));
  };

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  // Paying in another currency: the station or route price converts at Finance's rate.
  const changeCurrency = (e) => {
    const c = e.target.value;
    setF((x) => {
      const next = { ...x, currency: c };
      if (x.basePrice) {
        const v = convertMoney(x.basePrice.amount, x.basePrice.currency, c, rates);
        if (v != null) next.pricePerLitre = String(roundMoney(v));
      }
      return next;
    });
  };
  const total = Number(f.litres) * Number(f.pricePerLitre);
  const onCredit = f.paymentMethod === 'ACCOUNT' && station?.creditLimit != null;
  const creditCcy = station?.currency || 'TZS';
  const payCcy = f.currency || 'TZS';
  const crossCcy = onCredit && payCcy !== creditCcy;
  // The fill in the credit's currency (converted at Finance's rate when paid in another one).
  const charge = onCredit && total > 0 ? convertMoney(total, payCcy, creditCcy, rates) : null;
  const noRate = onCredit && total > 0 && charge == null;
  const short = onCredit && charge != null && charge > Number(station.creditAvailable) + 0.005;
  const base = f.basePrice;
  const baseIn = base && base.currency !== payCcy ? convertMoney(base.amount, base.currency, payCcy, rates) : null;
  const blocked = priceBlocked(station);
  const upload = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api.post('/fleet/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setF((x) => ({ ...x, receiptKey: r.data.data.key, receiptName: file.name }));
    } catch (e) { toast.error(e.response?.data?.message || 'Upload failed'); } finally { setUploading(false); }
  };

  const save = async () => {
    if (!(Number(f.litres) > 0)) return toast.error('Enter the litres filled');
    if (!(Number(f.pricePerLitre) > 0)) return toast.error('Enter the price per litre');
    if (f.paymentMethod === 'VOUCHER' && !f.voucherNumber.trim()) return toast.error('Enter the voucher number');
    if (short) return toast.error(`Not enough credit at ${station.name}`);
    if (noRate) return toast.error(`No exchange rate from ${payCcy} to ${creditCcy}`);
    if (blocked) return toast.error(`The fuel price at ${station.name} has not been updated`);
    setSaving(true);
    try {
      await api.post('/fleet/fuel/transactions', {
        ...(request ? { fuelRequestId: request.id } : { tripId: trip?.id, vehicleId: trip?.vehicleId, driverId: trip?.driverId }),
        litres: Number(f.litres), pricePerLitre: Number(f.pricePerLitre), currency: f.currency, paymentMethod: f.paymentMethod,
        fuelCardNumber: f.paymentMethod === 'FUEL_CARD' && f.fuelCardNumber ? f.fuelCardNumber : undefined,
        voucherNumber: f.paymentMethod === 'VOUCHER' ? f.voucherNumber.trim() : undefined,
        stationName: f.stationName || undefined, stationId: f.stationId || undefined, odometer: f.odometer ? Number(f.odometer) : undefined,
        filledAt: new Date(f.filledAt).toISOString(), receiptKey: f.receiptKey || undefined,
      }, { _silent: true });
      toast.success(`${fmt(f.litres)} L recorded on ${truckLabel || 'the truck'}${onCredit ? ` · ${creditCcy} ${fmt(charge)} taken off ${station.name} credit` : ''}`);
      if (onCredit) loadStationOptions({ fresh: true });
      onSaved?.();
      onClose?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the fuel'); } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose?.()} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#f59e0b', bgcolor: alpha('#f59e0b', 0.14) }}><GasIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 850, fontSize: 17 }}>Issue fuel</Typography>
          <Typography variant="caption" color="text.secondary">
            {[truckLabel, trip?.shipmentNumber || trip?.number, request ? `request for ${request.approvedLitres ?? request.requestedLitres ?? '—'} L` : null].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <IconButton onClick={onClose} disabled={saving} aria-label="Close"><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {points.length > 0 && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800} display="block" sx={{ mb: 0.75 }}>Refuelling points on this route · pick where the truck filled</Typography>
            <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
              {points.map((p) => {
                const on = pointId === p.id;
                const off = !!p.stationId && blockedIds.has(p.stationId);
                return (
                  <ButtonBase
                    key={p.id} onClick={() => pick(p)} aria-pressed={on} disabled={off} title={off ? 'Price not updated for this month: fuel cannot be issued here' : undefined}
                    sx={{
                      px: 1.1, py: 0.6, borderRadius: '10px', border: '1.5px solid', textAlign: 'left', gap: 0.75,
                      borderColor: on ? 'warning.main' : 'divider', bgcolor: (t) => (on ? alpha(t.palette.warning.main, 0.1) : t.palette.background.paper),
                      '&:hover': { borderColor: 'warning.main' }, '&.Mui-disabled': { opacity: 0.55 },
                    }}
                  >
                    <PlaceIcon sx={{ fontSize: 17, color: on ? 'warning.main' : 'text.secondary' }} />
                    <Box>
                      <Typography sx={{ fontSize: 13, fontWeight: 800, lineHeight: 1.25 }}>{pointPlace(p)}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.25 }}>
                        {[off ? 'price not updated' : null, p.stationName && p.locationName !== p.stationName ? p.locationName : null, p.pricePerLitre != null ? `${p.currency || 'TZS'} ${fmt(p.pricePerLitre)}/L` : 'no price set', p.expectedLitres != null ? `${fmt(p.expectedLitres)} L planned` : null].filter(Boolean).join(' · ')}
                      </Typography>
                    </Box>
                  </ButtonBase>
                );
              })}
            </Stack>
          </Box>
        )}
        <Grid container spacing={1.75}>
          <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Litres filled *" value={f.litres ?? ''} onChange={set('litres')} inputProps={{ min: 0, 'aria-label': 'Litres filled' }} /></Grid>
          <Grid item xs={6}><TextField fullWidth size="small" type="datetime-local" label="When" value={f.filledAt || ''} onChange={set('filledAt')} InputLabelProps={{ shrink: true }} inputProps={{ max: nowLocal() }} /></Grid>
          <Grid item xs={8}>
            <MoneyField
              fullWidth size="small" currency="" label="Price per litre *" value={f.pricePerLitre ?? ''} onChange={(v) => setF((x) => ({ ...x, pricePerLitre: v }))} inputProps={{ 'aria-label': 'Price per litre' }}
              helperText={(() => {
                // A price set in another currency: say what it was and the rate used.
                if (base && base.currency !== payCcy) {
                  const what = base.from === 'agreed' ? 'Agreed price' : base.from === 'route' ? 'Route price' : 'Station price';
                  const line = rateLine(base.currency, payCcy, rates);
                  if (baseIn == null) return `${what} is ${base.currency} ${fmt(base.amount)}/L. No exchange rate to ${payCcy}: enter the ${payCcy} price paid.`;
                  return Number(f.pricePerLitre) === roundMoney(baseIn)
                    ? `${what} ${base.currency} ${fmt(base.amount)}/L at ${line}`
                    : `${what} ${base.currency} ${fmt(base.amount)}/L ≈ ${payCcy} ${fmt(roundMoney(baseIn))} (${line}): enter what was actually paid`;
                }
                const sp = stationPrice(station);
                if (sp) {
                  const agreed = sp.agreed != null ? sp.agreed : null;
                  if (Number(f.pricePerLitre) === Number(sp.pricePerLitre)) return agreed != null && agreed === sp.pricePerLitre ? 'The price agreed with this station' : 'The current price at this station';
                  return `Station price ${fmt(sp.pricePerLitre)}: enter what was actually paid`;
                }
                const p = points.find((x) => x.id === pointId);
                if (!p || p.pricePerLitre == null) return undefined;
                return Number(f.pricePerLitre) === Number(p.pricePerLitre) ? 'The route price for this station' : `Route price ${fmt(p.pricePerLitre)}: enter what was actually paid`;
              })()}
            />
          </Grid>
          <Grid item xs={4}><TextField select fullWidth size="small" label="Currency" value={payCcy} onChange={changeCurrency} SelectProps={{ inputProps: { 'aria-label': 'Currency' } }}>{fuelCurrencies(rates).map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Paid by" value={f.paymentMethod || 'FUEL_CARD'} onChange={set('paymentMethod')}>
              {FUEL_PAID_BY.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            {f.paymentMethod === 'FUEL_CARD' && <TextField fullWidth size="small" label="Card (last 4 digits)" value={f.fuelCardNumber ?? ''} onChange={set('fuelCardNumber')} helperText="Checked against the company's fuel cards" />}
            {f.paymentMethod === 'VOUCHER' && <TextField fullWidth size="small" label="Voucher number *" value={f.voucherNumber ?? ''} onChange={set('voucherNumber')} helperText="The voucher is marked as used" />}
          </Grid>
          <Grid item xs={12} sm={7}><StationPicker value={f.stationName ?? ''} stationId={f.stationId} onChange={pickStation} helperText={station ? creditText(station) || undefined : undefined} /></Grid>
          <Grid item xs={12} sm={5}><TextField fullWidth size="small" type="number" label="Odometer (km)" value={f.odometer ?? ''} onChange={set('odometer')} /></Grid>
          <Grid item xs={12}>
            <Button component="label" fullWidth variant="outlined" color={f.receiptKey ? 'success' : 'primary'} disabled={uploading} startIcon={f.receiptKey ? <CheckIcon /> : <UploadIcon />} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, borderStyle: 'dashed', py: 1 }}>
              {uploading ? 'Uploading…' : f.receiptName || 'Attach the fuel receipt'}
              <input hidden type="file" accept="image/*,.pdf" onChange={(e) => upload(e.target.files?.[0])} />
            </Button>
          </Grid>
        </Grid>
        {blocked && (
          <Alert severity="error" sx={{ mt: 2, borderRadius: '10px', py: 0.25 }}>
            {priceStatusText(station.priceStatus).detail}
          </Alert>
        )}
        {short && (
          <Alert severity="error" sx={{ mt: 2, borderRadius: '10px', py: 0.25 }}>
            Not enough credit at {station.name}: {creditCcy} {fmt(Math.max(0, station.creditAvailable))} left, this fill is {creditCcy} {fmt(charge)}{crossCcy ? ` (${payCcy} ${fmt(total)})` : ''}. Pay the station or choose another way to pay.
          </Alert>
        )}
        {noRate && (
          <Alert severity="error" sx={{ mt: 2, borderRadius: '10px', py: 0.25 }}>
            {station.name} credit is kept in {creditCcy} and there is no exchange rate from {payCcy}. Pay in {creditCcy}, or ask Finance to set the {payCcy} rate.
          </Alert>
        )}
        {onCredit && !short && charge != null && (
          <Alert severity="success" icon={false} sx={{ mt: 2, borderRadius: '10px', py: 0.25 }}>
            {creditCcy} {fmt(charge)}{crossCcy ? ` (${payCcy} ${fmt(total)} at ${rateLine(payCcy, creditCcy, rates)})` : ''} will come off {station.name} credit, leaving {creditCcy} {fmt(Number(station.creditAvailable) - charge)}.
          </Alert>
        )}
        <Alert severity="info" icon={false} sx={{ mt: 2, borderRadius: '10px', py: 0.25 }}>
          Fuel counts on the truck and trip cost as soon as it is recorded. Filling from the company tank? Use <b>Finance → Fuel → Depots → Fill a truck</b> so the stock goes down too.
        </Alert>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Stack sx={{ flex: 1 }}>
          {total > 0 && <Typography sx={{ fontWeight: 850 }}>{f.currency} {fmt(total)}</Typography>}
        </Stack>
        <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button variant="contained" color="warning" disableElevation onClick={save} disabled={saving || short || blocked || noRate} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
          {saving ? 'Saving…' : 'Record fuel'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
