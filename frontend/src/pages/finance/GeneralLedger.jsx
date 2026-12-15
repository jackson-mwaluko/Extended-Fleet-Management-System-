import { useState } from 'react';
import { Alert, Button, DialogContent, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Link, useSearchParams } from 'react-router-dom';
import BookIcon from '@mui/icons-material/MenuBookOutlined';
import RegisterIcon from '@mui/icons-material/ReceiptLongOutlined';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { amt, PeriodToolbar } from './_books.jsx';
import { CURRENCY_OPTIONS, errorText, fmtDate, usePeriod } from './_ui.jsx';
import { ModernTable, PageHeader, Panel, actionButtonSx, pageFieldSx } from './modernUi.jsx';

const APPROVE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const REGISTERS = '/finance/gl-registers';
const entryColumns = [
  { key: 'date', label: 'Posting date', render: (row) => fmtDate(row.date) },
  { key: 'memo', label: 'Source document', render: (row) => row.link ? <Link to={row.link}>{row.memo}</Link> : row.memo },
  { key: 'account', label: 'Account', render: (row) => [row.code, row.account].filter(Boolean).join(' · ') },
  { key: 'currency', label: 'Currency' },
  { key: 'debit', label: 'Debit', align: 'right', render: (row) => row.debit ? amt(row.debit) : '—' },
  { key: 'credit', label: 'Credit', align: 'right', render: (row) => row.credit ? amt(row.credit) : '—' },
];

function Totals({ totals = [] }) {
  return totals.length > 0 && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
    {totals.map((row) => <Typography key={row.currency} variant="body2" fontWeight={700}>{row.currency} {amt(row.debit)} debit · {amt(row.credit)} credit</Typography>)}
  </Stack>;
}

export function GlEntries() {
  const { period, setPeriod, params } = usePeriod('month');
  const [search] = useSearchParams();
  const [account, setAccount] = useState(search.get('account') || '');
  const [currency, setCurrency] = useState('');
  const entries = useApiData('/finance/gl-entries', { params: { ...params, account, currency } });
  const trialBalanceQuery = new URLSearchParams({ kind: 'trial-balance', source: 'gl', ...params });
  const data = entries.data;
  const columns = [...entryColumns, { key: 'register', label: 'Register', render: (row) => <Link to={`${REGISTERS}?register=${encodeURIComponent(row.register.id)}`}>{row.register.number}</Link> }];
  if (account && currency) columns.push({ key: 'balance', label: 'Running balance', align: 'right', render: (row) => amt(row.balance) });
  const accounts = data?.accounts || [];
  const currencies = [...new Set([...CURRENCY_OPTIONS.map((option) => option.value), ...(data?.totals || []).map((row) => row.currency), currency].filter(Boolean))];

  return (
    <Deck label="G/L entries">
      <PageHeader icon={BookIcon} title="G/L Entries" subtitle="Posted debits and credits with their source documents and register numbers." fx={false}
        actions={<>
          <Button component={Link} to={`/finance/statements?${trialBalanceQuery}`} variant="outlined" sx={actionButtonSx}>Posted Trial Balance</Button>
          <Button component={Link} to={REGISTERS} variant="outlined" startIcon={<RegisterIcon />} sx={actionButtonSx}>G/L Registers</Button>
        </>}
      />
      <PeriodToolbar period={period} setPeriod={setPeriod} />
      <Panel icon={BookIcon} title="Account activity">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
          <TextField select size="small" label="Account" value={account} onChange={(event) => setAccount(event.target.value)} sx={{ ...pageFieldSx, minWidth: 220 }}>
            <MenuItem value="">All accounts</MenuItem>
            {account && !accounts.some((row) => row.accountKey === account) && <MenuItem value={account}>{search.get('label') || account}</MenuItem>}
            {accounts.map((row) => <MenuItem key={row.accountKey} value={row.accountKey}>{[row.code, row.account].filter(Boolean).join(' · ')}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Currency" value={currency} onChange={(event) => setCurrency(event.target.value)} sx={{ ...pageFieldSx, minWidth: 150 }}>
            <MenuItem value="">All currencies</MenuItem>
            {currencies.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}
          </TextField>
        </Stack>
        {entries.error && <Alert severity="error" sx={{ mb: 2 }}>{entries.error}</Alert>}
        {data?.opening != null && <Typography variant="body2" sx={{ mb: 2 }}>Opening {currency} {amt(data.opening)} · Closing {currency} {amt(data.closing)} · Debit-positive</Typography>}
        <Totals totals={data?.totals} />
        <ModernTable columns={columns} rows={data?.lines || []} loading={entries.loading} noun="entries" defaultPageSize={25} empty="No posted entries for these filters." />
      </Panel>
    </Deck>
  );
}

function RegisterDetail({ id, onClose }) {
  const detail = useApiData(`${REGISTERS}/${id}`);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle>{detail.data?.number || 'G/L Register'}</DialogTitle>
      <DialogContent dividers>
        {detail.error && <Alert severity="error">{detail.error}</Alert>}
        <Totals totals={detail.data?.totals} />
        <ModernTable columns={entryColumns} rows={detail.data?.lines || []} loading={detail.loading} noun="entries" defaultPageSize={25} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

function PostRegister({ params, onClose, onPosted }) {
  const { toast } = useToast();
  const preview = useApiData(`${REGISTERS}/preview`, { params });
  const [busy, setBusy] = useState(false);
  const data = preview.data;
  const post = async () => {
    setBusy(true);
    try {
      const result = await api.post(REGISTERS, { ...params, companyId: data.companyId, token: data.token }, { _silent: true });
      toast.success(`Register ${result.data.data.number} posted`);
      onPosted(result.data.data.id);
    } catch (error) {
      toast.error(errorText(error, 'Could not post the register'));
      await preview.refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Post G/L register</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" sx={{ mb: 2 }}>Review new source documents dated {fmtDate(params.from)} to {fmtDate(params.to)}. Posting saves the account codes and amounts in this register.</Typography>
        {preview.error && <Alert severity="error">{preview.error}</Alert>}
        {preview.loading && <Typography>Loading posting totals…</Typography>}
        {data && (
          <Stack spacing={1.5}>
            <Typography fontWeight={750}>{data.documents} ready to post · {data.alreadyPosted} already posted</Typography>
            <Totals totals={data.totals} />
            {data.closed > 0 && <Alert severity="warning">{data.closed} documents dated in closed periods were excluded.</Alert>}
            {data.waiting > 0 && <Alert severity="warning">{data.waiting} reversals are waiting for their original entries.</Alert>}
            {data.changed?.length > 0 && <Alert severity="warning">Review changes to {data.changed.length} previously posted documents before entering any adjustments. {data.changed.slice(0, 3).join(' · ')}</Alert>}
            {data.unbalanced.length > 0 && <Alert severity="error">Unbalanced documents: {data.unbalanced.slice(0, 5).join(', ')}.</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" disabled={busy || preview.refreshing || !!preview.error || !data?.documents || !!data.unbalanced.length} onClick={post}>Post register</Button>
      </DialogActions>
    </Dialog>
  );
}

export function GlRegisters() {
  const { user } = useAuth();
  const { period, setPeriod, params } = usePeriod('month');
  const [search, setSearch] = useSearchParams();
  const [preview, setPreview] = useState(false);
  const registers = useApiData(REGISTERS, { params });
  const id = search.get('register');
  const open = (register) => setSearch(register ? { register } : {}, { replace: true });
  const columns = [
    { key: 'number', label: 'Register', render: (row) => <Button onClick={() => open(row.id)} sx={actionButtonSx}>{row.number}</Button> },
    { key: 'createdAt', label: 'Created', render: (row) => fmtDate(row.createdAt) },
    { key: 'sourceFrom', label: 'Source period', render: (row) => `${fmtDate(row.sourceFrom)} to ${fmtDate(row.sourceTo)}` },
    { key: 'documents', label: 'Documents', align: 'right', render: (row) => row._count.documents },
  ];

  return (
    <Deck label="G/L registers">
      <PageHeader icon={RegisterIcon} title="G/L Registers" subtitle="Review and post batches of source documents, then open the entries recorded in each register." fx={false}
        actions={<>
          <Button component={Link} to="/finance/gl-entries" variant="outlined" startIcon={<BookIcon />} sx={actionButtonSx}>G/L Entries</Button>
          {APPROVE_ROLES.includes(user?.role) && <Button variant="contained" onClick={() => setPreview(true)} sx={actionButtonSx}>Preview posting</Button>}
        </>}
      />
      <PeriodToolbar period={period} setPeriod={setPeriod} />
      <Panel icon={RegisterIcon} title="Posted registers">
        {registers.error && <Alert severity="error" sx={{ mb: 2 }}>{registers.error}</Alert>}
        <ModernTable columns={columns} rows={registers.data || []} loading={registers.loading} noun="registers" defaultPageSize={25} empty="No registers were created in this period." />
      </Panel>
      {id && <RegisterDetail id={id} key={id} onClose={() => open(null)} />}
      {preview && <PostRegister params={params} onClose={() => setPreview(false)} onPosted={(register) => { setPreview(false); open(register); registers.refresh(); }} />}
    </Deck>
  );
}
