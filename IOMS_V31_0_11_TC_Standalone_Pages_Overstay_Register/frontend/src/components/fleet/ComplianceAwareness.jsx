import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, Collapse, Divider, Grid, IconButton, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import { api } from '../../api/client.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';

const color = (s) => ({ COMPLIANT: 'success', VALID: 'success', EXPIRING: 'warning', EXPIRED: 'error', MISSING: 'error', REJECTED: 'error', UNVERIFIED: 'info', NOT_RECORDED: 'default' }[s] || 'default');
const date = (v, lang='en') => v ? new Date(v).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB') : '—';

function AssetCompliance({ asset, lang }) {
  const [open, setOpen] = useState(asset.overallStatus !== 'COMPLIANT');
  const important = useMemo(() => (asset.items || []).filter((x) => x.required || x.document), [asset.items]);
  return (
    <Paper variant="outlined" sx={{ p: 1.35 }}>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
        <Box minWidth={0}>
          <Typography fontWeight={900}>{asset.ownerType === 'DRIVER' ? asset.name : asset.registrationNumber}</Typography>
          <Typography variant="caption" color="text.secondary">{asset.ownerType === 'TRAILER' ? fleetDriverText(lang, 'Trailer') : asset.ownerType === 'DRIVER' ? `${fleetDriverText(lang, 'Driver')}${asset.registrationNumber ? ` • ${asset.registrationNumber}` : ''}` : fleetDriverText(lang, 'Truck')} • {asset.compliancePercent}% {fleetDriverText(lang, 'complete')} • {asset.verificationPercent ?? 0}% {fleetDriverText(lang, 'verified')} • {fleetDriverText(lang, 'next expiry')} {date(asset.nextExpiryDate, lang)}</Typography>
        </Box>
        <Stack direction="row" spacing={0.5} alignItems="center"><Chip size="small" color={color(asset.overallStatus)} label={fleetDriverCode(lang, asset.overallStatus)} /><IconButton size="small" onClick={() => setOpen((v) => !v)} sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: '150ms' }}><ExpandMoreIcon /></IconButton></Stack>
      </Stack>
      <Collapse in={open}>
        <Divider sx={{ my: 1 }} />
        <Grid container spacing={0.9}>
          {important.map((item) => <Grid item xs={12} sm={6} md={4} key={item.kind}><Box sx={{ p: 1, borderRadius: 1.5, bgcolor: 'action.hover' }}><Stack direction="row" justifyContent="space-between" spacing={1}><Box minWidth={0}><Typography variant="body2" fontWeight={800}>{item.label}</Typography><Typography variant="caption" color="text.secondary">{item.document?.expiryDate ? `${date(item.document.expiryDate, lang)} • ${item.daysLeft ?? '—'}d` : fleetDriverText(lang, 'Not recorded')}{item.blocksTrip ? ` • ${fleetDriverText(lang, 'dispatch control')}` : ''}</Typography></Box><Chip size="small" color={color(item.status)} variant={item.status === 'VALID' ? 'outlined' : 'filled'} label={fleetDriverCode(lang, item.status)} /></Stack>{item.document?.fileUrl && <Button size="small" href={item.document.fileUrl} target="_blank" rel="noreferrer" endIcon={<OpenInNewIcon fontSize="small" />} sx={{ mt: .5 }}>{fleetDriverText(lang, 'View document')}</Button>}</Box></Grid>)}
        </Grid>
      </Collapse>
    </Paper>
  );
}

export default function ComplianceAwareness({ title = 'Fleet Compliance Awareness', compact = false }) {
  const { lang } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const r = await api.get('/fleet/compliance/awareness'); setData(r.data?.data || null); }
    catch (e) { setError(e.response?.data?.message || fleetDriverText(lang, 'Could not load Fleet compliance awareness')); }
    finally { setLoading(false); }
  }, [lang]);
  useEffect(() => { load(); }, [load]);
  const s = data?.summary || {};
  return (
    <Card>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="center" sx={{ mb: 1.4 }}><Stack direction="row" spacing={1} alignItems="center"><FactCheckIcon color="primary" /><Box><Typography fontWeight={900}>{fleetDriverText(lang, title)}</Typography><Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Only truck, trailer and driver compliance within your Fleet responsibility is shown. Route-aware trip gates use applicable requirements, remaining validity and the company verification policy.')}</Typography></Box></Stack><IconButton size="small" onClick={load}><RefreshIcon fontSize="small" /></IconButton></Stack>
        {loading && <LinearProgress sx={{ mb: 1 }} />}
        {error && <Alert severity="warning">{error}</Alert>}
        {data && <Stack spacing={1.3}>
          <Grid container spacing={1}>
            <Grid item xs={6} sm={3}><Paper variant="outlined" sx={{ p: 1.2 }}><Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Compliant')}</Typography><Typography variant="h6" fontWeight={900}>{s.compliantPercent ?? 100}%</Typography></Paper></Grid>
            <Grid item xs={6} sm={3}><Paper variant="outlined" sx={{ p: 1.2 }}><Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Expiring ≤30d')}</Typography><Typography variant="h6" fontWeight={900}>{s.expiringPercent ?? 0}%</Typography></Paper></Grid>
            <Grid item xs={6} sm={3}><Paper variant="outlined" sx={{ p: 1.2 }}><Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Expired/Missing')}</Typography><Typography variant="h6" fontWeight={900}>{(s.expired || 0) + (s.missing || 0)}</Typography></Paper></Grid>
            <Grid item xs={6} sm={3}><Paper variant="outlined" sx={{ p: 1.2 }}><Typography variant="caption" color="text.secondary">{fleetDriverText(lang, 'Renewal Hold')}</Typography><Typography variant="h6" fontWeight={900}>{s.dispatchHold30 ?? 0}</Typography></Paper></Grid>
          </Grid>
          {(s.dispatchHold30 || 0) > 0 && <Alert severity="error"><b>{s.dispatchHold30} {fleetDriverText(lang, 'record(s)')}</b> {fleetDriverText(lang, 'have required documents missing, expired, rejected or within the 30-day renewal window. Route-aware trip assignment will reject an affected truck/trailer/driver combination when the applicable gate fails and record the reason.')}</Alert>}
          {!compact && <Stack spacing={0.8}>{(data.assets || []).map((asset) => <AssetCompliance asset={asset} lang={lang} key={`${asset.ownerType}-${asset.id}`} />)}{!data.assets?.length && <Alert severity="info">{fleetDriverText(lang, 'No truck, trailer or driver compliance record is currently within your Fleet responsibility.')}</Alert>}</Stack>}
        </Stack>}
      </CardContent>
    </Card>
  );
}
