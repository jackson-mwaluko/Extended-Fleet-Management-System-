import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Divider, Grid, LinearProgress, Skeleton, Stack, Tab, Tabs, Typography, Dialog, DialogTitle, DialogContent, DialogActions, FormControl, InputLabel, Select, MenuItem, TextField, IconButton, Tooltip } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import AddLinkIcon from '@mui/icons-material/AddLinkOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';

import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useToast } from '../../context/ToastContext.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, softCard } from './_ui.jsx';
import { useDelayedLoading } from '../../components/common/pageLoad.jsx';
import { alpha } from '@mui/material/styles';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';

const statusColor = (s) => s === 'READY' ? 'success' : s === 'WARNING' ? 'warning' : 'error';
const money = (v) => `TZS ${Number(v || 0).toLocaleString()}`;
const dt = (v, lang='en') => v ? new Date(v).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : '—';
const name = (x) => x ? [x.firstName, x.middleName, x.lastName].filter(Boolean).join(' ') : '—';

export default function Vehicle360() {
  const { id } = useParams(); const navigate = useNavigate(); const auth = useAuth(); const user = auth?.user; const { can } = useFleetPermissions(user); const { toast } = useToast(); const confirm = useConfirm(); const { lang, tStatus } = useI18n(); const L=(text)=>fleetDriverText(lang,text); const C=(code)=>fleetDriverCode(lang,code,String(code||'').replace(/_/g,' '));
  const { data, loading, error, refresh } = useApiData(`/fleet/vehicles/${id}/360`);
  const [tab, setTab] = useState(0);
  const [techDialog, setTechDialog] = useState(false); const [catalog, setCatalog] = useState([]); const [techForm, setTechForm] = useState({ assetId: '', role: 'GPS_TRACKER', status: 'ONLINE', lastTelemetryAt: '' }); const [techBusy, setTechBusy] = useState(false);
  const showSkeleton = useDelayedLoading(loading && !data, 280);
  const canManageTechnology = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(user?.role) || can('fleet.technology.manage');
  const openTech = async () => {
    setTechBusy(true);
    try { const { data: r } = await api.get(`/fleet/vehicles/${id}/technology-catalog`, { _silent: true }); setCatalog(r.data || []); setTechDialog(true); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not load ICT asset catalogue')); } finally { setTechBusy(false); }
  };
  const linkTech = async () => {
    if (!techForm.assetId) return; setTechBusy(true);
    try { await api.post(`/fleet/vehicles/${id}/technology/${techForm.assetId}/link`, { fleetTechnologyRole: techForm.role, technologyStatus: techForm.status, lastTelemetryAt: techForm.lastTelemetryAt || null }, { _silent: true }); toast.success(L('ICT asset linked to truck')); setTechDialog(false); setTechForm({ assetId: '', role: 'GPS_TRACKER', status: 'ONLINE', lastTelemetryAt: '' }); await refresh(); }
    catch (e) { toast.error(e.response?.data?.message || L('Could not link ICT asset')); } finally { setTechBusy(false); }
  };
  const updateTech = async (assetId, patch) => { try { await api.patch(`/fleet/vehicles/${id}/technology/${assetId}`, patch, { _silent: true }); await refresh(); } catch (e) { toast.error(e.response?.data?.message || L('Could not update device')); } };
  const unlinkTech = async (assetId) => { if (!(await confirm({ title: L('Unlink this ICT asset from the truck?'), message: L('The asset stays in ICT; it is just no longer linked to this truck.'), confirmLabel: L('Unlink'), tone: 'danger' }))) return; try { await api.delete(`/fleet/vehicles/${id}/technology/${assetId}/link`, { _silent: true }); toast.success(L('ICT asset unlinked')); await refresh(); } catch (e) { toast.error(e.response?.data?.message || L('Could not unlink device')); } };
  const sections = ['Overview', 'Readiness', 'Trip & Driver', 'Compliance', 'Workshop & Fuel', 'ICT Technology', 'Timeline'];
  const truckComplianceItems = useMemo(() => data?.compliance?.vehicle?.items || [], [data]);
  const trailerComplianceItems = useMemo(() => data?.compliance?.trailer?.items || [], [data]);
  if (loading && !data && !error) {
    return showSkeleton ? (
      <Box sx={pageSx}>
        <Card sx={{ ...softCard, mb: 2 }}><CardContent><Skeleton variant="rounded" height={72} sx={{ borderRadius: 2 }} /></CardContent></Card>
        <Stack spacing={1.5}>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="rounded" height={120} sx={{ borderRadius: 3 }} animation="wave" />)}</Stack>
      </Box>
    ) : null;
  }
  if (error && !data) {
    return (
      <Box sx={{ py: 6, textAlign: 'center' }}>
        <Typography variant="h6" fontWeight={800} gutterBottom>Unable to load this page.</Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>{error}</Typography>
        <Stack direction="row" spacing={1} justifyContent="center">
          <Button variant="contained" onClick={() => refresh()}>Try again</Button>
          <Button variant="outlined" onClick={() => window.location.reload()}>Reload page</Button>
        </Stack>
      </Box>
    );
  }
  const r = data.readiness || {}; const v = data.vehicle || {}; const driver = data.driver; const trip = data.activeTrip;
  return <Box sx={pageSx}>
    <Card sx={{ ...softCard, mb: 2 }}>
      <CardContent sx={{ py: 1.35, px: { xs: 1.5, md: 2 }, '&:last-child': { pb: 1.35 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }}>
          <Stack direction="row" spacing={1.15} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Avatar
              src={v.primaryPhotoUrl || undefined}
              variant="rounded"
              sx={{ width: 44, height: 44, bgcolor: 'primary.main', borderRadius: 2 }}
            >
              <LocalShippingIcon sx={{ fontSize: 22 }} />
            </Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={0.65} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="subtitle1" fontWeight={900} letterSpacing="-0.02em" lineHeight={1.2}>
                  {v.registrationNumber}
                </Typography>
                <Chip size="small" color={statusColor(r.status)} label={C(r.status || 'UNKNOWN')} sx={{ height: 22, fontWeight: 700 }} />
                <Chip size="small" variant="outlined" label={`${L('Fleet')}: ${C(v.status)}`} sx={{ height: 22, fontWeight: 600 }} />
              </Stack>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.15 }}>
                {[v.make, v.model].filter(Boolean).join(' ') || L('Truck 360')}
                {' · '}{L('Odometer')} {Number(v.currentOdometer || 0).toLocaleString()} km
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: { xs: '100%', sm: 'auto' } }}>
            <Box sx={{ flex: 1, minWidth: { sm: 128 }, maxWidth: 160 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                <Typography variant="caption" color="text.secondary" fontWeight={700}>{L('Readiness')}</Typography>
                <Typography variant="caption" fontWeight={800}>{r.score ?? 0}/100</Typography>
              </Stack>
              <LinearProgress
                variant="determinate"
                value={r.score || 0}
                color={statusColor(r.status)}
                sx={{ height: 6, borderRadius: 4, mt: 0.35, bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }}
              />
            </Box>
            <Button
              size="small"
              variant="outlined"
              endIcon={<OpenInNewIcon sx={{ fontSize: 16 }} />}
              onClick={() => navigate(`/fleet/vehicles/${id}`)}
              sx={{ borderRadius: 2, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              {L('Fleet record')}
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
    <Tabs value={tab} onChange={(_e,vv)=>setTab(vv)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2 }}>{sections.map((x,i)=><Tab key={x} label={L(x)} value={i}/>)}</Tabs>

    {tab===0 && <Grid container spacing={2}>
      {[[L('Driver'), driver?.displayName || L('Not assigned')], [L('Permanent TC'), name(data.coordinator?.permanent)], [L('Operational TC'), name(data.coordinator?.operational)], [L('Trailer'), data.trailer?.registrationNumber || L('Not hooked')], [L('Current Trip'), trip?.number || L('No active trip')], [L('Route'), trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : '—'], [L('Fuel history'), `${Number(data.history?.fuel?.litres || 0).toLocaleString()} L`], [L('Fuel cost'), money(data.history?.fuel?.cost)]].map(([l,val])=><Grid item xs={12} sm={6} md={3} key={l}><Card sx={{height:'100%'}}><CardContent><Typography variant="caption" color="text.secondary">{l}</Typography><Typography fontWeight={800}>{val}</Typography></CardContent></Card></Grid>)}
    </Grid>}

    {tab===1 && <Card><CardContent><Stack direction="row" spacing={1} alignItems="center" sx={{mb:1}}><FactCheckIcon color={statusColor(r.status)}/><Typography variant="h6" fontWeight={850}>{L('Operational Readiness')}</Typography></Stack>
      {r.eligible ? <Alert severity={r.warnings?.length ? 'warning':'success'} sx={{mb:1.5}}>{r.warnings?.length ? L('Truck is operable with warnings.') : L('Truck is ready for operation.')}</Alert> : <Alert severity="error" sx={{mb:1.5}}>{L('Trip dispatch is blocked until the issues below are cleared.')}</Alert>}
      {[...(r.blockers||[]), ...(r.warnings||[])].filter((x) => !/ICT/i.test(`${x.owner || ''} ${x.source || ''}`)).map((x,i)=><Box key={`${x.source}-${x.code}-${i}`}><Stack direction="row" spacing={1.5} sx={{py:1.2}}><Chip size="small" color={x.blocksTrip?'error':'warning'} label={x.owner || x.source}/><Box><Typography variant="subtitle2" fontWeight={800}>{x.title}</Typography><Typography variant="body2" color="text.secondary">{x.reason}</Typography></Box></Stack>{i < (r.blockers?.length||0)+(r.warnings?.length||0)-1 && <Divider/>}</Box>)}
    </CardContent></Card>}

    {tab===2 && <Grid container spacing={2}><Grid item xs={12} md={6}><Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><PersonIcon/><Typography variant="h6" fontWeight={850}>{L('Driver')}</Typography></Stack><Typography sx={{mt:1}} fontWeight={800}>{driver?.displayName || L('No driver assigned')}</Typography><Typography variant="body2">{L('Phone number')}: {driver?.operationalPhone || driver?.employee?.personalPhone || '—'}</Typography><Typography variant="body2">{L('Licence')}: {driver?.licenceNumber || '—'}</Typography>{driver?.id && <Button sx={{mt:1}} size="small" onClick={()=>navigate(`/fleet/drivers/${driver.id}/360`)}>{L('Driver 360')}</Button>}</CardContent></Card></Grid><Grid item xs={12} md={6}><Card><CardContent><Typography variant="h6" fontWeight={850}>{L('Current trip')}</Typography>{trip ? <><Typography fontWeight={800}>{trip.number}</Typography><Typography variant="body2">{trip.origin || '—'} → {trip.destination || '—'}</Typography><Typography variant="body2">{L('Status')}: {tStatus(trip.status)}</Typography><Typography variant="body2">{L('Expected arrival')}: {dt(trip.expectedArrival, lang)}</Typography><Button sx={{mt:1}} size="small" onClick={()=>navigate(`/fleet/trips/${trip.id}/updates`)}>{L('Open trip')}</Button></> : <Typography color="text.secondary">{L('No active trip.')}</Typography>}</CardContent></Card></Grid></Grid>}

    {tab===3 && <Grid container spacing={2}>
      {[{title:`${L('Truck Compliance')} · ${v.registrationNumber}`,items:truckComplianceItems,summary:data.compliance?.vehicle},{title:`${L('Trailer Compliance')} · ${data.trailer?.registrationNumber || L('No trailer')}`,items:trailerComplianceItems,summary:data.compliance?.trailer}].map((section)=><Grid item xs={12} md={6} key={section.title}><Card sx={{height:'100%'}}><CardContent><Stack direction="row" justifyContent="space-between" alignItems="center" sx={{mb:1}}><Typography variant="h6" fontWeight={850}>{section.title}</Typography>{section.summary&&<Chip size="small" color={section.summary.overallStatus==='COMPLIANT'?'success':section.summary.overallStatus==='EXPIRING'?'warning':'error'} label={`${section.summary.compliancePercent ?? 0}% · ${C(section.summary.overallStatus)}`}/>}</Stack>{section.items.length ? section.items.map((x,i)=><Box key={x.kind || i}><Stack direction="row" justifyContent="space-between" spacing={2} sx={{py:1}}><Box><Typography fontWeight={750}>{x.label || x.kind}</Typography><Typography variant="caption" color="text.secondary">{L('Expiry')}: {x.document?.expiryDate ? new Date(x.document.expiryDate).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : undefined) : L('Not recorded')}{x.daysLeft != null ? ` · ${x.daysLeft} ${L('day(s)')}` : ''}</Typography></Box><Chip size="small" color={['EXPIRED','MISSING'].includes(x.status)?'error':x.status==='EXPIRING'?'warning':'success'} label={C(x.status)}/></Stack>{i<section.items.length-1&&<Divider/>}</Box>) : <Typography color="text.secondary">{L('No compliance register entries available.')}</Typography>}</CardContent></Card></Grid>)}
    </Grid>}

    {tab===4 && <Grid container spacing={2}><Grid item xs={12} md={7}><Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><BuildIcon/><Typography variant="h6" fontWeight={850}>{L('Workshop History')}</Typography></Stack>{(data.history?.maintenance||[]).slice(0,10).map((j,i)=><Box key={j.id}><Stack direction="row" justifyContent="space-between" sx={{py:1}}><Box><Typography fontWeight={750}>{j.jobNumber}</Typography><Typography variant="caption" color="text.secondary">{j.description || j.diagnosis || L('Workshop job')}</Typography></Box><Stack direction="row" spacing={0.5}>{j.costResponsibility&&<Chip size="small" variant="outlined" label={C(j.costResponsibility)}/>}<Chip size="small" label={C(j.status)}/></Stack></Stack>{i<Math.min(9,(data.history?.maintenance||[]).length-1)&&<Divider/>}</Box>)}</CardContent></Card></Grid><Grid item xs={12} md={5}><Card><CardContent><Typography variant="h6" fontWeight={850}>{L('Fuel')}</Typography><Typography variant="h4" fontWeight={900}>{Number(data.history?.fuel?.litres||0).toLocaleString()} L</Typography><Typography color="text.secondary">{L('Recent recorded transactions')}</Typography><Typography sx={{mt:1}} fontWeight={800}>{money(data.history?.fuel?.cost)}</Typography></CardContent></Card></Grid></Grid>}

    {tab===5 && <Card><CardContent><Stack direction={{xs:'column',sm:'row'}} spacing={1} alignItems={{sm:'center'}} justifyContent="space-between" sx={{mb:1}}><Stack direction="row" spacing={1} alignItems="center"><DevicesIcon/><Typography variant="h6" fontWeight={850}>{L('ICT / Tracking Technology')}</Typography></Stack>{canManageTechnology && <Button size="small" variant="contained" startIcon={<AddLinkIcon/>} disabled={techBusy} onClick={openTech}>{L('Link ICT Asset')}</Button>}</Stack>{(data.technology||[]).length ? data.technology.map((a,i)=><Box key={a.id}><Stack direction={{xs:'column',sm:'row'}} spacing={1.5} alignItems={{sm:'center'}} sx={{py:1.1}}><Box sx={{flex:1}}><Typography fontWeight={800}>{a.assetCode} · {a.name}</Typography><Typography variant="caption" color="text.secondary">{a.fleetTechnologyRole || L('Vehicle technology')} · {L('Last telemetry')} {dt(a.lastTelemetryAt, lang)}</Typography></Box>{canManageTechnology ? <Stack direction="row" spacing={1} alignItems="center"><FormControl size="small" sx={{minWidth:125}}><Select value={a.technologyStatus || 'UNKNOWN'} onChange={(e)=>updateTech(a.id,{technologyStatus:e.target.value,lastTelemetryAt:e.target.value==='ONLINE'?new Date().toISOString():a.lastTelemetryAt})}><MenuItem value="ONLINE">{L('Online')}</MenuItem><MenuItem value="DEGRADED">{L('Degraded')}</MenuItem><MenuItem value="OFFLINE">{L('Offline')}</MenuItem><MenuItem value="UNKNOWN">{L('Unknown')}</MenuItem></Select></FormControl><Tooltip title={L('Unlink from truck')}><IconButton size="small" color="error" onClick={()=>unlinkTech(a.id)}><LinkOffIcon fontSize="small"/></IconButton></Tooltip></Stack> : <Chip size="small" color={a.technologyStatus==='ONLINE'?'success':a.technologyStatus==='OFFLINE'?'error':'warning'} label={C(a.technologyStatus || 'UNKNOWN')}/>}</Stack>{i<data.technology.length-1&&<Divider/>}</Box>) : <Alert severity="info">{L('No tracking device is linked to this truck yet. ICT tracking is still being rolled out and does not hold dispatch.')}</Alert>}</CardContent></Card>}

    {tab===6 && <Card><CardContent><Stack direction="row" spacing={1} alignItems="center" sx={{mb:1}}><TimelineIcon/><Typography variant="h6" fontWeight={850}>{L('Unified Timeline')}</Typography></Stack>{(data.history?.timeline||[]).map((x,i)=><Box key={`${x.module}-${x.type}-${i}`}><Stack direction="row" spacing={1.5} sx={{py:1.15}}><Chip size="small" variant="outlined" label={x.module}/><Box sx={{flex:1}}><Typography fontWeight={750}>{x.title}</Typography><Typography variant="body2" color="text.secondary">{x.detail}</Typography><Typography variant="caption" color="text.disabled">{dt(x.at, lang)}</Typography></Box>{x.link&&<Button size="small" onClick={()=>navigate(x.link)}>{L('Open')}</Button>}</Stack>{i<(data.history?.timeline||[]).length-1&&<Divider/>}</Box>)}</CardContent></Card>}
    <Box sx={{mt:2}}><OperationalThread entityType="VEHICLE" entityId={v.id} companyId={v.companyId} sourceModule="FLEET" title={L('Truck operational conversation')} /></Box>
    <Dialog open={techDialog} onClose={()=>setTechDialog(false)} maxWidth="sm" fullWidth>
      <DialogTitle>{L('Link ICT Technology to')} {v.registrationNumber}</DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{mb:2}}>{L('Link a GPS tracker, telematics unit, dash camera, driver tablet or other ICT asset. This does not duplicate the ICT asset record; Truck 360 references the same authoritative asset.')}</Alert>
        <Stack spacing={2}>
          <FormControl size="small" fullWidth><InputLabel>{L('ICT asset')}</InputLabel><Select label={L('ICT asset')} value={techForm.assetId} onChange={(e)=>setTechForm(f=>({...f,assetId:e.target.value}))}>{catalog.map(a=><MenuItem key={a.id} value={a.id}>{a.assetCode} · {a.name}{a.linkedVehicleId ? ` · ${L('already linked here')}` : ''}</MenuItem>)}</Select></FormControl>
          <FormControl size="small" fullWidth><InputLabel>{L('Vehicle technology role')}</InputLabel><Select label={L('Vehicle technology role')} value={techForm.role} onChange={(e)=>setTechForm(f=>({...f,role:e.target.value}))}><MenuItem value="GPS_TRACKER">{L('GPS Tracker')}</MenuItem><MenuItem value="TRACKING_UNIT">{L('Tracking / Telematics Unit')}</MenuItem><MenuItem value="DASH_CAMERA">{L('Dash Camera')}</MenuItem><MenuItem value="DRIVER_TABLET">{L('Driver Tablet')}</MenuItem><MenuItem value="SIM_MODEM">{L('SIM / Data Modem')}</MenuItem><MenuItem value="OTHER">{L('Other Vehicle Technology')}</MenuItem></Select></FormControl>
          <FormControl size="small" fullWidth><InputLabel>{L('Technology status')}</InputLabel><Select label={L('Technology status')} value={techForm.status} onChange={(e)=>setTechForm(f=>({...f,status:e.target.value}))}><MenuItem value="ONLINE">{L('Online')}</MenuItem><MenuItem value="DEGRADED">{L('Degraded')}</MenuItem><MenuItem value="OFFLINE">{L('Offline')}</MenuItem><MenuItem value="UNKNOWN">{L('Unknown')}</MenuItem></Select></FormControl>
          <TextField size="small" type="datetime-local" label={L('Last telemetry (optional)')} InputLabelProps={{shrink:true}} value={techForm.lastTelemetryAt} onChange={(e)=>setTechForm(f=>({...f,lastTelemetryAt:e.target.value}))}/>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={()=>setTechDialog(false)}>{L('Cancel')}</Button><Button variant="contained" onClick={linkTech} disabled={!techForm.assetId||techBusy}>{L('Link Asset')}</Button></DialogActions>
    </Dialog>
  </Box>;
}
