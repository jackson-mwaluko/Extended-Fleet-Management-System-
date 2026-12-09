/*
 * Fuel Prep: booked and allocated trucks that need fuel before they load or
 * depart. Prepare (method, station or depot, litres), then issue.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Button, Card, LinearProgress, Stack, Tooltip, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { FormDialog, ReasonDialog } from '../finance/_ui.jsx';
import { CountPills, ModernTable, cardSx } from '../finance/modernUi.jsx';
import {
  ExportButton, PREP_METHODS, Tag, btnSx, cap, fmt, fmtDate, litres, money,
} from './_fuelUi.jsx';

const FLAG = { NO_ROUTE: 'No route set', NO_CONSUMPTION_RATE: 'No consumption rate', EXCEEDS_TANK: 'Needs more than one tank: refuel on the way', ROUTE_NOT_KNOWN_YET: 'Booked: route not known yet' };
const STATUS_TONE = { TO_PREPARE: 'warning', PREPARED: 'info', ISSUED: 'success' };

export default function PrepTab({ access }) {
  const { toast } = useToast();
  const board = useApiData('/fleet/fuel-module/prep');
  const stations = useApiData('/fleet/fuel-module/stations');
  const depots = useApiData('/finance/fuel/depots');
  const [filter, setFilter] = useState('TO_PREPARE');
  const [preparing, setPreparing] = useState(null);
  const [issuing, setIssuing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const canPrep = access.has('fleet.fuel.prep');
  const rows = board.data?.rows || [];
  const shown = useMemo(() => (filter === 'all' ? rows : rows.filter((r) => r.fuelStatus === filter)), [rows, filter]);
  const c = board.data?.counts || {};
  const stationOpts = (stations.data || []).map((s) => ({ value: s.id, label: `${s.name}${s.paymentTerms?.includes('CREDIT') ? ' · credit' : ''}${s.currentPrice ? ` · ${fmt(s.currentPrice.pricePerLitre)} ${s.currentPrice.currency}/L` : ''}` }));
  const depotList = Array.isArray(depots.data) ? depots.data.filter((d) => d.isActive !== false) : [];
  const depotOpts = depotList.map((d) => ({ value: d.id, label: `${d.name} · ${fmt(d.balanceL)} L` }));
  const done = (msg) => { toast.success(msg); board.refresh(); };

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <CountPills
          value={filter}
          onChange={setFilter}
          items={[['TO_PREPARE', 'To prepare', 'warning', c.toPrepare], ['PREPARED', 'Prepared', 'info', c.prepared], ['ISSUED', 'Issued', 'success', c.issued], ['all', 'All', 'primary', c.total]]}
        />
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{litres(c.litresToIssue)} still to issue</Typography>
        <ExportButton kind="prep" toast={toast} />
      </Stack>
      {board.error && <Alert severity="error">{board.error}</Alert>}
      {board.loading && <LinearProgress sx={{ borderRadius: 1 }} />}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
        <ModernTable
          rows={shown}
          noun="trucks"
          empty={filter === 'TO_PREPARE' ? 'Every booked and allocated truck has its fuel prepared.' : 'Nothing here.'}
          columns={[
            { key: 'number', label: 'Trip / booking', render: (r) => <Stack><Typography fontWeight={800} fontSize="inherit">{r.number}</Typography><Typography variant="caption" color="text.secondary">{r.kind === 'BOOKING' ? `Booking · ${cap(r.status)}` : cap(r.status)}</Typography></Stack> },
            { key: 'horseReg', label: 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.horseReg || '—'}</Typography> },
            { key: 'driverName', label: 'Driver' },
            { key: 'routeName', label: 'Route', render: (r) => r.routeName || (r.clientName ? `Client: ${r.clientName}` : '—') },
            { key: 'when', label: 'Departs / ETA', render: (r) => fmtDate(r.when) },
            { key: 'plannedLitres', label: 'Needs', align: 'right', render: (r) => (r.plannedLitres == null ? '—' : <Tooltip title={`${fmt(r.distanceKm)} km × ${fmt(r.litresPer100Km, 1)} L/100km + ${fmt(r.reservePct)}% reserve (${r.rateSource || 'no rate'})`}><span>{litres(r.plannedLitres)}</span></Tooltip>) },
            { key: 'tankLitres', label: 'In tank', align: 'right', render: (r) => litres(r.tankLitres) },
            { key: 'issuedLitres', label: 'Issued', align: 'right', render: (r) => litres(r.issuedLitres) },
            { key: 'litresToIssue', label: 'To issue', align: 'right', render: (r) => <Typography fontWeight={850} fontSize="inherit">{litres(r.litresToIssue)}</Typography> },
            { key: 'station', label: 'Where', render: (r) => (r.prep ? <Stack><span>{PREP_METHODS.find(([k]) => k === r.prep.method)?.[1]}</span><Typography variant="caption" color="text.secondary">{money(r.prep.estimatedCost, r.prep.currency)}</Typography></Stack> : r.suggestedStation ? <Stack><span>{r.suggestedStation.name}</span><Typography variant="caption" color="text.secondary">{r.pricePerLitre ? `${fmt(r.pricePerLitre)} ${r.currency}/L · ≈ ${money(r.estimatedCost, r.currency)}` : 'no price'}</Typography></Stack> : '—') },
            { key: 'fuelStatus', label: 'Fuel', render: (r) => <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap><Tag tone={STATUS_TONE[r.fuelStatus]}>{cap(r.fuelStatus)}</Tag>{r.flags?.map((f) => <Tag key={f} tone="warning" title={FLAG[f]}>!</Tag>)}</Stack> },
            {
              key: 'act', label: '', render: (r) => canPrep && (
                <Stack direction="row" spacing={0.75}>
                  {r.fuelStatus === 'TO_PREPARE' && <Button size="small" variant="contained" sx={btnSx} onClick={() => setPreparing(r)}>Prepare</Button>}
                  {r.fuelStatus === 'PREPARED' && r.tripId && <Button size="small" variant="contained" color="success" sx={btnSx} onClick={() => setIssuing(r)}>Issue</Button>}
                  {r.fuelStatus === 'PREPARED' && <Button size="small" sx={btnSx} onClick={() => setCancelling(r)}>Cancel</Button>}
                </Stack>
              ),
            },
          ]}
        />
      </Card>

      <FormDialog
        open={!!preparing}
        title={`Prepare fuel · ${preparing?.horseReg || ''} ${preparing?.number ? `(${preparing.number})` : ''}`}
        intro={preparing?.plannedLitres != null ? `Needs ${litres(preparing.plannedLitres)} for ${fmt(preparing.distanceKm)} km; ${litres(preparing.issuedLitres)} already issued.${preparing.tankCapacity ? ` Tank holds ${litres(preparing.tankCapacity)}.` : ''}` : 'Route not known yet: enter the litres to prepare.'}
        initial={{ method: preparing?.suggestedStation?.term === 'CREDIT' ? 'CREDIT_STATION' : 'DEPOT', litresToIssue: preparing?.litresToIssue ?? '', tankLitres: preparing?.tankLitres ?? '', stationId: preparing?.suggestedStation?.id || '', pricePerLitre: preparing?.pricePerLitre ?? '' }}
        fields={[
          { name: 'method', label: 'How', type: 'select', required: true, options: PREP_METHODS.map(([value, label]) => ({ value, label })), xs: 6 },
          { name: 'litresToIssue', label: 'Litres to issue', type: 'number', required: true, xs: 6 },
          { name: 'depotId', label: 'Depot', type: 'select', options: depotOpts, hidden: (v) => v.method !== 'DEPOT', xs: 12 },
          { name: 'stationId', label: 'Station', type: 'select', options: stationOpts, hidden: (v) => v.method === 'DEPOT', xs: 12 },
          { name: 'tankLitres', label: 'Already in tank (L)', type: 'number', xs: 6 },
          { name: 'pricePerLitre', label: 'Price per litre', type: 'number', hidden: (v) => v.method === 'DEPOT', help: 'Leave empty to use the station price list', xs: 6 },
          { name: 'note', label: 'Note', type: 'textarea' },
        ]}
        submitLabel="Prepare"
        onClose={() => setPreparing(null)}
        onSubmit={async (v) => {
          await api.post('/fleet/fuel-module/prep', { ...v, tripId: preparing.tripId, bookingId: preparing.bookingId, plannedLitres: preparing.plannedLitres, planBasis: preparing.plannedLitres != null ? { distanceKm: preparing.distanceKm, litresPer100Km: preparing.litresPer100Km, reservePct: preparing.reservePct, source: preparing.rateSource } : null }, { _silent: true });
          done('Fuel prepared');
        }}
      />
      <FormDialog
        open={!!issuing}
        title={`Issue fuel · ${issuing?.horseReg || ''}`}
        intro={issuing?.prep ? `${litres(issuing.prep.litresToIssue)} prepared by ${PREP_METHODS.find(([k]) => k === issuing.prep.method)?.[1]?.toLowerCase()}.` : ''}
        initial={{ litres: issuing?.prep?.litresToIssue ?? '', pricePerLitre: issuing?.prep?.pricePerLitre ?? '' }}
        fields={[
          { name: 'litres', label: 'Litres put in', type: 'number', required: true, xs: 6 },
          { name: 'pricePerLitre', label: 'Price per litre', type: 'number', hidden: () => issuing?.prep?.method === 'DEPOT', xs: 6 },
          { name: 'voucherNumber', label: 'Voucher number', hidden: () => issuing?.prep?.method !== 'VOUCHER', xs: 12 },
          { name: 'tankLevelBefore', label: 'Tank before (L)', type: 'number', xs: 4 },
          { name: 'tankLevelAfter', label: 'Tank after (L)', type: 'number', xs: 4 },
          { name: 'odometer', label: 'Odometer', type: 'number', xs: 4 },
          { name: 'reference', label: 'Issue slip no.', hidden: () => issuing?.prep?.method !== 'DEPOT', xs: 12 },
        ]}
        submitLabel="Issue fuel"
        onClose={() => setIssuing(null)}
        onSubmit={async (v) => { await api.post(`/fleet/fuel-module/prep/${issuing.prep.id}/issue`, v, { _silent: true }); done('Fuel issued'); }}
      />
      <ReasonDialog
        open={!!cancelling}
        title={`Cancel prepared fuel · ${cancelling?.horseReg || ''}`}
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => { await api.post(`/fleet/fuel-module/prep/${cancelling.prep.id}/cancel`, { reason }, { _silent: true }); done('Prepared fuel cancelled'); }}
      />
    </Stack>
  );
}
