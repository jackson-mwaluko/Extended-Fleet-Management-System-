/*
 * Fuel module settings: how fuel loss is judged and when the boards raise
 * alerts. One set per company.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Button, Card, FormControlLabel, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS } from '../finance/_ui.jsx';
import { cardSx } from '../finance/modernUi.jsx';
import { btnSx, errorText } from './_fuelUi.jsx';
import { FormShimmer } from '../../components/common/Shimmer.jsx';
import { MoneyField } from '../../components/common/MoneyField.jsx';

const GROUPS = [
  {
    title: 'Fuel loss',
    intro: 'A trip opens a loss case when fuel used is above expected + tolerance by at least the minimum excess.',
    fields: [
      ['tolerancePercent', 'Tolerance (% of expected)', 'Allowed above the expected litres before it counts as loss. 0–50.'],
      ['minExcessLitres', 'Minimum excess (litres)', 'Smaller excesses are not opened as cases.'],
      ['idleAllowanceLitresPerDay', 'Idle allowance (litres per day)', 'Added to expected for each day the truck stood idle on the trip (e.g. reefer running, waiting at a border).'],
      ['approvalThresholdAmount', 'Management approval from (amount)', 'Cases of this amount or more need Operations Manager approval before HR. Empty = no approval step.', true],
    ],
    switches: [
      ['autoDetectOnClose', 'Check every trip for loss when it closes'],
      ['requireEndTankReading', 'Require a tank reading at the end of the trip (otherwise the case is marked “reading missing” for review)'],
    ],
  },
  {
    title: 'Payroll recovery',
    intro: 'What happens when the fuel team sends a confirmed case (fuel over the ration) to HR.',
    fields: [
      ['recoveryInstalments', 'Recover over (months)', 'The case amount is split over this many monthly payroll deductions, starting the month it is sent. 1–36.'],
    ],
    switches: [
      ['autoRecoverInPayroll', 'Deduct automatically in payroll: the case goes straight into recovery and the next payroll run deducts it (HR can still write it off). Off: HR accepts each case first.'],
    ],
  },
  {
    title: 'Fuel budget',
    intro: 'The monthly budget the Fuel Dashboard compares spend with. A shorter or longer date range gets its share by days.',
    fields: [],
    budget: true,
  },
  {
    title: 'Board alerts',
    intro: 'When loaded trucks with no fuel issue, silent trucks and station credit raise alerts.',
    fields: [
      ['loadedNoFuelAmberHours', 'Loaded, no fuel: amber after (hours)'],
      ['loadedNoFuelRedHours', 'Loaded, no fuel: red after (hours)'],
      ['noUpdateHours', 'No fuel update for (hours)', 'On-route trucks with no daily update or fill for this long are listed as stale.'],
      ['creditAlertPercent', 'Station credit alert at (% of limit)'],
      ['priceChangeAlertPercent', 'Price change alert (%)', 'Highlight prices that moved this much since the previous price.'],
    ],
  },
];

export default function SettingsTab({ access }) {
  const { toast } = useToast();
  const { data, loading, error, refresh } = useApiData('/fleet/fuel-module/settings');
  const [v, setV] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setV({ ...data, approvalThresholdAmount: data.approvalThresholdAmount ?? '', monthlyFuelBudget: data.monthlyFuelBudget ?? '' }); }, [data]);
  const canEdit = access.has('fleet.fuel.settings');
  const set = (k, x) => setV((s) => ({ ...s, [k]: x }));
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...v, approvalThresholdAmount: v.approvalThresholdAmount === '' ? null : Number(v.approvalThresholdAmount), monthlyFuelBudget: v.monthlyFuelBudget === '' || v.monthlyFuelBudget == null ? null : Number(v.monthlyFuelBudget), fuelBudgetCurrency: v.fuelBudgetCurrency || v.defaultCurrency || 'TZS' };
      await api.put('/fleet/fuel-module/settings', body, { _silent: true });
      toast.success('Settings saved');
      refresh();
    } catch (e) { toast.error(errorText(e, 'Could not save settings')); } finally { setSaving(false); }
  };
  if (error) return <Alert severity="error">{error}</Alert>;
  if (loading || !v) return <FormShimmer />;
  return (
    <Stack spacing={2}>
      {!canEdit && <Alert severity="info">You can see these settings. Changing them needs the fuel settings permission.</Alert>}
      {GROUPS.map((g) => (
        <Card key={g.title} sx={{ ...cardSx, p: { xs: 2, sm: 2.5 } }}>
          <Typography fontWeight={850}>{g.title}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{g.intro}</Typography>
          <Grid container spacing={2}>
            {g.fields.map(([k, label, help, optional]) => (
              <Grid item xs={12} sm={6} md={4} key={k}>
                <TextField fullWidth size="small" type="number" label={label} helperText={help} disabled={!canEdit} value={v[k] ?? ''} onChange={(e) => set(k, optional && e.target.value === '' ? '' : e.target.value)} inputProps={{ min: 0 }} />
              </Grid>
            ))}
            {g.budget && (
              <>
                <Grid item xs={12} sm={6} md={4}>
                  <MoneyField fullWidth size="small" label="Monthly fuel budget" helperText="Empty = no budget." currency={v.fuelBudgetCurrency || v.defaultCurrency || 'TZS'} disabled={!canEdit} value={v.monthlyFuelBudget ?? ''} onChange={(x) => set('monthlyFuelBudget', x)} />
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <TextField fullWidth select size="small" label="Budget currency" helperText="Spend in other currencies is converted at Finance's rates." disabled={!canEdit} value={v.fuelBudgetCurrency || v.defaultCurrency || 'TZS'} onChange={(e) => set('fuelBudgetCurrency', e.target.value)}>
                    {CURRENCY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                  </TextField>
                </Grid>
              </>
            )}
            {g.title === 'Fuel loss' && (
              <Grid item xs={12} sm={6} md={4}>
                <TextField fullWidth select size="small" label="Default currency" helperText="Used for loss amounts when a trip's fuel has no currency." disabled={!canEdit} value={v.defaultCurrency || 'TZS'} onChange={(e) => set('defaultCurrency', e.target.value)}>
                  {CURRENCY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              </Grid>
            )}
          </Grid>
          {g.switches && (
            <Stack sx={{ mt: 1.5 }}>
              {g.switches.map(([k, label]) => <FormControlLabel key={k} control={<Switch checked={!!v[k]} disabled={!canEdit} onChange={(e) => set(k, e.target.checked)} />} label={label} />)}
            </Stack>
          )}
        </Card>
      ))}
      {canEdit && (
        <Stack direction="row" justifyContent="flex-end">
          <Button variant="contained" disabled={saving} onClick={save} sx={btnSx}>{saving ? 'Saving…' : 'Save settings'}</Button>
        </Stack>
      )}
    </Stack>
  );
}
