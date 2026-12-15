import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, ButtonBase, Chip, DialogContent, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import CalcIcon from '@mui/icons-material/CalculateOutlined';
import CloseIcon from '@mui/icons-material/CloseRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import InIcon from '@mui/icons-material/FileDownloadOutlined';
import OutIcon from '@mui/icons-material/NorthRounded';
import CapitalIcon from '@mui/icons-material/AddchartOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import CurrencyIcon from '@mui/icons-material/PaymentsOutlined';
import TagIcon from '@mui/icons-material/LocalOfferOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import LinesIcon from '@mui/icons-material/FormatListBulletedRounded';
import AccountIcon from '@mui/icons-material/AccountBalanceOutlined';
import NoteIcon from '@mui/icons-material/StickyNote2Outlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import WarnIcon from '@mui/icons-material/ErrorOutlineRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import ChartIcon from '@mui/icons-material/BarChartRounded';
import { TYPE } from '../../theme/typeScale.js';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import JournalIcon from '@mui/icons-material/MenuBookOutlined';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import PostedIcon from '@mui/icons-material/TaskAltOutlined';
import ReverseIcon from '@mui/icons-material/UndoRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { KpiShimmer } from '../../components/common/Shimmer.jsx';
import { CURRENCY_OPTIONS, ReasonDialog, fmt, fmtDate, isoDay, usePeriod } from './_ui.jsx';
import { CountPills, KpiCard, ModernTable, PageHeader, Panel, PresetPills, actionButtonSx } from './modernUi.jsx';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const STATUS = { SUBMITTED: ['Waiting to post', 'warning'], POSTED: ['Posted', 'success'], REJECTED: ['Rejected', 'error'], REVERSED: ['Reversed', 'default'] };
const TYPE_LABEL = { ASSET: 'Assets', LIABILITY: 'Liabilities', EQUITY: 'Equity', INCOME: 'Income', EXPENSE: 'Expenses' };
// Common entries, to start from (each with its icon on the form).
const TEMPLATES = [
  { label: 'Depreciation', icon: CalendarIcon, memo: 'Depreciation for the month', lines: [['DEPRECIATION', 'D'], ['ACCUM_DEPRECIATION', 'C']] },
  { label: 'Accrued expense', icon: LayersIcon, memo: 'Expense incurred, not yet billed', lines: [['COST:ADMINISTRATION', 'D'], ['ACCRUED_EXPENSES', 'C']] },
  { label: 'Prepayment', icon: CardIcon, memo: 'Paid in advance', lines: [['PREPAYMENTS', 'D'], ['CASH:', 'C']] },
  { label: 'Loan received', icon: InIcon, memo: 'Loan received into the bank', lines: [['CASH:', 'D'], ['LOANS_PAYABLE', 'C']] },
  { label: 'Loan repayment', icon: OutIcon, memo: 'Loan instalment', lines: [['LOANS_PAYABLE', 'D'], ['FINANCE_COSTS', 'D'], ['CASH:', 'C']] },
  { label: 'Capital introduced', icon: CapitalIcon, memo: 'Capital from the owners', lines: [['CASH:', 'D'], ['SHARE_CAPITAL', 'C']] },
  { label: 'Truck bought', icon: TruckIcon, memo: 'Truck purchase', lines: [['FIXED_ASSETS', 'D'], ['CASH:', 'C']] },
];
const blank = () => ({ key: '', description: '', debit: '', credit: '' });
const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;

/** A label above a field, as on the rest of the form. */
function FieldLabel({ children, required }) {
  return <Typography sx={{ fontSize: TYPE.body, fontWeight: 600, mb: 0.75 }}>{children}{required && <Box component="span" sx={{ color: 'error.main', ml: 0.25 }}>*</Box>}</Typography>;
}
const adorn = (Icon) => ({ startAdornment: <InputAdornment position="start"><Icon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> });

function JournalDialog({ open, onClose, onSaved }) {
  const theme = useTheme();
  const { toast } = useToast();
  const accounts = useApiData('/finance/journals/accounts', { enabled: open });
  const list = accounts.data || [];
  const [form, setForm] = useState({ entryDate: isoDay(), memo: '', reference: '', currency: 'TZS', lines: [blank(), blank()] });
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i, patch) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const dr = form.lines.reduce((s, l) => s + num(l.debit), 0);
  const cr = form.lines.reduce((s, l) => s + num(l.credit), 0);
  const balanced = dr > 0 && Math.abs(dr - cr) < 0.005;
  const empty = dr === 0 && cr === 0;
  const firstCash = list.find((a) => a.key.startsWith('CASH:'))?.key || '';
  const useTemplate = (t) => {
    setPicked(t.label);
    setForm((f) => ({ ...f, memo: t.memo, lines: t.lines.map(([key, side]) => ({ ...blank(), key: key === 'CASH:' ? firstCash : key, _side: side })) }));
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.post('/finance/journals', { ...form, lines: form.lines.filter((l) => l.key).map((l) => ({ key: l.key, description: l.description, debit: num(l.debit), credit: num(l.credit) })) }, { _silent: true });
      toast.success('Journal saved: waiting for a Finance Manager to post it');
      onSaved();
      onClose();
      setPicked(null);
      setForm({ entryDate: isoDay(), memo: '', reference: '', currency: form.currency, lines: [blank(), blank()] });
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setSaving(false); }
  };
  const field = { '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } };
  const amount = { ...field, '& .MuiInputBase-input': { fontSize: TYPE.body, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } };
  const p = theme.palette.primary.main;
  const statusTone = empty ? 'info' : balanced ? 'success' : 'warning';
  const tone = theme.palette[statusTone].main;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      {/* Header */}
      <Box sx={{ position: 'relative', px: { xs: 2.5, md: 3.5 }, py: 2.5, backgroundImage: `linear-gradient(110deg, ${alpha(p, 0.12)} 0%, ${alpha(p, 0.04)} 55%, ${alpha(p, 0.16)} 100%)` }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', zIndex: 1, pr: 6 }}>
          <Box sx={{ width: 56, height: 56, borderRadius: '16px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${p}, ${theme.palette.primary.dark})`, boxShadow: `0 8px 18px ${alpha(p, 0.3)}`, flexShrink: 0 }}><CalcIcon sx={{ fontSize: 30 }} /></Box>
          <Box>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>Manual journals</Typography>
            <Typography component="h2" sx={{ fontSize: TYPE.pageTitle + 4, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>New manual journal</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>Record an accounting entry for the general ledger.</Typography>
          </Box>
        </Stack>
        <Box aria-hidden sx={{ position: 'absolute', right: 88, bottom: -6, display: { xs: 'none', md: 'flex' }, alignItems: 'flex-end', gap: 1, color: alpha(p, 0.22), pointerEvents: 'none' }}>
          <CoinsIcon sx={{ fontSize: 44 }} /><CalcIcon sx={{ fontSize: 72 }} /><ChartIcon sx={{ fontSize: 60 }} />
        </Box>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', top: 16, right: 16, bgcolor: 'background.paper', boxShadow: 1, zIndex: 2, '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
      </Box>

      <DialogContent sx={{ px: { xs: 2, md: 3.5 }, pt: 2.5 }}>
        {/* Transaction type */}
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2.5 }}>
          <Typography sx={{ fontSize: TYPE.cardTitle + 1, fontWeight: 800, minWidth: 140 }}>Transaction type</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {TEMPLATES.map((t) => {
              const on = picked === t.label;
              const Icon = t.icon;
              return (
                <ButtonBase key={t.label} onClick={() => useTemplate(t)} aria-pressed={on}
                  sx={{ gap: 1, px: 1.75, py: 1, borderRadius: '999px', border: 1, fontSize: TYPE.body, fontWeight: on ? 800 : 600, borderColor: on ? p : 'divider', bgcolor: on ? p : 'background.paper', color: on ? theme.palette.primary.contrastText : 'text.primary', boxShadow: on ? `0 6px 14px ${alpha(p, 0.3)}` : 'none', '&:hover': { borderColor: p } }}>
                  <Icon fontSize="small" />{t.label}
                </ButtonBase>
              );
            })}
          </Stack>
        </Stack>

        {/* The entry */}
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1.1fr 0.8fr 1.6fr 1.4fr' }, mb: 2.5 }}>
          <Box><FieldLabel required>Date</FieldLabel><TextField fullWidth size="small" type="date" value={form.entryDate} onChange={(e) => set('entryDate', e.target.value)} inputProps={{ 'aria-label': 'Date' }} sx={field} /></Box>
          <Box><FieldLabel required>Currency</FieldLabel>
            <TextField fullWidth select size="small" value={form.currency} onChange={(e) => set('currency', e.target.value)} inputProps={{ 'aria-label': 'Currency' }} InputProps={adorn(CurrencyIcon)} sx={field}>
              {CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value} sx={{ fontSize: TYPE.body }}>{c.label}</MenuItem>)}
            </TextField>
          </Box>
          <Box><FieldLabel required>What it is for</FieldLabel><TextField fullWidth size="small" placeholder="e.g. Depreciation for November" value={form.memo} onChange={(e) => set('memo', e.target.value)} inputProps={{ 'aria-label': 'What it is for' }} InputProps={adorn(TagIcon)} sx={field} /></Box>
          <Box><FieldLabel>Reference (optional)</FieldLabel><TextField fullWidth size="small" placeholder="e.g. INV-2026-001" value={form.reference} onChange={(e) => set('reference', e.target.value)} inputProps={{ 'aria-label': 'Reference' }} InputProps={adorn(DocIcon)} sx={field} /></Box>
        </Box>

        {/* Journal lines */}
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: '18px', p: { xs: 1.5, md: 2 } }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
            <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha(p, 0.1), color: 'primary.main' }}><LinesIcon fontSize="small" /></Box>
            <Typography sx={{ fontSize: TYPE.section + 2, fontWeight: 850 }}>Journal lines</Typography>
          </Stack>
          <Box sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: '2fr 1.6fr 1fr 1fr 40px', gap: 1.5, px: 2, py: 1.25, mb: 1, borderRadius: '12px', bgcolor: alpha(p, 0.1) }}>
            {[['Account', true], ['Line note'], [`Debit (${form.currency})`], [`Credit (${form.currency})`], ['']].map(([h, req], i) => (
              <Typography key={i} sx={{ fontSize: TYPE.body, fontWeight: 800, textAlign: i >= 2 && i < 4 ? 'right' : 'left' }}>{h}{req && <Box component="span" sx={{ color: 'error.main', ml: 0.25 }}>*</Box>}</Typography>
            ))}
          </Box>
          <Stack spacing={1}>
            {form.lines.map((l, i) => (
              <Box key={i} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 1.6fr 1fr 1fr 40px' }, gap: 1.5, alignItems: 'center' }}>
                <Autocomplete
                  size="small" options={list} loading={accounts.loading}
                  groupBy={(a) => `${TYPE_LABEL[a.type] || a.type} · ${a.group}`}
                  getOptionLabel={(a) => a.label} isOptionEqualToValue={(a, b) => a.key === b.key}
                  value={list.find((a) => a.key === l.key) || null}
                  onChange={(_, a) => setLine(i, { key: a?.key || '' })}
                  renderInput={(params) => <TextField {...params} placeholder="Select account…" inputProps={{ ...params.inputProps, 'aria-label': `Account ${i + 1}` }} InputProps={{ ...params.InputProps, startAdornment: <><InputAdornment position="start"><AccountIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment>{params.InputProps.startAdornment}</> }} sx={field} />}
                  ListboxProps={{ sx: { fontSize: TYPE.body } }}
                />
                <TextField size="small" placeholder="Add line note…" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} inputProps={{ 'aria-label': `Line note ${i + 1}` }} InputProps={adorn(NoteIcon)} sx={field} />
                <TextField size="small" placeholder="0.00" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} inputProps={{ inputMode: 'decimal', 'aria-label': 'Debit' }} focused={l._side === 'D' && !l.debit ? true : undefined} sx={amount} />
                <TextField size="small" placeholder="0.00" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} inputProps={{ inputMode: 'decimal', 'aria-label': 'Credit' }} focused={l._side === 'C' && !l.credit ? true : undefined} sx={amount} />
                <IconButton aria-label="Remove line" disabled={form.lines.length <= 2} onClick={() => set('lines', form.lines.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
              </Box>
            ))}
          </Stack>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mt: 2 }}>
            <Button variant="outlined" startIcon={<AddIcon />} onClick={() => set('lines', [...form.lines, blank()])} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, borderRadius: '12px', px: 2.25, bgcolor: alpha(p, 0.05) }}>Add line</Button>
            <Stack direction="row" spacing={2} alignItems="center" divider={<Box sx={{ width: '1px', alignSelf: 'stretch', bgcolor: 'divider' }} />}
              sx={{ px: 2, py: 1, borderRadius: '12px', bgcolor: alpha(tone, 0.1), border: 1, borderColor: alpha(tone, 0.25) }} role="status">
              <Stack direction="row" spacing={0.75} alignItems="center">
                {balanced ? <CheckIcon sx={{ color: tone }} fontSize="small" /> : <WarnIcon sx={{ color: tone }} fontSize="small" />}
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{empty ? 'Enter the amounts' : balanced ? 'Balanced' : `Difference ${fmt(Math.abs(dr - cr), 2)}`}</Typography>
              </Stack>
              <Typography sx={{ fontSize: TYPE.body }}>Debits: <b>{fmt(dr, 2)}</b></Typography>
              <Typography sx={{ fontSize: TYPE.body }}>Credits: <b>{fmt(cr, 2)}</b></Typography>
            </Stack>
          </Stack>
        </Box>

        <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mt: 2, px: 2, py: 1.5, borderRadius: '14px', bgcolor: alpha(p, 0.07), border: 1, borderColor: alpha(p, 0.18) }}>
          <InfoIcon sx={{ color: 'primary.main', mt: '1px' }} fontSize="small" />
          <Typography sx={{ fontSize: TYPE.body }}>Debits and credits must be equal before saving. The journal reaches the ledgers and statements once a Finance Manager (not you) posts it; lines on a bank or cash account also move that account in Cash &amp; Bank.</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, md: 3.5 }, py: 2, borderTop: 1, borderColor: 'divider' }}>
        <Button variant="outlined" onClick={onClose} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, borderRadius: '12px', px: 3 }}>Cancel</Button>
        <Button variant="contained" disableElevation startIcon={<SaveIcon />} disabled={!balanced || !form.memo.trim() || saving} onClick={save}
          sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, borderRadius: '12px', px: 3, py: 1.1 }}>Save for posting</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Finance → Manual journals: adjustments no other module records. */
export default function ManualJournals() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('year');
  const [search] = useSearchParams();
  const journalId = search.get('journal');
  const [status, setStatus] = useState('ALL');
  const [creating, setCreating] = useState(false);
  const [ask, setAsk] = useState(null); // { id, action }
  const [open, setOpen] = useState(null);
  const res = useApiData('/finance/journals', { params: journalId ? { id: journalId } : params });
  const rows = res.data || [];
  const shown = status === 'ALL' ? rows : rows.filter((r) => r.status === status);
  const canRecord = RECORD.includes(user?.role);
  const canApprove = APPROVE.includes(user?.role);
  const counts = useMemo(() => Object.fromEntries(Object.keys(STATUS).map((s) => [s, rows.filter((r) => r.status === s).length])), [rows]);
  const posted = rows.filter((r) => r.status === 'POSTED');
  const act = async (id, action, body = {}) => {
    try { await api.post(`/finance/journals/${id}/${action}`, body, { _silent: true }); toast.success({ post: 'Posted to the ledgers', reject: 'Rejected', reverse: 'Reversed' }[action]); res.refresh(); setOpen(null); } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };

  return (
    <Deck label="Manual journals">
      <PageHeader
        icon={JournalIcon} title="Manual Journals"
        subtitle="Adjustments no other module records: depreciation, accruals, prepayments, loans, capital, opening balances and corrections."
        actions={canRecord && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={actionButtonSx}>New journal</Button>}
      />
      <Box sx={{ mb: 2 }}><PresetPills period={period} setPeriod={setPeriod} /></Box>
      {res.loading && !res.data ? <Box sx={{ mb: 2 }}><KpiShimmer n={3} /></Box> : (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={4}><KpiCard icon={PendingIcon} color="#d97706" label="Waiting to post" value={fmt(counts.SUBMITTED || 0)} foot={<Typography variant="caption" color="text.secondary">{canApprove ? 'a Finance Manager posts them' : 'sent for posting'}</Typography>} onClick={() => setStatus('SUBMITTED')} /></Grid>
          <Grid item xs={12} sm={4}><KpiCard icon={PostedIcon} color="#16a34a" label="Posted" value={fmt(posted.length)} foot={<Typography variant="caption" color="text.secondary">in the ledgers</Typography>} onClick={() => setStatus('POSTED')} /></Grid>
          <Grid item xs={12} sm={4}><KpiCard icon={ReverseIcon} color="#64748b" label="Reversed or rejected" value={fmt((counts.REVERSED || 0) + (counts.REJECTED || 0))} foot={<Typography variant="caption" color="text.secondary">kept on record</Typography>} onClick={() => setStatus('REVERSED')} /></Grid>
        </Grid>
      )}
      <Panel icon={JournalIcon} title="Journals" action={<CountPills value={status} onChange={setStatus} items={[['ALL', 'All', 'primary', rows.length], ...Object.entries(STATUS).map(([k, [label, tone]]) => [k, label, tone === 'default' ? 'info' : tone, counts[k] || 0])]} />}>
        {res.error && <Alert severity="error" sx={{ mb: 1.5 }}>{res.error}</Alert>}
        <ModernTable
          loading={res.loading} rows={shown} noun="journals" empty="No manual journals in this period."
          onRowClick={(r) => setOpen(r)}
          columns={[
            { key: 'number', label: 'Number', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.number}</Typography> },
            { key: 'entryDate', label: 'Date', render: (r) => fmtDate(r.entryDate) },
            { key: 'memo', label: 'What for', render: (r) => r.memo },
            { key: 'total', label: 'Amount', align: 'right', render: (r) => `${r.currency} ${fmt(r.total, 2)}` },
            { key: 'createdBy', label: 'Prepared by', render: (r) => r.createdBy || '—' },
            { key: 'status', label: 'Status', render: (r) => <Chip size="small" color={STATUS[r.status]?.[1] || 'default'} label={STATUS[r.status]?.[0] || r.status} /> },
          ]}
        />
      </Panel>

      <Dialog open={!!open} onClose={() => setOpen(null)} fullWidth maxWidth="sm">
        {open && (
          <>
            <DialogTitle sx={{ fontWeight: 850, display: 'flex', gap: 1, alignItems: 'center' }}>
              {open.number}<Chip size="small" color={STATUS[open.status]?.[1] || 'default'} label={STATUS[open.status]?.[0]} />
            </DialogTitle>
            <DialogContent dividers>
              <Typography variant="body2" sx={{ mb: 1.5 }}>{`${fmtDate(open.entryDate)} · ${open.memo}${open.reference ? ` · ref ${open.reference}` : ''}`}</Typography>
              <ModernTable
                dense rows={(open.lines || []).map((l, i) => ({ ...l, id: i }))} pageSizes={[50]} defaultPageSize={50}
                columns={[
                  { key: 'label', label: 'Account', render: (l) => <>{l.label || l.key}{l.description && <Typography variant="caption" display="block" color="text.secondary">{l.description}</Typography>}</> },
                  { key: 'debit', label: 'Debit', align: 'right', render: (l) => (Number(l.debit) ? fmt(l.debit, 2) : '') },
                  { key: 'credit', label: 'Credit', align: 'right', render: (l) => (Number(l.credit) ? fmt(l.credit, 2) : '') },
                ]}
              />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
                {[`Prepared by ${open.createdBy || '—'} · ${fmtDate(open.createdAt)}`, open.approvedBy && `Posted by ${open.approvedBy} · ${fmtDate(open.approvedAt)}`, open.reversedBy && `Reversed by ${open.reversedBy} · ${fmtDate(open.reversedAt)}: ${open.reversalReason}`, open.rejectionReason && `Rejected: ${open.rejectionReason}`].filter(Boolean).join(' · ')}
              </Typography>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              {canApprove && open.status === 'SUBMITTED' && <Button color="error" onClick={() => setAsk({ id: open.id, action: 'reject' })}>Reject</Button>}
              {canApprove && open.status === 'POSTED' && <Button color="warning" onClick={() => setAsk({ id: open.id, action: 'reverse' })}>Reverse</Button>}
              <Box sx={{ flex: 1 }} />
              <Button onClick={() => setOpen(null)}>Close</Button>
              {canApprove && open.status === 'SUBMITTED' && open.createdById !== user?.id && <Button variant="contained" disableElevation onClick={() => act(open.id, 'post')}>Post to ledgers</Button>}
            </DialogActions>
          </>
        )}
      </Dialog>
      <JournalDialog open={creating} onClose={() => setCreating(false)} onSaved={res.refresh} />
      <ReasonDialog open={!!ask} title={ask?.action === 'reverse' ? 'Reverse journal' : 'Reject journal'} label="Reason" confirmLabel={ask?.action === 'reverse' ? 'Reverse' : 'Reject'} onClose={() => setAsk(null)} onConfirm={(reason) => { const a = ask; setAsk(null); act(a.id, a.action, { reason }); }} />
    </Deck>
  );
}
