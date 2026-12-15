import { useState } from 'react';
import { Alert, Button, Chip, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AddIcon from '@mui/icons-material/AddRounded';
import RemoveIcon from '@mui/icons-material/DeleteOutline';
import QuoteIcon from '@mui/icons-material/RequestQuoteOutlined';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { amt, PeriodToolbar } from './_books.jsx';
import { CURRENCY_OPTIONS, errorText, fmtDate, isoDay, PRESETS, usePeriod } from './_ui.jsx';
import { ModernTable, PageHeader, Panel, actionButtonSx, pageFieldSx } from './modernUi.jsx';

const ENDPOINT = '/finance/customer-quotes';
const RECORD_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const STATUSES = { DRAFT: ['Draft', 'default'], SENT: ['Sent', 'info'], ACCEPTED: ['Accepted', 'success'], CONVERTED: ['Converted', 'primary'], REJECTED: ['Rejected', 'error'], EXPIRED: ['Expired', 'warning'] };
const lineFields = [
  { key: 'description', label: 'Description', xs: 12, md: 5, type: 'text' },
  { key: 'quantity', label: 'Quantity', xs: 5, md: 2, type: 'number' },
  { key: 'unitPrice', label: 'Unit price', xs: 5, md: 4, type: 'number' },
];
const newQuote = () => ({ customerName: '', clientId: '', currency: 'TZS', validUntil: isoDay(), taxRate: 0, notes: '', lines: [{ description: '', quantity: 1, unitPrice: '' }] });

function QuoteStatus({ status }) {
  const [label, color] = STATUSES[status] || [status, 'default'];
  return <Chip size="small" color={color} variant="outlined" label={label} />;
}

function QuoteEditor({ quote, companyId, onClose, onSaved }) {
  const { toast } = useToast();
  const customers = useApiData('/finance/customers');
  const [form, setForm] = useState(() => quote ? { ...quote, clientId: quote.clientId || '', validUntil: isoDay(quote.validUntil) } : newQuote());
  const [busy, setBusy] = useState(false);
  const field = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const options = (customers.data || []).filter((row) => row.companyId === companyId);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = { companyId, clientId: form.clientId, customerName: form.customerName, currency: form.currency, validUntil: form.validUntil, taxRate: form.taxRate, lines: form.lines, notes: form.notes };
      if (quote) await api.patch(`${ENDPOINT}/${quote.id}`, payload, { _silent: true });
      else await api.post(ENDPOINT, payload, { _silent: true });
      toast.success('Quotation saved');
      onSaved(!quote);
    } catch (error) {
      toast.error(errorText(error, 'Could not save the quotation'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="md" PaperProps={{ component: 'form', onSubmit: save }}>
      <DialogTitle icon={QuoteIcon}>{quote ? `Edit ${quote.number}` : 'New customer quotation'}</DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Existing customer" value={form.clientId} onChange={(event) => field('clientId', event.target.value)}>
              <MenuItem value="">Enter customer name</MenuItem>
              {form.clientId && !options.some((row) => row.id === form.clientId) && <MenuItem value={form.clientId}>{form.customerName}</MenuItem>}
              {options.map((row) => <MenuItem value={row.id} key={row.id}>{row.name}</MenuItem>)}
            </TextField>
          </Grid>
          {!form.clientId && <Grid item xs={12} sm={6}><TextField required fullWidth size="small" label="Customer name" value={form.customerName} onChange={(event) => field('customerName', event.target.value)} /></Grid>}
          <Grid item xs={6} sm={4}>
            <TextField required select fullWidth size="small" label="Currency" value={form.currency} onChange={(event) => field('currency', event.target.value)}>
              {CURRENCY_OPTIONS.map((row) => <MenuItem value={row.value} key={row.value}>{row.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={4}><TextField required fullWidth size="small" type="date" label="Valid until" InputLabelProps={{ shrink: true }} inputProps={{ min: isoDay() }} value={form.validUntil} onChange={(event) => field('validUntil', event.target.value)} /></Grid>
          <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="number" label="Tax rate (%)" inputProps={{ min: 0, max: 100, step: '0.0001' }} value={form.taxRate} onChange={(event) => field('taxRate', event.target.value)} /></Grid>
        </Grid>
        <Typography variant="subtitle1" fontWeight={800} sx={{ mt: 2, mb: 1 }}>Quotation lines</Typography>
        <Stack spacing={1.5}>
          {form.lines.map((line, index) => (
            <Grid container spacing={1} alignItems="center" key={index}>
              {lineFields.map(({ key, label, xs, md, type }) => (
                <Grid item xs={xs} md={md} key={key}>
                  <TextField required fullWidth size="small" label={`${label} ${index + 1}`} type={type} inputProps={type === 'number' ? { min: key === 'quantity' ? 0.01 : 0, step: '0.01' } : { maxLength: 300 }} value={line[key]}
                    onChange={(event) => field('lines', form.lines.map((row, i) => i === index ? { ...row, [key]: event.target.value } : row))}
                  />
                </Grid>
              ))}
              <Grid item xs={2} md={1}><IconButton aria-label={`Remove line ${index + 1}`} disabled={form.lines.length === 1} onClick={() => field('lines', form.lines.filter((_, i) => i !== index))}><RemoveIcon /></IconButton></Grid>
            </Grid>
          ))}
        </Stack>
        <Button sx={{ ...actionButtonSx, my: 1.5 }} startIcon={<AddIcon />} disabled={form.lines.length >= 50} onClick={() => field('lines', [...form.lines, { description: '', quantity: 1, unitPrice: '' }])}>Add line</Button>
        <TextField size="small" fullWidth multiline minRows={2} label="Notes" value={form.notes || ''} onChange={(event) => field('notes', event.target.value)} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" type="submit" disabled={busy}>Save draft</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function CustomerQuotations() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const selectedStatus = search.get('status');
  const status = Object.hasOwn(STATUSES, selectedStatus) ? selectedStatus : '';
  const { period, setPeriod, params } = usePeriod('year');
  const quotedFrom = search.get('from');
  const quotedTo = search.get('to');
  const shownPeriod = quotedFrom && quotedTo ? { ...period, preset: null, from: quotedFrom, to: quotedTo } : period;
  const quotes = useApiData(ENDPOINT, { params: { ...params, from: shownPeriod.from, to: shownPeriod.to } });
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  const [tripId, setTripId] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const canRecord = RECORD_ROLES.includes(user?.role);
  const quote = quotes.data?.quotes.find((row) => row.id === open);
  const canLinkTrip = canRecord && quote?.status === 'ACCEPTED' && !!quote.clientId;
  const trips = useApiData('/finance/receivables/billable-trips', {
    enabled: canLinkTrip,
    params: { clientId: quote?.clientId, companyId: quotes.data?.companyId },
  });
  const rows = (quotes.data?.quotes || []).filter((row) => (!status || row.status === status) && `${row.number} ${row.customerName}`.toLowerCase().includes(query.trim().toLowerCase()));
  const actions = async (action) => {
    setBusy(true);
    try {
      const payload = { companyId: quotes.data.companyId, ...(action === 'convert' && canLinkTrip && tripId && { tripId }) };
      const result = await api.post(`${ENDPOINT}/${quote.id}/${action}`, payload, { _silent: true });
      await quotes.refresh();
      if (action === 'convert') {
        toast.success(`Draft invoice ${result.data.data.number} created`);
        navigate(`/finance/receivables?invoice=${encodeURIComponent(result.data.data.id)}`);
      }
    } catch (error) {
      toast.error(errorText(error, 'Could not update the quotation'));
    } finally {
      setBusy(false);
    }
  };
  const changePeriod = (update) => {
    setSearch((value) => { const next = new URLSearchParams(value); next.delete('from'); next.delete('to'); return next; }, { replace: true });
    setPeriod(typeof update === 'function' ? update(shownPeriod) : update);
  };
  const columns = [
    { key: 'number', label: 'Quotation', render: (row) => <Button onClick={() => { setTripId(''); setOpen(row.id); }} sx={actionButtonSx}>{row.number}</Button> },
    { key: 'customerName', label: 'Customer' },
    { key: 'createdAt', label: 'Created', render: (row) => fmtDate(row.createdAt) },
    { key: 'validUntil', label: 'Valid until', render: (row) => fmtDate(row.validUntil) },
    { key: 'total', label: 'Total', align: 'right', render: (row) => `${row.currency} ${amt(row.total)}` },
    { key: 'status', label: 'Status', render: (row) => <QuoteStatus status={row.status} /> },
  ];

  return (
    <Deck label="Customer quotations">
      <PageHeader icon={QuoteIcon} title="Customer Quotations" subtitle="Prepare customer quotes, record their decisions, and turn accepted quotes into draft invoices." fx={false}
        actions={canRecord && <Button variant="contained" startIcon={<AddIcon />} disabled={!quotes.data?.companyId} onClick={() => setEdit({})} sx={actionButtonSx}>New quotation</Button>}
      />
      <PeriodToolbar period={shownPeriod} setPeriod={changePeriod} />
      <Panel icon={QuoteIcon} title="Quotations">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
          <TextField size="small" label="Search quotations" value={query} onChange={(event) => setQuery(event.target.value)} sx={pageFieldSx} />
          <TextField select size="small" label="Status" value={status} onChange={(event) => setSearch((value) => {
            const next = new URLSearchParams(value);
            if (event.target.value) next.set('status', event.target.value); else next.delete('status');
            return next;
          }, { replace: true })} sx={{ ...pageFieldSx, minWidth: 140 }}>
            <MenuItem value="">All statuses</MenuItem>
            {Object.entries(STATUSES).map(([value, [label]]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField>
        </Stack>
        {quotes.error && <Alert severity="error" sx={{ mb: 2 }}>{quotes.error}</Alert>}
        <ModernTable columns={columns} rows={rows} loading={quotes.loading} noun="quotations" defaultPageSize={25} empty="No quotations match this period and search." />
      </Panel>
      {quote && !edit && <Dialog open onClose={busy ? undefined : () => setOpen(null)} fullWidth maxWidth="md">
        <DialogTitle icon={QuoteIcon} subtitle={`${quote.customerName} · Valid until ${fmtDate(quote.validUntil)}`}>{quote.number}</DialogTitle>
        <DialogContent dividers>
          <QuoteStatus status={quote.status} />
          <ModernTable rows={quote.lines.map((line, id) => ({ ...line, id }))} dense noun="lines" columns={[
            { key: 'description', label: 'Description' }, { key: 'quantity', label: 'Qty', align: 'right' },
            { key: 'unitPrice', label: 'Unit price', align: 'right', render: (line) => amt(line.unitPrice) },
            { key: 'amount', label: 'Amount', align: 'right', render: (line) => amt(line.amount) },
          ]} />
          <Typography fontWeight={800} sx={{ mt: 2 }}>Total {quote.currency} {amt(quote.total)} · Tax {amt(quote.taxAmount)}</Typography>
          {quote.notes && <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{quote.notes}</Typography>}
          {canLinkTrip && <TextField select fullWidth size="small" label="Link delivered trip" value={tripId}
            disabled={busy || trips.loading} onChange={(event) => setTripId(event.target.value)} sx={{ mt: 2 }}
            error={!!trips.error} helperText={trips.error || (trips.loading ? 'Loading billable trips…' : 'Optional. Link the trip covered by this quotation.')}>
            <MenuItem value="">No trip selected</MenuItem>
            {(trips.data || []).map((trip) => <MenuItem key={trip.tripId} value={trip.tripId}>
              {[trip.number, trip.vehicle, trip.route].filter(Boolean).join(' · ')}
            </MenuItem>)}
          </TextField>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(null)} disabled={busy}>Close</Button>
          {quote.invoiceId && <Button component={Link} to={`/finance/receivables?invoice=${encodeURIComponent(quote.invoiceId)}`}>Open invoice</Button>}
          {canRecord && quote.status === 'DRAFT' && <><Button disabled={busy} onClick={() => setEdit(quote)}>Edit</Button><Button disabled={busy} variant="contained" onClick={() => actions('send')}>Mark sent</Button></>}
          {canRecord && quote.status === 'SENT' && <><Button disabled={busy} onClick={() => actions('reject')}>Mark rejected</Button><Button disabled={busy} variant="contained" onClick={() => actions('accept')}>Mark accepted</Button></>}
          {canRecord && quote.status === 'ACCEPTED' && <Button disabled={busy} variant="contained" onClick={() => actions('convert')}>Create draft invoice</Button>}
        </DialogActions>
      </Dialog>}
      {edit && <QuoteEditor quote={edit.id ? edit : null} companyId={quotes.data.companyId} onClose={() => setEdit(null)} onSaved={(created) => {
        setEdit(null);
        if (created) {
          setSearch({}, { replace: true });
          setPeriod({ preset: 'year', from: PRESETS.year.from(), to: PRESETS.year.to(), currency: '' });
          setQuery('');
        }
        quotes.refresh();
      }} />}
    </Deck>
  );
}
