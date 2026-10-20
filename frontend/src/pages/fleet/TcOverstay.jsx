import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Autocomplete, Grid, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AddIcon from '@mui/icons-material/AddOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { EmptyState, StatCard } from '../../components/common/ui.jsx';
import { PageHero, pageSx } from './_ui.jsx';
import { pretty } from './_shared.js';
import { overstayLine, overstayMeta } from '../../components/fleet/OverstayBadge.jsx';

const TYPES = ['BORDER','LOADING','DESTINATION','OFFLOADING','WORKSHOP','IDLE_NO_MOVEMENT','DOCUMENTS','CUSTOMER_DELAY','OTHER'];
const empty = { vehicleId:'', tripId:'', category:'BORDER', location:'', startedAt:'', expectedClearAt:'', reason:'', notes:'' };
const dt = (v) => v ? new Date(v).toLocaleString() : '—';
const softCard = { borderRadius:4,border:'1px solid',borderColor:(t)=>alpha(t.palette.divider,.72),boxShadow:(t)=>`0 14px 34px -22px ${alpha(t.palette.common.black,.4)}`,backgroundImage:'none' };

export default function TcOverstay() {
  const { toast } = useToast();
  const [data,setData] = useState(null); const [loading,setLoading] = useState(true); const [tab,setTab] = useState(0);
  const [open,setOpen] = useState(false); const [form,setForm] = useState(empty); const [saving,setSaving] = useState(false);
  const [resolveRow,setResolveRow] = useState(null); const [resolutionNotes,setResolutionNotes] = useState('');

  const load = useCallback(async()=>{ setLoading(true); try { const r=await api.get('/fleet/my-fleet/overstay-records'); setData(r.data?.data || null); } catch(e){ toast.error(e.response?.data?.message || 'Could not load overstay register'); } finally { setLoading(false); } },[toast]);
  useEffect(()=>{load();},[load]);

  const deskRows = useMemo(()=>data?.deskRows || [],[data]);
  const trucks = data?.trucks || [];
  const selectedTruck = trucks.find((x)=>x.id===form.vehicleId);
  const activeTrip = (data?.detected || []).find((x)=>x.vehicleId===form.vehicleId);
  useEffect(()=>{ if(form.vehicleId && !form.tripId && activeTrip?.tripId) setForm((f)=>({...f,tripId:activeTrip.tripId})); },[form.vehicleId,form.tripId,activeTrip]);

  const submit = async()=>{
    if(!form.vehicleId) return toast.error('Select a truck');
    if(!form.reason.trim()) return toast.error('Enter the overstay reason');
    setSaving(true); try { await api.post('/fleet/my-fleet/overstay-records',{...form,tripId:form.tripId||undefined,startedAt:form.startedAt||undefined,expectedClearAt:form.expectedClearAt||undefined},{_silent:true}); toast.success('Overstay record added'); setOpen(false); setForm(empty); await load(); } catch(e){ toast.error(e.response?.data?.message || 'Could not add overstay record'); } finally{setSaving(false);}
  };
  const resolve = async()=>{ if(!resolveRow)return; setSaving(true); try{await api.post(`/fleet/my-fleet/overstay-records/${resolveRow.id}/resolve`,{resolutionNotes},{_silent:true});toast.success('Overstay record resolved');setResolveRow(null);setResolutionNotes('');await load();}catch(e){toast.error(e.response?.data?.message||'Could not resolve overstay');}finally{setSaving(false);}};

  if(loading&&!data) return <Box sx={pageSx}><PageHero title="My Truck Overstay" icon={HourglassTopIcon}/><LinearProgress/></Box>;
  const records=data?.records||[]; const openRows=records.filter((r)=>r.status==='OPEN'); const closedRows=records.filter((r)=>r.status!=='OPEN');

  return <Box sx={pageSx}>
    <PageHero title="My Truck Overstay" icon={HourglassTopIcon} subtitle="Record and follow up real operational overstay cases for your trucks, while keeping FleetOps automatic route-overstay detection visible beside them." action={<Stack direction="row" spacing={1}><Button variant="outlined" startIcon={<RefreshIcon/>} onClick={load}>Refresh</Button><Button variant="contained" startIcon={<AddIcon/>} onClick={()=>{setForm({...empty,startedAt:new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)});setOpen(true);}}>Add Overstay Record</Button></Stack>}/>

    <Grid container spacing={1.5} sx={{mb:2}}>
      <Grid item xs={6} md={3}><StatCard label="Open records" value={data?.summary?.open||0} icon={HourglassTopIcon} color={(data?.summary?.open||0)?'error':'success'}/></Grid>
      <Grid item xs={6} md={3}><StatCard label="System detected" value={data?.summary?.detected||0} icon={HourglassTopIcon} color={(data?.summary?.detected||0)?'error':'success'}/></Grid>
      <Grid item xs={6} md={3}><StatCard label="Approaching" value={data?.summary?.approaching||0} icon={HourglassTopIcon} color={(data?.summary?.approaching||0)?'warning':'success'}/></Grid>
      <Grid item xs={6} md={3}><StatCard label="Resolved" value={data?.summary?.resolved||0} icon={CheckCircleIcon} color="success"/></Grid>
    </Grid>

    <Card sx={{...softCard,mb:2}}><Tabs value={tab} onChange={(_,v)=>setTab(v)} variant="scrollable"><Tab label={`Open Register (${openRows.length})`}/><Tab label={`System Detected (${(data?.detected||[]).length})`}/><Tab label={`Resolved (${closedRows.length})`}/></Tabs></Card>

    {tab===0&&<Stack spacing={1.2}>{!openRows.length?<Card sx={softCard}><EmptyState icon={HourglassTopIcon} title="No open overstay records" subtitle="Use Add Overstay Record when one of your trucks is delayed at a border, loading point, destination, offloading point, workshop or another operational location."/></Card>:openRows.map((r)=><Card sx={softCard} key={r.id}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1.5}><Box><Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap alignItems="center"><Typography variant="h6" fontWeight={950}>{r.truck} · {r.trailer}</Typography><Chip size="small" color="error" label={pretty(r.category)}/><Chip size="small" variant="outlined" label="OPEN"/></Stack><Typography variant="body2" fontWeight={800} sx={{mt:.7}}>{r.reason}</Typography><Typography variant="body2" color="text.secondary">{r.location || 'Location not specified'} · Started {dt(r.startedAt)}</Typography>{r.trip&&<Typography variant="caption" color="text.secondary">Safari {r.trip.number} · {r.trip.origin||'—'} → {r.trip.destination||'—'}</Typography>}{r.expectedClearAt&&<Typography variant="caption" display="block" color="warning.main" fontWeight={800}>Expected clear: {dt(r.expectedClearAt)}</Typography>}{r.notes&&<Typography variant="body2" sx={{mt:.7}}>{r.notes}</Typography>}</Box><Button variant="contained" color="success" startIcon={<CheckCircleIcon/>} onClick={()=>setResolveRow(r)} sx={{alignSelf:{xs:'stretch',md:'flex-start'}}}>Resolve</Button></Stack></CardContent></Card>)}</Stack>}

    {tab===1&&<Stack spacing={1.2}>{!(data?.detected||[]).length?<Card sx={softCard}><EmptyState title="No system-detected route overstay" subtitle="Automatic overstay appears here when a route has an overstay policy and a safari reaches its warning or limit."/></Card>:(data.detected||[]).map((r)=>{const m=overstayMeta(r.overstay.status);return <Card sx={softCard} key={r.tripId}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1}><Box><Stack direction="row" spacing={.7} alignItems="center" flexWrap="wrap" useFlexGap><Typography variant="h6" fontWeight={950}>{r.truck}</Typography><Chip size="small" color={m.color} label={m.label}/><Chip size="small" variant="outlined" label={r.tripNumber}/></Stack><Typography variant="body2" sx={{mt:.6}}>{r.route}</Typography><Typography variant="caption" color="text.secondary">{overstayLine(r.overstay)}</Typography>{r.overstay.reason&&<Typography variant="caption" display="block">Driver reason: {pretty(r.overstay.reason)}</Typography>}</Box></Stack></CardContent></Card>})}</Stack>}

    {tab===2&&<Stack spacing={1.2}>{!closedRows.length?<Card sx={softCard}><EmptyState title="No resolved overstay records"/></Card>:closedRows.map((r)=><Card sx={softCard} key={r.id}><CardContent><Typography fontWeight={950}>{r.truck} · {r.trailer}</Typography><Stack direction="row" spacing={.6} sx={{my:.6}}><Chip size="small" label={pretty(r.category)}/><Chip size="small" color="success" label={pretty(r.status)}/></Stack><Typography variant="body2">{r.reason}</Typography><Typography variant="caption" color="text.secondary">Started {dt(r.startedAt)} · Resolved {dt(r.resolvedAt)}</Typography>{r.resolutionNotes&&<Typography variant="body2" sx={{mt:.6}}>Resolution: {r.resolutionNotes}</Typography>}</CardContent></Card>)}</Stack>}

    <Dialog open={open} onClose={()=>setOpen(false)} maxWidth="sm" fullWidth PaperProps={{sx:{borderRadius:4}}}><DialogTitle fontWeight={950}>Add Overstay Record</DialogTitle><DialogContent><Alert severity="info" sx={{mb:2,borderRadius:2.5}}>Only trucks currently under your responsibility can be selected. If the truck has an active safari, FleetOps links it automatically.</Alert><Grid container spacing={1.5}>
      <Grid item xs={12}>
        {/* Type to search by truck, trailer or driver name. */}
        <Autocomplete
          options={trucks}
          value={selectedTruck || null}
          onChange={(_e, t)=>setForm((f)=>({...f,vehicleId:t?.id||'',tripId:''}))}
          getOptionLabel={(t)=>t?.registrationNumber||''}
          isOptionEqualToValue={(a,b)=>a.id===b.id}
          filterOptions={(opts,{inputValue})=>{ const q=inputValue.toLowerCase().replace(/\s+/g,''); if(!q) return opts; return opts.filter((t)=>[t.registrationNumber,t.trailer,t.driverName].some((v)=>String(v||'').toLowerCase().replace(/\s+/g,'').includes(q))); }}
          renderOption={(props,t)=><li {...props} key={t.id}><Box><Typography fontWeight={800}>{t.registrationNumber}{t.trailer?` · ${t.trailer}`:''}</Typography><Typography variant="caption" color="text.secondary">{t.driverName||'No driver assigned'}</Typography></Box></li>}
          noOptionsText="No truck, trailer or driver matches"
          renderInput={(params)=><TextField {...params} label="Truck" placeholder="Search truck, trailer or driver…"/>}
        />
      </Grid>
      <Grid item xs={12} sm={6}><TextField select fullWidth label="Overstay type" value={form.category} onChange={(e)=>setForm((f)=>({...f,category:e.target.value}))}>{TYPES.map((x)=><MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
      <Grid item xs={12} sm={6}><TextField fullWidth label="Location" value={form.location} onChange={(e)=>setForm((f)=>({...f,location:e.target.value}))}/></Grid>
      <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Started at" InputLabelProps={{shrink:true}} value={form.startedAt} onChange={(e)=>setForm((f)=>({...f,startedAt:e.target.value}))}/></Grid>
      <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Expected clear" InputLabelProps={{shrink:true}} value={form.expectedClearAt} onChange={(e)=>setForm((f)=>({...f,expectedClearAt:e.target.value}))}/></Grid>
      <Grid item xs={12}><TextField fullWidth required label="Reason" value={form.reason} onChange={(e)=>setForm((f)=>({...f,reason:e.target.value}))}/></Grid>
      <Grid item xs={12}><TextField fullWidth multiline minRows={3} label="Follow-up notes" value={form.notes} onChange={(e)=>setForm((f)=>({...f,notes:e.target.value}))}/></Grid>
      {selectedTruck&&activeTrip&&<Grid item xs={12}><Alert severity="success" sx={{borderRadius:2.5}} icon={<LocalShippingIcon/>}>Active safari {activeTrip.tripNumber} will be linked automatically.</Alert></Grid>}
    </Grid></DialogContent><DialogActions sx={{p:2}}><Button onClick={()=>setOpen(false)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={submit}>{saving?'Saving…':'Add Record'}</Button></DialogActions></Dialog>

    <Dialog open={!!resolveRow} onClose={()=>setResolveRow(null)} maxWidth="xs" fullWidth PaperProps={{sx:{borderRadius:4}}}><DialogTitle fontWeight={950}>Resolve Overstay</DialogTitle><DialogContent><Typography variant="body2" sx={{mb:1.5}}>{resolveRow?.truck} · {pretty(resolveRow?.category)}</Typography><TextField autoFocus fullWidth multiline minRows={3} label="Resolution / what cleared the delay" value={resolutionNotes} onChange={(e)=>setResolutionNotes(e.target.value)}/></DialogContent><DialogActions sx={{p:2}}><Button onClick={()=>setResolveRow(null)}>Cancel</Button><Button variant="contained" color="success" disabled={saving} onClick={resolve}>Mark Resolved</Button></DialogActions></Dialog>
  </Box>;
}
