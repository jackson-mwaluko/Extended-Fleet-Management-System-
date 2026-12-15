import { useState } from 'react';
import { Alert, Button, Chip, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { FormDialog } from './_ui.jsx';
import { ModernTable, PageHeader, Panel, actionButtonSx, pageFieldSx } from './modernUi.jsx';
import { canEditAccountingSetup } from './accountingAccess.js';

const ENDPOINT = '/finance/chart-of-accounts';
const TYPES = { ASSET: 'Asset', LIABILITY: 'Liability', EQUITY: 'Equity', INCOME: 'Income', EXPENSE: 'Expense' };
const NAME = { name: 'name', label: 'Account name', required: true };
const NEW_FIELDS = [
  { name: 'code', label: 'Account code', required: true, xs: 6 },
  { name: 'type', label: 'Account type', required: true, type: 'select', xs: 6, options: Object.entries(TYPES).map(([value, label]) => ({ value, label })) },
  NAME,
];
const EDIT_FIELDS = [NAME, { name: 'isActive', label: 'Available for new journals', type: 'switch' }];

export default function ChartOfAccounts() {
  const { user } = useAuth();
  const { toast } = useToast();
  const chart = useApiData(ENDPOINT);
  const canEdit = canEditAccountingSetup(user);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [dialog, setDialog] = useState(null);
  const needle = query.trim().toLowerCase();
  const rows = (chart.data?.accounts || []).filter((account) => (!type || account.type === type)
    && [account.code, account.key, account.label, account.group, account.origin].join(' ').toLowerCase().includes(needle));

  const columns = [
    { key: 'code', label: 'Code', render: (row) => row.code || '—' },
    { key: 'label', label: 'Account', render: (row) => <Typography component={Link} to={`/finance/gl-entries?${new URLSearchParams({ account: row.key, label: row.label })}`} fontSize="inherit" fontWeight={750}>{row.label}</Typography> },
    { key: 'type', label: 'Type', render: (row) => TYPES[row.type] },
    { key: 'group', label: 'Reporting group' },
    { key: 'origin', label: 'Source' },
    { key: 'isActive', label: 'Status', render: (row) => <Chip size="small" variant="outlined" color={row.isActive ? 'success' : 'default'} label={row.isActive ? 'Active' : 'Inactive'} /> },
  ];
  if (canEdit) columns.push({
    key: 'actions', label: 'Actions', align: 'right',
    render: (row) => row.id && <Button size="small" startIcon={<EditIcon />} onClick={() => setDialog(row)} aria-label={`Edit ${row.label}`} sx={actionButtonSx}>Edit</Button>,
  });

  const save = async (values) => {
    const companyId = chart.data.companyId;
    if (dialog.id) {
      await api.patch(`${ENDPOINT}/${dialog.id}`, { companyId, name: values.name, isActive: values.isActive }, { _silent: true });
    } else {
      await api.post(ENDPOINT, { companyId, ...values }, { _silent: true });
    }
    toast.success(dialog.id ? 'Account updated' : 'Account created');
    await chart.refresh();
  };

  return (
    <Deck label="Chart of accounts">
      <PageHeader icon={AccountTreeIcon} title="Chart of Accounts" subtitle="Manage company accounts and see the accounts used by Finance." fx={false}
        actions={(
          <>
            <Button component={Link} to="/finance/posting-setup" variant="outlined" startIcon={<TuneIcon />} sx={actionButtonSx}>Posting Setup</Button>
            {canEdit && <Button variant="contained" disabled={!chart.data?.companyId} startIcon={<AddIcon />} onClick={() => setDialog({})} sx={actionButtonSx}>New account</Button>}
          </>
        )}
      />
      {chart.error && <Alert severity="error" action={<Button onClick={() => chart.refresh()}>Retry</Button>} sx={{ mb: 2 }}>{chart.error}</Alert>}
      <Panel title="Accounts" icon={AccountTreeIcon}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
          <TextField size="small" label="Search accounts" value={query} onChange={(event) => setQuery(event.target.value)} sx={{ ...pageFieldSx, minWidth: 230 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <TextField size="small" select label="Account type" value={type} onChange={(event) => setType(event.target.value)} sx={{ ...pageFieldSx, minWidth: 165 }}>
            <MenuItem value="">All types</MenuItem>
            {Object.entries(TYPES).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>
        </Stack>
        <ModernTable rowKey="key" rows={rows} columns={columns} defaultPageSize={25} loading={chart.loading} noun="accounts" empty="No accounts match your search." />
      </Panel>
      {dialog && <FormDialog open title={dialog.id ? `Edit account ${dialog.code}` : 'New account'}
        initial={{ ...dialog, name: dialog.label || '' }} fields={dialog.id ? EDIT_FIELDS : NEW_FIELDS}
        intro={dialog.id ? 'Inactive accounts stay in historical reports and exports.' : 'Choose the account code and type for journals, reporting, and accounting exports.'}
        onClose={() => setDialog(null)} onSubmit={save}
      />}
    </Deck>
  );
}
