import { useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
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
// Common entries, to start from.
const TEMPLATES = [
  { label: 'Depreciation', memo: 'Depreciation for the month', lines: [['DEPRECIATION', 'D'], ['ACCUM_DEPRECIATION', 'C']] },
  { label: 'Accrued expense', memo: 'Expense incurred, not yet billed', lines: [['COST:ADMINISTRATION', 'D'], ['ACCRUED_EXPENSES', 'C']] },
  { label: 'Prepayment', memo: 'Paid in advance', lines: [['PREPAYMENTS', 'D'], ['CASH:', 'C']] },
  { label: 'Loan received', memo: 'Loan received into the bank', lines: [['CASH:', 'D'], ['LOANS_PAYABLE', 'C']] },
  { label: 'Loan repayment', memo: 'Loan instalment', lines: [['LOANS_PAYABLE', 'D'], ['FINANCE_COSTS', 'D'], ['CASH:', 'C']] },
  { label: 'Capital introduced', memo: 'Capital from the owners', lines: [['CASH:', 'D'], ['SHARE_CAPITAL', 'C']] },
  { label: 'Truck bought', memo: 'Truck purchase', lines: [['FIXED_ASSETS', 'D'], ['CASH:', 'C']] },
];
const blank = () => ({ key: '', description: '', debit: '', credit: '' });
const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;

function JournalDialog({ open, onClose, onSaved }) {
  const { toast } = useToast();
  const accounts = useApiData('/finance/journals/accounts', { enabled: open });
  const list = accounts.data || [];
  const [form, setForm] = useState({ entryDate: isoDay(), memo: '', reference: '', currency: 'TZS', lines: [blank(), blank()] });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i, patch) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const dr = form.lines.reduce((s, l) => s + num(l.debit), 0);
  const cr = form.lines.reduce((s, l) => s + num(l.credit), 0);
  const balanced = dr > 0 && Math.abs(dr - cr) < 0.005;
  const firstCash = list.find((a) => a.key.startsWith('CASH:'))?.key || '';
  const useTemplate = (t) => setForm((f) => ({ ...f, memo: t.memo, lines: t.lines.map(([key, side]) => ({ ...blank(), key: key === 'CASH:' ? firstCash : key, _side: side })) }));
  const save = async () => {
    setSaving(true);
    try {
      await api.post('/finance/journals', { ...form, lines: form.lines.filter((l) => l.key).map((l) => ({ key: l.key, description: l.description, debit: num(l.debit), credit: num(l.credit) })) }, { _silent: true });
      toast.success('Journal saved: waiting for a Finance Manager to post it');
      onSaved();
      onClose();
      setForm({ entryDate: isoDay(), memo: '', reference: '', currency: form.currency, lines: [blank(), blank()] });
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 850 }}>New manual journal</DialogTitle>
      <DialogContent dividers>
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', mr: 0.5 }}>Start from:</Typography>
          {TEMPLATES.map((t) => <Chip key={t.label} size="small" label={t.label} onClick={() => useTemplate(t)} variant="outlined" />)}
        </Stack>
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="date" label="Date" value={form.entryDate} onChange={(e) => set('entryDate', e.target.value)} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth select size="small" label="Currency" value={form.currency} onChange={(e) => set('currency', e.target.value)}>{CURRENCY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="What it is for" required value={form.memo} onChange={(e) => set('memo', e.target.value)} /></Grid>
          <Grid item xs={12} sm={3}><TextField fullWidth size="small" label="Reference (optional)" value={form.reference} onChange={(e) => set('reference', e.target.value)} /></Grid>
        </Grid>
        <Stack spacing={1}>
          {form.lines.map((l, i) => (
            <Stack key={i} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }}>
              <Autocomplete
                size="small" sx={{ flex: 2, minWidth: 240 }} options={list} loading={accounts.loading}
                groupBy={(a) => `${TYPE_LABEL[a.type] || a.type} · ${a.group}`}
                getOptionLabel={(a) => a.label} isOptionEqualToValue={(a, b) => a.key === b.key}
                value={list.find((a) => a.key === l.key) || null}
                onChange={(_, a) => setLine(i, { key: a?.key || '' })}
                renderInput={(p) => <TextField {...p} label={`Account ${i + 1}`} />}
              />
              <TextField size="small" label="Line note" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} sx={{ flex: 1.2 }} />
              <TextField size="small" label="Debit" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} sx={{ width: { md: 140 } }} inputProps={{ inputMode: 'decimal' }} focused={l._side === 'D' && !l.debit ? true : undefined} />
              <TextField size="small" label="Credit" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} sx={{ width: { md: 140 } }} inputProps={{ inputMode: 'decimal' }} focused={l._side === 'C' && !l.credit ? true : undefined} />
              <IconButton aria-label="Remove line" disabled={form.lines.length <= 2} onClick={() => set('lines', form.lines.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
        </Stack>
        <Button size="small" startIcon={<AddIcon />} onClick={() => set('lines', [...form.lines, blank()])} sx={{ mt: 1, textTransform: 'none' }}>Add line</Button>
        <Alert severity={balanced ? 'success' : 'warning'} sx={{ mt: 2 }}>
          {`Debits ${fmt(dr, 2)} · Credits ${fmt(cr, 2)}`}{balanced ? ' · balanced' : ` · difference ${fmt(Math.abs(dr - cr), 2)}: debits must equal credits`}
        </Alert>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          It reaches the ledgers and statements once a Finance Manager (not you) posts it. Lines on a bank or cash account also move that account in Cash &amp; Bank.
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!balanced || !form.memo.trim() || saving} onClick={save}>Save for posting</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Finance → Manual journals: adjustments no other module records. */
export default function ManualJournals() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { period, setPeriod, params } = usePeriod('year');
  const [status, setStatus] = useState('ALL');
  const [creating, setCreating] = useState(false);
  const [ask, setAsk] = useState(null); // { id, action }
  const [open, setOpen] = useState(null);
  const res = useApiData('/finance/journals', { params });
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
