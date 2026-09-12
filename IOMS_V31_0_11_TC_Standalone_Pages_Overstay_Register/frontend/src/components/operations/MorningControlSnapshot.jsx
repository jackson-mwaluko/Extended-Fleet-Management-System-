import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Grid, Stack, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';

const headline = [
  ['Fleet','fleet'], ['On Trip','onTrip'], ['Ready','ready'], ['Workshop Hold','workshopHold'],
  ['Compliance Hold','complianceHold'], ['SHEQ Hold','sheqHold'], ['Driver Hold','driverHold'],
];
const pulse = [
  ['Deliveries Today', 'deliveriesToday', 'deliveries-today'],
  ['Border Delays', 'borderDelays', 'border-delays'],
  ['Critical Exceptions', 'criticalExceptions', 'critical-exceptions'],
  ['Fuel Exceptions', 'fuelExceptions', 'fuel-exceptions'],
  ['Workshop Releases', 'workshopReleases', 'workshop-releases'],
  ['Documents ≤30d', 'documents30', 'documents'],
  ['Changed 24h', 'changed24h', 'changes'],
];

export default function MorningControlSnapshot({ compact = false }) {
  const nav = useNavigate();
  const [data, setData] = useState(null); const [error, setError] = useState('');
  useEffect(() => { api.get('/operations/morning-brief', { params: { touch: 0 }, _silent: true }).then(r => setData(r.data?.data || null)).catch(e => { if (e.response?.status === 403) setData({ _denied: true }); else setError('Operating position is temporarily unavailable.'); }); }, []);
  if (data?._denied) return null;
  if (!data && !error) return <Card sx={{ mb: 2 }}><CardContent><Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={18}/><Typography variant="body2">Loading operating position…</Typography></Stack></CardContent></Card>;
  if (!data) return error ? <Alert severity="info" sx={{ mb: 2 }}>{error}</Alert> : null;
  const h = data.headline || {}, p = data.pulse || {};
  const attention = (h.workshopHold||0)+(h.complianceHold||0)+(h.sheqHold||0)+(h.driverHold||0)+(p.criticalExceptions||0)+(p.borderDelays||0);
  return <Card sx={{ mb: 2.5, overflow:'hidden' }}>
    <Box sx={{ px:2.2, py:1.5, bgcolor:'primary.main', color:'primary.contrastText' }}>
      <Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" alignItems={{md:'center'}} gap={1}>
        <Box><Stack direction="row" spacing={1} alignItems="center"><LocalShippingIcon/><Typography variant="h6" fontWeight={900}>Operations Control Tower</Typography></Stack><Typography variant="body2" sx={{opacity:.86}}>Trips, holds, and exceptions.</Typography></Box>
        <Button size="small" variant="contained" color="inherit" endIcon={<ArrowForwardIcon/>} onClick={()=>nav('/fleet/operations-control-tower')} sx={{color:'primary.main'}}>Open Control Tower</Button>
      </Stack>
    </Box>
    <CardContent>
      <Grid container spacing={1}>{headline.map(([label,key]) => <Grid item xs={6} sm={3} lg={1.5} key={key}><Box sx={{p:1.1,borderRadius:2,bgcolor:key.endsWith('Hold')&&h[key]?'error.main':'action.hover',color:key.endsWith('Hold')&&h[key]?'error.contrastText':'text.primary'}}><Typography variant="caption" sx={{opacity:.8}}>{label}</Typography><Typography variant="h6" fontWeight={900}>{h[key]||0}</Typography></Box></Grid>)}</Grid>
      {!compact && <Stack direction="row" flexWrap="wrap" gap={.8} sx={{mt:1.5}}>{pulse.map(([label,key,slug])=><Chip key={key} size="small" color={(key==='criticalExceptions'||key==='borderDelays')&&p[key]?'error':p[key]?'warning':'default'} variant={p[key]?'filled':'outlined'} label={`${label} ${p[key]||0}`} onClick={()=>nav(`/fleet/operations-control-tower/${slug}`)} sx={{cursor:'pointer'}}/>)}</Stack>}
      <Alert severity={attention ? 'warning' : 'success'} sx={{mt:1.5}}>{attention ? `${attention} item${attention === 1 ? '' : 's'} need attention.` : 'No operational holds or critical exceptions.'}</Alert>
    </CardContent>
  </Card>;
}
