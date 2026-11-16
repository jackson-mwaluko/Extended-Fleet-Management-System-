/*
 * Trip Setup → Rules: the cargo thresholds (variance tolerance, detention and the like)
 * for the selected company. Overstay limits and leg targets are set per route, on Routes.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Chip, Grid, Stack, TextField, Typography } from '@mui/material';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { btnSx, DIRECTION_LABELS, DIRECTIONS, requireCompanyId } from './_shared.js';

export default function CargoThresholds() {
  const { toast } = useToast();
  const companyId = requireCompanyId();
  const [form, setForm] = useState({
    defaultCurrency: 'USD',
    varianceTonnageThreshold: '0.5',
    variancePercentThreshold: '2',
    transitWarningDays: '7',
    monthlyBudget: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!companyId) { setLoading(false); return; }
    setLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/settings', { params: { companyId } });
      const s = data.data || {};
      setForm({
        defaultCurrency: s.defaultCurrency || 'USD',
        varianceTonnageThreshold: String(s.varianceTonnageThreshold ?? '0.5'),
        variancePercentThreshold: String(s.variancePercentThreshold ?? '2'),
        transitWarningDays: String(s.transitWarningDays ?? '7'),
        monthlyBudget: s.monthlyBudget != null ? String(s.monthlyBudget) : '',
      });
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load settings');
    } finally {
      setLoading(false);
    }
  }, [companyId, toast]);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!companyId) return toast.error('Select a company first');
    setSaving(true);
    try {
      await api.patch('/fleet/cargo/settings', {
        defaultCurrency: form.defaultCurrency,
        varianceTonnageThreshold: Number(form.varianceTonnageThreshold),
        variancePercentThreshold: Number(form.variancePercentThreshold),
        transitWarningDays: Number(form.transitWarningDays),
        monthlyBudget: form.monthlyBudget === '' ? null : Number(form.monthlyBudget),
      }, { params: { companyId }, _silent: true });
      toast.success('Saved');
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={2.5}>
      {/* In a Box: a Stack child loses the Grid's negative margin and spills right. */}
      <Box>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={4}>
          <TextField label="Default currency" value={form.defaultCurrency} onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value.toUpperCase() })} fullWidth inputProps={{ maxLength: 3 }} disabled={loading} />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <TextField label="Variance tonnage (t)" type="number" value={form.varianceTonnageThreshold} onChange={(e) => setForm({ ...form, varianceTonnageThreshold: e.target.value })} fullWidth disabled={loading} />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <TextField label="Variance percent (%)" type="number" value={form.variancePercentThreshold} onChange={(e) => setForm({ ...form, variancePercentThreshold: e.target.value })} fullWidth disabled={loading} />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <TextField label="Transit warning (days)" type="number" value={form.transitWarningDays} onChange={(e) => setForm({ ...form, transitWarningDays: e.target.value })} fullWidth disabled={loading} />
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <TextField label="Monthly budget" type="number" value={form.monthlyBudget} onChange={(e) => setForm({ ...form, monthlyBudget: e.target.value })} fullWidth disabled={loading} />
        </Grid>
      </Grid>
      </Box>
      <Box>
        <Button variant="contained" sx={btnSx} onClick={save} disabled={saving || loading}>{saving ? 'Saving…' : 'Save'}</Button>
      </Box>
      <Box sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>Trip direction</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
          {DIRECTIONS.map((d) => (
            <Chip key={d} label={`${d} — ${DIRECTION_LABELS[d]}`} variant="outlined" />
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary">
          NB = North Bound, SB = South Bound. Set on New shipment.
        </Typography>
      </Box>
    </Stack>
  );
}
