/*
 * Petrol stations the company works with: credit or cash, credit limit and
 * use, contract, contacts, routes served and current price.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import StationWizard from './StationWizard.jsx';
import {
  Alert, Box, Button, Card, Chip, Drawer, FormControlLabel, Grid, IconButton, Stack, Switch, Typography,
} from '@mui/material';
import { priceStatusText } from './stationPricing.js';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import FileIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CountPills, ModernTable, ProgressCell, cardSx } from '../finance/modernUi.jsx';
import {
  ExportButton, Fact, TERM_LABEL, TERM_TONE, Tag, btnSx, cap, errorText, fmt, fmtDate, litres, money,
} from './_fuelUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';


/** Open the signed contract (a private file) in a new tab. */
export async function openContract(stationId, toast) {
  try {
    const r = await api.get(`/fleet/fuel-module/stations/${stationId}/contract`, { responseType: 'blob', _silent: true });
    const url = URL.createObjectURL(r.data);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast?.error(errorText(e, 'Could not open the contract')); }
}

function StationDrawer({ id, onClose, onEdit, canEdit }) {
  const { toast } = useToast();
  const { data: s, loading } = useApiData(`/fleet/fuel-module/stations/${id || 'none'}`, { enabled: !!id });
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 520 } } }}>
      <Stack direction="row" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Typography fontWeight={850} sx={{ flex: 1 }}>{s?.name || 'Station'}</Typography>
        {canEdit && s && <Button size="small" onClick={() => onEdit(s)} sx={btnSx}>Edit</Button>}
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {loading && !s && <DetailShimmer />}
      {s && (
        <Box sx={{ p: 2, overflowY: 'auto' }}>
          {s.priceStatus && s.priceStatus.state !== 'OK' && (
            <Alert severity={s.priceStatus.state === 'BLOCKED' ? 'error' : 'warning'} sx={{ mb: 2, borderRadius: '10px' }} action={canEdit ? <Button color="inherit" size="small" onClick={() => onEdit(s)} sx={btnSx}>Enter price</Button> : null}>
              {priceStatusText(s.priceStatus).detail}
            </Alert>
          )}
          <Grid container spacing={2}>
            <Grid item xs={6}><Fact label="Brand">{s.brand}</Fact></Grid>
            <Grid item xs={6}><Fact label="Where">{[s.town, s.region, s.country].filter(Boolean).join(', ')}</Fact></Grid>
            <Grid item xs={6}><Fact label="Accepts">{(s.paymentTerms || []).map((t) => TERM_LABEL[t]).join(', ')}</Fact></Grid>
            <Grid item xs={6}><Fact label="Usually">{TERM_LABEL[s.defaultPaymentTerm]}</Fact></Grid>
            {s.creditLimit != null && <Grid item xs={12}><Fact label="Credit">{money(s.creditUsed, s.currency)} used of {money(s.creditLimit, s.currency)} · {money(s.creditAvailable, s.currency)} left · {s.creditDays ?? '—'} days</Fact></Grid>}
            <Grid item xs={6}><Fact label="Account no.">{s.accountNumber}</Fact></Grid>
            <Grid item xs={6}><Fact label="Contract">{s.contractRef || '—'}{s.contractStart ? ` · from ${fmtDate(s.contractStart)}` : ''}{s.contractEnd ? ` · ends ${fmtDate(s.contractEnd)}` : ''}</Fact></Grid>
            <Grid item xs={12}><Fact label="Fuel price">{s.priceMode === 'MONTHLY' ? `Changes every month${priceStatusText(s.priceStatus) ? ` · ${priceStatusText(s.priceStatus).detail}` : ''}` : 'Fixed'}</Fact></Grid>
            {Object.keys(s.agreedPrices || {}).length > 0 && <Grid item xs={12}><Fact label="Agreed price">{Object.entries(s.agreedPrices).map(([k, p]) => `${cap(k)} ${fmt(p.pricePerLitre)} ${p.currency}/L`).join(' · ')}</Fact></Grid>}
            {s.contractFile && (
              <Grid item xs={12}>
                <Button variant="outlined" size="small" startIcon={<FileIcon />} onClick={() => openContract(s.id, toast)} sx={btnSx}>Signed contract: {s.contractFile.fileName}</Button>
              </Grid>
            )}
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
  const [params, setParams] = useSearchParams();
  // A notification links straight to a station (?station=<id>).
  const [viewing, setViewingState] = useState(() => params.get('station'));
  const setViewing = (id) => {
    setViewingState(id);
    if (!id && params.get('station')) { const next = new URLSearchParams(params); next.delete('station'); setParams(next, { replace: true }); }
  };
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
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
        <ModernTable
          loading={list.loading}
          rows={shown}
          noun="stations"
          onRowClick={(s) => setViewing(s.id)}
          empty={canEdit ? 'No stations yet. Add the stations you buy fuel from.' : 'No stations yet.'}
          columns={[
            { key: 'name', label: 'Station', render: (s) => <Stack><Typography fontWeight={800} fontSize="inherit">{s.name}{!s.isActive && <Chip size="small" label="closed" sx={{ ml: 1 }} />}</Typography><Typography variant="caption" color="text.secondary">{[s.brand, s.town || s.region, s.country].filter(Boolean).join(' · ')}</Typography></Stack> },
            { key: 'terms', label: 'Payment', render: (s) => <Stack direction="row" spacing={0.5}>{(s.paymentTerms || []).map((t) => <Tag key={t} tone={TERM_TONE[t]}>{TERM_LABEL[t]}</Tag>)}</Stack> },
            { key: 'credit', label: 'Credit used', render: (s) => (s.creditLimit == null ? '—' : <ProgressCell pct={Math.min(100, s.creditUsedPct || 0)} color={s.creditAlert === 'OVER' ? 'error' : s.creditAlert === 'NEAR' ? 'warning' : 'success'} caption={`${money(s.creditUsed)} of ${money(s.creditLimit, s.currency)}`} />) },
            { key: 'creditDays', label: 'Days', align: 'right', render: (s) => s.creditDays ?? '—' },
            { key: 'price', label: 'Price now', align: 'right', render: (s) => { const ps = priceStatusText(s.priceStatus); return (<Stack alignItems="flex-end" spacing={0.25}>{s.currentPrice ? <span>{fmt(s.currentPrice.pricePerLitre)} {s.currentPrice.currency}/L</span> : <span>—</span>}{s.currentPrice?.changePct != null && <Typography variant="caption" color={s.currentPrice.changePct > 0 ? 'error.main' : 'success.main'}>{s.currentPrice.changePct > 0 ? '+' : ''}{s.currentPrice.changePct}%</Typography>}{ps && <Tag tone={ps.tone} title={ps.detail}>{ps.label}</Tag>}</Stack>); } },
            { key: 'routes', label: 'Routes', render: (s) => (s.routes?.length ? `${s.routes.length} route${s.routes.length > 1 ? 's' : ''}` : '—') },
            { key: 'contact', label: 'Contact', render: (s) => (s.contacts?.[0] ? `${s.contacts[0].name || ''} ${s.contacts[0].phone || ''}`.trim() : '—') },
            { key: 'contract', label: 'Contract', render: (s) => (s.contractEnd ? <Tag tone={s.contractExpired ? 'error' : 'success'}>{s.contractExpired ? 'ended' : 'until'} {fmtDate(s.contractEnd)}</Tag> : '—') },
          ]}
        />
      </Card>
      <StationWizard open={!!editing} initial={editing?.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => list.refresh()} openContract={openContract} />
      <StationDrawer id={viewing} onClose={() => setViewing(null)} canEdit={canEdit} onEdit={(s) => { setViewing(null); setEditing(s); }} />
    </Stack>
  );
}
