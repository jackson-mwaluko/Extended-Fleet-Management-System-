/*
 * Petrol stations the company works with: credit or cash, credit limit and
 * use, contract, contacts, routes served and current price.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer, FormControlLabel, Grid,
  IconButton, LinearProgress, MenuItem, Rating, Stack, Switch, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS } from '../finance/_ui.jsx';
import { CountPills, ModernTable, ProgressCell, cardSx } from '../finance/modernUi.jsx';
import {
  ExportButton, Fact, TERM_LABEL, TERM_TONE, Tag, btnSx, cap, errorText, fmt, fmtDate, litres, money,
} from './_fuelUi.jsx';

const TERMS = ['CREDIT', 'CASH', 'CARD', 'VOUCHER'];
const KINDS = ['DIESEL', 'PETROL', 'GAS'];
const empty = { name: '', brand: '', country: 'Tanzania', region: '', town: '', address: '', gpsLat: '', gpsLng: '', paymentTerms: ['CASH'], defaultPaymentTerm: 'CASH', creditLimit: '', creditDays: '', accountNumber: '', currency: 'TZS', contractRef: '', contractStart: '', contractEnd: '', fuelTypes: ['DIESEL'], contacts: [], paymentDetails: '', rating: null, notes: '', isActive: true };
const day = (d) => (d ? String(d).slice(0, 10) : '');

function StationDialog({ open, initial, onClose, onSaved }) {
  const { toast } = useToast();
  const [v, setV] = useState(empty);
  const [lastOpen, setLastOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setV(initial ? { ...empty, ...initial, contractStart: day(initial.contractStart), contractEnd: day(initial.contractEnd), creditLimit: initial.creditLimit ?? '', creditDays: initial.creditDays ?? '', gpsLat: initial.gpsLat ?? '', gpsLng: initial.gpsLng ?? '', contacts: initial.contacts || [] } : empty);
  }
  const set = (k, x) => setV((s) => ({ ...s, [k]: x }));
  const toggle = (k, x) => setV((s) => {
    const list = s[k].includes(x) ? s[k].filter((y) => y !== x) : [...s[k], x];
    const next = { ...s, [k]: list };
    if (k === 'paymentTerms' && !list.includes(s.defaultPaymentTerm)) next.defaultPaymentTerm = list[0] || 'CASH';
    return next;
  });
  const credit = v.paymentTerms.includes('CREDIT');
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...v, creditLimit: v.creditLimit === '' ? null : Number(v.creditLimit), creditDays: v.creditDays === '' ? null : Number(v.creditDays), gpsLat: v.gpsLat === '' ? null : Number(v.gpsLat), gpsLng: v.gpsLng === '' ? null : Number(v.gpsLng), contractStart: v.contractStart || null, contractEnd: v.contractEnd || null };
      for (const k of ['id', 'companyId', 'createdAt', 'updatedAt', 'createdById', 'updatedById', 'creditUsed', 'creditAvailable', 'creditUsedPct', 'creditAlert', 'unreconciledFills', 'contractExpired', 'currentPrice', 'routes', 'prices', 'fills']) delete body[k];
      if (initial?.id) await api.patch(`/fleet/fuel-module/stations/${initial.id}`, body, { _silent: true });
      else await api.post('/fleet/fuel-module/stations', body, { _silent: true });
      toast.success('Station saved');
      onSaved();
      onClose();
    } catch (e) { toast.error(errorText(e, 'Could not save the station')); } finally { setSaving(false); }
  };
  const f = (k, label, xs = 6, extra = {}) => <Grid item xs={12} sm={xs}><TextField fullWidth size="small" label={label} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)} {...extra} /></Grid>;
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 850 }}>{initial?.id ? `Edit ${initial.name}` : 'New petrol station'}</DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={1.5}>
          {f('name', 'Station name *', 6)}
          {f('brand', 'Brand (Puma, TotalEnergies, Oryx…)', 6)}
          {f('country', 'Country', 4)}
          {f('region', 'Region', 4)}
          {f('town', 'Town', 4)}
          {f('address', 'Address / landmark', 6)}
          {f('gpsLat', 'Latitude', 3, { type: 'number' })}
          {f('gpsLng', 'Longitude', 3, { type: 'number' })}
          <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" fontWeight={800}>PAYMENT</Typography></Divider></Grid>
          <Grid item xs={12} sm={7}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Accepts</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {TERMS.map((t) => <FormControlLabel key={t} control={<Checkbox size="small" checked={v.paymentTerms.includes(t)} onChange={() => toggle('paymentTerms', t)} />} label={TERM_LABEL[t]} />)}
            </Stack>
          </Grid>
          <Grid item xs={12} sm={5}>
            <TextField select fullWidth size="small" label="Usually paid by" value={v.defaultPaymentTerm} onChange={(e) => set('defaultPaymentTerm', e.target.value)}>
              {v.paymentTerms.map((t) => <MenuItem key={t} value={t}>{TERM_LABEL[t]}</MenuItem>)}
            </TextField>
          </Grid>
          {credit && f('creditLimit', 'Credit limit *', 4, { type: 'number' })}
          {credit && f('creditDays', 'Credit days', 4, { type: 'number' })}
          {credit && f('accountNumber', 'Our account no. at the station', 4)}
          <Grid item xs={12} sm={4}>
            <TextField select fullWidth size="small" label="Currency" value={v.currency} onChange={(e) => set('currency', e.target.value)}>
              {CURRENCY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
            </TextField>
          </Grid>
          {f('paymentDetails', 'Bank / mobile money for cash payments', 8)}
          <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" fontWeight={800}>CONTRACT AND FUEL</Typography></Divider></Grid>
          {f('contractRef', 'Contract reference', 4)}
          {f('contractStart', 'Contract start', 4, { type: 'date', InputLabelProps: { shrink: true } })}
          {f('contractEnd', 'Contract end', 4, { type: 'date', InputLabelProps: { shrink: true } })}
          <Grid item xs={12} sm={8}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Fuel sold</Typography>
            <Stack direction="row" spacing={1}>{KINDS.map((k) => <FormControlLabel key={k} control={<Checkbox size="small" checked={v.fuelTypes.includes(k)} onChange={() => toggle('fuelTypes', k)} />} label={cap(k)} />)}</Stack>
          </Grid>
          <Grid item xs={12} sm={4}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Rating</Typography>
            <Box><Rating value={v.rating || 0} onChange={(_, x) => set('rating', x || null)} /></Box>
          </Grid>
          <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" fontWeight={800}>CONTACTS</Typography></Divider></Grid>
          {v.contacts.map((c, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <Grid item xs={12} key={i}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                {['name', 'phone', 'role', 'email'].map((k) => <TextField key={k} size="small" label={cap(k)} value={c[k] || ''} onChange={(e) => set('contacts', v.contacts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} sx={{ flex: 1 }} />)}
                <IconButton onClick={() => set('contacts', v.contacts.filter((_, j) => j !== i))}><DeleteIcon /></IconButton>
              </Stack>
            </Grid>
          ))}
          <Grid item xs={12}><Button size="small" startIcon={<AddIcon />} onClick={() => set('contacts', [...v.contacts, { name: '', phone: '', role: '', email: '' }])} sx={btnSx}>Add contact</Button></Grid>
          {f('notes', 'Notes', 12, { multiline: true, minRows: 2 })}
          {initial?.id && <Grid item xs={12}><FormControlLabel control={<Switch checked={v.isActive !== false} onChange={(e) => set('isActive', e.target.checked)} />} label="Active (we still buy here)" /></Grid>}
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !v.name.trim() || !v.paymentTerms.length || (credit && v.creditLimit === '')}>{saving ? 'Saving…' : 'Save station'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function StationDrawer({ id, onClose, onEdit, canEdit }) {
  const { data: s, loading } = useApiData(`/fleet/fuel-module/stations/${id || 'none'}`, { enabled: !!id });
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 520 } } }}>
      <Stack direction="row" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography fontWeight={850} sx={{ flex: 1 }}>{s?.name || 'Station'}</Typography>
        {canEdit && s && <Button size="small" onClick={() => onEdit(s)} sx={btnSx}>Edit</Button>}
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {loading && <LinearProgress />}
      {s && (
        <Box sx={{ p: 2, overflowY: 'auto' }}>
          <Grid container spacing={2}>
            <Grid item xs={6}><Fact label="Brand">{s.brand}</Fact></Grid>
            <Grid item xs={6}><Fact label="Where">{[s.town, s.region, s.country].filter(Boolean).join(', ')}</Fact></Grid>
            <Grid item xs={6}><Fact label="Accepts">{(s.paymentTerms || []).map((t) => TERM_LABEL[t]).join(', ')}</Fact></Grid>
            <Grid item xs={6}><Fact label="Usually">{TERM_LABEL[s.defaultPaymentTerm]}</Fact></Grid>
            {s.creditLimit != null && <Grid item xs={12}><Fact label="Credit">{money(s.creditUsed, s.currency)} used of {money(s.creditLimit, s.currency)} · {money(s.creditAvailable, s.currency)} left · {s.creditDays ?? '—'} days</Fact></Grid>}
            <Grid item xs={6}><Fact label="Account no.">{s.accountNumber}</Fact></Grid>
            <Grid item xs={6}><Fact label="Contract">{s.contractRef || '—'}{s.contractEnd ? ` · ends ${fmtDate(s.contractEnd)}` : ''}</Fact></Grid>
            <Grid item xs={12}><Fact label="Cash payments">{s.paymentDetails}</Fact></Grid>
            <Grid item xs={12}><Fact label="Contacts">{(s.contacts || []).length ? s.contacts.map((c) => [c.name, c.role, c.phone, c.email].filter(Boolean).join(' · ')).join('\n') : null}</Fact></Grid>
            {s.notes && <Grid item xs={12}><Fact label="Notes">{s.notes}</Fact></Grid>}
          </Grid>
          <Typography fontWeight={850} sx={{ mt: 3, mb: 1 }}>Price history</Typography>
          {(s.prices || []).length === 0 && <Typography variant="body2" color="text.secondary">No prices entered.</Typography>}
          {(s.prices || []).slice(0, 12).map((p) => <Stack key={p.id} direction="row" justifyContent="space-between"><Typography variant="body2">{fmtDate(p.effectiveFrom)} · {cap(p.fuelType)}</Typography><Typography variant="body2" fontWeight={700}>{fmt(p.pricePerLitre)} {p.currency}/L</Typography></Stack>)}
          <Typography fontWeight={850} sx={{ mt: 3, mb: 1 }}>Recent fills</Typography>
          {(s.fills || []).length === 0 && <Typography variant="body2" color="text.secondary">No fills linked to this station yet.</Typography>}
          {(s.fills || []).slice(0, 20).map((x) => <Stack key={x.id} direction="row" justifyContent="space-between"><Typography variant="body2">{fmtDate(x.filledAt)} · {cap(x.paymentMethod) || '—'}{x.reconciled ? '' : ' · not reconciled'}</Typography><Typography variant="body2">{litres(x.litres)} · {money(x.totalAmount, x.currency)}</Typography></Stack>)}
        </Box>
      )}
    </Drawer>
  );
}

export default function StationsTab({ access }) {
  const { toast } = useToast();
  const [showInactive, setShowInactive] = useState(false);
  const list = useApiData('/fleet/fuel-module/stations', { params: showInactive ? { active: 'false' } : null });
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const canEdit = access.has('fleet.fuel.station.manage');
  const rows = list.data || [];
  const shown = useMemo(() => rows.filter((s) => filter === 'all' || (filter === 'alert' ? !!s.creditAlert : s.paymentTerms?.includes(filter))), [rows, filter]);
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <CountPills value={filter} onChange={setFilter} items={[['all', 'All', 'primary', rows.length], ['CREDIT', 'Credit', 'secondary', rows.filter((s) => s.paymentTerms?.includes('CREDIT')).length], ['CASH', 'Cash', 'success', rows.filter((s) => s.paymentTerms?.includes('CASH')).length], ['alert', 'Credit alert', 'error', rows.filter((s) => s.creditAlert).length]]} />
        <FormControlLabel control={<Switch size="small" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />} label="Show closed" sx={{ flex: 1 }} />
        <ExportButton kind="stations" toast={toast} />
        {canEdit && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({})} sx={btnSx}>New station</Button>}
      </Stack>
      {list.error && <Alert severity="error">{list.error}</Alert>}
      {list.loading && <LinearProgress sx={{ borderRadius: 1 }} />}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
        <ModernTable
          rows={shown}
          noun="stations"
          onRowClick={(s) => setViewing(s.id)}
          empty={canEdit ? 'No stations yet. Add the stations you buy fuel from.' : 'No stations yet.'}
          columns={[
            { key: 'name', label: 'Station', render: (s) => <Stack><Typography fontWeight={800} fontSize="inherit">{s.name}{!s.isActive && <Chip size="small" label="closed" sx={{ ml: 1 }} />}</Typography><Typography variant="caption" color="text.secondary">{[s.brand, s.town || s.region, s.country].filter(Boolean).join(' · ')}</Typography></Stack> },
            { key: 'terms', label: 'Payment', render: (s) => <Stack direction="row" spacing={0.5}>{(s.paymentTerms || []).map((t) => <Tag key={t} tone={TERM_TONE[t]}>{TERM_LABEL[t]}</Tag>)}</Stack> },
            { key: 'credit', label: 'Credit used', render: (s) => (s.creditLimit == null ? '—' : <ProgressCell pct={Math.min(100, s.creditUsedPct || 0)} color={s.creditAlert === 'OVER' ? 'error' : s.creditAlert === 'NEAR' ? 'warning' : 'success'} caption={`${money(s.creditUsed)} of ${money(s.creditLimit, s.currency)}`} />) },
            { key: 'creditDays', label: 'Days', align: 'right', render: (s) => s.creditDays ?? '—' },
            { key: 'price', label: 'Price now', align: 'right', render: (s) => (s.currentPrice ? <Stack><span>{fmt(s.currentPrice.pricePerLitre)} {s.currentPrice.currency}/L</span>{s.currentPrice.changePct != null && <Typography variant="caption" color={s.currentPrice.changePct > 0 ? 'error.main' : 'success.main'}>{s.currentPrice.changePct > 0 ? '+' : ''}{s.currentPrice.changePct}%</Typography>}</Stack> : '—') },
            { key: 'routes', label: 'Routes', render: (s) => (s.routes?.length ? `${s.routes.length} route${s.routes.length > 1 ? 's' : ''}` : '—') },
            { key: 'contact', label: 'Contact', render: (s) => (s.contacts?.[0] ? `${s.contacts[0].name || ''} ${s.contacts[0].phone || ''}`.trim() : '—') },
            { key: 'contract', label: 'Contract', render: (s) => (s.contractEnd ? <Tag tone={s.contractExpired ? 'error' : 'success'}>{s.contractExpired ? 'ended' : 'until'} {fmtDate(s.contractEnd)}</Tag> : '—') },
          ]}
        />
      </Card>
      <StationDialog open={!!editing} initial={editing?.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => list.refresh()} />
      <StationDrawer id={viewing} onClose={() => setViewing(null)} canEdit={canEdit} onEdit={(s) => { setViewing(null); setEditing(s); }} />
    </Stack>
  );
}
