/*
 * Finance → Customer ledger and Vendor ledger. One page for both: every
 * customer (or supplier) with the balance brought forward, what was billed
 * and paid in the period and the balance now; open one to read its ledger
 * line by line with a running balance, its open items and their ageing.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Drawer, Link, Grid, IconButton, InputAdornment, Stack, TableCell, TableRow, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CustomerIcon from '@mui/icons-material/PeopleAltOutlined';
import VendorIcon from '@mui/icons-material/StorefrontOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import BalanceIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OpenIcon from '@mui/icons-material/OpenInNewRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import BookIcon from '@mui/icons-material/MenuBookOutlined';
import DonutIcon from '@mui/icons-material/DonutLargeOutlined';
import ListIcon from '@mui/icons-material/ReceiptLongOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import ExcelIcon from '@mui/icons-material/GridOnOutlined';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';
import { fmtDate, usePeriod } from './_ui.jsx';
import {
  AgeingDonut, CountPills, KpiCard, ModernTable, PageHeader, Panel, actionButtonSx, cardSx, iconButtonSx,
} from './modernUi.jsx';
import {
  PeriodToolbar, amt, downloadReport, downloadXlsx, whole,
} from './_books.jsx';
import {
  Initials, StatementTable, StatusChip, colourFor, rowSx,
} from './statementUi.jsx';

const SIDES = {
  customers: {
    title: 'Customer Ledger', icon: CustomerIcon, party: 'Customer', parties: 'customers',
    subtitle: 'What each customer owes: invoices issued, receipts and reversals, with a running balance.',
    billed: ['invoiced', 'Invoiced'], paid: ['received', 'Received'], balanceLabel: 'Owed to us', open: 'openInvoices',
    page: '/finance/receivables', pageLabel: 'Receivables', other: ['vendors', 'Vendor ledger'],
    types: { INVOICE: 'Invoice', INVOICE_CANCEL: 'Invoice cancelled', RECEIPT: 'Receipt', RECEIPT_REVERSAL: 'Receipt reversed' },
    tones: { INVOICE: 'primary', INVOICE_CANCEL: 'error', RECEIPT: 'success', RECEIPT_REVERSAL: 'error' },
  },
  vendors: {
    title: 'Vendor Ledger', icon: VendorIcon, party: 'Vendor', parties: 'vendors',
    subtitle: 'What we owe each supplier: approved bills, payments and reversals, with a running balance.',
    billed: ['billed', 'Billed'], paid: ['paid', 'Paid'], balanceLabel: 'We owe', open: 'openBills',
    page: '/finance/payables', pageLabel: 'Payables', other: ['customers', 'Customer ledger'],
    types: { BILL: 'Bill', PAYMENT: 'Payment', PAYMENT_REVERSAL: 'Payment reversed' },
    tones: { BILL: 'primary', PAYMENT: 'success', PAYMENT_REVERSAL: 'error' },
  },
};

/** Totals by currency, as "TZS 1,200 · USD 300". */
const byCurrency = (rows, key) => {
  const m = new Map();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) || 0) + Number(r[key] || 0));
  return [...m.entries()].filter(([, v]) => Math.abs(v) >= 0.005).sort((a, b) => b[1] - a[1]);
};
const ccyText = (list) => (list.length ? list.map(([c, v]) => `${c} ${whole(v)}`).join(' · ') : '0');

/** Where a customer or supplier stands. */
const standing = (r) => {
  if (r.overdue > 0.005) return ['error', 'Overdue'];
  if (r.closing > 0.005) return ['warning', 'Open'];
  if (r.closing < -0.005) return ['info', 'In credit'];
  return ['success', 'Settled'];
};

/** The invoice or bill a ledger line belongs to, opened in Receivables or Payables. */
const docLink = (cfg, ref) => `${cfg.page}?q=${encodeURIComponent(ref || '')}`;

/** A small figure tile in the ledger drawer. */
function Tile({ label, value, currency, color, strong }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: '12px', height: '100%', boxSizing: 'border-box', bgcolor: alpha(color, strong ? 0.1 : 0.05), border: '1px solid', borderColor: alpha(color, strong ? 0.3 : 0.14) }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 900 : 800, fontSize: 17, fontVariantNumeric: 'tabular-nums', color: strong ? color : 'text.primary', whiteSpace: 'nowrap' }}>
        <Box component="span" sx={{ fontSize: '0.75em', mr: 0.5 }}>{currency}</Box>{value}
      </Typography>
    </Box>
  );
}

function LedgerBook({ book, cfg }) {
  const theme = useTheme();
  const opens = book[cfg.open] || [];
  return (
    <Box sx={{ mb: 3 }}>
      <Grid container spacing={1.25} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><Tile label="Brought forward" value={amt(book.opening)} currency={book.currency} color={theme.palette.text.secondary} /></Grid>
        <Grid item xs={6} md={3}><Tile label={cfg.billed[1]} value={amt(book[cfg.billed[0]] ?? (cfg.parties === 'customers' ? book.debit : book.credit))} currency={book.currency} color={theme.palette.primary.main} /></Grid>
        <Grid item xs={6} md={3}><Tile label={cfg.paid[1]} value={amt(book[cfg.paid[0]] ?? (cfg.parties === 'customers' ? book.credit : book.debit))} currency={book.currency} color={theme.palette.success.main} /></Grid>
        <Grid item xs={6} md={3}><Tile label={cfg.balanceLabel} value={amt(book.closing)} currency={book.currency} color="#7c3aed" strong /></Grid>
      </Grid>

      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 }, mb: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
          <BookIcon sx={{ color: 'primary.main' }} />
          <Typography fontWeight={850} sx={{ flex: 1 }}>Ledger in {book.currency}</Typography>
          <Typography variant="caption" color="text.secondary">{book.lines.length} entr{book.lines.length === 1 ? 'y' : 'ies'}</Typography>
        </Stack>
        <StatementTable columns={['Date', 'Type', 'Number', 'Details', 'Debit', 'Credit', 'Balance']} sx={{ '& td': { whiteSpace: 'nowrap' }, '& th:nth-of-type(-n+4)': { textAlign: 'left' } }}>
          <TableRow sx={rowSx('total')}>
            <TableCell colSpan={6}><Typography variant="body2" fontWeight={800}>Balance brought forward</Typography></TableCell>
            <TableCell align="right"><Typography variant="body2" fontWeight={800}>{amt(book.opening)}</Typography></TableCell>
          </TableRow>
          {book.lines.map((l, i) => (
            <TableRow key={`${l.docId}-${l.type}-${i}`} hover>
              <TableCell sx={{ color: 'text.secondary' }}>{fmtDate(l.date)}</TableCell>
              <TableCell><StatusChip tone={cfg.tones[l.type] || 'info'} label={cfg.types[l.type] || l.type} /></TableCell>
              <TableCell>
                <Link component={RouterLink} to={docLink(cfg, l.ref || l.number)} underline="hover" fontWeight={750} variant="body2" title={`Open ${l.ref || l.number} in ${cfg.pageLabel}`}>{l.number}</Link>
              </TableCell>
              <TableCell sx={{ whiteSpace: 'normal !important', minWidth: 180 }}>{l.memo}</TableCell>
              <TableCell align="right">{l.debit ? amt(l.debit) : <Typography component="span" color="text.disabled">—</Typography>}</TableCell>
              <TableCell align="right" sx={{ color: l.credit ? 'success.main' : undefined }}>{l.credit ? amt(l.credit) : <Typography component="span" color="text.disabled">—</Typography>}</TableCell>
              <TableCell align="right"><Typography variant="body2" fontWeight={800}>{amt(l.balance)}</Typography></TableCell>
            </TableRow>
          ))}
          {!book.lines.length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary" sx={{ py: 1.5, textAlign: 'center' }}>No movement in this period.</Typography></TableCell></TableRow>}
          <TableRow sx={rowSx('result')}>
            <TableCell colSpan={4}><Typography variant="body2" fontWeight={900}>Balance carried down</Typography></TableCell>
            <TableCell align="right"><Typography variant="body2" fontWeight={800}>{amt(book.debit)}</Typography></TableCell>
            <TableCell align="right"><Typography variant="body2" fontWeight={800}>{amt(book.credit)}</Typography></TableCell>
            <TableCell align="right"><Typography variant="body2" fontWeight={900}>{amt(book.closing)}</Typography></TableCell>
          </TableRow>
        </StatementTable>
      </Card>

      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Panel icon={DonutIcon} title="Ageing of what is open">
            <AgeingDonut ageing={book.ageing} currency={book.currency} centreLabel="open" />
          </Panel>
        </Grid>
        <Grid item xs={12} md={6}>
          <Panel icon={ListIcon} title="Open items" hint={opens.length ? `${opens.length} open` : ''}>
            <Stack spacing={0.75}>
              {opens.slice(0, 8).map((o) => {
                const late = new Date(o.dueDate) < new Date();
                return (
                  <Stack key={o.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '10px', bgcolor: (t) => alpha(late ? t.palette.error.main : t.palette.text.primary, late ? 0.06 : 0.025) }}>
                    <Link component={RouterLink} to={docLink(cfg, o.number)} underline="hover" variant="body2" fontWeight={750} sx={{ flex: 1 }}>{o.number}</Link>
                    <Typography variant="caption" color={late ? 'error.main' : 'text.secondary'} fontWeight={late ? 800 : 500}>due {fmtDate(o.dueDate)}</Typography>
                    <Typography variant="body2" fontWeight={850} sx={{ minWidth: 100, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{amt(o.open)}</Typography>
                  </Stack>
                );
              })}
              {!opens.length && <Typography variant="body2" color="text.secondary">Nothing open.</Typography>}
            </Stack>
          </Panel>
        </Grid>
      </Grid>
    </Box>
  );
}

function PartyDrawer({ side, cfg, partyKey, params, onClose }) {
  const { toast } = useToast();
  const { data, loading, error } = useApiData(`/finance/ledgers/${side}/${encodeURIComponent(partyKey || 'none')}`, { params, enabled: !!partyKey });
  const books = data?.books || [];
  const name = books[0]?.name || '';
  const [pdfBusy, setPdfBusy] = useState(false);
  const url = `/finance/ledgers/${side}/${encodeURIComponent(partyKey || '')}`;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fileBase = `${slug ? `${slug}-` : ''}${side === 'customers' ? 'customer' : 'vendor'}-ledger`;
  return (
    <Drawer anchor="right" open={!!partyKey} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', md: 960 }, bgcolor: 'background.default' } }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', flexWrap: 'wrap', rowGap: 1 }}>
        <Initials name={name || '?'} color={colourFor(name)} size={42} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={900} fontSize={18} noWrap>{name || '…'}</Typography>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>{cfg.party} ledger · {fmtDate(params.from)} to {fmtDate(params.to)}</Typography>
        </Box>
        <Button variant="outlined" size="small" startIcon={<OpenIcon />} disabled={!books.length} component={RouterLink} to={`${cfg.page}?q=${encodeURIComponent(name)}`} sx={{ ...actionButtonSx, height: 36 }}>{cfg.pageLabel}</Button>
        <Button variant="outlined" size="small" startIcon={<ExcelIcon />} disabled={!books.length} onClick={() => downloadReport(url, params, `${fileBase}.xlsx`, toast, 'xlsx')} sx={{ ...actionButtonSx, height: 36 }}>Excel</Button>
        <Button
          variant="contained" size="small" startIcon={<PdfIcon />} disabled={!books.length || pdfBusy}
          onClick={async () => { setPdfBusy(true); await downloadReport(url, params, `${fileBase}.pdf`, toast, 'pdf'); setPdfBusy(false); }}
          sx={{ ...actionButtonSx, height: 36 }}
        >
          {pdfBusy ? 'Preparing…' : 'PDF'}
        </Button>
        <IconButton onClick={onClose} aria-label="Close ledger"><CloseIcon /></IconButton>
      </Stack>
      <Box sx={{ p: { xs: 1.5, sm: 2.5 }, overflowY: 'auto' }}>
        {error && <Alert severity="error">{error}</Alert>}
        {loading && !data && <DetailShimmer />}
        {books.map((b) => <LedgerBook key={b.currency} book={b} cfg={cfg} />)}
      </Box>
    </Drawer>
  );
}

export default function Ledgers({ side = 'customers' }) {
  const cfg = SIDES[side];
  const theme = useTheme();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('year');
  const [q, setQ] = useState('');
  const [show, setShow] = useState('all');
  const [search, setSearch] = useSearchParams();
  const open = search.get('party');
  const setOpen = (key) => { const next = new URLSearchParams(search); if (key) next.set('party', key); else next.delete('party'); setSearch(next, { replace: true }); };
  const list = useApiData(`/finance/ledgers/${side}`, { params });
  const rows = useMemo(() => (list.data?.rows || []).map((r) => ({ ...r, rowKey: `${r.key}|${r.currency}` })), [list.data]);
  const counts = useMemo(() => ({
    all: rows.length,
    owing: rows.filter((r) => Math.abs(r.closing) >= 0.005).length,
    overdue: rows.filter((r) => r.overdue > 0.005).length,
    settled: rows.filter((r) => Math.abs(r.closing) < 0.005).length,
  }), [rows]);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (show === 'owing' && Math.abs(r.closing) < 0.005) return false;
      if (show === 'overdue' && !(r.overdue > 0.005)) return false;
      if (show === 'settled' && Math.abs(r.closing) >= 0.005) return false;
      return !n || r.name.toLowerCase().includes(n);
    });
  }, [rows, q, show]);
  // Opened from elsewhere by name (?name=): open that customer or supplier.
  const wantName = search.get('name');
  useEffect(() => {
    if (!wantName || !rows.length) return;
    const hit = rows.find((r) => r.name.trim().toLowerCase() === wantName.trim().toLowerCase());
    const next = new URLSearchParams(search);
    next.delete('name');
    if (hit) next.set('party', hit.key); else setQ(wantName);
    setSearch(next, { replace: true });
  }, [wantName, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const navigate = useNavigate();
  const [billedKey, billedLabel] = cfg.billed;
  const [paidKey, paidLabel] = cfg.paid;
  const Icon = cfg.icon;
  const loadingKpi = list.loading && !list.data;

  return (
    <Deck label={cfg.title}>
      <PageHeader
        icon={Icon}
        title={cfg.title}
        subtitle={cfg.subtitle}
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={list.refresh} disabled={list.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" onClick={() => navigate(cfg.page)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>{cfg.pageLabel}</Button>
            <Button variant="outlined" onClick={() => navigate(`/finance/ledgers/${cfg.other[0]}`)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>{cfg.other[1]}</Button>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadXlsx(`/finance/ledgers/${side}`, params, `${side === 'customers' ? 'customer' : 'vendor'}-balances.xlsx`, toast)} sx={actionButtonSx}>Balances to Excel</Button>
          </>
        )}
      />
      <PeriodToolbar period={period} setPeriod={setPeriod} />
      {list.error && <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert>}

      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><KpiCard loading={loadingKpi} icon={Icon} color={theme.palette.primary.main} label={`${cfg.party}s with a balance`} value={whole(counts.owing)} foot={<Typography variant="caption" color="text.secondary">{rows.length} in the ledger</Typography>} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={loadingKpi} icon={BalanceIcon} color="#7c3aed" label={cfg.balanceLabel} value={ccyText(byCurrency(rows, 'closing'))} foot={<Typography variant="caption" color="text.secondary">brought forward {ccyText(byCurrency(rows, 'opening'))}</Typography>} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={loadingKpi} icon={WarnIcon} color={theme.palette.error.main} label="Overdue" value={ccyText(byCurrency(rows, 'overdue'))} foot={<Typography variant="caption" color={counts.overdue ? 'error.main' : 'text.secondary'} fontWeight={counts.overdue ? 800 : 500}>{counts.overdue} {counts.overdue === 1 ? cfg.party.toLowerCase() : cfg.parties} late</Typography>} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={loadingKpi} icon={side === 'customers' ? InIcon : OutIcon} color={theme.palette.success.main} label={`${paidLabel} this period`} value={ccyText(byCurrency(rows, paidKey))} foot={<Typography variant="caption" color="text.secondary">{billedLabel} {ccyText(byCurrency(rows, billedKey))}</Typography>} /></Grid>
      </Grid>

      <Panel
        icon={Icon}
        title={`${cfg.party} balances`}
        hint="Click a row for the full ledger"
      >
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <CountPills value={show} onChange={setShow} items={[['all', 'All', 'primary', counts.all], ['owing', 'With a balance', 'warning', counts.owing], ['overdue', 'Overdue', 'error', counts.overdue], ['settled', 'Settled', 'success', counts.settled]]} />
          <Box sx={{ flex: 1 }} />
          <TextField
            size="small" placeholder={`Search ${cfg.parties}`} value={q} onChange={(e) => setQ(e.target.value)}
            inputProps={{ 'aria-label': `Search ${cfg.parties}` }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 260 }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
          />
        </Stack>
        <ModernTable
          loading={list.loading}
          rows={shown}
          rowKey="rowKey"
          noun={cfg.parties}
          defaultPageSize={25}
          onRowClick={(r) => setOpen(r.key)}
          empty={rows.length ? `No ${cfg.parties} match.` : side === 'customers' ? 'No issued invoices yet.' : 'No approved bills yet.'}
          columns={[
            {
              key: 'name',
              label: cfg.party,
              render: (r) => (
                <Stack direction="row" spacing={1.25} alignItems="center">
                  <Initials name={r.name} color={colourFor(r.name)} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight={800} fontSize="inherit" noWrap>{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.entries ?? 0} entr{r.entries === 1 ? 'y' : 'ies'} · {r.currency}</Typography>
                  </Box>
                </Stack>
              ),
            },
            { key: 'opening', label: 'Brought forward', align: 'right', render: (r) => <Typography fontSize="inherit" color="text.secondary">{amt(r.opening)}</Typography> },
            { key: billedKey, label: billedLabel, align: 'right', render: (r) => amt(r[billedKey]) },
            { key: paidKey, label: paidLabel, align: 'right', render: (r) => <Typography fontSize="inherit" color={r[paidKey] ? 'success.main' : 'text.secondary'} fontWeight={r[paidKey] ? 700 : 400}>{amt(r[paidKey])}</Typography> },
            { key: 'closing', label: 'Balance', align: 'right', render: (r) => <Typography fontWeight={900} fontSize="inherit">{amt(r.closing)}</Typography> },
            { key: 'overdue', label: 'Overdue', align: 'right', render: (r) => (r.overdue > 0 ? <Typography fontWeight={800} fontSize="inherit" color="error.main">{amt(r.overdue)}</Typography> : <Typography component="span" color="text.disabled">—</Typography>) },
            { key: 'status', label: 'Status', render: (r) => { const [tone, label] = standing(r); return <StatusChip tone={tone} label={label} />; } },
          ]}
        />
      </Panel>
      <PartyDrawer side={side} cfg={cfg} partyKey={open} params={params} onClose={() => setOpen(null)} />
    </Deck>
  );
}

export const CustomerLedger = () => <Ledgers side="customers" />;
export const VendorLedger = () => <Ledgers side="vendors" />;
