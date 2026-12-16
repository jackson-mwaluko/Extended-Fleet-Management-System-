import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, TextField, Typography, useMediaQuery } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import CashIcon from '@mui/icons-material/LocalAtmOutlined';
import PhoneIcon from '@mui/icons-material/PhoneIphoneOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CheckIcon from '@mui/icons-material/CheckCircle';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import NotesIcon from '@mui/icons-material/StickyNote2Outlined';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { METHOD_LABEL, day, errorText, money } from './_ui.jsx';

const ACCOUNT_KIND = { BANK: 'Bank account', CASH: 'Cash account', MOBILE_MONEY: 'Mobile money wallet' };
const CARD_KIND = { BANK: 'Bank', CASH: 'Cash on hand', MOBILE_MONEY: 'Mobile money' };
const KIND_ICON = { BANK: AccountBalanceIcon, CASH: CashIcon, MOBILE_MONEY: PhoneIcon };
const KIND_GROUP = { BANK: 'bank accounts', CASH: 'cash accounts', MOBILE_MONEY: 'mobile money wallets' };
const METHOD_ACCOUNT = { BANK_TRANSFER: 'BANK', CHEQUE: 'BANK', CASH: 'CASH', MOBILE_MONEY: 'MOBILE_MONEY' };
const FILE_DESTINATION = { PAYROLL_NET_PAY: 'Paid by the payroll bank file', PETTY_CASH_TOPUP: 'Moved into the petty cash account' };
const ACCOUNT_METHODS = ['BANK_TRANSFER', 'MOBILE_MONEY'];

const rounded = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };
// The account suited to the method that can pay the most.
const richest = (list) => [...list].sort((a, b) => (b.available || 0) - (a.available || 0))[0];
const defaultAccount = (accounts, method) => richest(accounts.filter((account) => account.kind === METHOD_ACCOUNT[method])) ?? richest(accounts);

/** A section card of the dialog. */
function Section({ icon: Icon, title, subtitle, action, children, label }) {
  const theme = useTheme();
  return (
    <Box component="section" aria-label={label || title} sx={{ p: { xs: 1.75, sm: 2.25 }, borderRadius: '18px', bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.12), color: 'primary.main', flexShrink: 0 }}><Icon sx={{ fontSize: 20 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={900}>{title}</Typography>
          {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** One account to pay from: what it can pay now, and what this payment takes. */
function AccountCard({ item, total, currency, selected, suited, onPick }) {
  const theme = useTheme();
  const Icon = KIND_ICON[item.kind] || AccountBalanceIcon;
  const short = item.available + 0.005 < total;
  const tone = short ? theme.palette.error.main : theme.palette.success.main;
  const used = item.available > 0 ? Math.min(100, (total / item.available) * 100) : 100;
  const held = (item.committed || 0) + (item.restricted || 0) + (item.minimum || 0);
  return (
    <Box role="radio" aria-checked={selected} aria-label={`${item.name}, available ${money(item.available, currency)}`} tabIndex={0} onClick={onPick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}
      sx={{
        position: 'relative', cursor: 'pointer', p: 1.5, borderRadius: '14px', border: 2, outline: 'none', transition: 'all .15s',
        borderColor: selected ? 'primary.main' : 'divider', bgcolor: selected ? alpha(theme.palette.primary.main, 0.06) : 'background.paper',
        opacity: suited ? 1 : 0.85, '&:hover, &:focus-visible': { borderColor: selected ? 'primary.main' : alpha(theme.palette.primary.main, 0.5) },
      }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'primary.main' }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={800} noWrap title={item.name}>{item.name}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[item.bankName, item.accountNumber].filter(Boolean).join(' · ') || CARD_KIND[item.kind] || item.kind}</Typography>
        </Box>
        {selected ? <CheckIcon color="primary" sx={{ fontSize: 20 }} /> : short ? <Chip size="small" label="Not enough" sx={{ height: 20, fontSize: 11, fontWeight: 800, bgcolor: alpha(tone, 0.12), color: tone }} /> : null}
      </Stack>
      <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mt: 1.25 }}>
        <Typography variant="caption" color="text.secondary" fontWeight={700}>Available</Typography>
        <Typography fontWeight={900} sx={{ color: short ? 'error.main' : 'text.primary', fontSize: 16 }}>{money(item.available, currency)}</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={used} aria-hidden
        sx={{ mt: 0.75, height: 6, borderRadius: 3, bgcolor: alpha(tone, 0.12), '& .MuiLinearProgress-bar': { borderRadius: 3, bgcolor: tone } }} />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
        Balance {money(item.balance, currency)}{held > 0.005 ? ` · ${money(held, currency)} committed or held` : ''}
      </Typography>
      <Typography variant="caption" fontWeight={700} sx={{ display: 'block', color: short ? 'error.main' : 'success.main' }}>
        {short ? `Short by ${money(total - item.available, currency)}` : `${money(item.available - total, currency)} left after this payment`}
      </Typography>
    </Box>
  );
}

function PaymentLine({ line, method, currency, onChange }) {
  const { row } = line;
  const bank = method === 'BANK_TRANSFER';
  const mobile = method === 'MOBILE_MONEY';
  const statutory = row.sourceType === 'PAYROLL_STATUTORY';
  const fileDestination = FILE_DESTINATION[row.sourceType];
  const needsNumber = (statutory || row.requiresAccount !== false) && !(bank && statutory);
  const amountTooHigh = Number(line.amount) > row.outstanding + 0.005;
  const field = (key) => ({ value: line[key], onChange: (event) => onChange({ [key]: event.target.value }) });

  return (
    <Box component="section" aria-label={row.number} sx={{ border: 1, borderColor: 'divider', borderRadius: '16px', overflow: 'hidden', bgcolor: 'background.paper' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.5} sx={{ px: 2, py: 1.5, bgcolor: 'action.hover' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" fontWeight={800}>{row.number}</Typography>
          {row.description && row.description !== row.number && <Typography variant="body2" color="text.secondary">{row.description}</Typography>}
        </Box>
        <Box sx={{ textAlign: { sm: 'right' }, flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary">Outstanding</Typography>
          <Typography variant="body2" fontWeight={800}>{money(row.outstanding, currency)}</Typography>
          {row.dueDate && <Typography variant="caption" color="text.secondary">Due {day(row.dueDate)}</Typography>}
        </Box>
      </Stack>
      <Box sx={{ p: 2, display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
        <TextField size="small" label="Beneficiary" required inputProps={{ maxLength: 200 }} {...field('beneficiaryName')} />
        <TextField size="small" label="Amount" type="number" disabled={!!row.wholeOnly} inputProps={{ step: '0.01' }} {...field('amount')}
          error={amountTooHigh} helperText={amountTooHigh ? 'More than was approved' : row.wholeOnly ? 'Paid in full' : currency} />

        {(bank || mobile) && !fileDestination && (
          <>
            <TextField size="small" label={mobile ? 'Mobile money network' : 'Beneficiary bank'} inputProps={{ maxLength: 120 }} {...field(mobile ? 'mobileNetwork' : 'bankName')} />
            <TextField size="small" label={mobile ? 'Mobile money number' : 'Bank account number'} required={needsNumber}
              type={mobile ? 'tel' : 'text'} inputProps={{ maxLength: 60 }} {...field(mobile ? 'mobileNumber' : 'accountNumber')} />
          </>
        )}
        {(bank || mobile) && fileDestination && <Typography variant="body2" color="text.secondary" sx={{ gridColumn: '1 / -1' }}>{fileDestination}</Typography>}
        {method === 'CASH' && (
          <TextField size="small" label="Cash recipient" helperText="Name of the person collecting the cash." required inputProps={{ maxLength: 200 }} {...field('cashRecipientName')} sx={{ gridColumn: '1 / -1' }} />
        )}
        {statutory && (
          <TextField size="small" label="Control number" inputProps={{ maxLength: 120 }} {...field('paymentControlNumber')}
            helperText={bank ? 'Enter a bank account number or the authority’s control number.' : 'Use the number issued by the authority, if provided.'} sx={{ gridColumn: '1 / -1' }} />
        )}
      </Box>
    </Box>
  );
}

export default function PreparePaymentDialog({ rows, onClose, onDone }) {
  const { toast } = useToast();
  const [accounts, setAccounts] = useState(null);
  const [form, setForm] = useState(() => {
    const method = rows.every((row) => row.paymentMethod === rows[0].paymentMethod) ? rows[0].paymentMethod : null;
    return {
      accountId: '', method: METHOD_LABEL[method] ? method : 'BANK_TRANSFER', payOn: new Date().toISOString().slice(0, 10),
      priority: rows.some((row) => row.priority === 'EMERGENCY') ? 'EMERGENCY' : rows.some((row) => row.priority === 'URGENT') ? 'URGENT' : 'NORMAL', notes: '',
    };
  });
  const [lines, setLines] = useState(() => rows.map((row) => ({
    row, amount: String(row.outstanding), beneficiaryName: row.beneficiary || '', bankName: row.bankName || '', accountNumber: row.accountNumber || '',
    mobileNetwork: '', mobileNumber: row.mobileMoneyNumber || '', cashRecipientName: row.sourceType === 'PETTY_CASH_TOPUP' ? row.beneficiary || '' : '', paymentControlNumber: '',
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [accountError, setAccountError] = useState('');
  const { companyId, company, currency } = rows[0];
  const theme = useTheme();
  const small = useMediaQuery(theme.breakpoints.down('sm'));
  const [find, setFind] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/treasury/accounts', { _silent: true }).then((response) => {
      if (!active) return;
      const list = (response.data.data || []).filter((account) => account.companyId === companyId && account.currency === currency);
      setAccounts(list);
      setForm((current) => ({ ...current, accountId: current.accountId || defaultAccount(list, current.method)?.id || '' }));
    }).catch((err) => {
      if (active) { setAccounts([]); setAccountError(errorText(err, 'Could not load the funding accounts.')); }
    });
    return () => { active = false; };
  }, [companyId, currency]);

  const { method } = form;
  const account = accounts?.find((item) => item.id === form.accountId);
  const total = lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  const changeForm = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const changeMethod = (value) => setForm((current) => ({
    ...current, method: value, accountId: account?.kind === METHOD_ACCOUNT[value] ? current.accountId
      : (accounts && defaultAccount(accounts.filter((item) => item.kind === METHOD_ACCOUNT[value]), value)?.id) || current.accountId,
  }));
  const ready = account && form.payOn && lines.every((line) => {
    const { row, amount, beneficiaryName, cashRecipientName, mobileNumber, accountNumber, paymentControlNumber } = line;
    if (!beneficiaryName.trim() || !(Number(amount) > 0) || Number(amount) > row.outstanding + 0.005) return false;
    if (method === 'CASH') return Boolean(cashRecipientName.trim());
    const statutory = row.sourceType === 'PAYROLL_STATUTORY';
    if (!ACCOUNT_METHODS.includes(method) || (!statutory && row.requiresAccount === false)) return true;
    if (method === 'MOBILE_MONEY') return Boolean(mobileNumber.trim());
    return Boolean(accountNumber.trim() || (statutory && paymentControlNumber.trim()));
  });

  const save = async (event) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await api.post('/treasury/payments', {
        ...form, lines: lines.map((line) => ({
          sourceType: line.row.sourceType, sourceId: line.row.sourceId, amount: Number(line.amount), beneficiaryName: line.beneficiaryName.trim(),
          bankName: method === 'BANK_TRANSFER' ? line.bankName.trim() : method === 'MOBILE_MONEY' ? line.mobileNetwork.trim() : '',
          accountNumber: method === 'BANK_TRANSFER' ? line.accountNumber.trim() : method === 'MOBILE_MONEY' ? line.mobileNumber.trim() : '',
          cashRecipientName: method === 'CASH' ? line.cashRecipientName.trim() : '', paymentControlNumber: line.paymentControlNumber.trim(),
          reference: line.row.number,
        })),
      }, { _silent: true });
      toast.success(`Prepared ${response.data.data.number}. Send it for release when ready.`);
      onDone(response.data.data);
    } catch (err) {
      setError(errorText(err, 'Could not prepare the payment.'));
    } finally {
      setBusy(false);
    }
  };

  // Accounts that suit the method first, then those that can pay it, then by what they can pay.
  const ordered = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (accounts || [])
      .filter((item) => !q || [item.name, item.bankName, item.accountNumber].filter(Boolean).join(' ').toLowerCase().includes(q))
      .map((item) => ({ item, suited: item.kind === METHOD_ACCOUNT[method], enough: item.available + 0.005 >= total }))
      .sort((x, y) => (y.suited - x.suited) || (y.enough - x.enough) || (y.item.available - x.item.available));
  }, [accounts, find, method, total]);
  const suitedList = ordered.filter((x) => x.suited);
  const otherList = ordered.filter((x) => !x.suited);
  const short = account && account.available + 0.005 < total;
  const pick = (id) => changeForm('accountId', id);
  const group = (title, list) => !!list.length && (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ display: 'block', mb: 0.75, textTransform: 'uppercase', letterSpacing: 0.4 }}>{title}</Typography>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {list.map(({ item, suited }) => <AccountCard key={item.id} item={item} total={total} currency={currency} suited={suited} selected={item.id === form.accountId} onPick={() => pick(item.id)} />)}
      </Box>
    </Box>
  );

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby="treasury-prepare-title" maxWidth="md" fullWidth fullScreen={small}
      PaperProps={{ component: 'form', onSubmit: save, noValidate: true, sx: { borderRadius: small ? 0 : '24px', overflow: 'hidden', bgcolor: 'background.default' } }}>
      <Box id="treasury-prepare-header" sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: 2, borderBottom: 1, borderColor: 'divider',
        background: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.22 : 0.12)} 0%, ${alpha(theme.palette.primary.main, 0.03)} 70%)` }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0, background: `linear-gradient(135deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`, boxShadow: `0 8px 20px ${alpha(theme.palette.primary.main, 0.3)}` }}><PaymentsIcon /></Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography id="treasury-prepare-title" component="h2" sx={{ fontWeight: 900, fontSize: { xs: 19, sm: 22 } }} noWrap>{rows.length === 1 ? 'Prepare payment' : `Prepare ${rows.length} payments`}</Typography>
            <Typography variant="body2" color="text.secondary" noWrap>{[company, currency, `${rows.length} item${rows.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</Typography>
          </Box>
          <Box sx={{ textAlign: 'right', display: { xs: 'none', sm: 'block' } }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>TO PAY</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 20, color: 'primary.main', lineHeight: 1.2 }}>{money(total, currency)}</Typography>
          </Box>
          <IconButton aria-label="Close payment dialog" onClick={onClose} disabled={busy} sx={{ bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
        </Stack>
      </Box>
      <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
        <Stack spacing={2}>
          {error && <Alert severity="error" sx={{ borderRadius: '12px' }}>{error}</Alert>}
          {accountError && <Alert severity="error" sx={{ borderRadius: '12px' }}>{accountError}</Alert>}
          {!accountError && accounts?.length === 0 && <Alert severity="warning" sx={{ borderRadius: '12px' }}>There is no open {currency} funding account for this company. Finance can add one in Cash &amp; Bank.</Alert>}

          <Section icon={TuneIcon} title="Payment setup" subtitle="How and when it is paid">
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 1.4fr 1.2fr' }, gap: 1.5 }}>
              <TextField select size="small" label="Payment method" value={method} onChange={(event) => changeMethod(event.target.value)} sx={rounded}>
                {Object.entries(METHOD_LABEL).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
              </TextField>
              <TextField size="small" type="date" label="Pay on" slotProps={{ inputLabel: { shrink: true } }} value={form.payOn} onChange={(event) => changeForm('payOn', event.target.value)} sx={rounded} />
              <TextField select size="small" label="Priority" value={form.priority} onChange={(event) => changeForm('priority', event.target.value)} sx={rounded}>
                <MenuItem value="NORMAL">Normal</MenuItem><MenuItem value="URGENT">Urgent</MenuItem><MenuItem value="EMERGENCY">Emergency</MenuItem>
              </TextField>
            </Box>
          </Section>

          <Section icon={AccountBalanceIcon} title="Pay from" label="Pay from account"
            subtitle={`What each ${currency} account of ${company || 'the company'} can pay now, after money already committed or held`}
            action={(accounts?.length || 0) > 4 && (
              <TextField size="small" placeholder="Find an account" value={find} onChange={(e) => setFind(e.target.value)} sx={{ ...rounded, width: { xs: 140, sm: 200 } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            )}>
            {!accounts ? (
              <Stack direction="row" alignItems="center" spacing={1}><CircularProgress size={14} /><Typography variant="caption">Loading funding accounts</Typography></Stack>
            ) : (
              <Stack spacing={1.5}>
                {account && (
                  <Stack direction="row" alignItems="center" spacing={1.25} sx={{ p: 1.5, borderRadius: '14px', bgcolor: alpha(short ? theme.palette.error.main : theme.palette.success.main, 0.08), border: 1, borderColor: alpha(short ? theme.palette.error.main : theme.palette.success.main, 0.3) }}>
                    {short ? <WarningIcon color="error" fontSize="small" /> : <CheckIcon color="success" fontSize="small" />}
                    <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                      <Typography variant="body2" fontWeight={800}>{account.name}</Typography>
                      <Typography variant="body2" color="text.secondary">{[ACCOUNT_KIND[account.kind], account.bankName, account.accountNumber].filter(Boolean).join(' · ') || account.name}</Typography>
                      <Typography variant="caption" color={short ? 'error.main' : 'text.secondary'}>
                        Available {money(account.available, currency)} · Balance {money(account.balance, currency)}
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>{short ? 'Short by' : 'Left after'}</Typography>
                      <Typography fontWeight={900} color={short ? 'error.main' : 'success.main'}>{money(Math.abs(account.available - total), currency)}</Typography>
                    </Box>
                  </Stack>
                )}
                <Box sx={{ maxHeight: { sm: 360 }, overflowY: { sm: 'auto' }, pr: { sm: 0.5 } }} role="radiogroup" aria-label="Pay from">
                  <Stack spacing={1.5}>
                    {group(`Suited to ${(METHOD_LABEL[method] || method).toLowerCase()} · ${KIND_GROUP[METHOD_ACCOUNT[method]] || 'accounts'}`, suitedList)}
                    {group(suitedList.length ? 'Other accounts' : 'Accounts', otherList)}
                    {!ordered.length && <Typography variant="body2" color="text.secondary">No account matches “{find}”.</Typography>}
                  </Stack>
                </Box>
              </Stack>
            )}
          </Section>

          <Section icon={PeopleIcon} title="Recipient details" subtitle="Who receives the money and where">
            <Stack spacing={1.25}>
              {lines.map((line, index) => (
                <PaymentLine key={`${line.row.sourceType}:${line.row.sourceId}`} line={line} method={method} currency={currency}
                  onChange={(patch) => setLines((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item))} />
              ))}
            </Stack>
          </Section>

          <Section icon={NotesIcon} title="Notes" subtitle="Seen by whoever releases the payment">
            <TextField fullWidth size="small" label="Notes for the approver (optional)" value={form.notes} onChange={(event) => changeForm('notes', event.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} sx={rounded} />
          </Section>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 1.75, gap: 1, bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider', flexWrap: 'wrap' }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 220 }}>
          <Box sx={{ px: 1.75, py: 0.75, borderRadius: '14px', bgcolor: alpha(theme.palette.primary.main, 0.1) }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ display: 'block', lineHeight: 1.2 }}>Payment total</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 19, color: 'primary.main', lineHeight: 1.3 }}>{money(total, currency)}</Typography>
          </Box>
          {account && (
            <Typography variant="caption" color={short ? 'error.main' : 'text.secondary'} sx={{ lineHeight: 1.4 }}>
              From {account.name}<br />{short ? `Short by ${money(total - account.available, currency)}` : `${money(account.available - total, currency)} left after`}
            </Typography>
          )}
        </Stack>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button type="submit" variant="contained" disableElevation disabled={!ready || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <PaymentsIcon />}
          sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', px: 3 }}>Prepare</Button>
      </DialogActions>
    </Dialog>
  );
}
