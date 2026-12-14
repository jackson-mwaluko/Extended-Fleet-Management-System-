/*
 * My purchase requests (My Workspace): any department asks Procurement to buy
 * something and follows it — approval, sourcing, delivery, payment and
 * handover — and confirms receipt at the end. Managers also see their
 * department's requests. ?open=<id> opens one (notifications link here).
 */
import { useMemo, useState } from 'react';
import { Box, Button, Stack } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RequestIcon from '@mui/icons-material/AddShoppingCartOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import ShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HandoverIcon from '@mui/icons-material/HandshakeOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import { useApiData } from '../../api/useApiData.js';
import { Stat, StatRow, StoresBanner, StoresCard } from '../workshop/StoresDashboard.jsx';
import { CountPills } from '../finance/modernUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { NewPurchaseRequestDialog, RequestDrawer, RequestTable, openParam, stageCounts } from './RequestParts.jsx';

export default function MyPurchaseRequests() {
  const meta = useApiData('/procurement/meta');
  const mine = useApiData('/procurement/requests/mine');
  const [open, setOpen] = useState(openParam);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('OPEN');
  const rows = useMemo(() => mine.data || [], [mine.data]);
  const counts = stageCounts(rows);
  const toConfirm = rows.filter((r) => r.tracker.next?.who === 'REQUESTER').length;
  const shown = rows.filter((r) => (filter === 'OPEN' ? ['APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER'].includes(r.tracker.stage)
    : filter === 'ACTION' ? r.tracker.next?.who === 'REQUESTER'
      : filter === 'DONE' ? ['DONE', 'REJECTED', 'CANCELLED'].includes(r.tracker.stage) : true));

  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      <StoresBanner icon={RequestIcon} title="My purchase requests" subtitle="Ask Procurement to buy something, then follow it from approval to handover."
        actions={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>New request</Button>} />
      <StatRow columns={4}>
        <Stat icon={GavelIcon} tone="info" label="Awaiting approval" value={counts.APPROVAL} />
        <Stat icon={ShippingIcon} tone="warning" label="Being bought" value={counts.SOURCING + counts.DELIVERY} foot={counts.late ? <Box sx={{ color: 'error.main', fontSize: TYPE.small, fontWeight: 700 }}>{counts.late} late</Box> : null} />
        <Stat icon={HandoverIcon} tone="primary" label="Needs you" value={toConfirm} onClick={() => setFilter('ACTION')} selected={filter === 'ACTION'} />
        <Stat icon={DoneIcon} tone="success" label="Done" value={counts.DONE} />
      </StatRow>
      <StoresCard icon={RequestIcon} title="Requests" hint="Yours, and your department’s if you manage it">
        <Stack sx={{ mb: 1.5 }}>
          <CountPills value={filter} onChange={setFilter} items={[
            ['OPEN', 'Open', 'primary', counts.open],
            ['ACTION', 'Needs you', 'warning', toConfirm],
            ['DONE', 'Finished', 'success', rows.filter((r) => ['DONE', 'REJECTED', 'CANCELLED'].includes(r.tracker.stage)).length],
            ['ALL', 'All', 'primary', rows.length],
          ]} />
        </Stack>
        <RequestTable rows={shown} loading={mine.loading} onOpen={setOpen} showDepartment={rows.some((r) => r.department !== rows[0]?.department)}
          empty="No purchase requests yet. Use New request to ask Procurement to buy something." />
      </StoresCard>
      {creating && meta.data && <NewPurchaseRequestDialog meta={meta.data} onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); mine.refresh(); setOpen(r.id); }} />}
      {open && <RequestDrawer id={open} documentTypes={meta.data?.documentTypes} onClose={() => setOpen(null)} onChanged={() => mine.refresh()} />}
    </Box>
  );
}
