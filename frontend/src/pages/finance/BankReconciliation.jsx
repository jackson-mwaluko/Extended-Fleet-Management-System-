/*
 * Finance → Bank reconciliation. Pick an account, enter the bank
 * statement's date and closing balance, tick the movements that appear on
 * the statement (or import the statement CSV to tick them automatically),
 * record bank charges or interest the books do not have yet, and finish
 * when the difference is zero. Past reconciliations are kept; the latest
 * can be undone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Card, Checkbox, Grid, IconButton, LinearProgress, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import MobileIcon from '@mui/icons-material/PhoneAndroidOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import UndoIcon from '@mui/icons-material/UndoRounded';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import ListIcon from '@mui/icons-material/ListAltOutlined';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import TickIcon from '@mui/icons-material/TaskAltRounded';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import EventIcon from '@mui/icons-material/EventAvailableOutlined';
import ScaleIcon from '@mui/icons-material/BalanceRounded';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { MoneyField } from '../../components/common/MoneyField.jsx';
import { DetailShimmer, TableShimmer } from '../../components/common/Shimmer.jsx';
import { FormDialog, errorText, fmtDate, isoDay } from './_ui.jsx';
import {
  CountPills, DateField, KpiCard, ModernTable, PageHeader, Panel, actionButtonSx, cardSx, iconButtonSx,
} from './modernUi.jsx';
import { amt } from './_books.jsx';
import { Row, Section, StatementTable, StatusChip } from './statementUi.jsx';
import { matchStatement, parseStatementCsv, readText } from './statementCsv.js';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const KIND_ICON = { BANK: BankIcon, CASH: CashIcon, MOBILE_MONEY: MobileIcon };
const SOURCE = { RECEIPT: 'Customer receipt', SUPPLIER_PAYMENT: 'Supplier payment', EXPENSE: 'Expense', TRANSFER: 'Transfer', MANUAL: 'Manual', REVERSAL: 'Reversal' };
const C = { violet: '#7c3aed', green: '#16a34a', amber: '#d97706', blue: '#2563eb' };
const foot = (text, color = 'text.secondary') => <Typography variant="caption" color={color} fontWeight={color === 'text.secondary' ? 500 : 800}>{text}</Typography>;

function AccountPicker({ accounts, value, onChange }) {
  return (
    <Stack direction="row" spacing={1.25} sx={{ overflowX: 'auto', pb: 0.5, mb: 2 }}>
      {accounts.map((a) => {
        const Icon = KIND_ICON[a.kind] || BankIcon;
        const on = a.id === value;
        return (
          <ButtonBase
            key={a.id} onClick={() => onChange(a.id)} aria-pressed={on}
            sx={{
              ...cardSx, minWidth: 250, p: 1.5, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '14px',
              borderColor: (t) => (on ? t.palette.primary.main : alpha(t.palette.text.primary, 0.07)),
              bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.06) : t.palette.background.paper),
              boxShadow: (t) => (on ? `0 0 0 3px ${alpha(t.palette.primary.main, 0.12)}` : 'none'),
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
              <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '11px', display: 'grid', placeItems: 'center', color: on ? 'primary.contrastText' : 'primary.main', bgcolor: (t) => (on ? t.palette.primary.main : alpha(t.palette.primary.main, 0.1)) }}><Icon fontSize="small" /></Box>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography fontWeight={850} noWrap>{a.name}</Typography>
                <Typography variant="body2" fontWeight={750} sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>{a.currency} {amt(a.balance)}</Typography>
              </Box>
              <StatusChip tone={a.unreconciled ? 'warning' : 'success'} label={a.unreconciled ? `${a.unreconciled} to clear` : 'all cleared'} />
            </Stack>
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

/** Direction tile for a movement. */
function Way({ signed }) {
  const inward = signed > 0;
  const Icon = inward ? InIcon : OutIcon;
  return (
    <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color: inward ? 'success.main' : 'error.main', bgcolor: (t) => alpha(inward ? t.palette.success.main : t.palette.error.main, 0.1) }}>
      <Icon sx={{ fontSize: 16 }} />
    </Box>
  );
}

export default function BankReconciliation() {
  const theme = useTheme();
  const { toast } = useToast();
  const { user } = useAuth();
  const canRecord = RECORD.includes(user?.role);
  const canUndo = APPROVE.includes(user?.role);
  const accountsRes = useApiData('/finance/accounts');
  const accounts = accountsRes.data || [];
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const accountId = search.get('account') || accounts[0]?.id || '';
  const pickAccount = (id) => { const n = new URLSearchParams(search); n.set('account', id); setSearch(n, { replace: true }); };
  const [statementDate, setStatementDate] = useState(isoDay());
  const [statementBalance, setStatementBalance] = useState('');
  const [ticked, setTicked] = useState([]);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [unmatched, setUnmatched] = useState([]);
  const [charge, setCharge] = useState(null);
  const [saving, setSaving] = useState(false);
  const file = useRef(null);
  const sheet = useApiData(`/finance/bank-rec/${accountId || 'none'}`, { params: { statementDate }, enabled: !!accountId });
  const s = sheet.data;
  const items = useMemo(() => s?.items || [], [s]);
  const ccy = s?.account?.currency || accounts.find((a) => a.id === accountId)?.currency || '';

  // A new account or statement date starts a fresh worksheet.
  useEffect(() => { setTicked([]); setUnmatched([]); }, [accountId, statementDate]);
  useEffect(() => { setTicked((list) => list.filter((id) => items.some((i) => i.id === id))); }, [items]);

  const pick = new Set(ticked);
  const tickedInList = items.filter((i) => pick.has(i.id) && i.signed > 0);
  const tickedOutList = items.filter((i) => pick.has(i.id) && i.signed < 0);
  const tickedIn = tickedInList.reduce((t, i) => t + i.signed, 0);
  const tickedOut = tickedOutList.reduce((t, i) => t - i.signed, 0);
  const cleared = (s?.opening || 0) + tickedIn - tickedOut;
  const bank = statementBalance === '' ? null : Number(statementBalance);
  const difference = bank == null ? null : Math.round((bank - cleared) * 100) / 100;
  const balanced = difference != null && Math.abs(difference) < 0.005;
  const outstandingIn = items.filter((i) => !pick.has(i.id) && i.signed > 0).reduce((t, i) => t + i.signed, 0);
  const outstandingOut = items.filter((i) => !pick.has(i.id) && i.signed < 0).reduce((t, i) => t - i.signed, 0);
  const tickedCount = items.filter((i) => pick.has(i.id)).length;
  const progress = items.length ? (tickedCount / items.length) * 100 : 0;

  const needle = q.trim().toLowerCase();
  const shown = items.filter((i) => (filter === 'in' ? i.signed > 0 : filter === 'out' ? i.signed < 0 : filter === 'open' ? !pick.has(i.id) : filter === 'ticked' ? pick.has(i.id) : true)
    && (!needle || `${i.description} ${i.reference || ''} ${Math.abs(i.signed)}`.toLowerCase().includes(needle)));
  const toggle = (id) => setTicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const allShown = shown.length > 0 && shown.every((i) => pick.has(i.id));
  const toggleAll = () => setTicked((list) => (allShown ? list.filter((id) => !shown.some((i) => i.id === id)) : [...new Set([...list, ...shown.map((i) => i.id)])]));

  const importCsv = async (f) => {
    if (!f) return;
    try {
      const lines = parseStatementCsv(await readText(f));
      const free = items.filter((i) => !pick.has(i.id));
      const { matched, unmatched: rest } = matchStatement(lines, free);
      setTicked((list) => [...new Set([...list, ...matched.map((m) => m.item.id)])]);
      setUnmatched(rest);
      toast.success(`${matched.length} of ${lines.length} statement lines matched and ticked${rest.length ? `; ${rest.length} not in the books` : ''}`);
    } catch (e) {
      toast.error(e.message || 'Could not read the statement');
    } finally { if (file.current) file.current.value = ''; }
  };

  const finish = async () => {
    setSaving(true);
    try {
      await api.post(`/finance/bank-rec/${accountId}`, { statementDate, statementBalance: bank, ids: ticked }, { _silent: true });
      toast.success(`Reconciled to ${fmtDate(statementDate)}`);
      setTicked([]); setUnmatched([]); setStatementBalance('');
      sheet.refresh(); accountsRes.refresh();
    } catch (e) { toast.error(errorText(e, 'Could not finish the reconciliation')); } finally { setSaving(false); }
  };
  const undo = async () => {
    try {
      await api.post(`/finance/bank-rec/${accountId}/undo`, {}, { _silent: true });
      toast.success('Last reconciliation undone');
      sheet.refresh(); accountsRes.refresh();
    } catch (e) { toast.error(errorText(e, 'Could not undo')); }
  };

  const history = s?.history || [];
  const loadingSheet = sheet.loading && !s;
  const diffTone = difference == null ? theme.palette.info.main : balanced ? theme.palette.success.main : theme.palette.warning.main;
  return (
    <Deck label="Bank reconciliation">
      <PageHeader
        icon={BankIcon}
        title="Bank Reconciliation"
        subtitle="Agree each account with its bank statement: tick what the bank shows, explain the rest, finish at a zero difference."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => { sheet.refresh(); accountsRes.refresh(); }} disabled={sheet.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<BankIcon />} onClick={() => navigate(`/finance/cash${accountId ? `?account=${accountId}` : ''}`)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Cash &amp; Bank</Button>
            {canRecord && <Button variant="outlined" startIcon={<AddIcon />} disabled={!accountId} onClick={() => setCharge({ direction: 'OUT', description: 'Bank charges', txnDate: statementDate })} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Bank charge / interest</Button>}
            {canRecord && <Button variant="contained" startIcon={<UploadIcon />} disabled={!accountId} onClick={() => file.current?.click()} sx={actionButtonSx}>Import statement CSV</Button>}
            <input ref={file} hidden type="file" accept=".csv,text/csv" onChange={(e) => importCsv(e.target.files?.[0])} aria-label="Statement file" />
          </>
        )}
      />
      {accountsRes.error && <Alert severity="error" sx={{ mb: 2 }}>{accountsRes.error}</Alert>}
      {!accountsRes.loading && !accounts.length && <Alert severity="info">Add a bank or cash account under Finance → Cash & Bank first.</Alert>}
      {accounts.length > 0 && <AccountPicker accounts={accounts} value={accountId} onChange={pickAccount} />}

      {accountId && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
            <Grid item xs={6} md={3}>
              <KpiCard loading={loadingSheet} icon={WalletIcon} color={C.violet} label="Book balance at the date" prefix={ccy} value={amt(s?.book)} foot={foot(s?.later ? `${s.later} later movement${s.later === 1 ? '' : 's'} not counted` : `as at ${fmtDate(statementDate)}`)} />
            </Grid>
            <Grid item xs={6} md={3}>
              <KpiCard loading={loadingSheet} icon={TickIcon} color={C.green} label="Ticked on the statement" value={`${tickedCount} of ${items.length}`} foot={<LinearProgress variant="determinate" value={progress} color="success" sx={{ mt: 0.75, height: 6, borderRadius: 3, width: 120 }} />} />
            </Grid>
            <Grid item xs={6} md={3}>
              <KpiCard loading={loadingSheet} icon={PendingIcon} color={C.amber} label="Still to clear" value={String(items.length - tickedCount)} foot={foot(`in ${amt(outstandingIn)} · out ${amt(outstandingOut)}`)} />
            </Grid>
            <Grid item xs={6} md={3}>
              <KpiCard loading={loadingSheet} icon={EventIcon} color={C.blue} label="Last agreed" value={history[0] ? fmtDate(history[0].statementDate) : 'Never'} foot={foot(history[0] ? `at ${ccy} ${amt(history[0].statementBalance)}` : 'no reconciliation finished yet')} />
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} lg={8}>
              <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 }, mb: 2 }}>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
                  <DateField label="Statement date" value={statementDate} onChange={setStatementDate} />
                  <Box sx={{ minWidth: 220 }}>
                    <MoneyField size="small" fullWidth label="Statement closing balance" currency={ccy} value={statementBalance} onChange={setStatementBalance} inputProps={{ 'aria-label': 'Statement closing balance' }} />
                  </Box>
                  <Box sx={{ flex: 1 }} />
                  <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 260 }}>Enter the closing balance printed on the bank statement, then tick each movement the bank shows.</Typography>
                </Stack>
              </Card>

              {unmatched.length > 0 && (
                <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px', '& .MuiAlert-message': { flex: 1 } }} onClose={() => setUnmatched([])}>
                  <Typography variant="body2" fontWeight={800} sx={{ mb: 0.75 }}>On the statement but not in the books</Typography>
                  <Stack spacing={0.5}>
                    {unmatched.slice(0, 8).map((l, i) => (
                      <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: '8px', bgcolor: 'rgba(255,255,255,.5)' }}>
                        <Typography variant="body2" sx={{ minWidth: 90 }}>{fmtDate(l.date)}</Typography>
                        <Typography variant="body2" sx={{ flex: 1 }} noWrap>{l.description || l.reference || '—'}</Typography>
                        <Typography variant="body2" fontWeight={800}>{amt(l.amount)}</Typography>
                        {canRecord && <Button size="small" variant="outlined" color="warning" sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '8px' }} onClick={() => setCharge({ direction: l.amount > 0 ? 'IN' : 'OUT', amount: Math.abs(l.amount), description: l.description || 'Bank statement line', reference: l.reference, txnDate: isoDay(l.date), fromStatement: true })}>Record</Button>}
                      </Stack>
                    ))}
                  </Stack>
                </Alert>
              )}

              <Panel icon={ListIcon} title="Movements to clear" hint={s ? `up to ${fmtDate(statementDate)}${s.later ? ` · ${s.later} later` : ''}` : ''}>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
                  <CountPills value={filter} onChange={setFilter} items={[['all', 'All', 'primary', items.length], ['open', 'Not ticked', 'warning', items.length - tickedCount], ['ticked', 'Ticked', 'success', tickedCount], ['in', 'Money in', 'success', items.filter((i) => i.signed > 0).length], ['out', 'Money out', 'error', items.filter((i) => i.signed < 0).length]]} />
                  <Box sx={{ flex: 1 }} />
                  <TextField size="small" placeholder="Search movements" value={q} onChange={(e) => setQ(e.target.value)} inputProps={{ 'aria-label': 'Search movements' }} sx={{ width: { xs: '100%', md: 220 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} />
                </Stack>
                {sheet.error && <Alert severity="error">{sheet.error}</Alert>}
                {loadingSheet ? <TableShimmer cols={6} rows={6} label="Loading movements" /> : (
                  <ModernTable
                    rows={shown}
                    noun="movements"
                    defaultPageSize={25}
                    onRowClick={(r) => toggle(r.id)}
                    empty={items.length ? 'No movements match.' : 'Nothing to clear up to this date: every movement is reconciled.'}
                    columns={[
                      { key: 'pick', label: <Checkbox size="small" checked={allShown} indeterminate={!allShown && shown.some((i) => pick.has(i.id))} onChange={toggleAll} onClick={(e) => e.stopPropagation()} inputProps={{ 'aria-label': 'Tick all shown' }} />, render: (r) => <Checkbox size="small" color="success" checked={pick.has(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.id)} inputProps={{ 'aria-label': `Tick ${r.description}` }} /> },
                      { key: 'txnDate', label: 'Date', render: (r) => <Typography fontSize="inherit" color="text.secondary" noWrap>{fmtDate(r.txnDate)}</Typography> },
                      {
                        key: 'description',
                        label: 'Details',
                        render: (r) => (
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Way signed={r.signed} />
                            <Box sx={{ minWidth: 0 }}>
                              <Typography fontWeight={750} fontSize="inherit" noWrap sx={{ maxWidth: 280 }}>{r.description}</Typography>
                              <Typography variant="caption" color="text.secondary">{[SOURCE[r.sourceType] || r.sourceType, r.reference].filter(Boolean).join(' · ')}</Typography>
                            </Box>
                          </Stack>
                        ),
                      },
                      { key: 'in', label: 'Money in', align: 'right', render: (r) => (r.signed > 0 ? <Typography fontWeight={800} fontSize="inherit" color="success.main">{amt(r.signed)}</Typography> : '') },
                      { key: 'out', label: 'Money out', align: 'right', render: (r) => (r.signed < 0 ? <Typography fontWeight={800} fontSize="inherit" color="error.main">{amt(-r.signed)}</Typography> : '') },
                      { key: 'state', label: 'Status', render: (r) => (pick.has(r.id) ? <StatusChip tone="success" label="On statement" /> : <StatusChip tone="warning" label="Not ticked" />) },
                    ]}
                  />
                )}
              </Panel>
            </Grid>

            <Grid item xs={12} lg={4}>
              <Box sx={{ position: { lg: 'sticky' }, top: { lg: 88 } }}>
                <Panel icon={ScaleIcon} title="Reconciliation" hint={ccy} sx={{ mb: 2, height: 'auto' }}>
                  {loadingSheet ? <DetailShimmer /> : (
                    <Stack spacing={1.5}>
                      <StatementTable sx={{ '& td': { fontSize: 13.5 } }}>
                        <Section span={2}>Cleared balance</Section>
                        <Row label={history[0] ? `Agreed at ${fmtDate(history[0].statementDate)}` : 'Opening balance'} cells={[amt(s?.opening)]} indent={2} />
                        <Row label={`Ticked money in (${tickedInList.length})`} cells={[<Typography key="i" component="span" fontSize="inherit" color="success.main" fontWeight={700}>+ {amt(tickedIn)}</Typography>]} indent={2} />
                        <Row label={`Ticked money out (${tickedOutList.length})`} cells={[<Typography key="o" component="span" fontSize="inherit" color="error.main" fontWeight={700}>− {amt(tickedOut)}</Typography>]} indent={2} />
                        <Row kind="total" label="Cleared balance" cells={[amt(cleared)]} />
                        <Row kind="total" label="Statement balance" cells={[amt(bank)]} />
                      </StatementTable>

                      <Box sx={{ p: 1.75, borderRadius: '14px', bgcolor: alpha(diffTone, 0.1), border: '1px solid', borderColor: alpha(diffTone, 0.3) }}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                          {balanced && <CheckIcon sx={{ color: 'success.main' }} />}
                          <Typography fontWeight={850} sx={{ flex: 1 }}>Difference</Typography>
                          <Typography fontWeight={900} fontSize={difference == null ? 13 : 20} color={difference == null ? 'text.secondary' : balanced ? 'success.main' : 'warning.dark'} sx={{ fontVariantNumeric: 'tabular-nums' }} data-testid="rec-difference">{difference == null ? 'enter the statement balance' : amt(difference)}</Typography>
                        </Stack>
                        {!balanced && difference != null && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>Tick the movements the bank shows, or record bank charges and interest, until the difference is 0.</Typography>}
                      </Box>

                      <Button
                        variant="contained" color="success" startIcon={<CheckIcon />} disabled={!canRecord || !balanced || saving} onClick={finish}
                        sx={{ ...actionButtonSx, height: 44 }}
                      >
                        {saving ? 'Finishing…' : 'Finish reconciliation'}
                      </Button>

                      <StatementTable sx={{ '& td': { fontSize: 13.5 } }}>
                        <Section span={2}>Book balance explained</Section>
                        <Row label="Book balance at the date" cells={[amt(s?.book)]} indent={2} />
                        <Row label="Deposits not on the statement yet" cells={[amt(outstandingIn)]} indent={2} />
                        <Row label="Payments not on the statement yet" cells={[amt(outstandingOut)]} indent={2} />
                      </StatementTable>
                    </Stack>
                  )}
                </Panel>

                <Panel icon={HistoryIcon} title="Past reconciliations" sx={{ height: 'auto' }} action={canUndo && history.length > 0 && <Button size="small" startIcon={<UndoIcon />} onClick={undo} sx={{ textTransform: 'none', fontWeight: 800 }}>Undo last</Button>}>
                  <Stack>
                    {history.slice(0, 8).map((h, i, list) => (
                      <Stack key={h.id} direction="row" spacing={1.5}>
                        <Stack alignItems="center" sx={{ pt: 0.5 }}>
                          <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: i ? 'divider' : 'success.main', boxShadow: (t) => (i ? 'none' : `0 0 0 4px ${alpha(t.palette.success.main, 0.15)}`) }} />
                          {i < list.length - 1 && <Box sx={{ width: 2, flex: 1, bgcolor: 'divider', my: 0.5 }} />}
                        </Stack>
                        <Box sx={{ flex: 1, pb: 1.5 }}>
                          <Stack direction="row" alignItems="center">
                            <Typography fontWeight={800} sx={{ flex: 1 }}>{fmtDate(h.statementDate)}</Typography>
                            <Typography fontWeight={850} sx={{ fontVariantNumeric: 'tabular-nums' }}>{amt(h.statementBalance)}</Typography>
                          </Stack>
                          <Typography variant="caption" color="text.secondary">{h.count} cleared · {h.outstanding} outstanding · done {fmtDate(h.at)}</Typography>
                        </Box>
                      </Stack>
                    ))}
                    {!history.length && <Typography variant="body2" color="text.secondary">No reconciliation finished for this account yet.</Typography>}
                  </Stack>
                </Panel>
              </Box>
            </Grid>
          </Grid>
        </>
      )}

      <FormDialog
        open={!!charge}
        title={charge?.fromStatement ? 'Record the statement line' : 'Bank charge or interest'}
        intro="Recorded as a manual movement on this account, then ticked as on the statement."
        initial={{ direction: 'OUT', ...charge }}
        fields={[
          { name: 'direction', label: 'Type', type: 'select', required: true, options: [{ value: 'OUT', label: 'Money out (charge, fee)' }, { value: 'IN', label: 'Money in (interest)' }], xs: 6 },
          { name: 'amount', label: `Amount (${ccy})`, type: 'number', required: true, xs: 6 },
          { name: 'txnDate', label: 'Date', type: 'date', required: true, xs: 6 },
          { name: 'reference', label: 'Reference', xs: 6 },
          { name: 'description', label: 'Description', required: true },
        ]}
        submitLabel="Record"
        onClose={() => setCharge(null)}
        onSubmit={async (v) => {
          const { data } = await api.post('/finance/cash', { accountId, direction: v.direction, amount: Number(v.amount), txnDate: v.txnDate, description: v.description, reference: v.reference || undefined }, { _silent: true });
          const id = data?.data?.id;
          if (id) setTicked((list) => [...list, id]);
          if (charge?.fromStatement) setUnmatched((list) => list.filter((l) => !(Math.abs(Math.abs(l.amount) - Number(v.amount)) < 0.005 && (l.description || 'Bank statement line') === charge.description)));
          toast.success('Recorded and ticked');
          sheet.refresh(); accountsRes.refresh();
        }}
      />
    </Deck>
  );
}
