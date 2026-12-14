import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, DialogContent, ButtonBase, Divider, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import PersonIcon from '@mui/icons-material/PersonOutline';
import BadgeOutlinedIcon from '@mui/icons-material/AssignmentIndOutlined';
import ClearIcon from '@mui/icons-material/Clear';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import ShieldMoonIcon from '@mui/icons-material/ShieldMoonOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import HandymanIcon from '@mui/icons-material/HandymanOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutlined';
import SummarizeIcon from '@mui/icons-material/SummarizeOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import StopCircleIcon from '@mui/icons-material/StopCircleOutlined';
import { alpha } from '@mui/material/styles';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { pretty } from './_shared.js';
import { pageSx, softCard } from './_ui.jsx';
import PatrolDashboard from '../../components/fleet/PatrolDashboard.jsx';

/** The house figure tile, taking the palette names this page already uses. */
const TILE_HEX = { primary: '#4f46e5', success: '#16a34a', info: '#0891b2', warning: '#f59e0b', error: '#dc2626', secondary: '#7c3aed', default: '#64748b' };
function Tile({ label, value, icon, color = 'primary', onClick }) {
  return <FigureTile icon={icon} color={TILE_HEX[color] || TILE_HEX.primary} value={value} label={label} onClick={onClick} />;
}
/** A line under each view's title, so every Road Patrol tab says what it is for. */
const viewLede = {
  dashboard: 'Your coverage today: trucks to watch, roadside cases and inspections.',
  fleet: 'Find any truck to check it at the roadside.',
  emergencies: 'Emergencies reported on the road, newest first.',
  assistance: 'Breakdowns and roadside help, from request to resolved.',
  inspections: 'Roadside inspections and what still needs a follow-up.',
  map: 'Where trucks last reported, and how far they are from you.',
  reports: 'Your patrol day as a report.',
  assignments: 'Who covers which route or corridor.',
};

const EMERGENCY_OPEN = ['NEW', 'ACKNOWLEDGED', 'IN_REVIEW'];
const ASSISTANCE_OPEN = ['REQUESTED', 'ACKNOWLEDGED', 'EN_ROUTE', 'ON_SCENE', 'IN_PROGRESS', 'WAITING_SUPPORT'];


const PATROL_CHECKLIST = {
  driver: [['identity','Driver identity'],['licence','Driving licence'],['fitness','Driver fitness / fatigue'],['ppe','Driver PPE']],
  truck: [['frontLeftTyre','Front-left tyre'],['frontRightTyre','Front-right tyre'],['rearTyres','Rear tyres'],['brakes','Brakes'],['steering','Steering'],['lights','Truck lights'],['engine','Engine / abnormal noise'],['leaks','Oil / coolant / air leaks'],['visibleDamage','Visible truck damage']],
  trailer: [['tyres','Trailer tyres'],['lights','Trailer lights / reflectors'],['coupling','Coupling / fifth wheel'],['airElectrical','Air / electrical connections'],['body','Trailer body / landing gear'],['loadSecurity','Trailer load security']],
  safety: [['fireExtinguisher','Fire extinguisher'],['triangles','Warning triangles'],['firstAid','First-aid kit'],['reflectiveVest','Reflective vest']],
  documents: [['truckDocuments','Truck documents'],['driverDocuments','Driver documents'],['cargoDocuments','Cargo documents']],
  cargo: [['secured','Cargo properly secured'],['seal','Cargo / seal condition']],
};
const PATROL_SECTION_TITLES={driver:'Driver',truck:'Truck',trailer:'Trailer',safety:'Safety Equipment',documents:'Documents',cargo:'Cargo / Load'};
const PATROL_VALUES=['GOOD','ATTENTION','UNSAFE','NOT_APPLICABLE'];
const MECHANICAL_PATHS=new Set(['truck.frontLeftTyre','truck.frontRightTyre','truck.rearTyres','truck.brakes','truck.steering','truck.lights','truck.engine','truck.leaks','truck.visibleDamage','trailer.tyres','trailer.lights','trailer.coupling','trailer.airElectrical','trailer.body','trailer.loadSecurity']);
const COMPLIANCE_PATHS=new Set(['driver.licence','documents.truckDocuments','documents.driverDocuments','documents.cargoDocuments','cargo.seal']);
const SAFETY_PATHS=new Set(['driver.identity','driver.fitness','driver.ppe','safety.fireExtinguisher','safety.triangles','safety.firstAid','safety.reflectiveVest','cargo.secured']);
const newPatrolChecklist=()=>Object.fromEntries(Object.entries(PATROL_CHECKLIST).map(([section,items])=>[section,Object.fromEntries(items.map(([key])=>[key,'']))]));
const newInspection=()=>({checkpoint:'',observedViolation:'',observations:'',followUpDueAt:'',gpsLat:null,gpsLng:null,photos:[],checklist:newPatrolChecklist()});
function assessInspection(checklist,{hasTrailer=false}={}){
  const entries=[]; const missing=[];
  Object.entries(PATROL_CHECKLIST).forEach(([section,items])=>{
    if(section==='trailer'&&!hasTrailer)return;
    items.forEach(([key,label])=>{const value=checklist?.[section]?.[key]||'';const path=`${section}.${key}`;if(!PATROL_VALUES.includes(value))missing.push(label);else entries.push({path,label,value})});
  });
  const issues=entries.filter(x=>['ATTENTION','UNSAFE'].includes(x.value));
  const unsafe=issues.filter(x=>x.value==='UNSAFE'); const attention=issues.filter(x=>x.value==='ATTENTION');
  const routes=[];
  if(issues.some(x=>MECHANICAL_PATHS.has(x.path)))routes.push('Workshop');
  if(issues.some(x=>COMPLIANCE_PATHS.has(x.path)))routes.push('Compliance');
  if(issues.some(x=>SAFETY_PATHS.has(x.path))||unsafe.length)routes.push('SHEQ');
  return {missing,issues,unsafe,attention,routes,outcome:unsafe.length?'HELD':attention.length?'OBSERVATION':'CLEAR',recommendation:unsafe.length?'STOP_ESCALATE':attention.length?'CONTINUE_WITH_ATTENTION':'SAFE_TO_CONTINUE'};
}
function PatrolCheckRow({label,value,onChange}){
  const colors={GOOD:'success',ATTENTION:'warning',UNSAFE:'error',NOT_APPLICABLE:'inherit'};
  return <Box sx={{py:1.1,borderBottom:'1px solid',borderColor:'divider','&:last-child':{borderBottom:0}}}><Stack direction={{xs:'column',sm:'row'}} spacing={1} alignItems={{sm:'center'}} justifyContent="space-between"><Typography variant="body2" fontWeight={800} sx={{minWidth:180}}>{label}</Typography><Stack direction="row" spacing={.65} flexWrap="wrap" useFlexGap>{PATROL_VALUES.map(v=><Button key={v} size="small" color={colors[v]} variant={value===v?'contained':'outlined'} onClick={()=>onChange(v)} sx={{minWidth:v==='NOT_APPLICABLE'?58:72}}>{v==='NOT_APPLICABLE'?'N/A':v==='GOOD'?'Good':v==='ATTENTION'?'Attention':'Unsafe'}</Button>)}</Stack></Stack></Box>;
}
function PatrolCheckSection({section,checklist,onChange}){
  return <Card variant="outlined" sx={{borderRadius:'14px'}}><CardContent sx={{p:2,'&:last-child':{pb:2}}}><Typography fontWeight={950} sx={{mb:.5}}>{PATROL_SECTION_TITLES[section]}</Typography>{PATROL_CHECKLIST[section].map(([key,label])=><PatrolCheckRow key={key} label={label} value={checklist?.[section]?.[key]||''} onChange={value=>onChange(section,key,value)}/>)}</CardContent></Card>;
}

const ASSISTANCE_TYPES=['BREAKDOWN','TYRE','ACCIDENT','FUEL','POLICE_AUTHORITY','BORDER','COMPLIANCE','DRIVER_ILLNESS','CARGO','SECURITY','ROAD_CLOSURE','MECHANICAL','OTHER'];
const SEVERITIES=['MINOR','MODERATE','SERIOUS','CRITICAL'];
const OUTCOMES=['CLEAR','OBSERVATION','HELD','ESCALATED'];
const QUEUE_KEY='fleetops-road-patrol-offline-queue-v24';
const dt=(v)=>v?new Date(v).toLocaleString():'—';

/** The page's shape while it first loads: tiles, then cards — so nothing jumps when the data lands. */
function PatrolSkeleton({view}){
  const block=(h,sx={})=><Skeleton variant="rounded" animation="wave" height={h} sx={{borderRadius:'18px',...sx}}/>;
  const tiles=<Box sx={{display:'grid',gap:1.25,mb:1.75,gridTemplateColumns:{xs:'1fr 1fr',md:'repeat(4,minmax(0,1fr))'}}}>{[0,1,2,3].map(k=><Skeleton key={k} variant="rounded" animation="wave" height={78} sx={{borderRadius:'16px'}}/>)}</Box>;
  return <Box role="status" aria-label="Loading road patrol" aria-busy="true">
    {view==='dashboard'?<>
      {block(150,{mb:1.75})}{tiles}
      <Box sx={{display:'grid',gap:1.75,gridTemplateColumns:{xs:'1fr',lg:'minmax(0,2fr) minmax(0,1fr)'}}}>
        <Stack spacing={1.75}>{block(170)}{block(260)}</Stack>
        <Stack spacing={1.75}>{block(150)}{block(150)}{block(110)}</Stack>
      </Box>
    </>:<>
      {tiles}{block(64,{mb:1.75})}
      <Box sx={{display:'grid',gap:1.25,gridTemplateColumns:{xs:'1fr',md:'1fr 1fr',xl:'repeat(3,minmax(0,1fr))'}}}>{Array.from({length:6}).map((_,k)=><Skeleton key={k} variant="rounded" animation="wave" height={196} sx={{borderRadius:'16px'}}/>)}</Box>
    </>}
  </Box>;
}

/** A status's colour, from the page's own status tones. */
const hexOf=(status)=>TILE_HEX[statusColor(status)]||'#64748b';

/** One search box, one row of filter buttons, and a line saying what is shown. */
function Toolbar({search,onSearch,placeholder,count,noun,nouns,options=[],value,onPick,suffix='',action}){
  return <Card sx={{mb:1.75,...softCard}}><CardContent sx={{p:{xs:1.5,md:1.75},'&:last-child':{pb:{xs:1.5,md:1.75}}}}>
    <Stack direction={{xs:'column',lg:'row'}} spacing={1.25} alignItems={{lg:'center'}}>
      <TextField size="small" value={search} onChange={(e)=>onSearch(e.target.value)} placeholder={placeholder} sx={{flex:'1 1 280px',minWidth:0}}
        inputProps={{'aria-label':placeholder}}
        InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>,endAdornment:search?<InputAdornment position="end"><IconButton size="small" aria-label="Clear search" onClick={()=>onSearch('')}><ClearIcon fontSize="small"/></IconButton></InputAdornment>:null,sx:{borderRadius:'12px'}}}/>
      {options.length>0&&<Stack direction="row" spacing={0.5} sx={{overflowX:'auto',flexShrink:0,maxWidth:'100%'}} role="group" aria-label="Filter">
        {options.map(([key,label,hex])=>{const on=value===key;const c=hex||'#4f46e5';return <ButtonBase key={key||'all'} onClick={()=>onPick(key)} aria-pressed={on} sx={{flexShrink:0,px:1.2,py:.7,borderRadius:'10px',fontSize:12.5,fontWeight:750,border:'1px solid',borderColor:on?c:'divider',color:on?'#fff':'text.primary',bgcolor:on?c:'background.paper'}}>{label}</ButtonBase>})}
      </Stack>}
      {action}
    </Stack>
    <Typography sx={{fontSize:12.5,color:'text.secondary',mt:1}}>{count} {count===1?noun:nouns}{search.trim()?` matching “${search.trim()}”`:''}{suffix}</Typography>
  </CardContent></Card>;
}

/** A small rounded action button; a link when given an href. */
function Act({children,variant='outlined',color='primary',icon:Icon,href,target,onClick}){
  return <Button size="small" variant={variant} color={color} disableElevation onClick={onClick} startIcon={Icon?<Icon/>:null}
    {...(href?{component:'a',href,...(target?{target:'_blank',rel:'noreferrer'}:{})}:{})}
    sx={{borderRadius:'10px',textTransform:'none',fontWeight:750,whiteSpace:'nowrap'}}>{children}</Button>;
}

function LeadBadge({icon:Icon,color}){
  return <Box sx={{width:42,height:42,borderRadius:'12px',display:'grid',placeItems:'center',flexShrink:0,color,bgcolor:alpha(color,0.12)}}><Icon sx={{fontSize:21}}/></Box>;
}

/** A case or record: a thin colour edge, a picture or icon, the title with its pills, then the details and what can be done. */
function RowCard({accent='#4f46e5',lead,title,pills,sub,body,facts=[],footer,actions}){
  const shown=facts.filter(Boolean);
  return <Box sx={{position:'relative',overflow:'hidden',p:1.5,pl:1.75,borderRadius:'16px',border:'1px solid',borderColor:'divider',bgcolor:'background.paper',minWidth:0,
    transition:'.15s ease','&:hover':{borderColor:alpha(accent,0.45),boxShadow:`0 12px 24px -20px ${accent}`},
    '&::before':{content:'""',position:'absolute',left:0,top:12,bottom:12,width:3,borderRadius:'0 3px 3px 0',bgcolor:accent}}}>
    <Stack direction="row" spacing={1.25} alignItems="flex-start">
      {lead}
      <Box sx={{flex:1,minWidth:0}}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{fontSize:14.5,fontWeight:900,mr:.25}}>{title}</Typography>{pills}
        </Stack>
        {sub&&<Typography sx={{fontSize:12,color:'text.secondary',mt:.25}}>{sub}</Typography>}
        {body&&<Typography sx={{fontSize:13,mt:.6,lineHeight:1.45,wordBreak:'break-word'}}>{body}</Typography>}
        {shown.length>0&&<Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{mt:.75}}>{shown.map(([label,value])=><Typography key={label} sx={{fontSize:12,color:'text.secondary'}}>{label} <Box component="b" sx={{color:value?'text.primary':'text.disabled'}}>{value||'—'}</Box></Typography>)}</Stack>}
        {footer&&<Box sx={{mt:1}}>{footer}</Box>}
        {actions&&<Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{mt:1.1}}>{actions}</Stack>}
      </Box>
    </Stack>
  </Box>;
}

/** Where a roadside case is: requested → acknowledged → on the way → on scene → resolved. */
const ASSIST_STEPS=[['REQUESTED','Requested'],['ACKNOWLEDGED','Acknowledged'],['EN_ROUTE','On the way'],['ON_SCENE','On scene'],['RESOLVED','Resolved']];
const ASSIST_NEXT={REQUESTED:['ACKNOWLEDGED','Acknowledge'],ACKNOWLEDGED:['EN_ROUTE','On my way'],EN_ROUTE:['ON_SCENE','On scene'],ON_SCENE:['RESOLVED','Resolve'],IN_PROGRESS:['RESOLVED','Resolve'],WAITING_SUPPORT:['RESOLVED','Resolve']};
function AssistSteps({status}){
  const at=['CLOSED','RESOLVED'].includes(status)?ASSIST_STEPS.length-1:Math.max(0,ASSIST_STEPS.findIndex(([k])=>k===status));
  return <Stack direction="row" alignItems="center" sx={{maxWidth:520}} aria-label={`Progress: ${pretty(status)}`}>
    {ASSIST_STEPS.map(([key,label],i)=>{const done=i<=at;return <Box key={key} sx={{display:'flex',alignItems:'center',flex:i?1:'0 0 auto',minWidth:0}}>
      {i>0&&<Box sx={{flex:1,height:2,mx:.5,borderRadius:99,bgcolor:done?'#16a34a':'divider'}}/>}
      <Tooltip title={label}><Box sx={{width:i===at?12:9,height:i===at?12:9,borderRadius:'50%',flexShrink:0,bgcolor:done?'#16a34a':'background.paper',border:'2px solid',borderColor:done?'#16a34a':'divider',boxShadow:i===at&&at<ASSIST_STEPS.length-1?`0 0 0 4px ${alpha('#16a34a',0.18)}`:'none'}}/></Tooltip>
    </Box>})}
    <Typography sx={{fontSize:11.5,fontWeight:800,color:'#15803d',ml:1,whiteSpace:'nowrap'}}>{ASSIST_STEPS[at][1]}</Typography>
  </Stack>;
}

/** Compass bearing from the officer to a truck, in degrees from north. */
function bearingTo(a,b){
  const toRad=(x)=>Number(x)*Math.PI/180;
  const l1=toRad(a.gpsLat),l2=toRad(b.lat),dl=toRad(b.lng-a.gpsLng);
  return (Math.atan2(Math.sin(dl)*Math.cos(l2),Math.cos(l1)*Math.sin(l2)-Math.sin(l1)*Math.cos(l2)*Math.cos(dl))*180/Math.PI+360)%360;
}

/** The officer at the centre and every pinged truck around, placed by real distance and bearing. */
const RADAR_KM=200;
function PatrolRadar({me,rows,onOpen}){
  const S=300,C=S/2,R=C-14;
  const rings=[25,50,100,200];
  const at=(km)=>Math.sqrt(Math.min(km,RADAR_KM)/RADAR_KM)*R;
  const dots=me?rows.filter((r)=>r.lastLocation).map((r)=>{const km=kmBetween(me,r.lastLocation);if(km==null)return null;const b=bearingTo(me,r.lastLocation)*Math.PI/180;const rr=at(km);return {r,km,x:C+rr*Math.sin(b),y:C-rr*Math.cos(b),far:km>RADAR_KM}}).filter(Boolean):[];
  if(!me) return <Box sx={{aspectRatio:'1',borderRadius:'50%',display:'grid',placeItems:'center',textAlign:'center',p:4,bgcolor:alpha('#0891b2',0.05),border:'1px dashed',borderColor:alpha('#0891b2',0.3)}}>
    <Box><LocationOnIcon sx={{fontSize:34,color:'#0891b2'}}/><Typography sx={{fontSize:13,fontWeight:800,mt:.5}}>Location is off</Typography><Typography sx={{fontSize:12,color:'text.secondary'}}>Allow location in the browser to see trucks around you.</Typography></Box>
  </Box>;
  return <Box sx={{position:'relative'}}>
    <Box component="svg" viewBox={`0 0 ${S} ${S}`} sx={{display:'block',width:'100%',height:'auto'}} role="img" aria-label={`${dots.length} trucks around you`}>
      <defs><radialGradient id="radarGlow"><stop offset="0%" stopColor="#0891b2" stopOpacity="0.14"/><stop offset="100%" stopColor="#0891b2" stopOpacity="0.02"/></radialGradient></defs>
      <circle cx={C} cy={C} r={R} fill="url(#radarGlow)" stroke={alpha('#0891b2',0.35)}/>
      {rings.slice(0,-1).map((km)=><circle key={km} cx={C} cy={C} r={at(km)} fill="none" stroke={alpha('#0891b2',0.25)} strokeDasharray="3 4"/>)}
      {rings.map((km)=><text key={`t${km}`} x={C+4} y={C-at(km)+11} fontSize="9" fontWeight="700" fill={alpha('#0e7490',0.8)}>{km} km</text>)}
      <line x1={C} y1={C-R} x2={C} y2={C+R} stroke={alpha('#0891b2',0.15)}/><line x1={C-R} y1={C} x2={C+R} y2={C} stroke={alpha('#0891b2',0.15)}/>
      <text x={C} y={10} textAnchor="middle" fontSize="9" fontWeight="800" fill={alpha('#0e7490',0.9)}>N</text>
      {/* A slow sweep, for the feel of a live board; off when motion is reduced. */}
      <Box component="g" sx={{transformOrigin:`${C}px ${C}px`,animation:'radarSweep 6s linear infinite','@keyframes radarSweep':{to:{transform:'rotate(360deg)'}},'@media (prefers-reduced-motion: reduce)':{animation:'none',display:'none'}}}>
        <path d={`M${C},${C} L${C},${C-R} A${R},${R} 0 0,1 ${C+R*Math.sin(Math.PI/6)},${C-R*Math.cos(Math.PI/6)} Z`} fill={alpha('#0891b2',0.12)}/>
      </Box>
      {dots.map(({r,km,x,y,far})=>{const hex=STATE_HEX[r.operationalState]||'#64748b';return <g key={r.id} style={{cursor:'pointer'}} onClick={()=>onOpen(r.id)}>
        <title>{`${r.registrationNumber} · ${km<10?num(km):Math.round(km)} km${far?' (beyond the outer ring)':''}`}</title>
        <circle cx={x} cy={y} r={9} fill={alpha(hex,0.18)}/><circle cx={x} cy={y} r={4.5} fill={far?'#fff':hex} stroke={hex} strokeWidth={far?2:0}/>
      </g>})}
      <circle cx={C} cy={C} r={7} fill="#4f46e5" stroke="#fff" strokeWidth="2.5"/>
    </Box>
    <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap justifyContent="center" sx={{mt:1}}>
      <Stack direction="row" spacing={.5} alignItems="center"><Box sx={{width:9,height:9,borderRadius:'50%',bgcolor:'#4f46e5'}}/><Typography sx={{fontSize:11.5,color:'text.secondary'}}>You</Typography></Stack>
      {[['ON_TRIP','On trip'],['IDLE','Idle'],['UNDER_MAINTENANCE','Maintenance']].map(([k,l])=><Stack key={k} direction="row" spacing={.5} alignItems="center"><Box sx={{width:9,height:9,borderRadius:'50%',bgcolor:STATE_HEX[k]}}/><Typography sx={{fontSize:11.5,color:'text.secondary'}}>{l}</Typography></Stack>)}
    </Stack>
  </Box>;
}

const STATE_HEX={ON_TRIP:'#2563eb',IDLE:'#64748b',UNDER_MAINTENANCE:'#f59e0b',SUSPENDED:'#dc2626',ASSIGNED:'#4f46e5',AVAILABLE:'#16a34a'};
const FLEET_STATES=[['','All'],['ON_TRIP','On trip'],['IDLE','Idle'],['ASSIGNED','Assigned'],['AVAILABLE','Available'],['UNDER_MAINTENANCE','Maintenance'],['SUSPENDED','Suspended']];

/** One truck found by the search: who, where, what is wrong, and what the officer can do. */
function FleetTruckCard({r,onOpen,onInspect,onAssist}){
  const hex=STATE_HEX[r.operationalState]||'#64748b';
  const trouble=(r.holds?.length||0)+(r.openAssistance||0);
  const line=(Icon,label,value,muted)=><Stack direction="row" spacing={0.9} alignItems="flex-start" sx={{minWidth:0}}><Icon sx={{fontSize:16,mt:.2,color:'text.secondary',flexShrink:0}}/><Box sx={{minWidth:0}}><Typography sx={{fontSize:11,color:'text.secondary',lineHeight:1.2}}>{label}</Typography><Typography noWrap title={typeof value==='string'?value:undefined} sx={{fontSize:13,fontWeight:muted?500:750,color:muted?'text.disabled':'text.primary',lineHeight:1.35}}>{value}</Typography></Box></Stack>;
  return <ButtonBase onClick={onOpen} aria-label={`Open ${r.registrationNumber}`} sx={{display:'block',width:'100%',height:'100%',textAlign:'left',p:1.5,borderRadius:'16px',border:'1px solid',borderColor:trouble?alpha('#f59e0b',0.5):'divider',bgcolor:'background.paper',transition:'.15s ease','&:hover':{transform:'translateY(-2px)',borderColor:alpha(hex,0.5),boxShadow:`0 14px 26px -20px ${hex}`}}}>
    <Stack direction="row" spacing={1.25} alignItems="center">
      {r.primaryPhotoUrl
        ?<Box component="img" src={r.primaryPhotoUrl} alt="" aria-hidden sx={{width:56,height:40,objectFit:'cover',borderRadius:'10px',flexShrink:0}}/>
        :<Box sx={{width:56,height:40,borderRadius:'10px',display:'grid',placeItems:'center',flexShrink:0,bgcolor:alpha(hex,0.07)}}><Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{width:'88%',height:'80%',objectFit:'contain'}}/></Box>}
      <Box sx={{flex:1,minWidth:0}}>
        <Typography sx={{fontSize:15,fontWeight:900,letterSpacing:'-.01em',lineHeight:1.2}} noWrap>{r.registrationNumber}</Typography>
        <Typography sx={{fontSize:11.5,color:'text.secondary'}} noWrap>{[r.make,r.model].filter(Boolean).join(' ')||'Truck'} · Trailer {r.trailer?.registrationNumber||'—'}</Typography>
      </Box>
      <SoftPill label={pretty(r.operationalState||'UNKNOWN')} color={hex}/>
    </Stack>
    <Box sx={{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)',gap:1,mt:1.25,pt:1.1,borderTop:'1px dashed',borderColor:'divider'}}>
      {line(PersonIcon,'Driver',r.driver?.name||'No driver',!r.driver?.name)}
      {line(BadgeOutlinedIcon,'Coordinator',r.coordinator?.name||'None',!r.coordinator?.name)}
      <Box sx={{gridColumn:'1 / -1'}}>{line(RouteIcon,'Trip',r.trip?`${r.trip.number} · ${r.trip.origin||'—'} → ${r.trip.destination||'—'}`:'No active trip',!r.trip)}</Box>
      <Box sx={{gridColumn:'1 / -1'}}>{line(LocationOnIcon,'Last position',r.lastLocation?`${num(r.lastLocation.lat)}, ${num(r.lastLocation.lng)} · ${dt(r.lastLocation.at)}`:'No recent ping',!r.lastLocation)}</Box>
    </Box>
    {trouble>0&&<Stack direction="row" spacing={0.75} alignItems="center" sx={{mt:1,px:1,py:.6,borderRadius:'10px',bgcolor:alpha('#f59e0b',0.08)}}><WarningAmberIcon sx={{fontSize:16,color:'#d97706'}}/><Typography noWrap sx={{fontSize:12,fontWeight:700,color:'#b45309'}}>{r.openAssistance?`${r.openAssistance} assistance case${r.openAssistance===1?'':'s'}${r.holds?.[0]?' · ':''}`:''}{r.holds?.[0]?.reason||''}</Typography></Stack>}
    <Stack direction="row" spacing={0.75} sx={{mt:1.25}} onClick={(e)=>e.stopPropagation()}>
      <Button size="small" variant="outlined" startIcon={<FactCheckIcon/>} onClick={onInspect} sx={{borderRadius:'10px',textTransform:'none',fontWeight:750}}>Inspect</Button>
      <Button size="small" variant="outlined" color="warning" startIcon={<HandymanIcon/>} onClick={onAssist} sx={{borderRadius:'10px',textTransform:'none',fontWeight:750}}>Assist</Button>
      {r.driver?.phone&&<Button size="small" component="a" href={tel(r.driver.phone)} startIcon={<PhoneIcon/>} sx={{borderRadius:'10px',textTransform:'none',fontWeight:750}}>Call</Button>}
    </Stack>
  </ButtonBase>;
}
const d=(v)=>v?new Date(v).toLocaleDateString():'—';
const num=(v)=>v==null?'—':Number(v).toLocaleString(undefined,{maximumFractionDigits:1});
const statusColor=(v)=>({CLEAR:'success',READY:'success',VALID:'success',COMPLIANT:'success',OBSERVATION:'warning',WARNING:'warning',EXPIRING:'warning',HELD:'error',ESCALATED:'error',EXPIRED:'error',MISSING:'error',CRITICAL:'error',REQUESTED:'warning',ACKNOWLEDGED:'info',EN_ROUTE:'info',ON_SCENE:'info',IN_PROGRESS:'warning',WAITING_SUPPORT:'warning',RESOLVED:'success',CLOSED:'success'}[v]||'default');
const viewTitle={dashboard:'My Patrol',fleet:'Search Fleet',emergencies:'Road Patrol Emergencies',assistance:'Roadside Assistance',inspections:'Inspections & Follow-ups',map:'Patrol Map',reports:'My Patrol Reports',assignments:'My Patrol Coverage'};
const viewIcon={dashboard:ShieldMoonIcon,fleet:LocalShippingIcon,emergencies:ReportProblemIcon,assistance:HandymanIcon,inspections:FactCheckIcon,map:LocationOnIcon,reports:SummarizeIcon,assignments:BadgeIcon};

function Info({label,value}){return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={800} sx={{whiteSpace:'normal',wordBreak:'break-word'}}>{value||'—'}</Typography></Box>}
function wrapTitle(v){return {whiteSpace:'normal',wordBreak:'break-word',lineHeight:1.35}}
function ListToolbar({search,onSearch,placeholder,count,children}){return <Card sx={{mb:2,...softCard}}><CardContent sx={{py:1.75}}><Stack direction={{xs:'column',md:'row'}} spacing={1} alignItems={{md:'center'}}><TextField fullWidth size="small" placeholder={placeholder} value={search} onChange={(e)=>onSearch(e.target.value)} InputProps={{startAdornment:<SearchIcon fontSize="small" sx={{mr:1,color:'text.secondary'}}/>}}/>{children}<Chip size="small" label={`${count} visible`} sx={{fontWeight:700,borderRadius:'10px',bgcolor:(t)=>alpha(t.palette.primary.main,0.12),color:'primary.main'}}/></Stack></CardContent></Card>}
function filterHay(row,fields){return fields.map((f)=>typeof f==='function'?f(row):row?.[f]).filter(Boolean).join(' ').toLowerCase()}
function tel(value){return value?`tel:${String(value).replace(/\s+/g,'')}`:undefined}
function kmBetween(a,b){if(!a||!b||a.gpsLat==null||a.gpsLng==null||b.lat==null||b.lng==null)return null;const R=6371,toRad=(x)=>Number(x)*Math.PI/180;const dLat=toRad(b.lat-a.gpsLat),dLon=toRad(b.lng-a.gpsLng),lat1=toRad(a.gpsLat),lat2=toRad(b.lat);const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(h))}

function loadQueue(){try{return JSON.parse(localStorage.getItem(QUEUE_KEY)||'[]')}catch{return[]}}
function saveQueue(q){localStorage.setItem(QUEUE_KEY,JSON.stringify(q))}

export default function RoadPatrol({ view='dashboard' }) {
  const {toast}=useToast(); const navigate=useNavigate(); const [params]=useSearchParams();
  const ask = usePrompt();
  const [loading,setLoading]=useState(true); const [loadedView,setLoadedView]=useState(null); const [data,setData]=useState(null); const [rows,setRows]=useState([]); const [q,setQ]=useState(''); const [stateFilter,setStateFilter]=useState(params.get('state')||'');
  const [listSearch,setListSearch]=useState(''); const [listFilter,setListFilter]=useState(''); const [listFocus,setListFocus]=useState('');
  const [detail,setDetail]=useState(null); const [detailOpen,setDetailOpen]=useState(false); const [inspectOpen,setInspectOpen]=useState(false); const [assistOpen,setAssistOpen]=useState(false); const [costOpen,setCostOpen]=useState(false); const [activeAssistance,setActiveAssistance]=useState(null);
  const [offline,setOffline]=useState(!navigator.onLine); const [queued,setQueued]=useState(loadQueue().length); const [uploadingEvidence,setUploadingEvidence]=useState(false); const [officerLocation,setOfficerLocation]=useState(null);
  const [inspection,setInspection]=useState(newInspection());
  const [assistance,setAssistance]=useState({assistanceType:'BREAKDOWN',severity:'MODERATE',description:'',locationText:'',driverCanContinue:null,gpsLat:null,gpsLng:null,photos:[]});
  const [cost,setCost]=useState({amount:'',currency:'TZS',recipient:'',phone:'',reason:''});
  const [patrolAdmin,setPatrolAdmin]=useState(false); const [officerCatalog,setOfficerCatalog]=useState({officers:[],routes:[]}); const [assignmentOpen,setAssignmentOpen]=useState(false);
  const [assignmentForm,setAssignmentForm]=useState({companyId:'',officerId:'',title:'',coverageType:'ROUTE',routeId:'',region:'',corridorStart:'',corridorEnd:'',shiftStart:'06:00',shiftEnd:'18:00',notes:''}); const [reportDate,setReportDate]=useState(new Date().toISOString().slice(0,10));
  const [qInput,setQInput]=useState('');
  // The dashboard's period: the last 30 days unless chosen.
  const [patrolRange,setPatrolRange]=useState(()=>{const to=new Date();return{from:new Date(to.getFullYear(),to.getMonth(),to.getDate()-29),to}});
  const isoDay=(d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  useEffect(()=>{const t=setTimeout(()=>setQ(qInput.trim()),350);return()=>clearTimeout(t)},[qInput]);
  const [selectedAssignmentId,setSelectedAssignmentId]=useState(''); const [shiftBusy,setShiftBusy]=useState(false); const [shiftEndOpen,setShiftEndOpen]=useState(false); const [shiftEndRemarks,setShiftEndRemarks]=useState('');

  const getGps=()=>new Promise((resolve)=>{if(!navigator.geolocation)return resolve(null);navigator.geolocation.getCurrentPosition((p)=>resolve({gpsLat:p.coords.latitude,gpsLng:p.coords.longitude}),()=>resolve(null),{enableHighAccuracy:true,timeout:8000,maximumAge:60000})});
  const queueOffline=(kind,payload)=>{const next=[...loadQueue(),{id:`offline-${Date.now()}-${Math.random()}`,kind,payload,createdAt:new Date().toISOString()}];saveQueue(next);setQueued(next.length);toast.success('Saved offline. MS will sync it when internet returns.');};
  const uploadEvidence=async(files,setter)=>{const selected=Array.from(files||[]).slice(0,6);if(!selected.length)return;if(!navigator.onLine)return toast.error('Evidence upload needs connectivity. You can still save the roadside record offline and add evidence after reconnecting.');setUploadingEvidence(true);try{const uploaded=[];for(const file of selected){const fd=new FormData();fd.append('file',file);const r=await api.post('/fleet/uploads',fd,{headers:{'Content-Type':'multipart/form-data'},_silent:true});uploaded.push(r.data.data)}setter(x=>({...x,photos:[...(Array.isArray(x.photos)?x.photos:[]),...uploaded]}));toast.success(`${uploaded.length} evidence file(s) uploaded`)}catch(e){toast.error(e.response?.data?.message||'Evidence upload failed')}finally{setUploadingEvidence(false)}};
  const syncOffline=useCallback(async()=>{if(!navigator.onLine)return;const queue=loadQueue();if(!queue.length)return;const remaining=[];for(const item of queue){try{if(item.kind==='inspection')await api.post(`/fleet/roadpatrol/trucks/${item.payload.vehicleId}/inspect`,item.payload.body,{_silent:true});else if(item.kind==='assistance')await api.post('/fleet/roadpatrol/assistance',item.payload.body,{_silent:true});}catch{remaining.push(item)}}saveQueue(remaining);setQueued(remaining.length);if(remaining.length<queue.length)toast.success(`${queue.length-remaining.length} offline Road Patrol record(s) synced`);},[toast]);
  useEffect(()=>{const online=()=>{setOffline(false);syncOffline()};const off=()=>setOffline(true);window.addEventListener('online',online);window.addEventListener('offline',off);return()=>{window.removeEventListener('online',online);window.removeEventListener('offline',off)}},[syncOffline]);
  useEffect(()=>{if(!['map','dashboard'].includes(view))return;getGps().then(setOfficerLocation)},[view]);

  const load=useCallback(async()=>{setLoading(true);try{
    if(view==='dashboard'){const r=await api.get('/fleet/roadpatrol/dashboard',{params:{from:isoDay(patrolRange.from),to:isoDay(patrolRange.to)}});setData(r.data.data);setRows([]);setSelectedAssignmentId(prev=>prev||r.data.data?.shift?.assignmentId||r.data.data?.assignments?.[0]?.id||'')}
    else if(view==='fleet'){const r=await api.get('/fleet/roadpatrol/trucks',{params:{q:q||undefined,operationalState:stateFilter||undefined,active:'all'}});setRows(r.data.data||[])}
    else if(view==='emergencies'){const r=await api.get('/fleet/roadpatrol/emergencies');setRows(r.data.data||[])}
    else if(view==='assistance'){const r=await api.get('/fleet/roadpatrol/assistance');setRows(r.data.data||[])}
    else if(view==='inspections'){const r=await api.get('/fleet/roadpatrol/inspections');setRows(r.data.data||[])}
    else if(view==='map'){const r=await api.get('/fleet/roadpatrol/map');setRows(r.data.data||[]);setData(r.data.meta)}
    else if(view==='assignments'){const r=await api.get('/fleet/roadpatrol/assignments');setRows(r.data.data||[]);setPatrolAdmin(!!r.data.meta?.canManage);if(r.data.meta?.canManage){const c=await api.get('/fleet/roadpatrol/officers').catch(()=>({data:{data:{officers:[],routes:[]}}}));setOfficerCatalog(c.data.data||{officers:[],routes:[]});}}
  }catch(e){toast.error(e.response?.data?.message||'Could not load Road Patrol workspace')}finally{setLoading(false);setLoadedView(view)}},[view,q,stateFilter,toast,patrolRange]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{load()},[load]);
  useEffect(()=>{setListSearch('');setListFilter('');setListFocus('')},[view]);

  useEffect(()=>{const token=params.get('token');if(!token)return;(async()=>{try{const r=await api.get(`/fleet/roadpatrol/${encodeURIComponent(token)}`);const id=r.data.data?.vehicle?.id;if(id)await openTruck(id);else toast.error('QR did not resolve to a truck')}catch(e){toast.error(e.response?.data?.message||'Could not resolve truck QR')}})();// eslint-disable-next-line react-hooks/exhaustive-deps
  },[params]);

  const mapRows=useMemo(()=>{if(view!=='map')return rows;return [...rows].sort((a,b)=>{const da=kmBetween(officerLocation,a.lastLocation),db=kmBetween(officerLocation,b.lastLocation);return (da??Number.MAX_VALUE)-(db??Number.MAX_VALUE)})},[rows,officerLocation,view]);

  const fleetStats=useMemo(()=>({total:rows.length,onTrip:rows.filter((r)=>r.operationalState==='ON_TRIP').length,idle:rows.filter((r)=>r.operationalState==='IDLE').length,attention:rows.filter((r)=>(r.holds?.length||r.openAssistance>0)).length}),[rows]);
  const fleetVisible=useMemo(()=>{if(listFocus!=='attention')return rows;return rows.filter((r)=>(r.holds?.length||r.openAssistance>0))},[rows,listFocus]);
  const emergencyStats=useMemo(()=>({total:rows.length,newCount:rows.filter((r)=>r.status==='NEW').length,open:rows.filter((r)=>EMERGENCY_OPEN.includes(r.status)).length,resolved:rows.filter((r)=>r.status==='RESOLVED').length}),[rows]);
  const assistanceStats=useMemo(()=>({total:rows.length,open:rows.filter((r)=>ASSISTANCE_OPEN.includes(r.status)).length,critical:rows.filter((r)=>r.severity==='CRITICAL'||r.severity==='SERIOUS').length,resolved:rows.filter((r)=>['RESOLVED','CLOSED'].includes(r.status)).length}),[rows]);
  const inspectionStats=useMemo(()=>({total:rows.length,followUp:rows.filter((r)=>r.followUpRequired&&!['VERIFIED_FIXED'].includes(r.followUpStatus||'')).length,held:rows.filter((r)=>r.outcome==='HELD'||r.recommendation==='STOP_ESCALATE').length,clear:rows.filter((r)=>r.outcome==='CLEAR').length}),[rows]);
  const mapStats=useMemo(()=>({total:rows.length,located:rows.filter((r)=>r.lastLocation).length,onTrip:rows.filter((r)=>r.operationalState==='ON_TRIP').length,near:officerLocation?rows.filter((r)=>{const km=kmBetween(officerLocation,r.lastLocation);return km!=null&&km<=50}).length:0}),[rows,officerLocation]);
  const assignmentStats=useMemo(()=>({total:rows.length,active:rows.filter((r)=>r.isActive).length,inactive:rows.filter((r)=>!r.isActive).length,routes:rows.filter((r)=>r.coverageType==='ROUTE').length}),[rows]);
  const patrolAssignment=useMemo(()=>data?.assignments?.find(a=>a.id===(data?.shift?.assignmentId||selectedAssignmentId))||data?.assignments?.[0]||null,[data,selectedAssignmentId]);
  const patrolCoverage=useMemo(()=>{const s=listSearch.trim().toLowerCase();const base=data?.coverage||[];if(!s)return base;return base.filter(r=>filterHay(r,[r.registrationNumber,(x)=>x.driver?.name,(x)=>x.coordinator?.name,(x)=>x.trip?.number,(x)=>x.trip?.origin,(x)=>x.trip?.destination,(x)=>x.trip?.route?.name]).includes(s))},[data,listSearch]);

  const emergencyVisible=useMemo(()=>{const s=listSearch.trim().toLowerCase();return rows.filter((r)=>{if(listFocus==='open'&&!EMERGENCY_OPEN.includes(r.status))return false;if(listFocus==='new'&&r.status!=='NEW')return false;if(listFocus==='resolved'&&r.status!=='RESOLVED')return false;if(listFilter&&r.status!==listFilter)return false;if(!s)return true;return filterHay(r,[r.reference,r.category,r.description,(x)=>x.vehicle?.registrationNumber,(x)=>x.driver?.name,(x)=>x.reporterName]).includes(s)})},[rows,listSearch,listFilter,listFocus]);
  const assistanceVisible=useMemo(()=>{const s=listSearch.trim().toLowerCase();return rows.filter((r)=>{if(listFocus==='open'&&!ASSISTANCE_OPEN.includes(r.status))return false;if(listFocus==='critical'&&!(r.severity==='CRITICAL'||r.severity==='SERIOUS'))return false;if(listFocus==='resolved'&&!['RESOLVED','CLOSED'].includes(r.status))return false;if(listFilter&&r.status!==listFilter)return false;if(!s)return true;return filterHay(r,[r.reference,r.assistanceType,r.description,r.registrationNumber,r.driverName,r.locationText]).includes(s)})},[rows,listSearch,listFilter,listFocus]);
  const inspectionVisible=useMemo(()=>{const s=listSearch.trim().toLowerCase();return rows.filter((r)=>{if(listFocus==='followUp'&&!(r.followUpRequired&&!['VERIFIED_FIXED'].includes(r.followUpStatus||'')))return false;if(listFocus==='held'&&!(r.outcome==='HELD'||r.recommendation==='STOP_ESCALATE'))return false;if(listFilter&&r.outcome!==listFilter)return false;if(!s)return true;return filterHay(r,[r.registrationNumber,r.checkpoint,r.officerName,r.observedViolation,r.observations]).includes(s)})},[rows,listSearch,listFilter,listFocus]);
  const mapVisible=useMemo(()=>{const s=listSearch.trim().toLowerCase();const base=mapRows;return base.filter((r)=>{if(listFocus==='located'&&!r.lastLocation)return false;if(listFocus==='onTrip'&&r.operationalState!=='ON_TRIP')return false;if(listFilter&&r.operationalState!==listFilter)return false;if(!s)return true;return filterHay(r,[r.registrationNumber,(x)=>x.driver?.name,(x)=>x.trip?.number,(x)=>x.trip?.origin,(x)=>x.trip?.destination]).includes(s)})},[mapRows,listSearch,listFilter,listFocus]);
  const assignmentVisible=useMemo(()=>{const s=listSearch.trim().toLowerCase();return rows.filter((r)=>{if(listFocus==='active'&&!r.isActive)return false;if(listFocus==='inactive'&&r.isActive)return false;if(listFilter&&r.coverageType!==listFilter)return false;if(!s)return true;return filterHay(r,[r.title,r.region,r.corridorStart,r.corridorEnd,(x)=>`${x.officer?.firstName||''} ${x.officer?.lastName||''}`]).includes(s)})},[rows,listSearch,listFilter,listFocus]);
  const inspectionDecision=useMemo(()=>assessInspection(inspection.checklist,{hasTrailer:!!detail?.trailer}),[inspection.checklist,detail?.trailer]);

  const openTruck=async(id)=>{try{const r=await api.get(`/fleet/roadpatrol/trucks/${id}`);setDetail(r.data.data);setDetailOpen(true)}catch(e){toast.error(e.response?.data?.message||'Could not open truck')}};
  const openInspect=async(rowOrDetail)=>{const id=rowOrDetail?.vehicle?.id||rowOrDetail?.id;let truckDetail=detail;if(!truckDetail||truckDetail.vehicle?.id!==id){try{const r=await api.get(`/fleet/roadpatrol/trucks/${id}`);truckDetail=r.data.data;setDetail(truckDetail)}catch{return toast.error('Could not open truck')}}const gps=await getGps();setInspection({...newInspection(),checkpoint:rowOrDetail?.lastLocation?.source||truckDetail?.lastLocation?.source||'',...(gps||{})});setInspectOpen(true)};
  const openAssist=async(rowOrDetail)=>{const id=rowOrDetail?.vehicle?.id||rowOrDetail?.id;if(!detail||detail.vehicle?.id!==id){try{const r=await api.get(`/fleet/roadpatrol/trucks/${id}`);setDetail(r.data.data)}catch{return toast.error('Could not open truck')}}const gps=await getGps();setAssistance({assistanceType:'BREAKDOWN',severity:'MODERATE',description:'',locationText:'',driverCanContinue:null,photos:[],...(gps||{})});setAssistOpen(true)};

  const submitInspection=async()=>{if(!detail?.vehicle?.id)return;const decision=assessInspection(inspection.checklist,{hasTrailer:!!detail?.trailer});if(decision.missing.length)return toast.error(`Complete every applicable inspection item. Missing: ${decision.missing.slice(0,3).join(', ')}${decision.missing.length>3?'…':''}`);const body={checkpoint:inspection.checkpoint,observedViolation:inspection.observedViolation,observations:inspection.observations,followUpDueAt:inspection.followUpDueAt||null,gpsLat:inspection.gpsLat,gpsLng:inspection.gpsLng,photos:inspection.photos,inspectionDetails:{version:2,checklist:inspection.checklist,systemDecision:{outcome:decision.outcome,recommendation:decision.recommendation,routes:decision.routes,unsafeCount:decision.unsafe.length,attentionCount:decision.attention.length}}};if(!navigator.onLine){queueOffline('inspection',{vehicleId:detail.vehicle.id,body});setInspectOpen(false);return}try{await api.post(`/fleet/roadpatrol/trucks/${detail.vehicle.id}/inspect`,body,{_silent:true});toast.success(decision.outcome==='CLEAR'?'Inspection clear — truck may continue':'Inspection recorded and automatically routed for action');setInspectOpen(false);await load();await openTruck(detail.vehicle.id)}catch(e){toast.error(e.response?.data?.message||'Could not save inspection')}};
  const submitAssistance=async()=>{if(!detail?.vehicle?.id)return;const body={vehicleId:detail.vehicle.id,...assistance};if(!navigator.onLine){queueOffline('assistance',{body});setAssistOpen(false);return}try{await api.post('/fleet/roadpatrol/assistance',body,{_silent:true});toast.success('Roadside assistance case opened');setAssistOpen(false);await load()}catch(e){toast.error(e.response?.data?.message||'Could not open assistance case')}};
  const transitionAssistance=async(row,status)=>{try{await api.patch(`/fleet/roadpatrol/assistance/${row.id}`,{status},{_silent:true});toast.success(`${pretty(status)} recorded`);await load()}catch(e){toast.error(e.response?.data?.message||'Could not update assistance')}};
  const acknowledgeEmergency=async(row,status='ACKNOWLEDGED')=>{try{await api.patch(`/fleet/roadpatrol/emergencies/${row.id}`,{status},{_silent:true});toast.success(`Emergency marked ${pretty(status)}`);await load()}catch(e){toast.error(e.response?.data?.message||'Could not update emergency')}};
  const submitCost=async()=>{if(!activeAssistance)return;try{await api.post(`/fleet/roadpatrol/assistance/${activeAssistance.id}/cost-request`,{...cost,amount:Number(cost.amount)},{_silent:true});toast.success('Emergency support request sent for approval');setCostOpen(false);setCost({amount:'',currency:'TZS',recipient:'',phone:'',reason:''})}catch(e){toast.error(e.response?.data?.message||'Could not send emergency cost request')}};
  const followUp=async(row,status)=>{const note=await ask({title:status==='VERIFIED_FIXED'?'Verify the fix':'Add a follow-up',label:status==='VERIFIED_FIXED'?'What did you verify?':'Short follow-up note',confirmLabel:'Save'});if(note===null)return;try{await api.post(`/fleet/roadpatrol/inspections/${row.id}/follow-up`,{status,note},{_silent:true});toast.success(`Follow-up marked ${pretty(status)}`);await load()}catch(e){toast.error(e.response?.data?.message||'Could not update follow-up')}};
  const saveAssignment=async()=>{if(!assignmentForm.officerId||!assignmentForm.title)return toast.error('Select an officer and enter a coverage title');const officer=officerCatalog.officers.find(o=>o.id===assignmentForm.officerId);const body={...assignmentForm,companyId:assignmentForm.companyId||officer?.companyId,routeId:assignmentForm.routeId||null};try{await api.post('/fleet/roadpatrol/assignments',body,{_silent:true});toast.success('Road Patrol coverage assigned');setAssignmentOpen(false);await load()}catch(e){toast.error(e.response?.data?.message||'Could not assign patrol coverage')}};
  const exportPatrolReport=(format)=>{const qs=new URLSearchParams({format,dateFrom:reportDate,dateTo:reportDate});window.open(`/api/fleet/roadpatrol/reports/export?${qs.toString()}`,'_blank','noopener,noreferrer')};
  const startPatrol=async()=>{if(!selectedAssignmentId&&!data?.assignments?.length)return toast.error('You need an active Road Patrol coverage assignment before starting patrol');setShiftBusy(true);try{const gps=await getGps();await api.post('/fleet/roadpatrol/shift/start',{assignmentId:selectedAssignmentId||data?.assignments?.[0]?.id||null,...(gps||{})},{_silent:true});toast.success('Patrol shift started');await load()}catch(e){toast.error(e.response?.data?.message||'Could not start patrol shift')}finally{setShiftBusy(false)}};
  const endPatrol=async()=>{setShiftBusy(true);try{const gps=await getGps();await api.post('/fleet/roadpatrol/shift/end',{remarks:shiftEndRemarks,...(gps||{})},{_silent:true});toast.success('Patrol shift completed');setShiftEndOpen(false);setShiftEndRemarks('');await load()}catch(e){toast.error(e.response?.data?.message||'Could not end patrol shift')}finally{setShiftBusy(false)}};

  const title=viewTitle[view]||'Road Patrol';
  const HeroIcon=viewIcon[view]||ShieldMoonIcon;
  return <Box sx={{...pageSx,minWidth:0,maxWidth:'100%',overflowX:'clip'}}>
    {view!=='dashboard'&&<PageTitle icon={HeroIcon} title={title} lede={viewLede[view]}>
      {view==='dashboard'&&data&&<SoftPill label={data.shift?'On duty':'Not started'} color={data.shift?'#16a34a':'#64748b'}/>}
      {(offline||queued>0)&&<SoftPill label={offline?'Offline':`${queued} to sync`} color={offline?'#f59e0b':'#0891b2'}/>}
      <Tooltip title="Refresh"><span><IconButton aria-label="Refresh road patrol" onClick={load} disabled={loading} sx={{border:'1px solid',borderColor:'divider',borderRadius:'12px',width:38,height:38}}><RefreshIcon sx={{fontSize:18,animation:loading?'rpSpin 1s linear infinite':'none','@keyframes rpSpin':{to:{transform:'rotate(360deg)'}}}}/></IconButton></span></Tooltip>
    </PageTitle>}
    {(offline||queued>0)&&<Alert severity={offline?'warning':'info'} sx={{mb:1.75,borderRadius:'14px'}}>{offline?'Offline mode: inspections and assistance reports will be saved on this device until connectivity returns.':`${queued} Road Patrol record(s) are waiting to sync.`}</Alert>}

    {loading&&loadedView===view&&<LinearProgress sx={{mb:1,height:3,borderRadius:99}}/>}
    {loadedView!==view?<PatrolSkeleton view={view}/>:<>

    {view==='dashboard'&&data&&<PatrolDashboard
      data={data} range={patrolRange} onRange={setPatrolRange} loading={loading} onRefresh={load}
      offlineBadge={(offline||queued>0)?<Box component="span" sx={{px:1.1,py:.35,borderRadius:99,fontSize:12,fontWeight:800,bgcolor:'rgba(255,255,255,.2)'}}>{offline?'Offline':`${queued} to sync`}</Box>:null}
      assignment={patrolAssignment} assignments={data.assignments||[]} selectedAssignmentId={selectedAssignmentId} onSelectAssignment={setSelectedAssignmentId}
      shiftBusy={shiftBusy} onStart={startPatrol} onEnd={()=>setShiftEndOpen(true)}
      onOpen={openTruck} onInspect={openInspect} onAssist={openAssist} go={(path)=>navigate(path)}
    />}

    {view==='fleet'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="Results" value={fleetStats.total} icon={LocalShippingIcon} color="primary" onClick={()=>{setListFocus('');setStateFilter('');setQInput('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="On road" value={fleetStats.onTrip} icon={RouteIcon} color="success" onClick={()=>{setListFocus('');setStateFilter('ON_TRIP')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Idle" value={fleetStats.idle} icon={HourglassTopIcon} color="info" onClick={()=>{setListFocus('');setStateFilter('IDLE')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Attention" value={fleetStats.attention} icon={WarningAmberIcon} color="warning" onClick={()=>{setListFocus((f)=>f==='attention'?'':'attention');setStateFilter('')}}/></Grid>
      </Grid>
      <Card sx={{mb:1.75,...softCard}}><CardContent sx={{p:{xs:1.5,md:1.75},'&:last-child':{pb:{xs:1.5,md:1.75}}}}>
        <Stack direction={{xs:'column',lg:'row'}} spacing={1.25} alignItems={{lg:'center'}}>
          <TextField size="small" value={qInput} onChange={(e)=>setQInput(e.target.value)} placeholder="Search registration, driver, trip or route…" sx={{flex:'1 1 320px'}}
            inputProps={{'aria-label':'Search fleet'}}
            InputProps={{startAdornment:<InputAdornment position="start"><SearchIcon fontSize="small"/></InputAdornment>,endAdornment:qInput?<InputAdornment position="end"><IconButton size="small" aria-label="Clear search" onClick={()=>setQInput('')}><ClearIcon fontSize="small"/></IconButton></InputAdornment>:null,sx:{borderRadius:'12px'}}}/>
          <Stack direction="row" spacing={0.5} sx={{overflowX:'auto',flexShrink:0}} role="group" aria-label="State">
            {FLEET_STATES.map(([key,label])=>{const on=stateFilter===key&&listFocus!=='attention';const hex=STATE_HEX[key]||'#4f46e5';return <ButtonBase key={key||'all'} onClick={()=>{setStateFilter(key);setListFocus('')}} aria-pressed={on} sx={{flexShrink:0,px:1.2,py:.7,borderRadius:'10px',fontSize:12.5,fontWeight:750,border:'1px solid',borderColor:on?hex:'divider',color:on?'#fff':'text.primary',bgcolor:on?hex:'background.paper'}}>{label}</ButtonBase>})}
          </Stack>
        </Stack>
        <Typography sx={{fontSize:12.5,color:'text.secondary',mt:1}}>{loading?'Searching…':`${fleetVisible.length} truck${fleetVisible.length===1?'':'s'}${q?` matching “${q}”`:''}${listFocus==='attention'?' needing attention':''}`}</Typography>
      </CardContent></Card>
      {!fleetVisible.length&&!loading?<EmptyState title="No trucks found" subtitle="Try another registration, driver or state."/>:<Box sx={{display:'grid',gap:1.25,gridTemplateColumns:{xs:'1fr',md:'1fr 1fr',xl:'repeat(3,minmax(0,1fr))'}}}>{fleetVisible.map(r=><FleetTruckCard key={r.id} r={r} onOpen={()=>openTruck(r.id)} onInspect={()=>openInspect(r)} onAssist={()=>openAssist(r)}/>)}</Box>}
    </>}

    {view==='emergencies'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="New" value={emergencyStats.newCount} icon={NewReleasesIcon} color="error" onClick={()=>{setListFocus((f)=>f==='new'?'':'new');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Open" value={emergencyStats.open} icon={HourglassTopIcon} color="warning" onClick={()=>{setListFocus((f)=>f==='open'?'':'open');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Resolved" value={emergencyStats.resolved} icon={CheckCircleIcon} color="success" onClick={()=>{setListFocus((f)=>f==='resolved'?'':'resolved');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="All" value={emergencyStats.total} icon={ReportProblemIcon} color="primary" onClick={()=>{setListFocus('');setListFilter('')}}/></Grid>
      </Grid>
      <Toolbar search={listSearch} onSearch={setListSearch} placeholder="Search reference, truck, driver…" count={emergencyVisible.length} noun="emergency" nouns="emergencies"
        options={[['','All'],...['NEW','ACKNOWLEDGED','IN_REVIEW','RESOLVED'].map((x)=>[x,pretty(x),hexOf(x)])]} value={listFilter} onPick={(v)=>{setListFilter(v);setListFocus('')}}/>
      {!emergencyVisible.length?<EmptyState title="No emergencies" subtitle="Emergencies reported by drivers or the public show here."/>:<Stack spacing={1}>{emergencyVisible.map(r=><RowCard key={r.id} accent={hexOf(r.status)}
        lead={<LeadBadge icon={r.status==='RESOLVED'?CheckCircleIcon:r.status==='NEW'?NewReleasesIcon:ReportProblemIcon} color={hexOf(r.status)}/>}
        title={<>{r.reference} <Box component="span" sx={{color:'text.secondary',fontWeight:700}}>· {pretty(r.category)}</Box></>}
        pills={<><SoftPill label={pretty(r.status)} color={hexOf(r.status)}/>{r.vehicle?.registrationNumber&&<SoftPill label={r.vehicle.registrationNumber} color="#4f46e5"/>}</>}
        sub={`${r.reporterName||'Reporter'}${r.reporterPhone?` · ${r.reporterPhone}`:''} · ${dt(r.createdAt)}`}
        body={r.description}
        facts={[['Driver',r.driver?.name],['Coordinator',r.coordinator?.name],r.gpsLat!=null&&r.gpsLng!=null?['GPS',`${num(r.gpsLat)}, ${num(r.gpsLng)}`]:null]}
        actions={<>
          {r.status==='NEW'&&<Act variant="contained" color="error" onClick={()=>acknowledgeEmergency(r)}>Acknowledge</Act>}
          {['NEW','ACKNOWLEDGED'].includes(r.status)&&<Act color="warning" onClick={()=>acknowledgeEmergency(r,'IN_REVIEW')}>Review</Act>}
          {['ACKNOWLEDGED','IN_REVIEW'].includes(r.status)&&<Act variant="contained" color="success" onClick={()=>acknowledgeEmergency(r,'RESOLVED')}>Resolve</Act>}
          {r.vehicle?.id&&<Act color="warning" icon={HandymanIcon} onClick={()=>openAssist({id:r.vehicle.id})}>Assistance</Act>}
          {r.vehicle?.id&&<Act onClick={()=>openTruck(r.vehicle.id)}>Open truck</Act>}
          {r.driver?.phone&&<Act href={tel(r.driver.phone)} icon={PhoneIcon}>Driver</Act>}
          {r.coordinator?.phone&&<Act href={tel(r.coordinator.phone)} icon={PhoneIcon}>TC</Act>}
        </>}/>)}</Stack>}
    </>}

    {view==='assistance'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="Open" value={assistanceStats.open} icon={HandymanIcon} color="warning" onClick={()=>{setListFocus((f)=>f==='open'?'':'open');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Critical" value={assistanceStats.critical} icon={WarningAmberIcon} color="error" onClick={()=>{setListFocus((f)=>f==='critical'?'':'critical');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Resolved" value={assistanceStats.resolved} icon={CheckCircleIcon} color="success" onClick={()=>{setListFocus((f)=>f==='resolved'?'':'resolved');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="All" value={assistanceStats.total} icon={HandymanIcon} color="primary" onClick={()=>{setListFocus('');setListFilter('')}}/></Grid>
      </Grid>
      <Toolbar search={listSearch} onSearch={setListSearch} placeholder="Search reference, truck, driver, location…" count={assistanceVisible.length} noun="case" nouns="cases"
        options={[['','All'],...['REQUESTED','ACKNOWLEDGED','EN_ROUTE','ON_SCENE','RESOLVED','CLOSED'].map((x)=>[x,pretty(x),hexOf(x)])]} value={listFilter} onPick={(v)=>{setListFilter(v);setListFocus('')}}/>
      {!assistanceVisible.length?<EmptyState title="No assistance cases" subtitle="Breakdowns and roadside help you open show here, from request to resolved."/>:<Stack spacing={1}>{assistanceVisible.map(r=>{
        const next=ASSIST_NEXT[r.status];
        return <RowCard key={r.id} accent={hexOf(r.severity)}
          lead={<LeadBadge icon={HandymanIcon} color={hexOf(r.severity)}/>}
          title={<>{r.reference} <Box component="span" sx={{color:'text.secondary',fontWeight:700}}>· {pretty(r.assistanceType)}</Box></>}
          pills={<><SoftPill label={pretty(r.severity)} color={hexOf(r.severity)}/>{r.registrationNumber&&<SoftPill label={r.registrationNumber} color="#4f46e5"/>}</>}
          sub={`${r.driverName||'Driver'}${r.driverPhone?` · ${r.driverPhone}`:''} · ${r.locationText||'Location not given'} · ${dt(r.createdAt)}`}
          body={r.description}
          footer={<AssistSteps status={r.status}/>}
          actions={<>
            {next&&<Act variant="contained" color={next[0]==='RESOLVED'?'success':'primary'} onClick={()=>transitionAssistance(r,next[0])}>{next[1]}</Act>}
            {!['RESOLVED','CLOSED','CANCELLED'].includes(r.status)&&next?.[0]!=='RESOLVED'&&<Act color="success" onClick={()=>transitionAssistance(r,'RESOLVED')}>Resolve</Act>}
            <Act color="warning" icon={PaidIcon} onClick={()=>{setActiveAssistance(r);setCostOpen(true)}}>Cost request</Act>
            <Act onClick={()=>openTruck(r.vehicleId)}>Open truck</Act>
            {r.driverPhone&&<Act href={tel(r.driverPhone)} icon={PhoneIcon}>Call</Act>}
          </>}/>;
      })}</Stack>}
    </>}

    {view==='inspections'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="Follow-up" value={inspectionStats.followUp} icon={HourglassTopIcon} color="warning" onClick={()=>{setListFocus((f)=>f==='followUp'?'':'followUp');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Held" value={inspectionStats.held} icon={WarningAmberIcon} color="error" onClick={()=>{setListFocus((f)=>f==='held'?'':'held');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Clear" value={inspectionStats.clear} icon={CheckCircleIcon} color="success" onClick={()=>{setListFocus('');setListFilter('CLEAR')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="All" value={inspectionStats.total} icon={FactCheckIcon} color="primary" onClick={()=>{setListFocus('');setListFilter('')}}/></Grid>
      </Grid>
      <Toolbar search={listSearch} onSearch={setListSearch} placeholder="Search truck, checkpoint, officer…" count={inspectionVisible.length} noun="inspection" nouns="inspections"
        options={[['','All'],...OUTCOMES.map((x)=>[x,pretty(x),hexOf(x)])]} value={listFilter} onPick={(v)=>{setListFilter(v);setListFocus('')}}/>
      {!inspectionVisible.length?<EmptyState title="No inspections" subtitle="Inspect a truck from My Patrol or Search Fleet; it shows here with any follow-up."/>:<Stack spacing={1}>{inspectionVisible.map(r=>{
        const open=r.followUpRequired&&r.followUpStatus!=='VERIFIED_FIXED';
        const recHex=r.recommendation==='STOP_ESCALATE'?'#dc2626':r.recommendation==='CONTINUE_WITH_ATTENTION'?'#f59e0b':'#16a34a';
        return <RowCard key={r.id} accent={hexOf(r.outcome)}
          lead={<Box sx={{width:52,height:40,borderRadius:'12px',display:'grid',placeItems:'center',bgcolor:alpha(hexOf(r.outcome),0.08)}}><Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{width:'86%',height:'76%',objectFit:'contain'}}/></Box>}
          title={<>{r.registrationNumber||'Truck'} <Box component="span" sx={{color:'text.secondary',fontWeight:700}}>· {r.checkpoint||'Roadside'}</Box></>}
          pills={<><SoftPill label={pretty(r.outcome)} color={hexOf(r.outcome)}/>{r.recommendation&&<SoftPill label={pretty(r.recommendation)} color={recHex}/>}</>}
          sub={`${dt(r.createdAt)} · ${r.officerName||'Road Patrol'}`}
          body={r.observedViolation||r.observations}
          footer={r.followUpRequired&&<Stack direction="row" spacing={0.75} alignItems="center" sx={{px:1,py:.6,borderRadius:'10px',bgcolor:alpha(open?'#f59e0b':'#16a34a',0.08)}}>{open?<HourglassTopIcon sx={{fontSize:16,color:'#d97706'}}/>:<CheckCircleIcon sx={{fontSize:16,color:'#16a34a'}}/>}<Typography sx={{fontSize:12.5,fontWeight:750,color:open?'#b45309':'#15803d'}}>Follow-up {pretty(r.followUpStatus||'OPEN').toLowerCase()} · due {d(r.followUpDueAt)}</Typography></Stack>}
          actions={open&&<>
            <Act variant="contained" color="success" onClick={()=>followUp(r,'VERIFIED_FIXED')}>Verified fixed</Act>
            <Act color="warning" onClick={()=>followUp(r,'STILL_OPEN')}>Still open</Act>
            <Act color="error" onClick={()=>followUp(r,'ESCALATED')}>Escalate</Act>
          </>}/>;
      })}</Stack>}
    </>}

    {view==='map'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="Tracked" value={mapStats.located} icon={LocationOnIcon} color="primary" onClick={()=>{setListFocus((f)=>f==='located'?'':'located');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="On road" value={mapStats.onTrip} icon={RouteIcon} color="success" onClick={()=>{setListFocus((f)=>f==='onTrip'?'':'onTrip');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Within 50 km" value={mapStats.near} icon={ShieldMoonIcon} color="info" onClick={()=>setListFocus('')}/></Grid>
        <Grid item xs={6} md={3}><Tile label="All" value={mapStats.total} icon={LocalShippingIcon} color="primary" onClick={()=>{setListFocus('');setListFilter('')}}/></Grid>
      </Grid>
      <Box sx={{display:'grid',gap:1.75,alignItems:'start',gridTemplateColumns:{xs:'minmax(0,1fr)',lg:'360px minmax(0,1fr)'}}}>
        <Card sx={{...softCard,position:{lg:'sticky'},top:{lg:16}}}><CardContent sx={{p:2}}>
          <Typography sx={{fontSize:15,fontWeight:850}}>Around you</Typography>
          <Typography sx={{fontSize:12.5,color:'text.secondary',mb:1}}>Each dot is a truck at its last real ping; rings are 25, 50, 100 and 200 km.</Typography>
          <PatrolRadar me={officerLocation} rows={mapVisible} onOpen={(id)=>openTruck(id)}/>
          {data?.note&&<Typography sx={{fontSize:11.5,color:'text.secondary',mt:1}}>{data.note}</Typography>}
        </CardContent></Card>
        <Box sx={{minWidth:0}}>
          <Toolbar search={listSearch} onSearch={setListSearch} placeholder="Search truck, driver, trip…" count={mapVisible.length} noun="truck" nouns="trucks" suffix={officerLocation?' · nearest first':' · turn on location to sort by distance'}
            options={[['','All'],...['ON_TRIP','IDLE','UNDER_MAINTENANCE','ASSIGNED','AVAILABLE'].map((x)=>[x,pretty(x),STATE_HEX[x]])]} value={listFilter} onPick={(v)=>{setListFilter(v);setListFocus('')}}/>
          {!mapVisible.length?<EmptyState title="No location data" subtitle="Trucks appear here once they send a location ping."/>:<Box sx={{display:'grid',gap:1.1,gridTemplateColumns:{xs:'minmax(0,1fr)',md:'repeat(2,minmax(0,1fr))'}}}>{mapVisible.map(r=>{
            const km=kmBetween(officerLocation,r.lastLocation);
            const hex=STATE_HEX[r.operationalState]||'#64748b';
            return <ButtonBase key={r.id} onClick={()=>openTruck(r.id)} sx={{display:'flex',alignItems:'stretch',gap:1.25,width:'100%',textAlign:'left',p:1.25,borderRadius:'14px',border:'1px solid',borderColor:'divider',bgcolor:'background.paper',minWidth:0,'&:hover':{borderColor:alpha(hex,0.5),boxShadow:`0 12px 24px -20px ${hex}`}}}>
              <Box sx={{width:64,flexShrink:0,borderRadius:'12px',display:'grid',placeItems:'center',textAlign:'center',color:km!=null?'#0891b2':'text.disabled',bgcolor:km!=null?alpha('#0891b2',0.08):alpha('#94a3b8',0.1)}}>
                <Box><Typography sx={{fontSize:18,fontWeight:900,lineHeight:1,fontVariantNumeric:'tabular-nums'}}>{km!=null?(km<10?num(km):Math.round(km)):'—'}</Typography><Typography sx={{fontSize:10.5,fontWeight:800}}>km</Typography></Box>
              </Box>
              <Box sx={{flex:1,minWidth:0}}>
                <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between"><Typography sx={{fontSize:14,fontWeight:900}} noWrap>{r.registrationNumber}</Typography><SoftPill label={pretty(r.operationalState||'UNKNOWN')} color={hex}/></Stack>
                <Typography sx={{fontSize:12,color:'text.secondary'}} noWrap>{r.driver?.name||'No driver'} · {r.trip?.number||'No trip'}</Typography>
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{mt:.4,minWidth:0}}><LocationOnIcon sx={{fontSize:15,color:r.lastLocation?'#4f46e5':'text.disabled'}}/><Typography noWrap sx={{fontSize:12,fontWeight:700,fontVariantNumeric:'tabular-nums',minWidth:0}}>{r.lastLocation?`${num(r.lastLocation.lat)}, ${num(r.lastLocation.lng)} · ${pretty(r.lastLocation.source)} · ${dt(r.lastLocation.at)}${r.lastLocation.speed!=null?` · ${num(r.lastLocation.speed)} km/h`:''}`:'No ping yet'}</Typography></Stack>
                {r.lastLocation&&<Box onClick={(e)=>e.stopPropagation()} sx={{mt:.5}}><Act href={`https://www.google.com/maps/search/?api=1&query=${r.lastLocation.lat},${r.lastLocation.lng}`} target icon={LocationOnIcon}>Open in Maps</Act></Box>}
              </Box>
            </ButtonBase>;
          })}</Box>}
        </Box>
      </Box>
    </>}

    {view==='reports'&&<>
      <Card sx={softCard}><CardContent sx={{p:{xs:2,md:2.5}}}>
        <Stack direction={{xs:'column',md:'row'}} spacing={2} alignItems={{md:'center'}} justifyContent="space-between">
          <Stack direction="row" spacing={1.25} alignItems="center">
            <Box sx={{width:44,height:44,borderRadius:'14px',display:'grid',placeItems:'center',color:'#4f46e5',bgcolor:alpha('#4f46e5',0.1)}}><SummarizeIcon/></Box>
            <Box><Typography sx={{fontSize:16,fontWeight:900}}>Export my patrol day</Typography><Typography sx={{fontSize:12.5,color:'text.secondary'}}>Every inspection you recorded on the day, with findings and follow-ups.</Typography></Box>
          </Stack>
          <TextField type="date" size="small" label="Day" InputLabelProps={{shrink:true}} value={reportDate} onChange={e=>setReportDate(e.target.value)} InputProps={{sx:{borderRadius:'12px'}}} sx={{width:{xs:'100%',md:200}}}/>
        </Stack>
        <Box sx={{display:'grid',gap:1.25,mt:2,gridTemplateColumns:{xs:'1fr',sm:'repeat(3,minmax(0,1fr))'}}}>
          {[['pdf','PDF','Ready to print or send',PictureAsPdfIcon,'#dc2626'],['docx','Word','To edit and add notes',DescriptionIcon,'#2563eb'],['xlsx','Excel','For sorting and totals',TableChartIcon,'#16a34a']].map(([fmt,label,hint,Icon,hex])=>(
            <ButtonBase key={fmt} onClick={()=>exportPatrolReport(fmt)} sx={{justifyContent:'flex-start',gap:1.25,p:1.5,borderRadius:'16px',textAlign:'left',border:'1.5px solid',borderColor:alpha(hex,0.2),bgcolor:alpha(hex,0.05),transition:'.15s ease','&:hover':{transform:'translateY(-2px)',borderColor:alpha(hex,0.55),boxShadow:`0 14px 26px -20px ${hex}`}}}>
              <Box sx={{width:42,height:42,borderRadius:'12px',display:'grid',placeItems:'center',color:hex,bgcolor:alpha(hex,0.12)}}><Icon/></Box>
              <Box><Typography sx={{fontSize:14.5,fontWeight:850}}>{label}</Typography><Typography sx={{fontSize:12,color:'text.secondary'}}>{hint}</Typography></Box>
            </ButtonBase>
          ))}
        </Box>
        <Typography sx={{fontSize:12,color:'text.secondary',mt:1.5}}>Report for {new Date(reportDate).toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}. It opens in a new tab.</Typography>
      </CardContent></Card>
    </>}

    {view==='assignments'&&<>
      <Grid container spacing={1.25} sx={{mb:1.75}}>
        <Grid item xs={6} md={3}><Tile label="Active" value={assignmentStats.active} icon={BadgeIcon} color="success" onClick={()=>{setListFocus((f)=>f==='active'?'':'active');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Inactive" value={assignmentStats.inactive} icon={HourglassTopIcon} color="default" onClick={()=>{setListFocus((f)=>f==='inactive'?'':'inactive');setListFilter('')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="Routes" value={assignmentStats.routes} icon={RouteIcon} color="primary" onClick={()=>{setListFocus('');setListFilter('ROUTE')}}/></Grid>
        <Grid item xs={6} md={3}><Tile label="All" value={assignmentStats.total} icon={BadgeIcon} color="info" onClick={()=>{setListFocus('');setListFilter('')}}/></Grid>
      </Grid>
      <Toolbar search={listSearch} onSearch={setListSearch} placeholder="Search officer, corridor, region…" count={assignmentVisible.length} noun="coverage" nouns="coverages"
        options={[['','All'],['ROUTE','Route','#4f46e5'],['CORRIDOR','Corridor','#0891b2'],['ZONE','Zone','#7c3aed'],['REGION','Region','#d97706']]} value={listFilter} onPick={(v)=>{setListFilter(v);setListFocus('')}}
        action={patrolAdmin&&<Button variant="contained" disableElevation startIcon={<BadgeIcon/>} onClick={()=>setAssignmentOpen(true)} sx={{borderRadius:'12px',textTransform:'none',fontWeight:800,height:38,flexShrink:0}}>Assign coverage</Button>}/>
      {!assignmentVisible.length?<EmptyState title="No patrol coverage" subtitle={patrolAdmin?'Assign an officer to a route, corridor or region.':'No coverage has been assigned yet.'}/>:<Box sx={{display:'grid',gap:1.25,gridTemplateColumns:{xs:'minmax(0,1fr)',md:'repeat(2,minmax(0,1fr))',xl:'repeat(3,minmax(0,1fr))'}}}>{assignmentVisible.map(r=>{
        const name=r.officer?`${r.officer.firstName} ${r.officer.lastName}`:'Unassigned';
        const initials=name.split(/\s+/).slice(0,2).map((w)=>w[0]).join('').toUpperCase();
        return <Box key={r.id} sx={{p:1.5,borderRadius:'16px',border:'1px solid',borderColor:r.isActive?alpha('#16a34a',0.35):'divider',bgcolor:'background.paper',opacity:r.isActive?1:0.75,minWidth:0}}>
          <Stack direction="row" spacing={1.25} alignItems="center">
            <Box sx={{width:40,height:40,borderRadius:'50%',display:'grid',placeItems:'center',flexShrink:0,fontSize:13,fontWeight:850,color:'#4f46e5',bgcolor:alpha('#4f46e5',0.1)}}>{initials}</Box>
            <Box sx={{flex:1,minWidth:0}}>
              <Typography sx={{fontSize:14,fontWeight:900}} noWrap title={r.title}>{r.title}</Typography>
              <Typography sx={{fontSize:12,color:'text.secondary'}} noWrap>{name}{r.officer?.jobTitle?` · ${r.officer.jobTitle}`:''}</Typography>
            </Box>
            <SoftPill label={r.isActive?'Active':'Inactive'} color={r.isActive?'#16a34a':'#64748b'}/>
          </Stack>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{mt:1.25,p:1,borderRadius:'12px',bgcolor:alpha('#4f46e5',0.04),minWidth:0}}>
            <SoftPill label={pretty(r.coverageType)} color="#4f46e5"/>
            <Typography noWrap sx={{fontSize:13,fontWeight:750,minWidth:0}}>{[r.corridorStart,r.corridorEnd].filter(Boolean).join(' → ')||r.region||'Coverage set'}</Typography>
          </Stack>
          <Stack direction="row" spacing={2} sx={{mt:1}}>
            <Typography sx={{fontSize:12,color:'text.secondary'}}>Shift <b>{r.shiftStart&&r.shiftEnd?`${r.shiftStart}–${r.shiftEnd}`:'not fixed'}</b></Typography>
            {r.region&&<Typography sx={{fontSize:12,color:'text.secondary'}} noWrap>Region <b>{r.region}</b></Typography>}
          </Stack>
          {r.notes&&<Typography sx={{fontSize:12.5,color:'text.secondary',mt:.75}}>{r.notes}</Typography>}
          {patrolAdmin&&<Box sx={{mt:1}}><Act color={r.isActive?'warning':'success'} onClick={async()=>{await api.patch(`/fleet/roadpatrol/assignments/${r.id}`,{isActive:!r.isActive},{_silent:true});await load()}}>{r.isActive?'Deactivate':'Activate'}</Act></Box>}
        </Box>;
      })}</Box>}
    </>}
    </>}

    <Dialog open={detailOpen} onClose={()=>setDetailOpen(false)} maxWidth="lg" fullWidth fullScreen={false}><DialogTitle>{detail?.vehicle?.registrationNumber||'Road Patrol Truck Card'}</DialogTitle><DialogContent dividers>{detail&&<Stack spacing={2}>
      <Stack direction={{xs:'column',md:'row'}} justifyContent="space-between" gap={1}><Box><Typography variant="h5" fontWeight={950}>{detail.vehicle.registrationNumber} <Chip size="small" label={pretty(detail.vehicle.status)}/></Typography><Typography color="text.secondary">{[detail.vehicle.make,detail.vehicle.model].filter(Boolean).join(' ')} · Trailer {detail.trailer?.registrationNumber||'—'} · {num(detail.vehicle.currentOdometer)} km</Typography></Box><Stack direction="row" spacing={1} flexWrap="wrap"><Button variant="contained" startIcon={<FactCheckIcon/>} onClick={()=>openInspect(detail)}>Inspect Truck</Button><Button color="warning" variant="outlined" startIcon={<ReportProblemIcon/>} onClick={()=>openAssist(detail)}>Assist Driver</Button></Stack></Stack>
      <Grid container spacing={1.2}><Grid item xs={12} md={4}><Card variant="outlined"><CardContent><Typography fontWeight={900}>Driver</Typography><Info label="Name" value={detail.driver?.name}/><Info label="Phone" value={detail.driver?.phone}/><Info label="Licence" value={detail.driver?.licenceNumber?`${detail.driver.licenceNumber} · ${detail.driver.licenceClass||''}`:'—'}/><Info label="Licence expiry" value={d(detail.driver?.licenceExpiry)}/>{detail.driver?.passportRequired&&<><Info label="Passport" value={detail.driver?.passportNumber}/><Info label="Passport expiry" value={d(detail.driver?.passportExpiry)}/></>}<Stack direction="row" spacing={1} mt={1}>{detail.driver?.phone&&<Button size="small" component="a" href={tel(detail.driver.phone)} startIcon={<PhoneIcon/>}>Call Driver</Button>}</Stack></CardContent></Card></Grid><Grid item xs={12} md={4}><Card variant="outlined"><CardContent><Typography fontWeight={900}>Transport Coordinator</Typography><Info label="Name" value={detail.coordinator?.name}/><Info label="Phone" value={detail.coordinator?.phone}/><Info label="Trip" value={detail.trip?.number}/><Info label="Route" value={detail.trip?`${detail.trip.origin||'—'} → ${detail.trip.destination||'—'}`:'No active trip'}/>{detail.coordinator?.phone&&<Button size="small" component="a" href={tel(detail.coordinator.phone)} startIcon={<PhoneIcon/>} sx={{mt:1}}>Call TC</Button>}</CardContent></Card></Grid><Grid item xs={12} md={4}><Card variant="outlined"><CardContent><Typography fontWeight={900}>Current Journey</Typography><Info label="Status" value={pretty(detail.trip?.status)}/><Info label="Client" value={detail.trip?.client?.name}/><Info label="Cargo" value={detail.trip?.cargoDescription}/><Info label="Loaded tonnes" value={detail.trip?.loadedTonnes!=null?`${num(detail.trip.loadedTonnes)} t`:null}/><Info label="Expected arrival" value={dt(detail.trip?.expectedArrival)}/><Info label="Last location" value={detail.lastLocation?`${num(detail.lastLocation.lat)}, ${num(detail.lastLocation.lng)} · ${dt(detail.lastLocation.at)}`:'No recent location'}/></CardContent></Card></Grid></Grid>
      <Card variant="outlined"><CardContent><Stack direction="row" justifyContent="space-between"><Box><Typography fontWeight={950}>Operational Readiness</Typography><Typography variant="body2" color="text.secondary">Road Patrol awareness only — source departments own their holds and master data.</Typography></Box><Chip color={detail.readiness?.eligible?'success':'error'} label={`${detail.readiness?.score??'—'}/100 · ${pretty(detail.readiness?.status||'UNKNOWN')}`}/></Stack>{detail.readiness?.blockers?.map((b,i)=><Alert key={i} severity="error" sx={{mt:1}}><b>{b.owner||b.source||'Owner'}:</b> {b.reason}</Alert>)}{detail.readiness?.warnings?.map((b,i)=><Alert key={i} severity="warning" sx={{mt:1}}>{b.reason||b.message||String(b)}</Alert>)}</CardContent></Card>
      <Card variant="outlined"><CardContent><Stack direction="row" justifyContent="space-between"><Box><Typography fontWeight={950}>Trip Compliance</Typography><Typography variant="body2" color="text.secondary">Applicable to the current operation. Road Patrol may view evidence but cannot edit verified expiry dates.</Typography></Box><Chip color={detail.compliance?.eligible?'success':'error'} label={detail.compliance?.eligible?'Ready':'Hold / attention'}/></Stack>{detail.compliance?.blockers?.map((b,i)=><Alert key={i} severity="error" sx={{mt:1}}>{b.message}</Alert>)}<Grid container spacing={1} mt={.5}>{detail.documents?.slice(0,12).map(doc=><Grid item xs={12} sm={6} md={4} key={doc.id}><Box sx={{p:1,border:'1px solid',borderColor:'divider',borderRadius:'10px'}}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>{doc.label}</Typography><Chip size="small" color={statusColor(doc.status)} label={pretty(doc.status)}/></Stack><Typography variant="caption" color="text.secondary">Expires {d(doc.expiryDate)}{doc.daysLeft!=null?` · ${doc.daysLeft}d`:''}</Typography>{doc.fileUrl&&<Button size="small" component="a" href={doc.fileUrl} target="_blank">View document</Button>}</Box></Grid>)}</Grid></CardContent></Card>
      {!!detail.followUps?.length&&<Alert severity="warning"><b>Previous Road Patrol finding requires follow-up.</b> {detail.followUps[0].observedViolation||detail.followUps[0].observations||'Verify corrective action before clearing.'}</Alert>}
      <Card variant="outlined"><CardContent><Typography fontWeight={950}>Recent Road Patrol History</Typography>{!detail.recentInspections?.length?<Typography variant="body2" color="text.secondary">No previous roadside inspections.</Typography>:detail.recentInspections.map(x=><Box key={x.id} sx={{py:.8,borderBottom:'1px solid',borderColor:'divider'}}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>{x.checkpoint||'Roadside'} · {pretty(x.outcome)}</Typography><Typography variant="caption" color="text.secondary">{dt(x.createdAt)}</Typography></Stack><Typography variant="body2" color="text.secondary">{x.observedViolation||x.observations||'No observation'}</Typography></Box>)}</CardContent></Card>
    </Stack>}</DialogContent><DialogActions><Button onClick={()=>setDetailOpen(false)}>Close</Button></DialogActions></Dialog>

    <Dialog open={inspectOpen} onClose={()=>setInspectOpen(false)} maxWidth="lg" fullWidth>
      <DialogTitle>Structured Roadside Inspection · {detail?.vehicle?.registrationNumber}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="info">Inspect what is actually on the road. FleetOps calculates the outcome and routes findings automatically — the officer does not manually choose CLEAR, Workshop, SHEQ or Compliance.</Alert>
          <Card variant="outlined" sx={{borderRadius:'14px'}}><CardContent><Grid container spacing={1.5}>
            <Grid item xs={6} md={3}><Info label="Truck" value={detail?.vehicle?.registrationNumber}/></Grid>
            <Grid item xs={6} md={3}><Info label="Trailer" value={detail?.trailer?.registrationNumber||'No trailer'}/></Grid>
            <Grid item xs={6} md={3}><Info label="Driver" value={detail?.driver?.name}/></Grid>
            <Grid item xs={6} md={3}><Info label="Safari" value={detail?.trip?.number||'No active trip'}/></Grid>
            <Grid item xs={6} md={3}><Info label="Loaded tonnes" value={detail?.trip?.loadedTonnes!=null?`${num(detail.trip.loadedTonnes)} t`:'—'}/></Grid>
            <Grid item xs={6} md={3}><Info label="Route" value={detail?.trip?`${detail.trip.origin||'—'} → ${detail.trip.destination||'—'}`:'—'}/></Grid>
            <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Checkpoint / location" value={inspection.checkpoint} onChange={e=>setInspection(x=>({...x,checkpoint:e.target.value}))}/></Grid>
          </Grid></CardContent></Card>

          <PatrolCheckSection section="driver" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/>
          <PatrolCheckSection section="truck" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/>
          {!!detail?.trailer&&<PatrolCheckSection section="trailer" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/>} 
          <Grid container spacing={2}>
            <Grid item xs={12} md={6}><PatrolCheckSection section="safety" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/></Grid>
            <Grid item xs={12} md={6}><Stack spacing={2}><PatrolCheckSection section="documents" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/><PatrolCheckSection section="cargo" checklist={inspection.checklist} onChange={(section,key,value)=>setInspection(x=>({...x,checklist:{...x.checklist,[section]:{...x.checklist[section],[key]:value}}}))}/></Stack></Grid>
          </Grid>

          <Alert severity={inspectionDecision.unsafe.length?'error':inspectionDecision.attention.length?'warning':inspectionDecision.missing.length?'info':'success'} icon={inspectionDecision.unsafe.length?<StopCircleIcon/>:inspectionDecision.attention.length?<WarningAmberIcon/>:<CheckCircleIcon/>}>
            <Typography fontWeight={950}>{inspectionDecision.missing.length?`${inspectionDecision.missing.length} checklist item(s) still need a rating`:inspectionDecision.unsafe.length?'STOP / HOLD — critical roadside finding':inspectionDecision.attention.length?'CONTINUE WITH ATTENTION':'CLEAR — safe to continue'}</Typography>
            {!inspectionDecision.missing.length&&<Typography variant="body2">{inspectionDecision.unsafe.length?`${inspectionDecision.unsafe.length} unsafe item(s).`:inspectionDecision.attention.length?`${inspectionDecision.attention.length} item(s) need attention.`:'All applicable checks passed.'} {inspectionDecision.routes.length?`FleetOps will route action to ${inspectionDecision.routes.join(', ')}.`:'No department escalation is required.'}</Typography>}
          </Alert>

          {!!inspectionDecision.issues.length&&<Card variant="outlined"><CardContent><Typography fontWeight={900} mb={1}>Findings detected by checklist</Typography><Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{inspectionDecision.issues.map(x=><Chip key={x.path} size="small" color={x.value==='UNSAFE'?'error':'warning'} label={`${x.label}: ${x.value==='UNSAFE'?'Unsafe':'Attention'}`}/>)}</Stack></CardContent></Card>}

          <Grid container spacing={1.5}>
            <Grid item xs={12}><TextField fullWidth label="Specific violation / finding (optional)" value={inspection.observedViolation} onChange={e=>setInspection(x=>({...x,observedViolation:e.target.value}))} placeholder="Add detail that the checklist alone does not explain"/></Grid>
            <Grid item xs={12}><TextField multiline minRows={2} fullWidth label="Roadside action / officer notes" value={inspection.observations} onChange={e=>setInspection(x=>({...x,observations:e.target.value}))}/></Grid>
            {!!inspectionDecision.issues.length&&<Grid item xs={12} sm={6}><TextField type="datetime-local" InputLabelProps={{shrink:true}} fullWidth label="Preferred follow-up date (optional)" value={inspection.followUpDueAt} onChange={e=>setInspection(x=>({...x,followUpDueAt:e.target.value}))}/></Grid>}
            <Grid item xs={12}><Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap"><Button component="label" size="small" variant="outlined" startIcon={<PhotoCameraIcon/>} disabled={uploadingEvidence}>Add photos / evidence<input hidden multiple type="file" accept="image/*,.pdf" onChange={e=>uploadEvidence(e.target.files,setInspection)}/></Button><Typography variant="caption" color="text.secondary">{inspection.photos?.length||0} file(s) attached</Typography></Stack></Grid>
          </Grid>
          {inspectionDecision.unsafe.length>0&&<Alert severity="error">Submitting this inspection creates a temporary Road Patrol operational hold. The responsible department owns the corrective action; Road Patrol can later verify the fix.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={()=>setInspectOpen(false)}>Cancel</Button><Button variant="contained" disabled={inspectionDecision.missing.length>0} onClick={submitInspection}>{offline?'Save Offline':'Submit Inspection'}</Button></DialogActions>
    </Dialog>

    <Dialog open={assistOpen} onClose={()=>setAssistOpen(false)} maxWidth="sm" fullWidth><DialogTitle>Assist Driver · {detail?.vehicle?.registrationNumber}</DialogTitle><DialogContent dividers><Stack spacing={1.5}><Alert severity="info">Truck, driver, trailer and active trip are linked automatically. Describe only what happened and the current roadside situation.</Alert><TextField select fullWidth label="Assistance type" value={assistance.assistanceType} onChange={e=>setAssistance(x=>({...x,assistanceType:e.target.value}))}>{ASSISTANCE_TYPES.map(x=><MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField><TextField select fullWidth label="Severity" value={assistance.severity} onChange={e=>setAssistance(x=>({...x,severity:e.target.value}))}>{SEVERITIES.map(x=><MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField><TextField fullWidth label="Location / landmark" value={assistance.locationText} onChange={e=>setAssistance(x=>({...x,locationText:e.target.value}))}/><TextField select fullWidth label="Can driver continue?" value={assistance.driverCanContinue===null?'':String(assistance.driverCanContinue)} onChange={e=>setAssistance(x=>({...x,driverCanContinue:e.target.value===''?null:e.target.value==='true'}))}><MenuItem value="">Unknown</MenuItem><MenuItem value="true">Yes</MenuItem><MenuItem value="false">No</MenuItem></TextField><TextField multiline minRows={3} fullWidth label="What happened / what assistance is needed?" value={assistance.description} onChange={e=>setAssistance(x=>({...x,description:e.target.value}))}/><Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap"><Button component="label" size="small" variant="outlined" startIcon={<PhotoCameraIcon/>} disabled={uploadingEvidence}>Add photos / evidence<input hidden multiple type="file" accept="image/*,.pdf" onChange={e=>uploadEvidence(e.target.files,setAssistance)}/></Button><Typography variant="caption" color="text.secondary">{assistance.photos?.length||0} file(s) attached</Typography></Stack></Stack></DialogContent><DialogActions><Button onClick={()=>setAssistOpen(false)}>Cancel</Button><Button variant="contained" color="warning" onClick={submitAssistance}>{offline?'Save Offline':'Open Assistance Case'}</Button></DialogActions></Dialog>

    <Dialog open={shiftEndOpen} onClose={()=>!shiftBusy&&setShiftEndOpen(false)} maxWidth="sm" fullWidth><DialogTitle>End Patrol Shift</DialogTitle><DialogContent dividers><Stack spacing={1.5}><Alert severity="info">Ending the shift records your current GPS position and closes today's active patrol session. Inspections and assistance already linked to this shift remain in history.</Alert><TextField fullWidth multiline minRows={3} label="End-of-shift remarks" value={shiftEndRemarks} onChange={e=>setShiftEndRemarks(e.target.value)} placeholder="Road conditions, unresolved cases, handover notes…"/></Stack></DialogContent><DialogActions><Button disabled={shiftBusy} onClick={()=>setShiftEndOpen(false)}>Cancel</Button><Button disabled={shiftBusy} variant="contained" color="error" startIcon={<StopCircleIcon/>} onClick={endPatrol}>End Patrol</Button></DialogActions></Dialog>

    <Dialog open={assignmentOpen} onClose={()=>setAssignmentOpen(false)} maxWidth="sm" fullWidth><DialogTitle>Assign Road Patrol Coverage</DialogTitle><DialogContent dividers><Stack spacing={1.5}><TextField select fullWidth label="Road Patrol Officer" value={assignmentForm.officerId} onChange={e=>{const o=officerCatalog.officers.find(x=>x.id===e.target.value);setAssignmentForm(f=>({...f,officerId:e.target.value,companyId:o?.companyId||f.companyId}))}}>{officerCatalog.officers.map(o=><MenuItem key={o.id} value={o.id}>{o.firstName} {o.lastName} · {o.email}</MenuItem>)}</TextField><TextField fullWidth label="Coverage title" value={assignmentForm.title} onChange={e=>setAssignmentForm(f=>({...f,title:e.target.value}))} placeholder="Dar es Salaam → Tunduma corridor"/><TextField select fullWidth label="Coverage type" value={assignmentForm.coverageType} onChange={e=>setAssignmentForm(f=>({...f,coverageType:e.target.value}))}>{['ROUTE','CORRIDOR','ZONE','REGION'].map(x=><MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField><TextField select fullWidth label="Fleet route (optional)" value={assignmentForm.routeId} onChange={e=>setAssignmentForm(f=>({...f,routeId:e.target.value}))}><MenuItem value="">No fixed route</MenuItem>{officerCatalog.routes.filter(r=>!assignmentForm.companyId||r.companyId===assignmentForm.companyId).map(r=><MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}</TextField><Grid container spacing={1.5}><Grid item xs={6}><TextField fullWidth label="Corridor start" value={assignmentForm.corridorStart} onChange={e=>setAssignmentForm(f=>({...f,corridorStart:e.target.value}))}/></Grid><Grid item xs={6}><TextField fullWidth label="Corridor end" value={assignmentForm.corridorEnd} onChange={e=>setAssignmentForm(f=>({...f,corridorEnd:e.target.value}))}/></Grid><Grid item xs={6}><TextField type="time" InputLabelProps={{shrink:true}} fullWidth label="Shift start" value={assignmentForm.shiftStart} onChange={e=>setAssignmentForm(f=>({...f,shiftStart:e.target.value}))}/></Grid><Grid item xs={6}><TextField type="time" InputLabelProps={{shrink:true}} fullWidth label="Shift end" value={assignmentForm.shiftEnd} onChange={e=>setAssignmentForm(f=>({...f,shiftEnd:e.target.value}))}/></Grid></Grid><TextField fullWidth label="Region / zone" value={assignmentForm.region} onChange={e=>setAssignmentForm(f=>({...f,region:e.target.value}))}/><TextField multiline minRows={2} fullWidth label="Notes" value={assignmentForm.notes} onChange={e=>setAssignmentForm(f=>({...f,notes:e.target.value}))}/></Stack></DialogContent><DialogActions><Button onClick={()=>setAssignmentOpen(false)}>Cancel</Button><Button variant="contained" onClick={saveAssignment}>Assign</Button></DialogActions></Dialog>

    <Dialog open={costOpen} onClose={()=>setCostOpen(false)} maxWidth="sm" fullWidth><DialogTitle>Request Emergency Roadside Support Cost</DialogTitle><DialogContent dividers><Stack spacing={1.5}><Alert severity="warning">Road Patrol requests support only. Approval and payment remain with the configured management workflow in Fleet Finance.</Alert><TextField type="number" fullWidth label="Amount" value={cost.amount} onChange={e=>setCost(x=>({...x,amount:e.target.value}))}/><TextField fullWidth label="Currency" value={cost.currency} onChange={e=>setCost(x=>({...x,currency:e.target.value}))}/><TextField fullWidth label="Recipient / service provider" value={cost.recipient} onChange={e=>setCost(x=>({...x,recipient:e.target.value}))}/><TextField fullWidth label="Phone / payment contact" value={cost.phone} onChange={e=>setCost(x=>({...x,phone:e.target.value}))}/><TextField multiline minRows={3} fullWidth label="Reason / evidence note" value={cost.reason} onChange={e=>setCost(x=>({...x,reason:e.target.value}))}/></Stack></DialogContent><DialogActions><Button onClick={()=>setCostOpen(false)}>Cancel</Button><Button variant="contained" disabled={!cost.amount} onClick={submitCost}>Send for Approval</Button></DialogActions></Dialog>
  </Box>;
}
