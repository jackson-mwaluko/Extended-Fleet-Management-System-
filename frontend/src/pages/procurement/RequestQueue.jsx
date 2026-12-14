/*
 * Procurement's request queue (Stores & Procurement → Request queue): every
 * department's purchase requests in one list, each with its department and
 * source, its five statuses, the officer handling it and what has to happen
 * next. ?open=<id> opens a request (notifications link here).
 */
import { useMemo, useState } from 'react';
import { MenuItem, Stack, TextField } from '@mui/material';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import ShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HandoverIcon from '@mui/icons-material/HandshakeOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import LateIcon from '@mui/icons-material/AlarmRounded';
import { useApiData } from '../../api/useApiData.js';
import { Stat, StatRow, StoresCard } from '../workshop/StoresDashboard.jsx';
import { CountPills } from '../finance/modernUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { FieldTheme, formFieldsSx } from '../../components/common/FormShell.jsx';
import { RequestDrawer, RequestTable, STAGES, openParam, stageCounts } from './RequestParts.jsx';

export default function RequestQueue() {
  const meta = useApiData('/procurement/meta');
  const queue = useApiData('/procurement/queue');
  const [open, setOpen] = useState(openParam);
  const [stage, setStage] = useState('OPEN');
  const [dept, setDept] = useState('');
  const [mineOnly, setMineOnly] = useState('all');
  const rows = useMemo(() => queue.data || [], [queue.data]);
  const counts = stageCounts(rows);
  const departments = meta.data?.departments || [];

  const shown = rows.filter((r) => {
    if (dept && r.department !== dept) return false;
    if (mineOnly === 'unassigned' && r.officerId) return false;
    if (stage === 'OPEN') return ['APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER'].includes(r.tracker.stage);
    if (stage === 'LATE') return r.tracker.delayed;
    return stage === 'ALL' || r.tracker.stage === stage;
  });
  const pick = (s) => setStage((cur) => (cur === s ? 'OPEN' : s));

  return (
    <>
      <StatRow columns={4}>
        <Stat icon={GavelIcon} tone="info" label="Awaiting approval" value={counts.APPROVAL} onClick={() => pick('APPROVAL')} selected={stage === 'APPROVAL'} />
        <Stat icon={CartIcon} tone="primary" label="To source and order" value={counts.SOURCING} onClick={() => pick('SOURCING')} selected={stage === 'SOURCING'} />
        <Stat icon={ShippingIcon} tone="warning" label="Awaiting delivery" value={counts.DELIVERY} onClick={() => pick('DELIVERY')} selected={stage === 'DELIVERY'}
          foot={counts.late ? <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'error.main', fontSize: TYPE.small, fontWeight: 700 }}><LateIcon sx={{ fontSize: TYPE.body + 2 }} /><span>{counts.late} late</span></Stack> : null} />
        <Stat icon={HandoverIcon} tone="success" label="To hand over" value={counts.HANDOVER} onClick={() => pick('HANDOVER')} selected={stage === 'HANDOVER'} />
      </StatRow>
      <StoresCard icon={InboxIcon} title="Request queue" hint="Every department’s purchase requests, newest first"
        action={(
          <FieldTheme><Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={formFieldsSx}>
            <TextField select size="small" label="Department" value={dept} onChange={(e) => setDept(e.target.value)} sx={{ minWidth: 170 }}>
              <MenuItem value="">All departments</MenuItem>
              {departments.map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Officer" value={mineOnly} onChange={(e) => setMineOnly(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="all">Anyone</MenuItem>
              <MenuItem value="unassigned">Not assigned</MenuItem>
            </TextField>
          </Stack></FieldTheme>
        )}>
        <Stack sx={{ mb: 1.5 }}>
          <CountPills value={stage} onChange={setStage} items={[
            ['OPEN', 'Open', 'primary', counts.open],
            ['LATE', 'Late', 'error', counts.late],
            ...STAGES.map(([k, label]) => [k, label, k === 'DONE' ? 'success' : 'primary', rows.filter((r) => r.tracker.stage === k).length]),
            ['ALL', 'All', 'primary', rows.length],
          ]} />
        </Stack>
        <RequestTable rows={shown} loading={queue.loading} onOpen={setOpen} empty="No requests here." />
      </StoresCard>
      {open && <RequestDrawer id={open} documentTypes={meta.data?.documentTypes} onClose={() => setOpen(null)} onChanged={() => queue.refresh()} />}
    </>
  );
}
