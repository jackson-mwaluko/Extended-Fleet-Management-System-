import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Tabs, Tab } from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import PaymentTable from './PaymentTable.jsx';
import { QUEUE_STATUSES } from './_shared.js';

const TABS = [
  { label: 'All in queue', statuses: QUEUE_STATUSES },
  { label: 'Newly approved', statuses: ['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW'] },
  { label: 'Prepared / verifying', statuses: ['PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION'] },
  { label: 'Ready to pay', statuses: ['READY_FOR_PAYMENT'] },
  { label: 'Partially paid', statuses: ['PARTIALLY_PAID'] },
];

export default function PaymentQueue() {
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get('/treasury/payments', { params: { status: TABS[tab].statuses.join(',') } })
      .then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, [tab]);

  return (
    <Box>
      <PageHeader title="Approved Payment Queue" subtitle="Payments that have cleared approval and are with Treasury for preparation, verification and execution" />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ px: 1, borderBottom: 1, borderColor: 'divider' }}>
          {TABS.map((t) => <Tab key={t.label} label={t.label} />)}
        </Tabs>
        <CardContent><PaymentTable rows={rows} loading={loading} emptyTitle="Queue is empty" emptySubtitle="Approved payments will appear here for Treasury processing." /></CardContent>
      </Card>
    </Box>
  );
}
