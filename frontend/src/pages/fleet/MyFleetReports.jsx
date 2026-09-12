import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import AddIcon from '@mui/icons-material/AddOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx, PageHero } from './_ui.jsx';
import { pretty } from './_shared.js';

const TABS = ['OVERVIEW', 'DRIVERS', 'FINES', 'MILEAGE', 'EXPENSES', 'OVERSTAY', 'ROUTES', 'SAFARIS'];
const FINE_CATEGORIES = ['OVERSPEEDING', 'OVERLOADING', 'PARKING', 'DOCUMENTATION', 'DANGEROUS_DRIVING', 'WEIGHBRIDGE', 'PERMIT', 'OTHER'];
const n = (v, d = 0) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: d });
const money = (v, c = 'TZS') => `${c} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dt = (v) => v ? new Date(v).toLocaleString() : '—';
const softCard = { borderRadius: 4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, .72), boxShadow: (t) => `0 12px 30px -20px ${alpha(t.palette.common.black,.35)}`, backgroundImage: 'none' };
const esc = (v) => String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const scoreColor = (score) => score == null ? 'default' : score >= 85 ? 'success' : score >= 70 ? 'primary' : score >= 55 ? 'warning' : 'error';
const scoreText = (score) => score == null ? 'No data' : `${score}/100`;

function Stat({ label, value, sub, icon, color='primary' }) {
  return <Card sx={{...softCard,height:'100%'}}><CardContent sx={{p:1.4,'&:last-child':{pb:1.4}}}><Stack direction="row" spacing={1.1} alignItems="center"><Box sx={{width:34,height:34,borderRadius:2.25,display:'grid',placeItems:'center',color:`${color}.main`,bgcolor:(t)=>alpha(t.palette[color].main,.12),flexShrink:0,'& svg':{fontSize:18}}}>{icon}</Box><Box minWidth={0}><Typography variant="caption" color="text.secondary" fontWeight={750} sx={{fontSize:11}}>{label}</Typography><Typography fontWeight={900} sx={{fontSize:17,lineHeight:1.25}} noWrap>{value}</Typography>{sub&&<Typography variant="caption" color="text.secondary" noWrap display="block" sx={{fontSize:11}}>{sub}</Typography>}</Box></Stack></CardContent></Card>;
}

function TableShell({ headers, children }) {
  return <Box sx={{overflowX:'auto',border:'1px solid',borderColor:'divider',borderRadius:3}}><Box component="table" sx={{width:'100%',borderCollapse:'collapse',minWidth:900,'th,td':{p:1.1,borderBottom:'1px solid',borderColor:'divider',textAlign:'left',fontSize:12,verticalAlign:'top'},th:{bgcolor:'action.hover',fontWeight:900,color:'text.secondary',whiteSpace:'nowrap'}}}><Box component="thead"><Box component="tr">{headers.map(h=><Box component="th" key={h}>{h}</Box>)}</Box></Box><Box component="tbody">{children}</Box></Box></Box>;
}

export default function MyFleetReports() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const initialTab = TABS.includes(String(params.get('tab') || '').toUpperCase()) ? String(params.get('tab')).toUpperCase() : 'OVERVIEW';
  const [tab, setTab] = useState(initialTab);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [insights, setInsights] = useState(null);
  const [fleet, setFleet] = useState(null);
  const [safari, setSafari] = useState(null);
  const [fineOpen, setFineOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fine, setFine] = useState({ vehicleId:'', category:'OVERSPEEDING', authority:'', controlNumber:'', amount:'', fineDate:new Date().toISOString().slice(0,10), location:'', description:'' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const from = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0,10);
      const [a,b,c] = await Promise.all([
        api.get(`/fleet/my-fleet/insights?days=${days}`), api.get('/fleet/my-fleet'), api.get(`/fleet/my-fleet/safari-report?from=${from}`),
      ]);
      setInsights(a.data?.data || null); setFleet(b.data?.data || null); setSafari(c.data?.data || null);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load My Fleet Reports'); }
    finally { setLoading(false); }
  }, [days, toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const requested = String(params.get('tab') || 'OVERVIEW').toUpperCase(); if (TABS.includes(requested) && requested !== tab) setTab(requested); }, [params, tab]);

  const myRows = fleet?.rows || [];
  const selectedTruck = useMemo(() => myRows.find((r) => r.vehicle.id === fine.vehicleId), [myRows, fine.vehicleId]);
  const changeTab = (_, value) => { setTab(value); setParams(value === 'OVERVIEW' ? {} : { tab:value }); };

  const createFine = async () => {
    if (!fine.vehicleId || !fine.amount) return toast.error('Select your truck and enter the fine amount');
    setSaving(true);
    try {
      await api.post('/fleet/fines', {
        vehicleId: fine.vehicleId, trailerId: selectedTruck?.trailer?.id || null, driverId: selectedTruck?.driver?.id || null, tripId: selectedTruck?.trip?.id || null,
        category: fine.category, authority: fine.authority || null, controlNumber: fine.controlNumber || null, amount:Number(fine.amount), fineDate:fine.fineDate || null, location:fine.location || null, description:fine.description || null,
      }, { _silent:true });
      toast.success('Fine recorded for your truck'); setFineOpen(false); setFine((x)=>({...x,vehicleId:'',authority:'',controlNumber:'',amount:'',location:'',description:''})); await load(); setTab('FINES'); setParams({tab:'FINES'});
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record fine'); }
    finally { setSaving(false); }
  };

  const rowsForExport = () => {
    if (tab === 'DRIVERS') return { headers:['Driver','Truck','Trailer','Overall Score','Safety','Reliability','Post-trip compliance','Fuel','Delivery reconciliation','Completed safaris','Fines','Road Patrol findings','SHEQ/Fleet reports','Violations','Average tonnage variance %','Alerts'], rows:(insights?.driverScorecards||[]).map(r=>[r.driverName,r.truck,r.trailer,r.overallScore??'',r.safetyScore??'',r.reliabilityScore??'',r.inspectionScore??'',r.fuelScore??'',r.deliveryScore??'',r.completedTrips,r.fines,r.roadPatrolFindings,r.sheqFleetReports,r.violations,r.avgTonnageVariancePct??'',(r.alerts||[]).join(' | ')]) };
    if (tab === 'FINES') return { headers:['Truck','Trailer','Driver','Safari','Category','Date','Location','Amount','Status'], rows:(insights?.fines||[]).map(r=>[r.truck,r.trailer,r.driver,r.tripNumber,pretty(r.category),dt(r.fineDate),r.location,money(r.amount,r.currency),pretty(r.approvalStatus)]) };
    if (tab === 'MILEAGE') return { headers:['Truck','Mileage km','Odometer km','Fuel L','Fuel Cost','Km/L','Cost/Km'], rows:(insights?.mileage||[]).map(r=>[r.truck,r.distanceKm,r.currentOdometer,r.fuelLitres,money(r.fuelCost,insights.currency),r.kmPerLitre??'',r.costPerKm==null?'':money(r.costPerKm,insights.currency)]) };
    if (tab === 'EXPENSES') return { headers:['Truck','Safari','Category','Description','Amount','Status','Date'], rows:(insights?.expenses||[]).map(r=>[r.truck,r.tripNumber,pretty(r.category),r.description,money(r.amount,r.currency),pretty(r.status),dt(r.createdAt)]) };
    if (tab === 'OVERSTAY') return { headers:['Truck','Trailer','Safari','Route','Status','Started','Deadline','Hours Over','Reason'], rows:(insights?.overstay||[]).map(r=>[r.truck,r.trailer,r.tripNumber,r.route,pretty(r.status),dt(r.startedAt),dt(r.deadline),r.hoursOverstay,r.reason||'']) };
    if (tab === 'ROUTES') return { headers:['Route','Origin','Destination','Distance km','Safaris','Active','Refuel points','Overstay days'], rows:(insights?.routes||[]).map(r=>[r.name,r.origin,r.destination,r.distanceKm,r.safaris,r.activeSafaris,(r.refuelPoints||[]).map(p=>`${p.sequence}. ${p.locationName}${p.stationName?` (${p.stationName})`:''}`).join(' | '),r.overstayDays??'']) };
    return { headers:['Truck','Trailer','Driver','Safari','Route','Loaded','Border In','Border Out','Destination','Offloaded','Loaded t','Offloaded t','Difference t','Status'], rows:(safari?.rows||[]).map(r=>[r.truck,r.trailer,r.driver,r.tripNumber,`${r.origin||'—'} → ${r.destination||'—'}`,dt(r.loadedAt),dt(r.borderArrivalAt),dt(r.borderExitAt),dt(r.destinationArrivalAt),dt(r.offloadingCompletedAt||r.offloadingStartedAt),r.loadedTonnes??'',r.offloadedTonnes??'',r.tonnageDifference??'',pretty(r.status)]) };
  };
  const exportCsv = () => {
    const x=rowsForExport(); const csv=[x.headers,...x.rows].map(r=>r.map(csvEscape).join(',')).join('\n'); const blob=new Blob([csv],{type:'text/csv'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`TC-${tab.toLowerCase()}-${days}days.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const printReport = () => {
    const x=rowsForExport(); const w=window.open('','_blank'); if(!w)return toast.error('Allow pop-ups to print the report');
    w.document.write(`<!doctype html><html><head><title>TC ${esc(pretty(tab))} Report</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Arial;color:#172033}h1{font-size:22px;margin-bottom:4px}.muted{font-size:11px;color:#667085;margin-bottom:14px}table{width:100%;border-collapse:collapse;font-size:9px}th,td{border:1px solid #dfe3e8;padding:5px;text-align:left;vertical-align:top}th{background:#f3f6fa}</style></head><body><h1>Transport Coordinator — ${esc(pretty(tab))} Report</h1><div class="muted">${days}-day period · Generated ${esc(new Date().toLocaleString())} · Restricted to trucks currently under this TC's operational responsibility</div><table><thead><tr>${x.headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map(r=>`<tr>${r.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${x.headers.length}">No records.</td></tr>`}</tbody></table><script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body></html>`); w.document.close();
  };

  if (loading && !insights) return <Box sx={pageSx}><Typography variant="h5" fontWeight={950}>Fleet Intelligence</Typography><LinearProgress sx={{mt:2,borderRadius:4}}/></Box>;
  const s=insights?.summary||{};
  return <Box sx={pageSx}>
    <PageHero compact icon={AssessmentIcon} title="Fleet Intelligence" subtitle="Your fleet's fines, mileage, fuel & overstay." action={<Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap><Button size="small" startIcon={<ArrowBackIcon/>} onClick={()=>navigate('/fleet/my-fleet')}>Transport Desk</Button><Button size="small" variant="outlined" startIcon={<DownloadIcon/>} onClick={exportCsv}>Excel / CSV</Button><Button size="small" variant="outlined" startIcon={<PrintIcon/>} onClick={printReport}>Print</Button><Button size="small" variant="contained" startIcon={<AddIcon/>} onClick={()=>setFineOpen(true)}>Record Fine</Button></Stack>}/>

    <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap sx={{mb:2}}>{[7,30,90,180,365].map(d=><Chip key={d} clickable label={d===365?'1 year':`${d} days`} color={days===d?'primary':'default'} variant={days===d?'filled':'outlined'} onClick={()=>setDays(d)} sx={{fontWeight:800}}/>)}</Stack>
    <Grid container spacing={1.4} sx={{mb:2}}><Grid item xs={6} md={2}><Stat label="Drivers" value={n(s.drivers)} sub={s.avgDriverScore!=null?`Avg score ${s.avgDriverScore}/100`:'Score data pending'} icon={<PersonIcon/>} color={s.driversNeedAttention?'warning':'primary'}/></Grid><Grid item xs={6} md={2}><Stat label="Mileage" value={`${n(s.mileageKm,1)} km`} icon={<SpeedIcon/>} color="info"/></Grid><Grid item xs={6} md={2}><Stat label="Fuel" value={`${n(s.fuelLitres)} L`} sub={money(s.fuelCost,insights?.currency)} icon={<LocalGasStationIcon/>} color="success"/></Grid><Grid item xs={6} md={2}><Stat label="Fleet costs" value={money(s.totalOperatingCost,insights?.currency)} sub={s.costPerKm!=null?`${money(s.costPerKm,insights?.currency)} / km`:null} icon={<PaidIcon/>} color="secondary"/></Grid><Grid item xs={6} md={2}><Stat label="Fines" value={n(s.fines)} sub={`${n(s.unpaidFines)} open`} icon={<GavelIcon/>} color={s.unpaidFines?'warning':'success'}/></Grid><Grid item xs={6} md={2}><Stat label="Overstay" value={n(s.overstay)} sub={`${n(s.overstayWarning)} approaching`} icon={<HourglassTopIcon/>} color={s.overstay?'error':s.overstayWarning?'warning':'success'}/></Grid></Grid>

    <Card sx={{...softCard,mb:2,overflow:'hidden'}}><Tabs value={tab} onChange={changeTab} variant="scrollable" scrollButtons="auto" sx={{
      px:1, minHeight:42, bgcolor:(t)=>alpha(t.palette.text.primary,0.02),
      '& .MuiTab-root':{fontWeight:700,textTransform:'none',fontSize:12.5,minHeight:42,borderRadius:2,mx:.3,my:.5,color:'text.secondary'},
      '& .MuiTab-root.Mui-selected':{color:'primary.main',bgcolor:(t)=>alpha(t.palette.primary.main,0.1)},
      '& .MuiTabs-indicator':{display:'none'},
    }}>{TABS.map(t=><Tab key={t} value={t} label={pretty(t.toLowerCase())} disableRipple/>)}</Tabs></Card>

    {tab==='OVERVIEW'&&<Grid container spacing={1.6}><Grid item xs={12} lg={6}><Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850}>Cost breakdown</Typography><Stack spacing={1.1} sx={{mt:1.5}}>{(insights?.charts?.expenseBreakdown||[]).slice(0,10).map((r)=><Box key={r.name}><Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={750}>{r.name}</Typography><Typography variant="body2" fontWeight={900}>{money(r.value,insights.currency)}</Typography></Stack><Box sx={{height:7,borderRadius:999,bgcolor:'action.hover',mt:.5,overflow:'hidden'}}><Box sx={{height:'100%',width:`${Math.min(100,(r.value/Math.max(1,insights?.charts?.expenseBreakdown?.[0]?.value||1))*100)}%`,bgcolor:'primary.main',borderRadius:999}}/></Box></Box>)}</Stack></CardContent></Card></Grid><Grid item xs={12} lg={6}><Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850}>Immediate follow-ups</Typography><Stack spacing={1} sx={{mt:1.3}}>{(insights?.nextActions||[]).slice(0,10).map((a,i)=><Box key={i} sx={{p:1.15,border:'1px solid',borderColor:'divider',borderRadius:2.5}}><Stack direction="row" justifyContent="space-between" spacing={1}><Box><Typography fontWeight={900}>{a.truck}{a.trailer&&a.trailer!=='—'?` · ${a.trailer}`:''}</Typography><Typography variant="body2">{a.title}</Typography><Typography variant="caption" color="text.secondary">{a.detail}</Typography></Box><Chip size="small" label={a.priority} color={a.priority==='CRITICAL'?'error':a.priority==='HIGH'?'warning':'info'}/></Stack></Box>)}{!insights?.nextActions?.length&&<EmptyState title="Nothing urgent" subtitle="No outstanding TC actions were detected for your fleet."/>}</Stack></CardContent></Card></Grid></Grid>}


    {tab==='DRIVERS'&&<Card sx={softCard}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1} mb={1.5}><Box><Typography variant="subtitle1" fontWeight={850}>My driver performance scorecards</Typography><Typography variant="body2" color="text.secondary">Operational indicators for drivers currently attached to trucks under your responsibility.</Typography></Box><Chip color={s.driversNeedAttention?'warning':'success'} label={`${n(s.driversNeedAttention)} need attention`}/></Stack><Alert severity="info" sx={{mb:1.5,borderRadius:2.5}}>The score is transparent and period-based: Safety 35%, reliability 25%, post-trip checklist compliance 15%, delivery/tonnage reconciliation 15%, and fuel efficiency 10% when enough data exists. Missing components are not treated as failures. Truck defects found during the post-trip checklist are shown as findings but are not automatically blamed on the driver.</Alert>{!insights?.driverScorecards?.length?<EmptyState icon={PersonIcon} title="No driver scorecards" subtitle="Assign drivers to your current trucks and record safari activity to build scorecards."/>:<TableShell headers={['Driver / truck','Score','Safety / reliability','Post-trip / delivery','Fuel','Operational events','Alerts']}>{insights.driverScorecards.map(r=><Box component="tr" key={r.driverId}><Box component="td"><Button size="small" onClick={()=>navigate(`/fleet/drivers/${r.driverId}/360`)} sx={{p:0,minWidth:0,textTransform:'none',fontWeight:900}}>{r.driverName}</Button><br/><small>{r.truck} · {r.trailer}</small></Box><Box component="td"><Chip size="small" color={scoreColor(r.overallScore)} label={scoreText(r.overallScore)}/><br/><small>{pretty(r.band)}</small></Box><Box component="td">Safety <b>{r.safetyScore??'—'}</b><br/><small>Reliability {r.reliabilityScore??'—'}</small></Box><Box component="td">Post-trip <b>{r.inspectionScore??'—'}</b><br/><small>Delivery {r.deliveryScore??'—'}{r.avgTonnageVariancePct!=null?` · variance ${n(r.avgTonnageVariancePct,2)}%`:''}</small></Box><Box component="td">{r.kmPerLitre==null?'—':`${n(r.kmPerLitre,2)} km/L`}<br/><small>Fuel score {r.fuelScore??'—'}</small></Box><Box component="td">{r.completedTrips} completed safari(s)<br/><small>{r.fines} fine(s) · {r.roadPatrolFindings} patrol · {r.sheqFleetReports} SHEQ/Fleet · {r.violations} violation(s)</small></Box><Box component="td">{(r.alerts||[]).length?<Stack spacing={.4}>{r.alerts.slice(0,4).map(a=><Chip key={a} size="small" variant="outlined" color="warning" label={a}/>)}</Stack>:<Chip size="small" color="success" variant="outlined" label="No scorecard alerts"/>}</Box></Box>)}</TableShell>}</CardContent></Card>}

    {tab==='FINES'&&<Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850} mb={1.5}>My truck fines</Typography>{!insights?.fines?.length?<EmptyState icon={GavelIcon} title="No fines in this period"/>:<TableShell headers={['Truck / Trailer','Driver / Safari','Fine','Date / location','Amount','Status']}>{insights.fines.map(r=><Box component="tr" key={r.id}><Box component="td"><b>{r.truck}</b><br/><small>{r.trailer}</small></Box><Box component="td">{r.driver}<br/><small>{r.tripNumber||'No safari linked'}</small></Box><Box component="td"><b>{pretty(r.category)}</b><br/><small>{r.controlNumber||r.reference||r.authority||'—'}</small></Box><Box component="td">{dt(r.fineDate)}<br/><small>{r.location||'—'}</small></Box><Box component="td"><b>{money(r.amount,r.currency)}</b></Box><Box component="td"><Chip size="small" label={pretty(r.approvalStatus)} color={r.status==='PAID'?'success':'warning'}/></Box></Box>)}</TableShell>}</CardContent></Card>}

    {tab==='MILEAGE'&&<Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850} mb={1.5}>Mileage & fuel efficiency</Typography>{!insights?.mileage?.length?<EmptyState icon={SpeedIcon} title="No mileage data"/>:<TableShell headers={['Truck','Period mileage','Current odometer','Fuel','Fuel cost','Efficiency','Fuel cost / km']}>{insights.mileage.map(r=><Box component="tr" key={r.vehicleId}><Box component="td"><b>{r.truck}</b></Box><Box component="td">{n(r.distanceKm,1)} km</Box><Box component="td">{n(r.currentOdometer,1)} km</Box><Box component="td">{n(r.fuelLitres,1)} L</Box><Box component="td">{money(r.fuelCost,insights.currency)}</Box><Box component="td">{r.kmPerLitre==null?'—':`${n(r.kmPerLitre,2)} km/L`}</Box><Box component="td">{r.costPerKm==null?'—':money(r.costPerKm,insights.currency)}</Box></Box>)}</TableShell>}</CardContent></Card>}

    {tab==='EXPENSES'&&<Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850}>My fleet expenses</Typography><Alert severity="info" sx={{my:1.5,borderRadius:2.5}}>The operating-cost KPI also includes fuel transactions and fines. This table lists trip-expense records for your trucks.</Alert>{!insights?.expenses?.length?<EmptyState icon={PaidIcon} title="No trip expenses in this period"/>:<TableShell headers={['Truck','Safari','Category','Description','Amount','Status','Date']}>{insights.expenses.map(r=><Box component="tr" key={r.id}><Box component="td"><b>{r.truck}</b></Box><Box component="td">{r.tripNumber||'—'}</Box><Box component="td">{pretty(r.category)}</Box><Box component="td">{r.description||'—'}</Box><Box component="td"><b>{money(r.amount,r.currency)}</b></Box><Box component="td">{pretty(r.status)}</Box><Box component="td">{dt(r.createdAt)}</Box></Box>)}</TableShell>}</CardContent></Card>}

    {tab==='OVERSTAY'&&<Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850} mb={1.5}>Overstay — my assigned trucks</Typography>{!insights?.overstay?.length?<EmptyState icon={HourglassTopIcon} title="No route overstay records" subtitle="Routes without an overstay policy are not included."/>:<TableShell headers={['Truck / Trailer','Safari','Route','Status','Started','Deadline','Overstay','Reason / review']}>{insights.overstay.map(r=><Box component="tr" key={r.tripId}><Box component="td"><b>{r.truck}</b><br/><small>{r.trailer}</small></Box><Box component="td">{r.tripNumber}</Box><Box component="td">{r.route}</Box><Box component="td"><Chip size="small" label={pretty(r.status)} color={r.status==='OVERSTAY'?'error':r.status==='WARNING'?'warning':'success'}/></Box><Box component="td">{dt(r.startedAt)}</Box><Box component="td">{dt(r.deadline)}</Box><Box component="td"><b>{r.hoursOverstay>0?`${n(r.hoursOverstay,1)} h`:'—'}</b></Box><Box component="td">{r.reason?pretty(r.reason):'—'}<br/><small>{r.reviewStatus?pretty(r.reviewStatus):''}</small></Box></Box>)}</TableShell>}</CardContent></Card>}

    {tab==='ROUTES'&&<Stack spacing={1.5}>{!insights?.routes?.length?<Card sx={softCard}><EmptyState icon={RouteIcon} title="No routes used in this period"/></Card>:insights.routes.map(r=><Card sx={softCard} key={r.id}><CardContent><Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" spacing={1}><Box><Typography variant="subtitle1" fontWeight={850}>{r.name}</Typography><Typography variant="body2" color="text.secondary">{r.origin||'—'} → {r.destination||'—'} · {r.distanceKm!=null?`${n(r.distanceKm,1)} km`:''}</Typography></Box><Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap><Chip label={`${r.safaris} safari(s)`}/><Chip color="primary" variant="outlined" label={`${r.activeSafaris} active`}/>{r.overstayDays!=null&&<Chip color="warning" variant="outlined" label={`${r.overstayDays}d overstay limit`}/>}</Stack></Stack><Divider sx={{my:1.5}}/><Typography fontWeight={900} mb={1}>Route refuelling points</Typography>{!(r.refuelPoints||[]).length?<Typography variant="body2" color="text.secondary">No master refuelling points configured for this route.</Typography>:<Grid container spacing={1}>{r.refuelPoints.map(p=><Grid item xs={12} sm={6} md={4} key={p.id}><Box sx={{p:1.2,border:'1px solid',borderColor:'divider',borderRadius:2.5,height:'100%'}}><Stack direction="row" spacing={.8} alignItems="center"><LocalGasStationIcon color="primary" fontSize="small"/><Typography fontWeight={900}>{p.sequence}. {p.locationName}</Typography></Stack><Typography variant="body2">{p.stationName||'Station not specified'}</Typography><Typography variant="caption" color="text.secondary">{p.expectedLitres!=null?`${n(p.expectedLitres,1)} L planned`:''}{p.distanceFromOriginKm!=null?` · ${n(p.distanceFromOriginKm,1)} km from origin`:''}</Typography></Box></Grid>)}</Grid>}</CardContent></Card>)}</Stack>}

    {tab==='SAFARIS'&&<Card sx={softCard}><CardContent><Typography variant="subtitle1" fontWeight={850} mb={1.5}>Safari milestones & tonnage</Typography>{!safari?.rows?.length?<EmptyState icon={LocalShippingIcon} title="No safaris in this period"/>:<TableShell headers={['Truck / Trailer','Driver','Safari / route','Loaded','Border in','Border out','Destination','Offloaded','Loaded t','Offloaded t','Difference','Status']}>{safari.rows.map(r=><Box component="tr" key={r.tripId}><Box component="td"><b>{r.truck}</b><br/><small>{r.trailer}</small></Box><Box component="td">{r.driver}</Box><Box component="td"><b>{r.tripNumber}</b><br/><small>{r.origin||'—'} → {r.destination||'—'}</small></Box><Box component="td">{dt(r.loadedAt)}</Box><Box component="td">{dt(r.borderArrivalAt)}</Box><Box component="td">{dt(r.borderExitAt)}</Box><Box component="td">{dt(r.destinationArrivalAt)}</Box><Box component="td">{dt(r.offloadingCompletedAt||r.offloadingStartedAt)}</Box><Box component="td">{r.loadedTonnes==null?'—':n(r.loadedTonnes,2)}</Box><Box component="td">{r.offloadedTonnes==null?'—':n(r.offloadedTonnes,2)}</Box><Box component="td"><b>{r.tonnageDifference==null?'—':n(r.tonnageDifference,2)}</b></Box><Box component="td">{pretty(r.status)}</Box></Box>)}</TableShell>}</CardContent></Card>}

    <Dialog open={fineOpen} onClose={()=>!saving&&setFineOpen(false)} maxWidth="sm" fullWidth PaperProps={{sx:{borderRadius:4}}}><DialogTitle sx={{fontWeight:950}}>Record fine — my truck</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info" sx={{borderRadius:2.5}}>Only trucks currently under your responsibility are available. The driver, trailer and active safari are linked automatically.</Alert><TextField select fullWidth label="Truck" value={fine.vehicleId} onChange={(e)=>setFine(x=>({...x,vehicleId:e.target.value}))}><MenuItem value="">Select my truck</MenuItem>{myRows.map(r=><MenuItem key={r.vehicle.id} value={r.vehicle.id}>{r.vehicle.registrationNumber}{r.trailer?.registrationNumber?` · ${r.trailer.registrationNumber}`:''}{r.driver?.displayName?` · ${r.driver.displayName}`:''}</MenuItem>)}</TextField>{selectedTruck&&<Alert severity="success" sx={{borderRadius:2.5}}>{selectedTruck.trip?`Safari ${selectedTruck.trip.number} · ${selectedTruck.trip.origin||'—'} → ${selectedTruck.trip.destination||'—'}`:'No active safari'} · Driver {selectedTruck.driver?.displayName||'not assigned'}</Alert>}<Grid container spacing={2}><Grid item xs={12} sm={6}><TextField select fullWidth label="Fine category" value={fine.category} onChange={(e)=>setFine(x=>({...x,category:e.target.value}))}>{FINE_CATEGORIES.map(c=><MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField></Grid><Grid item xs={12} sm={6}><TextField type="date" fullWidth label="Fine date" InputLabelProps={{shrink:true}} value={fine.fineDate} onChange={(e)=>setFine(x=>({...x,fineDate:e.target.value}))}/></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Authority" value={fine.authority} onChange={(e)=>setFine(x=>({...x,authority:e.target.value}))}/></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Control number" value={fine.controlNumber} onChange={(e)=>setFine(x=>({...x,controlNumber:e.target.value}))}/></Grid><Grid item xs={12} sm={6}><TextField type="number" fullWidth label="Amount" value={fine.amount} onChange={(e)=>setFine(x=>({...x,amount:e.target.value}))}/></Grid><Grid item xs={12} sm={6}><TextField fullWidth label="Location" value={fine.location} onChange={(e)=>setFine(x=>({...x,location:e.target.value}))}/></Grid><Grid item xs={12}><TextField fullWidth multiline minRows={2} label="Description / notes" value={fine.description} onChange={(e)=>setFine(x=>({...x,description:e.target.value}))}/></Grid></Grid></Stack></DialogContent><DialogActions sx={{px:3,pb:2}}><Button onClick={()=>setFineOpen(false)} disabled={saving}>Cancel</Button><Button variant="contained" onClick={createFine} disabled={saving||!fine.vehicleId||!fine.amount}>{saving?'Saving…':'Record fine'}</Button></DialogActions></Dialog>
  </Box>;
}
