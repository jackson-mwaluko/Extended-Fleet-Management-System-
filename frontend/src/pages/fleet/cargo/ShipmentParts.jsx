/*
 * Pieces of the shipment window (CargoShipmentDetail):
 *   ShipmentHero      the gradient header: number (copy), status, truck · client · driver, order no.
 *   RouteCard         loading point → destination, with their dates
 *   StatCard          one figure (loaded, delivered, revenue)
 *   InfoCard / Row    "Truck & Driver", "Cargo & Billing"
 *   ShipmentActivity  fines, expenses and fuel during the shipment, and its status changes
 */
import { useEffect, useMemo, useState } from 'react';
import { Box, Button, ButtonBase, Chip, IconButton, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ContentCopyIcon from '@mui/icons-material/ContentCopyRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import PlaceIcon from '@mui/icons-material/PlaceRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import TagIcon from '@mui/icons-material/TagRounded';
import { api } from '../../../api/client.js';
import { TRACTOR_PICTURE } from '../../../components/dashboard/TruckPicture.jsx';

const when = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
const moneyOf = (n, cur) => `${cur || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export const panel = { p: 2, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', boxShadow: '0 14px 30px -28px rgba(15,23,42,.55)' };

export function Tile({ icon: Icon, tone }) {
  return <Box sx={{ width: 46, height: 46, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.12) }}><Icon /></Box>;
}

/** A number the system made up (SHP-YYYYMM-0001): temporary until the TC types the real one. */
export const isAutoShipmentNumber = (n) => /^SHP-\d{6}-\d{4}$/.test(String(n || ''));

/** The shipment number, typed to match the company's other system. */
function ShipmentNumber({ value, canEdit, onSave, onCopy }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const auto = isAutoShipmentNumber(value);
  const start = () => { setText(auto ? '' : value || ''); setEditing(true); };
  const save = async () => {
    const v = text.trim().toUpperCase();
    if (!v || v === value) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(v); setEditing(false); } catch { /* toast shown */ } finally { setSaving(false); }
  };
  if (editing) {
    return (
      <Stack direction="row" spacing={0.5} alignItems="center">
        <TextField size="small" autoFocus placeholder="Shipment No. from your other system" value={text} onChange={(e) => setText(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
          inputProps={{ 'aria-label': 'Shipment number', maxLength: 40 }} sx={{ width: 280, '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper', fontSize: 20, fontWeight: 900 } }} />
        <IconButton aria-label="Save shipment number" disabled={saving} onClick={save} sx={{ color: 'success.main' }}><CheckIcon /></IconButton>
        <IconButton aria-label="Cancel" onClick={() => setEditing(false)}><CloseIcon /></IconButton>
      </Stack>
    );
  }
  return (
    <>
      <Typography sx={{ fontSize: { xs: 20, sm: 24 }, fontWeight: 950, letterSpacing: '-0.01em', lineHeight: 1.15, color: auto ? 'text.secondary' : 'text.primary' }}>{value}</Typography>
      <Tooltip title="Copy"><IconButton size="small" aria-label="Copy shipment number" onClick={onCopy} sx={{ color: 'primary.main' }}><ContentCopyIcon fontSize="small" /></IconButton></Tooltip>
      {canEdit && (auto
        ? <Button size="small" variant="contained" color="warning" disableElevation startIcon={<EditIcon sx={{ fontSize: 16 }} />} onClick={start} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Enter shipment No.</Button>
        : <Tooltip title="Change the shipment number"><IconButton size="small" aria-label="Change shipment number" onClick={start} sx={{ color: 'primary.main' }}><EditIcon fontSize="small" /></IconButton></Tooltip>)}
    </>
  );
}

/** The client's shipment / order number, typed by the TC — and searchable on the Trips page. */
export function OrderNumber({ value, canEdit, onSave }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(value || ''), [value]);
  const save = async () => {
    setSaving(true);
    try { await onSave(text.trim() || null); setEditing(false); } finally { setSaving(false); }
  };
  if (editing) {
    return (
      <Stack direction="row" spacing={0.5} alignItems="center">
        <TextField size="small" autoFocus placeholder="e.g. PO-2026-1044" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
          inputProps={{ 'aria-label': 'Shipment order number', maxLength: 80 }} sx={{ width: 200, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper', height: 34 } }} />
        <IconButton size="small" aria-label="Save order number" disabled={saving} onClick={save} sx={{ color: 'success.main' }}><CheckIcon fontSize="small" /></IconButton>
        <IconButton size="small" aria-label="Cancel" onClick={() => { setText(value || ''); setEditing(false); }}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
    );
  }
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1, py: 0.1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.background.paper, 0.75), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.18) }}>
      <TagIcon sx={{ fontSize: 16, color: 'primary.main' }} />
      <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }}>Order No.</Typography>
      <Typography sx={{ fontSize: 13.5, fontWeight: 900, color: value ? 'text.primary' : 'text.disabled' }}>{value || 'not added'}</Typography>
      {canEdit && (
        <Tooltip title={value ? 'Change the order number' : 'Add the client\'s shipment order number — it can be searched to find this shipment'}>
          <IconButton size="small" aria-label={value ? 'Change order number' : 'Add order number'} onClick={() => setEditing(true)} sx={{ ml: 0.25 }}><EditIcon sx={{ fontSize: 16 }} /></IconButton>
        </Tooltip>
      )}
    </Stack>
  );
}

export function ShipmentHero({ trip, statusChip, onClose, closeDisabled, canEditOrder, onSaveOrder, onSaveNumber, onCopied }) {
  const number = trip?.shipmentNumber || trip?.number || 'Shipment';
  const copy = async () => { try { await navigator.clipboard.writeText(number); onCopied?.(); } catch { /* clipboard blocked */ } };
  // One compact band: number, status and actions on top; truck line and order number under it.
  return (
    <Box sx={{ position: 'relative', overflow: 'hidden', flexShrink: 0, px: { xs: 2, sm: 2.5 }, py: 1.5, background: (t) => `linear-gradient(115deg, ${alpha(t.palette.primary.main, 0.07)} 0%, ${alpha(t.palette.primary.main, 0.14)} 55%, ${alpha(t.palette.primary.main, 0.3)} 100%)` }}>
      <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', right: 72, bottom: -6, height: 92, display: { xs: 'none', md: 'block' }, pointerEvents: 'none', filter: 'drop-shadow(0 10px 12px rgba(15,23,42,.22))' }} />
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ position: 'relative' }}>
        <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0, alignSelf: 'flex-start', mt: 0.25, background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`, boxShadow: (t) => `0 10px 18px -12px ${t.palette.primary.main}` }}><Inventory2Icon fontSize="small" /></Box>
        <Box sx={{ flex: 1, minWidth: 0, pr: { md: 26 } }}>
          {!trip ? <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Shipment Details</Typography> : (
            <>
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '.08em', color: 'primary.main' }}>SHIPMENT NO.</Typography>
                {isAutoShipmentNumber(number) && <Box component="span" sx={{ px: 0.9, py: 0.15, borderRadius: 99, fontSize: 11, fontWeight: 800, color: '#b45309', bgcolor: 'rgba(245,158,11,.16)' }}>Temporary — enter the number from your other system</Box>}
              </Stack>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <ShipmentNumber value={number} canEdit={canEditOrder && Boolean(onSaveNumber)} onSave={onSaveNumber} onCopy={copy} />
                {statusChip}
              </Stack>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0, color: 'primary.main' }}>
                  <LocalShippingIcon sx={{ fontSize: 17 }} />
                  <Typography sx={{ fontSize: 13, fontWeight: 750, color: 'text.secondary' }} noWrap>
                    {[trip.vehicle?.registrationNumber, [trip.client?.name, trip.driver?.displayName].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')}
                  </Typography>
                </Stack>
                <OrderNumber value={trip.referenceNumber} canEdit={canEditOrder} onSave={onSaveOrder} />
              </Stack>
            </>
          )}
        </Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={closeDisabled} sx={{ zIndex: 2, alignSelf: 'flex-start', bgcolor: 'background.paper', boxShadow: '0 6px 16px -10px rgba(15,23,42,.6)', '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
      </Stack>
    </Box>
  );
}

export function RouteCard({ trip, loadedAt, arrivedAt, needsRoute }) {
  const end = (title, sub, at, tone) => (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
      <PlaceIcon sx={{ fontSize: 34, color: tone, flexShrink: 0 }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 17, fontWeight: 900, lineHeight: 1.2 }} noWrap>{title || '—'}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{at || (sub === 'Loading Point' ? 'Not loaded yet' : 'Not delivered yet')}</Typography>
      </Box>
    </Stack>
  );
  return (
    <Box sx={{ ...panel, py: 1.75, display: 'grid', alignItems: 'center', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1fr) minmax(80px,1.2fr) minmax(0,1fr)' } }}>
      {end(needsRoute ? 'Route to be added' : trip.loadingPoint, 'Loading Point', when(loadedAt), '#4f46e5')}
      <Box sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 1 }}>
        <Box sx={{ flex: 1, borderTop: '2px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.35) }} />
        <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><LocalShippingIcon /></Box>
        <Box sx={{ flex: 1, borderTop: '2px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.35) }} />
      </Box>
      {end(needsRoute ? 'by the TC' : trip.offloadingPoint, 'Destination', when(arrivedAt), '#7c3aed')}
    </Box>
  );
}

export function StatCard({ icon, tone, label, value }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ ...panel, py: 1.5, background: `linear-gradient(135deg, ${alpha(tone, 0.06)}, transparent 70%)` }}>
      <Tile icon={icon} tone={tone} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 650 }}>{label}</Typography>
        <Typography sx={{ fontSize: 20, fontWeight: 900, lineHeight: 1.2 }} noWrap>{value ?? '—'}</Typography>
      </Box>
    </Stack>
  );
}

export function InfoCard({ icon: Icon, title, action, picture, children }) {
  return (
    <Box sx={{ ...panel, height: '100%' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <Icon sx={{ color: 'primary.main', fontSize: 26 }} />
        <Typography sx={{ fontSize: 17, fontWeight: 900, flex: 1 }}>{title}</Typography>
        {action}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
        {picture}
        <Stack spacing={0.9} sx={{ flex: 1, minWidth: 0 }}>{children}</Stack>
      </Stack>
    </Box>
  );
}

export function Row({ icon: Icon, label, value, children }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 18, color: 'primary.main', flexShrink: 0 }} />
      <Typography sx={{ fontSize: 13, color: 'text.secondary', width: 112, flexShrink: 0 }}>{label}</Typography>
      {children || <Typography sx={{ fontSize: 13.5, fontWeight: 850, minWidth: 0 }} noWrap>{value || '—'}</Typography>}
    </Stack>
  );
}

const KIND = {
  FINE: { label: 'Fines', icon: GavelIcon, tone: '#dc2626' },
  EXPENSE: { label: 'Expenses', icon: PaymentsIcon, tone: '#d97706' },
  FUEL: { label: 'Fuel', icon: LocalGasStationIcon, tone: '#0891b2' },
  STATUS: { label: 'Status', icon: TimelineIcon, tone: '#4f46e5' },
};

/** Fines, expenses and fuel during the shipment, and its status changes. Exported for the tests. */
export function ShipmentActivity({ tripId, version, action = null }) {
  const [data, setData] = useState(null);
  const [kind, setKind] = useState('ALL');
  useEffect(() => {
    if (!tripId) return undefined;
    let live = true;
    setData(null);
    Promise.resolve(api.get(`/fleet/cargo/shipments/${tripId}/activity`, { _silent: true }))
      .then((r) => { if (live) setData(r?.data?.data || { items: [], totals: [], counts: {} }); })
      .catch(() => { if (live) setData({ items: [], totals: [], counts: {} }); });
    return () => { live = false; };
  }, [tripId, version]);
  const items = useMemo(() => (data?.items || []).filter((i) => kind === 'ALL' || i.kind === kind), [data, kind]);
  const total = (k) => (data?.totals || []).filter((t) => t.kind === k).map((t) => moneyOf(t.amount, t.currency)).join(' + ');
  return (
    <Box sx={panel}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 1 }}>
          <ReceiptLongIcon sx={{ color: 'primary.main', fontSize: 26 }} />
          <Box>
            <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Activity</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Fines, expenses and fuel on this truck during the shipment</Typography>
          </Box>
        </Stack>
        {action}
        <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto' }}>
          {['ALL', 'FINE', 'EXPENSE', 'FUEL', 'STATUS'].map((k) => {
            const on = kind === k;
            const n = k === 'ALL' ? (data?.items || []).length : (data?.items || []).filter((i) => i.kind === k).length;
            return (
              <ButtonBase key={k} onClick={() => setKind(k)} aria-pressed={on}
                sx={{ px: 1.1, py: 0.5, borderRadius: '9px', fontSize: 12.5, fontWeight: 800, flexShrink: 0, border: '1px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? '#fff' : 'text.primary', bgcolor: on ? 'primary.main' : 'background.paper' }}>
                {k === 'ALL' ? 'All' : KIND[k].label} · {n}
              </ButtonBase>
            );
          })}
        </Stack>
      </Stack>
      {data && (data.totals || []).length > 0 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          {['FINE', 'EXPENSE', 'FUEL'].filter((k) => total(k)).map((k) => (
            <Chip key={k} size="small" label={`${KIND[k].label}: ${total(k)}${k === 'FUEL' && data.litres ? ` · ${data.litres.toLocaleString('en-US')} L` : ''}`} sx={{ fontWeight: 800, color: KIND[k].tone, bgcolor: alpha(KIND[k].tone, 0.1) }} />
          ))}
        </Stack>
      )}
      {!data ? <Skeleton variant="rounded" height={90} /> : !items.length ? (
        <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 1 }}>{kind === 'ALL' ? 'Nothing recorded on this shipment yet.' : `No ${KIND[kind].label.toLowerCase()} on this shipment.`}</Typography>
      ) : (
        <Stack spacing={0.75} sx={{ maxHeight: 320, overflowY: 'auto' }}>
          {items.map((i) => {
            const k = KIND[i.kind] || KIND.STATUS;
            const Icon = k.icon;
            return (
              <Stack key={i.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: k.tone, bgcolor: alpha(k.tone, 0.1) }}><Icon sx={{ fontSize: 19 }} /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850, textTransform: 'capitalize' }} noWrap>{i.title}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[when(i.at), i.detail, i.status && String(i.status).replace(/_/g, ' ').toLowerCase()].filter(Boolean).join(' · ')}</Typography>
                </Box>
                {i.amount != null && <Typography sx={{ fontSize: 13.5, fontWeight: 900, color: k.tone, whiteSpace: 'nowrap' }}>{moneyOf(i.amount, i.currency)}</Typography>}
              </Stack>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

export const ViewLink = ({ onClick, children = 'View Details' }) => (
  <Button size="small" endIcon={<ArrowForwardIcon />} onClick={onClick} sx={{ textTransform: 'none', fontWeight: 800 }}>{children}</Button>
);
