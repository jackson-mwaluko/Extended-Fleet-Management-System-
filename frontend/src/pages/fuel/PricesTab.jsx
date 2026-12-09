/*
 * Fuel prices with dates: the current price per station / depot / region and
 * the history. Route costing, fuel prep and loss amounts read from here.
 */
import { useState } from 'react';
import {
  Alert, Button, Card, Grid, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/AddRounded';
import PriceIcon from '@mui/icons-material/SellOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS, FormDialog, isoDay } from '../finance/_ui.jsx';
import { ModernTable, Panel, cardSx } from '../finance/modernUi.jsx';
import {
  Tag, btnSx, cap, fmt, fmtDate,
} from './_fuelUi.jsx';

const KIND_TONE = { STATION: 'primary', DEPOT: 'warning', REGION: 'info' };

export default function PricesTab({ access }) {
  const { toast } = useToast();
  const [fuelType, setFuelType] = useState('DIESEL');
  const prices = useApiData('/fleet/fuel-module/prices', { params: { fuelType } });
  const stations = useApiData('/fleet/fuel-module/stations');
  const [adding, setAdding] = useState(false);
  const canEdit = access.has('fleet.fuel.price.manage');
  const d = prices.data;
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <TextField select size="small" label="Fuel" value={fuelType} onChange={(e) => setFuelType(e.target.value)} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }}>
          {['DIESEL', 'PETROL', 'GAS'].map((k) => <MenuItem key={k} value={k}>{cap(k)}</MenuItem>)}
        </TextField>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>The newest price on or before a date is that date&apos;s price. A station price beats its region.</Typography>
        {canEdit && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} sx={btnSx}>New price</Button>}
      </Stack>
      {prices.error && <Alert severity="error">{prices.error}</Alert>}
      {prices.loading && <LinearProgress sx={{ borderRadius: 1 }} />}
      <Grid container spacing={2}>
        <Grid item xs={12} lg={6}>
          <Panel icon={PriceIcon} title="Current prices" hint={`${d?.current?.length ?? 0} places`}>
            <ModernTable
              rows={d?.current || []}
              dense
              noun="prices"
              empty="No prices yet."
              columns={[
                { key: 'place', label: 'Where', render: (p) => <Stack direction="row" spacing={1} alignItems="center"><Tag tone={KIND_TONE[p.kind]}>{cap(p.kind)}</Tag><Typography fontWeight={700} fontSize="inherit">{p.place}</Typography></Stack> },
                { key: 'pricePerLitre', label: 'Price / L', align: 'right', render: (p) => <Typography fontWeight={850} fontSize="inherit">{fmt(p.pricePerLitre)} {p.currency}</Typography> },
                { key: 'changePct', label: 'Change', align: 'right', render: (p) => (p.changePct == null ? '—' : <Typography fontSize="inherit" color={p.changePct > 0 ? 'error.main' : 'success.main'} fontWeight={700}>{p.changePct > 0 ? '+' : ''}{p.changePct}%</Typography>) },
                { key: 'effectiveFrom', label: 'Since', render: (p) => fmtDate(p.effectiveFrom) },
              ]}
            />
            {(d?.depots || []).length > 0 && (
              <Stack spacing={0.5} sx={{ mt: 2 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={800}>Depot average cost (from deliveries)</Typography>
                {d.depots.map((x) => <Typography key={x.id} variant="body2">{x.name}: {fmt(x.avgCost, 2)} {x.currency}/L</Typography>)}
              </Stack>
            )}
          </Panel>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Panel icon={HistoryIcon} title="History">
            <ModernTable
              rows={d?.history || []}
              dense
              noun="prices"
              empty="No prices yet."
              columns={[
                { key: 'effectiveFrom', label: 'From', render: (p) => fmtDate(p.effectiveFrom) },
                { key: 'place', label: 'Where' },
                { key: 'pricePerLitre', label: 'Price / L', align: 'right', render: (p) => `${fmt(p.pricePerLitre)} ${p.currency}` },
                { key: 'source', label: 'Source', render: (p) => cap(p.source) },
              ]}
            />
          </Panel>
        </Grid>
      </Grid>
      <FormDialog
        open={adding}
        title="New fuel price"
        intro="Choose a station, or leave it empty and give a region / country for a general price."
        initial={{ fuelType, effectiveFrom: isoDay(), currency: 'TZS', source: 'MANUAL' }}
        fields={[
          { name: 'stationId', label: 'Station', type: 'select', options: (stations.data || []).map((s) => ({ value: s.id, label: s.name })), xs: 12 },
          { name: 'region', label: 'Region', hidden: (v) => !!v.stationId, xs: 6 },
          { name: 'country', label: 'Country', hidden: (v) => !!v.stationId, xs: 6 },
          { name: 'fuelType', label: 'Fuel', type: 'select', required: true, options: ['DIESEL', 'PETROL', 'GAS'].map((k) => ({ value: k, label: cap(k) })), xs: 4 },
          { name: 'pricePerLitre', label: 'Price per litre', type: 'number', required: true, xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', required: true, options: CURRENCY_OPTIONS, xs: 4 },
          { name: 'effectiveFrom', label: 'Applies from', type: 'date', required: true, xs: 6 },
          { name: 'source', label: 'Source', type: 'select', required: true, options: [['MANUAL', 'Entered by us'], ['STATEMENT', 'Supplier statement'], ['REGULATOR_CAP', 'Regulator cap price']].map(([value, label]) => ({ value, label })), xs: 6 },
          { name: 'note', label: 'Note' },
        ]}
        submitLabel="Save price"
        onClose={() => setAdding(false)}
        onSubmit={async (v) => {
          const { data } = await api.post('/fleet/fuel-module/prices', v, { _silent: true });
          const change = data.data?.changePct;
          toast.success(change == null ? 'Price saved' : `Price saved (${change > 0 ? '+' : ''}${change}% from before)`);
          prices.refresh();
          stations.refresh();
        }}
      />
      {!canEdit && <Card sx={{ ...cardSx, p: 2 }}><Typography variant="body2" color="text.secondary">Prices are entered by the Fuel Manager.</Typography></Card>}
    </Stack>
  );
}
