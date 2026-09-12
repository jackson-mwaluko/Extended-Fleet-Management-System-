import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, Skeleton, Stack, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverText } from '../../i18n/fleetDriverCopy.js';

export default function ExceptionSnapshot({ compact=false }) {
  const navigate=useNavigate(); const[data,setData]=useState(null); const { lang } = useI18n();
  useEffect(()=>{api.get('/operations/desk',{params:{touch:0}}).then(r=>setData(r.data?.data||{})).catch(()=>setData({summary:{}}))},[]);
  if(!data)return <Skeleton variant="rounded" height={compact?86:120} sx={{mb:2}}/>;
  const s=data.summary||{};
  const items=[
    {label:fleetDriverText(lang,'My action'),value:s.needsAction||0,Icon:InboxIcon,color:s.needsAction?'warning':'success'},
    {label:fleetDriverText(lang,'My dept blockers'),value:s.blockedByMyDepartment||0,Icon:WarningIcon,color:s.blockedByMyDepartment?'error':'success'},
    {label:fleetDriverText(lang,'Coming next'),value:s.comingNext||0,Icon:ScheduleIcon,color:'info'},
    {label:fleetDriverText(lang,'Changed 24h'),value:s.changedSinceYesterday||0,Icon:HistoryIcon,color:'primary'},
  ];
  return <Card sx={{mb:2.5,borderColor:s.needsAction?'warning.main':'success.main'}}><CardContent sx={{py:compact?1.5:2}}>
    <Stack direction={{xs:'column',lg:'row'}} justifyContent="space-between" spacing={1.5} alignItems={{lg:'center'}}>
      <Box><Typography fontWeight={900}>{fleetDriverText(lang, s.quiet?'Everything is under control':'Your operational focus')}</Typography><Typography variant="body2" color="text.secondary">{fleetDriverText(lang, 'What requires my action · what my department blocks · what comes next · what changed since yesterday.')}</Typography></Box>
      <Stack direction="row" spacing={.8} flexWrap="wrap" useFlexGap>{items.map(({label,value,Icon,color})=><Chip key={label} icon={<Icon/>} color={color} variant={value?'filled':'outlined'} label={`${value} ${label}`} sx={{fontWeight:750}}/>)}<Button size="small" endIcon={<ArrowForwardIcon/>} onClick={()=>navigate('/my-desk')}>{fleetDriverText(lang, 'Open My Desk')}</Button></Stack>
    </Stack>
    {s.quiet&&!compact&&<Alert severity="success" sx={{mt:1.5}}>{fleetDriverText(lang, 'MS is intentionally quiet — there is no urgent exception waiting for you.')}</Alert>}
  </CardContent></Card>;
}
