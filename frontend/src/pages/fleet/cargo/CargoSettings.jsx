import { useCallback, useEffect, useState } from 'react';

import { useSearchParams } from 'react-router-dom';

import {

  Alert, Box, Button, Card, CardContent, Chip, Grid, Stack, Tab, Tabs, TextField, Typography,

} from '@mui/material';

import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';

import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';

import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';

import RouteOutlinedIcon from '@mui/icons-material/RouteOutlined';

import RequestQuoteOutlinedIcon from '@mui/icons-material/RequestQuoteOutlined';

import LinkOutlinedIcon from '@mui/icons-material/LinkOutlined';

import { api } from '../../../api/client.js';

import { useToast } from '../../../context/ToastContext.jsx';

import { btnSx, DIRECTION_LABELS, DIRECTIONS, requireCompanyId, softCard } from './_shared.js';

import CargoClientRegister from './masters/CargoClientRegister.jsx';

import CargoTypes from './masters/CargoTypes.jsx';

import CargoLocations from './masters/CargoLocations.jsx';

import CargoRates from './masters/CargoRates.jsx';

import CargoClients from './masters/CargoClients.jsx';



const TABS = [

  { id: 'thresholds', label: 'Thresholds', icon: TuneOutlinedIcon },

  { id: 'clients', label: 'Clients', icon: StorefrontOutlinedIcon },

  { id: 'cargo-types', label: 'Cargo types', icon: CategoryOutlinedIcon },

  { id: 'locations', label: 'Locations', icon: RouteOutlinedIcon },

  { id: 'rates', label: 'Rates', icon: RequestQuoteOutlinedIcon },

  { id: 'aliases', label: 'Import aliases', icon: LinkOutlinedIcon },

];



function ThresholdsPanel() {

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

      <Box>

        <Button variant="contained" sx={btnSx} onClick={save} disabled={saving || loading}>{saving ? 'Saving…' : 'Save'}</Button>

      </Box>

      <Box sx={{ p: 2, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>

        <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>Trip direction</Typography>

        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>

          {DIRECTIONS.map((d) => (

            <Chip key={d} label={`${d} — ${DIRECTION_LABELS[d]}`} variant="outlined" />

          ))}

        </Stack>

        <Typography variant="caption" color="text.secondary">

          NB = North Bound, SB = South Bound. Set on Allocate Shipment.

        </Typography>

      </Box>

    </Stack>

  );

}



export default function CargoSettings({ defaultTab }) {

  const [params, setParams] = useSearchParams();

  const companyId = requireCompanyId();

  const tabFromUrl = params.get('tab') || defaultTab || 'thresholds';

  const [tab, setTab] = useState(tabFromUrl);

  const [mastersKey, setMastersKey] = useState(0);



  useEffect(() => {

    setTab(tabFromUrl);

  }, [tabFromUrl]);



  const changeTab = (_e, next) => {

    setTab(next);

    setParams({ tab: next }, { replace: true });

  };



  const bumpMasters = () => setMastersKey((k) => k + 1);



  if (!companyId) {

    return <Alert severity="warning" sx={{ borderRadius: 3 }}>Select a company first.</Alert>;

  }



  return (

    <Card sx={softCard}>

      <Tabs

        value={tab}

        onChange={changeTab}

        variant="scrollable"

        scrollButtons="auto"

        sx={{

          px: { xs: 0.5, sm: 1 },

          borderBottom: 1,

          borderColor: 'divider',

          minHeight: 48,

          '& .MuiTab-root': { textTransform: 'none', fontWeight: 650, minHeight: 48, py: 1 },

        }}

      >

        {TABS.map((t) => {

          const Icon = t.icon;

          return <Tab key={t.id} value={t.id} label={t.label} icon={<Icon fontSize="small" />} iconPosition="start" />;

        })}

      </Tabs>

      <CardContent sx={{ pt: 2, px: { xs: 1.5, sm: 2.5 }, pb: 2.5 }}>

        {tab === 'thresholds' && <ThresholdsPanel />}

        {tab === 'clients' && <CargoClientRegister key={mastersKey} embedded onMutate={bumpMasters} />}

        {tab === 'cargo-types' && <CargoTypes key={mastersKey} embedded onMutate={bumpMasters} />}

        {tab === 'locations' && <CargoLocations key={mastersKey} embedded onMutate={bumpMasters} />}

        {tab === 'rates' && <CargoRates key={mastersKey} embedded onMutate={bumpMasters} />}

        {tab === 'aliases' && <CargoClients key={mastersKey} embedded onMutate={bumpMasters} />}

      </CardContent>

    </Card>

  );

}

