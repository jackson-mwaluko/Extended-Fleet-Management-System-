import { useState } from 'react';
import { Alert, Button, DialogContent, Stack, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import JobsIcon from '@mui/icons-material/WorkOutlineRounded';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { useApiData } from '../../api/useApiData.js';
import { amt, PeriodToolbar } from './_books.jsx';
import { fmtDate, usePeriod } from './_ui.jsx';
import { ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx, pageFieldSx } from './modernUi.jsx';

const movementColumns = [
  { key: 'date', label: 'Date', render: (row) => fmtDate(row.date) },
  { key: 'label', label: 'Source', render: (row) => row.link ? <Link to={row.link}>{row.label}</Link> : row.label },
  { key: 'side', label: 'Type', render: (row) => row.side === 'revenue' ? 'Invoiced revenue' : 'Cost' },
  { key: 'amount', label: 'Amount', align: 'right', render: (row) => `${row.currency} ${amt(row.amount)}` },
];

export default function JobLedger() {
  const { period, setPeriod, params } = usePeriod('month');
  const ledger = useApiData('/finance/job-ledger', { params });
  const [kind, setKind] = useState('Trip');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const job = ledger.data?.find((row) => row.id === selected);
  const rows = (ledger.data || []).filter((row) => row.kind === kind && `${row.number} ${row.description || ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const columns = [
    { key: 'number', label: 'Job', render: (row) => <Button onClick={() => setSelected(row.id)} sx={actionButtonSx}>{row.number}</Button> },
    { key: 'description', label: kind === 'Trip' ? 'Route' : 'Description' },
    { key: 'currency', label: 'Currency' },
    { key: 'cost', label: 'Cost', align: 'right', render: (row) => amt(row.cost) },
  ];
  if (kind === 'Trip') columns.push(
    { key: 'revenue', label: 'Invoiced excl. tax', align: 'right', render: (row) => amt(row.revenue) },
    { key: 'margin', label: 'Invoiced less cost', align: 'right', render: (row) => amt(row.margin) },
  );
  return (
    <Deck label="Job ledger">
      <PageHeader icon={JobsIcon} title="Job Ledger" subtitle="Review invoiced revenue and recorded costs by trip, or look up workshop job costs." fx={false} />
      <PeriodToolbar period={period} setPeriod={setPeriod} />
      <SegmentTabs value={kind} onChange={setKind} tabs={[["Trip", "Trips"], ["Workshop", "Workshop jobs"]]} />
      <Panel icon={JobsIcon} title={kind === 'Trip' ? 'Trip ledger' : 'Workshop job ledger'}>
        <TextField size="small" label="Search jobs" value={search} onChange={(event) => setSearch(event.target.value)} sx={{ ...pageFieldSx, mb: 2 }} />
        {ledger.error && <Alert severity="error" sx={{ mb: 2 }}>{ledger.error}</Alert>}
        <ModernTable columns={columns} rows={rows} loading={ledger.loading} noun="jobs" defaultPageSize={25} empty="No job activity matches this period and search." />
      </Panel>
      {job && <Dialog open onClose={() => setSelected(null)} fullWidth maxWidth="md">
        <DialogTitle>{job.number}</DialogTitle>
        <DialogContent dividers>
          <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
            <Typography variant="body2">{job.description}</Typography>
            <Typography variant="body2" fontWeight={750}>{job.currency} {amt(job.cost)} cost</Typography>
          </Stack>
          <ModernTable columns={movementColumns} rows={job.entries} noun="movements" defaultPageSize={25} />
        </DialogContent>
        <DialogActions><Button onClick={() => setSelected(null)}>Close</Button></DialogActions>
      </Dialog>}
    </Deck>
  );
}
