import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, Grid, InputAdornment, LinearProgress,
  MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import ForumIcon from '@mui/icons-material/ForumOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import DriverLoginsDialog from '../../components/fleet/DriverLoginsDialog.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { EmptyState, StatCard } from '../../components/common/ui.jsx';
import { PageHero, pageSx } from './_ui.jsx';
import { pretty, tripStatusColor } from './_shared.js';

const softCard = { borderRadius: 4, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, .72), boxShadow: (t) => `0 14px 34px -22px ${alpha(t.palette.common.black,.45)}`, backgroundImage: 'none' };
const dt = (v) => v ? new Date(v).toLocaleString() : '—';

function attention(row) {
  if (!row.driver || !row.trailer) return true;
  if (row.readiness && !row.readiness.eligible) return true;
  if (row.trip?.expectedArrival && new Date(row.trip.expectedArrival) < new Date() && !['COMPLETED','CANCELLED'].includes(row.trip.status)) return true;
  if (row.currentLocation?.at && Date.now() - new Date(row.currentLocation.at).getTime() > 8 * 3600000) return true;
  return false;
}

export default function TcMyTrucks() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [loginsOpen, setLoginsOpen] = useState(false);
  const [loginFor, setLoginFor] = useState([]); // driver ids ticked when the dialog opens
  const [filter, setFilter] = useState(() => { const v = String(searchParams.get('view') || 'ALL').toUpperCase(); return ['ALL','ACTIVE','AVAILABLE','ATTENTION','HANDOVER'].includes(v) ? v : 'ALL'; });

  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await api.get('/fleet/my-fleet'); setData(r.data?.data || null); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load your trucks'); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const v = String(searchParams.get('view') || 'ALL').toUpperCase(); if (['ALL','ACTIVE','AVAILABLE','ATTENTION','HANDOVER'].includes(v)) setFilter(v); }, [searchParams]);

  const rows = data?.rows || [];
  const isHandover = (r) => r.responsibility?.type === 'HANDOVER_IN';
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const f = filter === 'ALL' || (filter === 'ACTIVE' && !!r.trip) || (filter === 'AVAILABLE' && !r.trip) || (filter === 'ATTENTION' && attention(r)) || (filter === 'HANDOVER' && isHandover(r));
      if (!f) return false;
      if (!q) return true;
      return [r.vehicle?.registrationNumber, r.trailer?.registrationNumber, r.driver?.displayName, r.trip?.number, r.trip?.origin, r.trip?.destination, r.currentLocation?.label].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, search, filter]);

  const chat = async (row) => {
    if (!row.driver?.id) return toast.error('No driver assigned');
    try { const r = await api.post(`/fleet/my-fleet/drivers/${row.driver.id}/message-thread`, {}, { _silent: true }); navigate(`/fleet/messages?thread=${r.data.data.id}`); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not open driver chat'); }
  };

  if (loading && !data) return <Box sx={pageSx}><PageHero title="My Trucks" icon={LocalShippingIcon}/><LinearProgress sx={{borderRadius:3}}/></Box>;

  return <Box sx={pageSx}>
    <PageHero title="My Trucks" icon={LocalShippingIcon} subtitle="A dedicated operational page for trucks currently under your responsibility, including accepted temporary handovers." action={<Stack direction="row" spacing={1}><Button startIcon={<PersonAddIcon/>} variant="outlined" onClick={() => { setLoginFor([]); setLoginsOpen(true); }}>Driver logins</Button><Button startIcon={<RefreshIcon/>} variant="outlined" onClick={load}>Refresh</Button></Stack>} />
    {/* TCs create logins for their own drivers, many at once, one starting password. */}
    <DriverLoginsDialog open={loginsOpen} onClose={() => setLoginsOpen(false)} preselected={loginFor} onDone={load} />

    <Grid container spacing={1.5} sx={{mb:2}}>
      <Grid item xs={6} md={2.4}><StatCard label="My trucks" value={data?.summary?.trucks || 0} icon={LocalShippingIcon} color="primary"/></Grid>
      <Grid item xs={6} md={2.4}><StatCard label="Active safaris" value={data?.summary?.activeTrips || 0} icon={RouteIcon} color="info"/></Grid>
      <Grid item xs={6} md={2.4}><StatCard label="Ready" value={data?.summary?.readyTrucks || 0} icon={FactCheckIcon} color="success"/></Grid>
      <Grid item xs={6} md={2.4}><StatCard label="Need attention" value={data?.summary?.attentionTrucks || 0} icon={FactCheckIcon} color={data?.summary?.attentionTrucks ? 'warning' : 'success'}/></Grid>
      <Grid item xs={12} md={2.4}><StatCard label="Handover trucks" value={data?.summary?.handoverIn || 0} icon={SwapHorizIcon} color="secondary" onClick={()=>setFilter((f)=>f==='HANDOVER'?'ALL':'HANDOVER')}/></Grid>
    </Grid>

    <Card sx={{...softCard,mb:2}}><CardContent><Grid container spacing={1.2}>
      <Grid item xs={12} md={8}><TextField fullWidth size="small" placeholder="Search truck, trailer, driver, safari, route or location…" value={search} onChange={(e)=>setSearch(e.target.value)} InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>}}/></Grid>
      <Grid item xs={12} md={4}><TextField select fullWidth size="small" label="Show" value={filter} onChange={(e)=>setFilter(e.target.value)}>{[['ALL','All my trucks'],['ACTIVE','Active safaris'],['AVAILABLE','Available / no safari'],['ATTENTION','Need attention'],['HANDOVER','Handover trucks (accepted)']].map(([v,l])=><MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField></Grid>
    </Grid></CardContent></Card>

    {!visible.length ? <Card sx={softCard}><EmptyState icon={LocalShippingIcon} title="No trucks match this view" subtitle="Only trucks currently under your operational responsibility are shown here."/></Card> :
    <Grid container spacing={1.6}>{visible.map((row) => {
      const needs = attention(row);
      const handover = isHandover(row);
      return <Grid item xs={12} md={6} xl={4} key={row.vehicle.id}><Card sx={{
        ...softCard,height:'100%',
        borderColor:(t)=>needs?alpha(t.palette.warning.main,.55):handover?alpha(t.palette.secondary.main,.7):alpha(t.palette.divider,.72),
        ...(handover && {
          bgcolor:(t)=>alpha(t.palette.secondary.main, t.palette.mode==='light'?.1:.16),
          borderLeft:'6px solid',
          borderLeftColor:'secondary.main',
          boxShadow:(t)=>`0 18px 38px -22px ${alpha(t.palette.secondary.main,.8)}`,
        }),
      }}><CardContent sx={{p:2.2}}>
        {handover && (
          <Chip
            size="small" color="secondary" icon={<SwapHorizIcon/>}
            label={`Handover from ${row.responsibility.sourceCoordinatorName}${row.responsibility.endDate ? ` · until ${dt(row.responsibility.endDate).split(',')[0]}` : ''}`}
            sx={{mb:1.2,fontWeight:800,'& .MuiChip-icon':{color:'inherit'}}}
          />
        )}
        <Stack direction="row" spacing={1.2} alignItems="center">
          <Avatar src={row.vehicle.imageUrl || undefined} variant="rounded" sx={{width:54,height:54,bgcolor:(t)=>alpha(handover?t.palette.secondary.main:t.palette.primary.main,.12)}}><LocalShippingIcon color={handover?'secondary':'primary'}/></Avatar>
          <Box flex={1} minWidth={0}><Typography variant="h6" fontWeight={950}>{row.vehicle.registrationNumber}</Typography><Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap><Chip size="small" variant="outlined" label={`Trailer ${row.trailer?.registrationNumber || 'Not hooked'}`} color={row.trailer?'default':'warning'}/>{row.trip&&<Chip size="small" color={tripStatusColor(row.trip.status)} label={pretty(row.trip.status)}/>}<Chip size="small" color={row.readiness?.eligible?'success':'warning'} variant="outlined" label={row.readiness?.status ? pretty(row.readiness.status) : 'Readiness pending'}/></Stack></Box>
        </Stack>

        <Grid container spacing={1.1} sx={{mt:1}}>
          <Grid item xs={12} sm={6}><Stack direction="row" spacing={.7}><PersonIcon fontSize="small" color="action"/><Box><Typography variant="caption" color="text.secondary">Driver</Typography><Typography variant="body2" fontWeight={800}>{row.driver?.displayName || 'No driver assigned'}</Typography><Typography variant="caption" color="text.secondary">{row.driver?.phone || 'Phone not recorded'}</Typography></Box></Stack></Grid>
          <Grid item xs={12} sm={6}><Stack direction="row" spacing={.7}><LocationOnIcon fontSize="small" color="action"/><Box><Typography variant="caption" color="text.secondary">Latest location</Typography><Typography variant="body2" fontWeight={800}>{row.currentLocation?.label || 'Location pending'}</Typography><Typography variant="caption" color="text.secondary">{dt(row.currentLocation?.at)}</Typography></Box></Stack></Grid>
        </Grid>

        <Box sx={{mt:1.3,p:1.2,borderRadius:2.5,bgcolor:(t)=>alpha(t.palette.primary.main,.045),border:'1px solid',borderColor:'divider'}}>
          {row.trip ? <><Typography fontWeight={900}>{row.trip.number}</Typography><Typography variant="body2" fontWeight={700}>{row.trip.origin || '—'} → {row.trip.destination || '—'}</Typography><Typography variant="caption" display="block" color="text.secondary">{[row.trip.clientName, row.trip.routeDistanceKm ? `${Number(row.trip.routeDistanceKm).toLocaleString()} km` : null].filter(Boolean).join(' · ') || 'Client not recorded'}</Typography><Typography variant="caption" color="text.secondary">Loaded {row.trip.loadedTonnes ?? '—'} t · Offloaded {row.trip.offloadedTonnes ?? '—'} t</Typography></> : <Typography variant="body2" color="text.secondary">No active safari — truck is available for the next assignment.</Typography>}
        </Box>

        {needs&&<Alert severity="warning" sx={{mt:1.2,borderRadius:2.5}}>This truck needs operational attention.</Alert>}
        <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap sx={{mt:1.4}}>
          <Button size="small" variant="contained" startIcon={<VisibilityIcon/>} onClick={()=>navigate(`/fleet/vehicles/${row.vehicle.id}/360`)}>Truck 360</Button>
          <Button size="small" variant="outlined" onClick={()=>navigate(`/fleet/truck-history?truck=${row.vehicle.id}`)}>Truck History</Button>
          {row.trip&&<Button size="small" variant="outlined" startIcon={<RouteIcon/>} onClick={()=>navigate(`/fleet/trips/${row.trip.id}/updates`)}>Safari</Button>}
          {row.driver&&<Button size="small" variant="outlined" startIcon={<ForumIcon/>} onClick={()=>chat(row)}>Chat</Button>}
          {row.driver&&row.driver.hasLogin===false&&<Button size="small" variant="outlined" color="secondary" startIcon={<PersonAddIcon/>} onClick={()=>{ setLoginFor([row.driver.id]); setLoginsOpen(true); }}>Create login</Button>}
          {row.driver?.phone&&<Button size="small" component="a" href={`tel:${row.driver.phone}`} startIcon={<PhoneIcon/>}>Call</Button>}
        </Stack>
      </CardContent></Card></Grid>;
    })}</Grid>}
  </Box>;
}
