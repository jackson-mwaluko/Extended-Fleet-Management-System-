/*
 * Versioned annual budgets: prepare a version (blank, a copy, or last year's
 * actuals), submit it, have it approved by someone else, and follow budget
 * against actual, open commitments and the latest forecast by account.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, IconButton, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import BudgetIcon from '@mui/icons-material/AccountBalanceOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import CopyIcon from '@mui/icons-material/ContentCopyRounded';
import FillIcon from '@mui/icons-material/EastRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import NoteIcon from '@mui/icons-material/StickyNote2Outlined';
import BuildIcon from '@mui/icons-material/AutoGraphRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx } from './modernUi.jsx';
import { fmt, fmtDate } from './_ui.jsx';
import BudgetBuilder from './BudgetBuilder.jsx';

// Same lists as the API (services/finance/constants.js).
const PREPARE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
const APPROVE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS = { DRAFT: ['Draft', 'default'], SUBMITTED: ['Awaiting approval', 'warning'], APPROVED: ['Approved', 'success'], SUPERSEDED: ['Superseded', 'default'] };
const errText = (e, fallback) => e?.response?.data?.message || fallback;

/** { accountKey: [12 amounts] } from budget lines (pure). */
export function gridFromLines(lines = []) {
  const g = {};
  for (const l of lines) {
    g[l.accountKey] = g[l.accountKey] || Array(12).fill('');
    g[l.accountKey][l.month - 1] = String(Number(l.amount));
  }
  return g;
}

/** { 'accountKey|month': note } from budget lines (pure). */
export function notesFromLines(lines = []) {
  const n = {};
  for (const l of lines) if (l.note) n[`${l.accountKey}|${l.month}`] = l.note;
  return n;
}

/**
 * Budget lines from the grid and notes (pure). Blanks and zeros are left out
 * unless the month carries a note, so a note explaining a zero is kept.
 */
export function linesFromGrid(grid, notes = {}) {
  const out = [];
  for (const [accountKey, months] of Object.entries(grid)) {
    months.forEach((v, i) => {
      const n = Number(v) || 0;
      const note = notes[`${accountKey}|${i + 1}`] || null;
      if (n > 0 || note) out.push({ accountKey, month: i + 1, amount: n, ...(note ? { note } : {}) });
    });
  }
  return out;
}

/** The 12 month notes of one account, editable together. */
function NotesDialog({ open, label, accountKey, notes, onClose, onSave }) {
  const [draft, setDraft] = useState([]);
  useEffect(() => { if (open) setDraft(MONTHS.map((_, i) => notes[`${accountKey}|${i + 1}`] || '')); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{`Notes · ${label}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.25} sx={{ mt: 1 }}>
          {MONTHS.map((m, i) => (
            <TextField key={m} size="small" label={m} value={draft[i] || ''} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? e.target.value.slice(0, 300) : x)))} placeholder="Where this amount comes from, or why it is zero" />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => onSave(draft)}>Keep notes</Button>
      </DialogActions>
    </Dialog>
  );
}

const StatusChip = ({ status }) => { const [t, c] = STATUS[status] || [status, 'default']; return <Chip size="small" label={t} color={c} variant={status === 'APPROVED' ? 'filled' : 'outlined'} />; };

function NewVersionDialog({ open, onClose, onDone, year, versions, copyOf = null }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ name: '', start: 'BLANK', basedOnId: '', upliftPct: 0, assumptions: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const sameYear = versions.filter((v) => v.fiscalYear === year);
  useEffect(() => { if (open) setForm({ name: '', start: sameYear.length ? 'COPY' : 'BLANK', basedOnId: (copyOf && sameYear.some((v) => v.id === copyOf) ? copyOf : sameYear[0]?.id) || '', upliftPct: 0, assumptions: '' }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/finance/budgets', { fiscalYear: year, name: form.name, start: form.start, basedOnId: form.start === 'COPY' ? form.basedOnId : null, upliftPct: Number(form.upliftPct || 0), assumptions: form.assumptions });
      toast.success('Version created');
      onDone(data?.data?.id);
    } catch (e) { toast.error(errText(e, 'Could not create the version')); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{`New ${year} budget version`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Name (optional)" value={form.name} onChange={set('name')} placeholder={`${year} budget`} />
          <TextField select label="Start from" value={form.start} onChange={set('start')}>
            <MenuItem value="BLANK">Blank</MenuItem>
            {sameYear.length > 0 && <MenuItem value="COPY">A copy of a version</MenuItem>}
            <MenuItem value="ACTUALS">{`${year - 1} actuals`}</MenuItem>
          </TextField>
          {form.start === 'COPY' && (
            <TextField select label="Version to copy" value={form.basedOnId} onChange={set('basedOnId')}>
              {sameYear.map((v) => <MenuItem key={v.id} value={v.id}>{`v${v.version} · ${v.name}`}</MenuItem>)}
            </TextField>
          )}
          {form.start === 'ACTUALS' && (
            <TextField label="Change on last year (%)" type="number" value={form.upliftPct} onChange={set('upliftPct')} helperText="e.g. 8 to plan 8% above last year" />
          )}
          <TextField label="Assumptions" value={form.assumptions} onChange={set('assumptions')} multiline minRows={3} placeholder="Diesel price, trips per month, rate changes, new trucks…" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || (form.start === 'COPY' && !form.basedOnId)}>Create</Button>
      </DialogActions>
    </Dialog>
  );
}

function RejectDialog({ open, onClose, onSend }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Send back for changes</DialogTitle>
      <DialogContent><TextField autoFocus fullWidth multiline minRows={3} label="What needs to change" value={reason} onChange={(e) => setReason(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="warning" disabled={!reason.trim()} onClick={() => onSend(reason)}>Send back</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Monthly amounts per account; editable while the version is a draft. */
function PlanGrid({ accounts, grid, setGrid, notes = {}, setNotes = () => {}, editable, approvedAnnual }) {
  const [adding, setAdding] = useState('');
  const [noting, setNoting] = useState(null);
  const keys = Object.keys(grid);
  const byKey = new Map(accounts.map((a) => [a.key, a]));
  const ordered = keys.sort((a, b) => (byKey.get(a)?.type === byKey.get(b)?.type ? (byKey.get(a)?.label || a).localeCompare(byKey.get(b)?.label || b) : byKey.get(a)?.type === 'INCOME' ? -1 : 1));
  const total = (k) => grid[k].reduce((s, v) => s + (Number(v) || 0), 0);
  const setCell = (k, i, v) => setGrid((g) => ({ ...g, [k]: g[k].map((x, j) => (j === i ? v : x)) }));
  const fill = (k) => setGrid((g) => ({ ...g, [k]: Array(12).fill(g[k][0]) }));
  const remove = (k) => {
    setGrid((g) => { const n = { ...g }; delete n[k]; return n; });
    setNotes((ns) => Object.fromEntries(Object.entries(ns).filter(([id]) => !id.startsWith(`${k}|`))));
  };
  const saveNotes = (k, list) => {
    setNotes((ns) => {
      const n = Object.fromEntries(Object.entries(ns).filter(([id]) => !id.startsWith(`${k}|`)));
      list.forEach((t, i) => { if (t.trim()) n[`${k}|${i + 1}`] = t.trim(); });
      return n;
    });
    setNoting(null);
  };
  const noteOf = (k, i) => notes[`${k}|${i + 1}`];
  const free = accounts.filter((a) => !grid[a.key]);
  return (
    <Box>
      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '12px' }}>
        <Table size="small" sx={{ '& td, & th': { whiteSpace: 'nowrap' } }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1, minWidth: 220 }}>Account</TableCell>
              {MONTHS.map((m) => <TableCell key={m} align="right">{m}</TableCell>)}
              <TableCell align="right">Year</TableCell>
              {approvedAnnual && <TableCell align="right">Approved</TableCell>}
              {editable && <TableCell />}
            </TableRow>
          </TableHead>
          <TableBody>
            {ordered.length === 0 && <TableRow><TableCell colSpan={16}><Typography variant="body2" color="text.secondary">No amounts yet.{editable ? ' Add an account below.' : ''}</Typography></TableCell></TableRow>}
            {ordered.map((k) => (
              <TableRow key={k} hover>
                <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                  <Typography variant="body2" fontWeight={700}>{byKey.get(k)?.label || k}</Typography>
                  <Typography variant="caption" color="text.secondary">{byKey.get(k)?.type === 'INCOME' ? 'Income' : byKey.get(k)?.group}</Typography>
                </TableCell>
                {grid[k].map((v, i) => {
                  const note = noteOf(k, i);
                  const cell = editable
                    ? <TextField size="small" value={v} onChange={(e) => setCell(k, i, e.target.value.replace(/[^\d.]/g, ''))} inputProps={{ 'aria-label': `${byKey.get(k)?.label || k} ${MONTHS[i]}`, inputMode: 'decimal', style: { textAlign: 'right', width: 84, padding: '6px 8px' } }} />
                    : fmt(Number(v) || 0);
                  return (
                    <TableCell key={i} align="right" sx={{ p: editable ? 0.5 : undefined, ...(note ? { boxShadow: (t) => `inset 0 -2px 0 ${t.palette.info.main}` } : {}) }}>
                      {note ? <Tooltip title={note}><Box component="span" data-note={note}>{cell}</Box></Tooltip> : cell}
                    </TableCell>
                  );
                })}
                <TableCell align="right"><Typography variant="body2" fontWeight={800}>{fmt(total(k))}</Typography></TableCell>
                {approvedAnnual && <TableCell align="right"><Typography variant="body2" color="text.secondary">{approvedAnnual[k] == null ? '—' : fmt(approvedAnnual[k])}</Typography></TableCell>}
                {editable && (
                  <TableCell align="right">
                    <Tooltip title="Notes for each month"><IconButton size="small" aria-label={`Notes for ${byKey.get(k)?.label || k}`} onClick={() => setNoting(k)}><NoteIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Copy January to every month"><IconButton size="small" aria-label={`Fill ${byKey.get(k)?.label || k} across`} onClick={() => fill(k)}><FillIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Remove account"><IconButton size="small" aria-label={`Remove ${byKey.get(k)?.label || k}`} onClick={() => remove(k)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {editable && free.length > 0 && (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          <TextField select size="small" label="Add account" value={adding} onChange={(e) => setAdding(e.target.value)} sx={{ minWidth: 280 }}>
            {free.map((a) => <MenuItem key={a.key} value={a.key}>{`${a.type === 'INCOME' ? 'Income' : 'Cost'} · ${a.label}`}</MenuItem>)}
          </TextField>
          <Button disabled={!adding} startIcon={<AddIcon />} onClick={() => { setGrid((g) => ({ ...g, [adding]: Array(12).fill('') })); setAdding(''); }}>Add</Button>
        </Stack>
      )}
      <NotesDialog open={!!noting} label={byKey.get(noting)?.label || noting || ''} accountKey={noting} notes={notes} onClose={() => setNoting(null)} onSave={(list) => saveNotes(noting, list)} />
    </Box>
  );
}

const Signed = ({ value, favourable }) => (
  <Typography variant="body2" fontWeight={700} color={favourable == null ? 'text.secondary' : favourable ? 'success.main' : 'error.main'}>
    {value === 0 ? '—' : `${value > 0 ? '+' : '−'}${fmt(Math.abs(value))}`}
  </Typography>
);

function VsActual({ report }) {
  if (!report) return null;
  const totalRow = (key, label, t) => ({ key, label, type: 'TOTAL', budget: t.budget, budgetToDate: t.budgetToDate, actualToDate: t.actualToDate, committed: t.committed, forecast: t.forecast });
  const rows = [
    ...report.rows.filter((r) => r.type === 'INCOME'), totalRow('t-income', 'Total income', report.totals.income),
    ...report.rows.filter((r) => r.type === 'EXPENSE'), totalRow('t-expense', 'Total costs', report.totals.expense),
    { ...totalRow('t-net', 'Net (income less costs)', { ...report.totals.net, committed: null }) },
  ];
  const strong = (r, v) => <Typography variant="body2" fontWeight={r.type === 'TOTAL' ? 850 : 500}>{v == null ? '—' : fmt(v)}</Typography>;
  return (
    <ModernTable
      rows={rows} rowKey="key" noun="accounts" defaultPageSize={50} pageSizes={[50]}
      columns={[
        { key: 'label', label: 'Account', render: (r) => <Box><Typography variant="body2" fontWeight={r.type === 'TOTAL' ? 850 : 700}>{r.label}</Typography>{r.type !== 'TOTAL' && <Typography variant="caption" color="text.secondary">{r.type === 'INCOME' ? 'Income' : r.group}</Typography>}</Box> },
        { key: 'budget', label: 'Budget (year)', align: 'right', render: (r) => strong(r, r.budget) },
        { key: 'btd', label: 'Budget to date', align: 'right', render: (r) => strong(r, r.budgetToDate) },
        { key: 'atd', label: 'Actual to date', align: 'right', render: (r) => strong(r, r.actualToDate) },
        { key: 'tdv', label: 'Difference', align: 'right', render: (r) => (r.type === 'TOTAL' ? null : <Signed value={r.toDateVariance} favourable={r.toDateFavourable} />) },
        { key: 'committed', label: 'Committed', align: 'right', render: (r) => (r.committed ? <Tooltip title="Agreed but not yet in the books: purchase orders not yet billed, bills and payment requests awaiting approval"><span>{strong(r, r.committed)}</span></Tooltip> : '—') },
        { key: 'forecast', label: 'Forecast (year)', align: 'right', render: (r) => strong(r, r.forecast) },
        { key: 'var', label: 'vs budget', align: 'right', render: (r) => (r.type === 'TOTAL' ? null : <Signed value={r.variance} favourable={r.favourable} />) },
      ]}
    />
  );
}

export default function Budgets() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canPrepare = PREPARE_ROLES.includes(user?.role);
  const canApproveRole = APPROVE_ROLES.includes(user?.role);
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const list = useApiData('/finance/budgets', { params: { year } });
  const versions = list.data?.budgets || [];
  const accounts = list.data?.accounts || [];
  const [selectedId, setSelectedId] = useState(null);
  const pick = selectedId && versions.some((v) => v.id === selectedId) ? selectedId : (versions.find((v) => v.status === 'APPROVED') || versions[0])?.id || null;
  const detail = useApiData(pick ? `/finance/budgets/${pick}` : null, { enabled: !!pick });
  const d = detail.data;
  const b = d?.budget;
  const [view, setView] = useState('actual');
  const [grid, setGrid] = useState({});
  const [notes, setNotes] = useState({});
  const [assumptions, setAssumptions] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [building, setBuilding] = useState(false);
  useEffect(() => { if (b) { setGrid(gridFromLines(b.lines)); setNotes(notesFromLines(b.lines)); setAssumptions(b.assumptions || ''); } }, [b]);
  const editable = canPrepare && b?.status === 'DRAFT';
  const dirty = useMemo(() => !!b && (JSON.stringify(linesFromGrid(grid, notes)) !== JSON.stringify(linesFromGrid(gridFromLines(b.lines), notesFromLines(b.lines))) || assumptions !== (b.assumptions || '')), [grid, notes, assumptions, b]);
  const years = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2];
  const refreshAll = () => { list.refresh(); detail.refresh(); };

  const act = async (fn, okText) => {
    setBusy(true);
    try { await fn(); toast.success(okText); refreshAll(); } catch (e) { toast.error(errText(e, 'That did not work')); } finally { setBusy(false); }
  };
  // baseUpdatedAt: the server refuses the save if someone else saved this draft since it was loaded.
  const payload = () => ({ lines: linesFromGrid(grid, notes), assumptions, baseUpdatedAt: b.updatedAt });
  const save = () => act(() => api.put(`/finance/budgets/${b.id}`, payload()), 'Budget saved');
  const submit = () => act(async () => { if (dirty) await api.put(`/finance/budgets/${b.id}`, payload()); await api.post(`/finance/budgets/${b.id}/submit`); }, 'Sent for approval');
  const approve = () => act(() => api.post(`/finance/budgets/${b.id}/approve`), 'Budget approved');
  const reject = (reason) => { setRejecting(false); act(() => api.post(`/finance/budgets/${b.id}/reject`, { reason }), 'Sent back for changes'); };
  const remove = () => act(async () => { await api.delete(`/finance/budgets/${b.id}`); setSelectedId(null); }, 'Draft deleted');

  return (
    <Box>
      <PageHeader
        icon={BudgetIcon} title="Budgets" subtitle="Annual plan by account, with versions, approval and budget against actual"
        actions={(
          <Stack direction="row" spacing={1}>
            <TextField select size="small" value={year} onChange={(e) => { setYear(Number(e.target.value)); setSelectedId(null); }} inputProps={{ 'aria-label': 'Year' }} sx={{ minWidth: 110 }}>
              {years.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            </TextField>
            {canPrepare && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={actionButtonSx}>New version</Button>}
          </Stack>
        )}
      />
      {list.error && <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert>}

      <Panel icon={BudgetIcon} title={`${year} versions`} hint="The approved version is the year's baseline; approving a new one supersedes it." loading={list.loading} sx={{ mb: 2 }}>
        <ModernTable
          rows={versions} noun="versions" empty={`No ${year} budget yet.${canPrepare ? ' Create the first version.' : ''}`}
          onRowClick={(v) => setSelectedId(v.id)}
          columns={[
            { key: 'v', label: 'Version', render: (v) => <Box><Typography variant="body2" fontWeight={v.id === pick ? 850 : 700} color={v.id === pick ? 'primary.main' : 'text.primary'}>{`v${v.version} · ${v.name}`}</Typography><Typography variant="caption" color="text.secondary">{v.ownerName ? `Owner: ${v.ownerName}` : ''}</Typography></Box> },
            { key: 'status', label: 'Status', render: (v) => <StatusChip status={v.status} /> },
            { key: 'income', label: 'Income', align: 'right', render: (v) => fmt(v.income) },
            { key: 'expense', label: 'Costs', align: 'right', render: (v) => fmt(v.expense) },
            { key: 'net', label: 'Net', align: 'right', render: (v) => <Typography variant="body2" fontWeight={800} color={v.net < 0 ? 'error.main' : 'text.primary'}>{fmt(v.net)}</Typography> },
            { key: 'by', label: 'Approved', render: (v) => <Typography variant="caption" color="text.secondary">{v.approvedAt ? `${v.approvedByName || ''} · ${fmtDate(v.approvedAt)}` : v.submittedAt && v.status === 'SUBMITTED' ? `Submitted ${fmtDate(v.submittedAt)}` : '—'}</Typography> },
          ]}
        />
      </Panel>

      {b && (
        <Panel
          icon={BudgetIcon} title={`v${b.version} · ${b.name}`} loading={detail.loading}
          hint={`${d.report?.currency || b.currency} · ${d.report?.elapsed ? `actuals to the end of ${MONTHS[d.report.elapsed - 1]}` : 'the year has not started'}`}
          action={(
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <StatusChip status={b.status} />
              {editable && <Button size="small" startIcon={<BuildIcon />} onClick={() => setBuilding(true)} disabled={busy || dirty}>Build from FleetOps data</Button>}
              {editable && <Button size="small" onClick={save} disabled={busy || !dirty}>Save</Button>}
              {editable && <Button size="small" variant="contained" onClick={submit} disabled={busy}>Submit for approval</Button>}
              {editable && <Button size="small" color="error" onClick={remove} disabled={busy}>Delete</Button>}
              {b.status === 'SUBMITTED' && canApproveRole && d.canApprove && <Button size="small" variant="contained" color="success" onClick={approve} disabled={busy}>Approve</Button>}
              {b.status === 'SUBMITTED' && canApproveRole && d.canApprove && <Button size="small" color="warning" onClick={() => setRejecting(true)} disabled={busy}>Send back</Button>}
              {canPrepare && b.status !== 'DRAFT' && <Button size="small" startIcon={<CopyIcon />} onClick={() => setCreating(true)}>New version</Button>}
            </Stack>
          )}
        >
          {b.status === 'DRAFT' && b.rejectionReason && <Alert severity="warning" sx={{ mb: 1.5 }}>{`Sent back: ${b.rejectionReason}`}</Alert>}
          {b.status === 'SUBMITTED' && canApproveRole && !d.canApprove && <Alert severity="info" sx={{ mb: 1.5 }}>You submitted this version, so someone else must approve it.</Alert>}
          {Object.keys(d.report?.unconverted?.books || {}).length > 0 && <Alert severity="info" sx={{ mb: 1.5 }}>{`Some postings have no exchange rate and are left out of the actuals: ${Object.entries(d.report.unconverted.books).map(([c, v]) => `${c} ${fmt(v)}`).join(', ')}.`}</Alert>}
          <SegmentTabs tabs={[['actual', 'Budget vs actual'], ['plan', editable ? 'Edit plan' : 'Monthly plan']]} value={view} onChange={setView} />
          {view === 'actual' ? <VsActual report={d.report} /> : <PlanGrid accounts={accounts} grid={grid} setGrid={setGrid} notes={notes} setNotes={setNotes} editable={editable} approvedAnnual={d.approved?.annual || null} />}
          <Box sx={{ mt: 2 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800} display="block">Assumptions</Typography>
            {editable
              ? <TextField fullWidth multiline minRows={2} value={assumptions} onChange={(e) => setAssumptions(e.target.value)} placeholder="What this plan assumes" inputProps={{ 'aria-label': 'Assumptions' }} />
              : <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{b.assumptions || '—'}</Typography>}
          </Box>
          {view === 'actual' && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>Forecast = actual to date + the larger of the rest of the year's budget and what is already committed. Green is better than budget, red is worse.</Typography>}
        </Panel>
      )}
      <NewVersionDialog open={creating} onClose={() => setCreating(false)} year={year} versions={versions} copyOf={pick} onDone={(id) => { setCreating(false); if (id) setSelectedId(id); list.refresh(); }} />
      <RejectDialog open={rejecting} onClose={() => setRejecting(false)} onSend={reject} />
      {b && editable && <BudgetBuilder open={building} onClose={() => setBuilding(false)} budget={b} accounts={accounts} onApplied={() => { setBuilding(false); setView('plan'); refreshAll(); }} />}
    </Box>
  );
}
