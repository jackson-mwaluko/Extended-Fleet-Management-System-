/*
 * The payment request form (Payment Requests page): every kind of request.
 *   Payment / supplier payment / reimbursement / advance: one beneficiary
 *   Bulk payment: many beneficiaries, added by hand or imported from Excel or
 *     CSV (template downloadable), each with its own method and documents
 *   Account funding (single or bulk): the company's own accounts to top up
 * The payment method decides which account fields a line asks for. The server
 * checks the lines again, flags duplicates and the per-payment limits, and
 * asks for the documents each kind of request needs. A request can be kept
 * as a draft and finished later.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, FormControlLabel, Grid, IconButton,
  MenuItem, Stack, Switch, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import AttachIcon from '@mui/icons-material/AttachFileOutlined';
import CloseIcon from '@mui/icons-material/Close';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import FundIcon from '@mui/icons-material/SavingsOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import DetailsIcon from '@mui/icons-material/DescriptionOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import EditIcon from '@mui/icons-material/EditNoteOutlined';
import EmergencyIcon from '@mui/icons-material/BoltOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { uploadRequestFile } from './PaymentRequestParts.jsx';

const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const errText = (e, f) => e?.response?.data?.message || f;
const blankLine = (method) => ({ key: Math.random().toString(36).slice(2), beneficiaryName: '', paymentMethod: method || 'BANK_TRANSFER', amount: '', chargeCodes: [], purpose: '', documents: [] });
const roundedField = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };
const assetLabel = (asset) => `${asset.type === 'TRUCK' ? 'Truck' : 'Trailer'} · ${asset.registrationNumber}`;
const quantityOf = (charge, assets) => charge.basis === 'PER_TRUCK' ? assets.filter((a) => a.type === 'TRUCK').length : charge.basis === 'PER_TRAILER' ? assets.filter((a) => a.type === 'TRAILER').length : 1;
const chargeLabel = (charge) => `${charge.label} · ${money(charge.amount, charge.currency)}${charge.basis === 'PER_TRUCK' ? ' / truck' : charge.basis === 'PER_TRAILER' ? ' / trailer' : ''}`;

// Each kind of request: its icon and one line of help.
const TYPE_LOOK = {
  PAYMENT: { icon: PaymentsIcon, hint: 'Pay one person or company' },
  BULK_PAYMENT: { icon: PeopleIcon, hint: 'Pay many beneficiaries at once, approved on the total' },
  ACCOUNT_FUNDING: { icon: FundIcon, hint: 'Top up one of the company\'s own accounts' },
  BULK_FUNDING: { icon: BankIcon, hint: 'Top up several of the company\'s own accounts' },
  SUPPLIER_PAYMENT: { icon: StoreIcon, hint: 'Settle a supplier\'s invoice' },
  REIMBURSEMENT: { icon: ReceiptIcon, hint: 'Pay back money an employee spent for the company' },
  ADVANCE: { icon: BadgeIcon, hint: 'Advance money to an employee, to account for later' },
};

/** A section card of the form. */
function FormSection({ icon: Icon, title, subtitle, action, tone, children }) {
  const theme = useTheme();
  const c = tone ? theme.palette[tone].main : theme.palette.primary.main;
  return (
    <Box sx={{ p: { xs: 1.75, md: 2.25 }, borderRadius: '18px', bgcolor: 'background.paper', border: 1, borderColor: tone ? alpha(c, 0.5) : 'divider', boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 1px 2px rgba(16,24,40,.04)' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1.75 }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 36, height: 36, borderRadius: '11px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.12), color: c, flexShrink: 0 }}><Icon sx={{ fontSize: 20 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={900}>{title}</Typography>
            {subtitle && <Typography variant="caption" color={tone ? `${tone}.main` : 'text.secondary'}>{subtitle}</Typography>}
          </Box>
        </Stack>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** A small round badge with the currency code. */
function CurrencyBadge({ code }) {
  const theme = useTheme();
  const hue = { TZS: theme.palette.success.main, USD: theme.palette.info.main, EUR: theme.palette.primary.main, KES: theme.palette.warning.main }[code] || theme.palette.secondary?.main || theme.palette.primary.main;
  return <Box sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 9.5, fontWeight: 900, bgcolor: alpha(hue, 0.15), color: hue, flexShrink: 0 }}>{String(code).slice(0, 3)}</Box>;
}

/** Upload one or more files as documents of a given type. */
function FilePick({ label, docType, onAdded, small = true }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button component="label" size={small ? 'small' : 'medium'} variant="outlined" startIcon={busy ? <CircularProgress size={14} /> : <AttachIcon />} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px', whiteSpace: 'nowrap' }}>
      {busy ? 'Uploading…' : label}
      <input hidden type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv" onChange={async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        setBusy(true);
        try { for (const f of files) onAdded({ ...(await uploadRequestFile(f)), docType }); } catch (err) { toast.error(errText(err, 'Upload failed')); } finally { setBusy(false); }
      }} />
    </Button>
  );
}

function DocChips({ docs, labels, onRemove }) {
  if (!docs.length) return null;
  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      {docs.map((d, i) => <Chip key={`${d.fileKey || d.fileUrl}-${i}`} size="small" icon={<AttachIcon />} label={`${d.fileName} · ${labels[d.docType] || d.docType}`} onDelete={onRemove ? () => onRemove(i) : undefined} sx={{ maxWidth: 320 }} />)}
    </Stack>
  );
}

/** The account fields one line needs for its method. */
function MethodFields({ line, spec, labels, onChange, errorsFor }) {
  if (!spec) return null;
  const fields = [...spec.required, ...spec.optional];
  if (!fields.length) return null;
  return (
    <Grid container spacing={1.25}>
      {fields.map((f) => (
        <Grid item xs={12} sm={6} md={fields.length > 3 ? 3 : 4} key={f}>
          <TextField fullWidth size="small" label={`${labels[f] || f}${spec.required.includes(f) ? '' : ' (optional)'}`} value={line[f] || ''} onChange={(e) => onChange({ [f]: e.target.value })}
            error={!!errorsFor(f)} helperText={errorsFor(f) || ' '} sx={roundedField} />
        </Grid>
      ))}
    </Grid>
  );
}

/** One beneficiary (or account to fund) line. */
function LineCard({ index, line, opts, catalog, fleetAssets, fixedAmounts, funding, bulk, currency, errors, warning, onChange, onRemove }) {
  const theme = useTheme();
  const methods = opts.methods.filter((m) => m.key !== 'INTERNAL_TRANSFER');
  const spec = opts.methods.find((m) => m.key === line.paymentMethod);
  const errorsFor = (field) => errors.find((e) => e.field === field)?.message;
  const general = errors.filter((e) => !e.field || !['beneficiaryName', 'amount', 'charges', 'fundAccountId', 'paymentMethod', ...Object.keys(opts.fieldLabels)].includes(e.field));
  const chosen = (line.chargeCodes || []).map((code) => catalog.find((c) => c.code === code) || { code, label: code, amount: 0, currency });
  const price = chosen.reduce((sum, charge) => sum + charge.amount * quantityOf(charge, fleetAssets), 0);
  const pickBeneficiary = (b) => {
    if (!b) { onChange({ beneficiaryId: null, beneficiaryBankAccountId: null }); return; }
    const acc = (b.accounts || []).find((a) => a.isPrimary) || b.accounts?.[0];
    onChange({
      beneficiaryId: b.id, beneficiaryName: b.name, beneficiaryType: b.type, beneficiaryBankAccountId: acc?.id || null,
      ...(acc?.mobileNumber && !acc?.accountNumber ? { paymentMethod: 'MOBILE_MONEY', mobileNumber: acc.mobileNumber, accountName: acc.accountName }
        : acc ? { bankName: acc.bankName, branchName: acc.branchName, accountName: acc.accountName, accountNumber: acc.accountNumber, swiftCode: acc.swiftCode } : {}),
    });
  };
  return (
    <Box sx={{ p: 1.75, borderRadius: '16px', border: 1, borderColor: errors.length ? 'error.main' : 'divider', bgcolor: errors.length ? alpha(theme.palette.error.main, 0.03) : 'background.paper' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.25 }}>
        <Box sx={{ width: 28, height: 28, borderRadius: '9px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.12), color: 'primary.main', fontWeight: 900, fontSize: 13 }}>{index + 1}</Box>
        <Typography fontWeight={800} sx={{ flex: 1 }}>{funding ? 'Account to fund' : 'Beneficiary'}</Typography>
        {bulk && <Tooltip title="Remove this line"><IconButton size="small" onClick={onRemove} aria-label={`Remove line ${index + 1}`}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
      </Stack>
      <Grid container spacing={1.25}>
        {funding ? (
          <Grid item xs={12} md={6}>
            <TextField select fullWidth size="small" label="Account" value={line.fundAccountId || ''} onChange={(e) => onChange({ fundAccountId: e.target.value })} error={!!errorsFor('fundAccountId')} helperText={errorsFor('fundAccountId') || ' '} sx={roundedField}>
              {opts.accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}{a.bankName ? ` · ${a.bankName}` : ''} ({a.currency})</MenuItem>)}
            </TextField>
          </Grid>
        ) : (
          <>
            <Grid item xs={12} md={5}>
              <Autocomplete freeSolo size="small" options={opts.beneficiaries} getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)} value={line.beneficiaryName || ''}
                onChange={(_, v) => (typeof v === 'string' || !v ? onChange({ beneficiaryName: v || '', beneficiaryId: null }) : pickBeneficiary(v))}
                onInputChange={(_, v, reason) => reason === 'input' && onChange({ beneficiaryName: v, beneficiaryId: null })}
                renderInput={(p) => <TextField {...p} label="Pay to" placeholder="A saved beneficiary or a new name" error={!!errorsFor('beneficiaryName')} helperText={errorsFor('beneficiaryName') || (line.beneficiaryId ? 'Saved beneficiary: account filled in' : ' ')} sx={roundedField} />} />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <TextField select fullWidth size="small" label="Payment method" value={line.paymentMethod} onChange={(e) => onChange({ paymentMethod: e.target.value })} helperText={spec?.limit ? `At most ${money(spec.limit, currency)} a payment` : ' '} sx={roundedField}>
                {methods.map((m) => <MenuItem key={m.key} value={m.key}>{m.label}</MenuItem>)}
              </TextField>
            </Grid>
          </>
        )}
        {fixedAmounts ? (
          <>
            <Grid item xs={12} md={9}>
              <Autocomplete multiple size="small" options={catalog} value={chosen} getOptionKey={(c) => c.code} getOptionLabel={chargeLabel}
                isOptionEqualToValue={(a, b) => a.code === b.code} onChange={(_, charges) => onChange({ chargeCodes: charges.map((c) => c.code) })}
                noOptionsText={`No saved charges in ${currency}`}
                renderInput={(p) => <TextField {...p} label="Saved charges" error={!!(errorsFor('charges') || errorsFor('amount'))}
                  helperText={errorsFor('charges') || errorsFor('amount') || (catalog.length ? 'Select the main charge and any extras.' : 'Set up charges under Finance Settings → Payment charges.')} sx={roundedField} />} />
            </Grid>
            <Grid item xs={12} md={3}>
              <Box sx={{ px: 1.75, py: 0.75, borderRadius: 2, bgcolor: 'action.hover' }}>
                <Typography variant="caption" color="text.secondary">Line total</Typography>
                <Typography fontWeight={900}>{money(price, currency)}</Typography>
              </Box>
            </Grid>
          </>
        ) : <Grid item xs={12} sm={6} md={funding ? 3 : 4}>
          <TextField fullWidth size="small" type="number" label={`Amount (${currency})`} value={line.amount} onChange={(e) => onChange({ amount: e.target.value })} error={!!errorsFor('amount')} helperText={errorsFor('amount') || ' '} sx={roundedField} />
        </Grid>}
        {funding && <Grid item xs={12} md={3}><TextField fullWidth size="small" label="Purpose" value={line.purpose || ''} onChange={(e) => onChange({ purpose: e.target.value })} helperText=" " sx={roundedField} /></Grid>}
      </Grid>
      {!funding && <MethodFields line={line} spec={spec} labels={opts.fieldLabels} onChange={onChange} errorsFor={errorsFor} />}
      {!funding && (
        <Grid container spacing={1.25}>
          <Grid item xs={12} md={8}><TextField fullWidth size="small" label="Purpose" value={line.purpose || ''} onChange={(e) => onChange({ purpose: e.target.value })} sx={roundedField} /></Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Reference (optional)" value={line.reference || ''} onChange={(e) => onChange({ reference: e.target.value })} placeholder="Invoice, trip or contract no." sx={roundedField} /></Grid>
        </Grid>
      )}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.25 }} flexWrap="wrap" useFlexGap>
        <FilePick label="Attach to this line" docType="SUPPORTING" onAdded={(d) => onChange({ documents: [...(line.documents || []), d] })} />
        <DocChips docs={line.documents || []} labels={opts.docTypes} onRemove={(i) => onChange({ documents: line.documents.filter((_, j) => j !== i) })} />
      </Stack>
      {general.map((e) => <Typography key={e.message} variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>{e.message}</Typography>)}
      {warning && <Alert severity="warning" icon={<WarningIcon fontSize="small" />} sx={{ mt: 1, borderRadius: '10px', py: 0 }}>{warning}</Alert>}
    </Box>
  );
}

/**
 * The form. type: the request type to start with; draft: an existing draft
 * (detail from /payment-requests/hub/:id) to finish.
 */
export default function RequestForm({ type: startType = 'PAYMENT', draft = null, amend = null, onClose, onSaved }) {
  const { toast } = useToast();
  const theme = useTheme();
  const small = useMediaQuery(theme.breakpoints.down('sm'));
  const source = amend || draft;
  const fixedAmounts = !amend || !!amend.lines?.some((line) => line.charges?.length);
  const [fleetAssets, setFleetAssets] = useState(source?.fleetAssets || []);
  const amendAs = amend?.me?.amendAs || null; // FINANCE | REQUESTER
  const linesLocked = !!amend?.me?.linesLocked;
  const [opts, setOpts] = useState(null);
  const [type, setType] = useState(source?.requestType || startType);
  const [form, setForm] = useState(() => ({
    companyId: source?.companyId || '', description: source?.description || '', justification: source?.justification || '', department: source?.department || 'GENERAL',
    departmentId: source?.departmentId || '', costCentreId: source?.costCentreId || '', currency: source?.currency || 'TZS',
    priority: source?.priority === 'CRITICAL' ? 'URGENT' : source?.priority || 'NORMAL', isEmergency: !!source?.isEmergency,
    dueDate: source?.dueDate ? String(source.dueDate).slice(0, 10) : '', paymentMethod: source?.paymentMethod || 'BANK_TRANSFER', category: source?.category || '',
  }));
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState(() => (source?.lines?.length
    ? source.lines.map((l) => ({ ...l, key: l.id, amount: String(l.amount), chargeCodes: (l.charges || []).map((charge) => charge.code), documents: (l.documents || []).map((d) => ({ ...d })) }))
    : [blankLine()]));
  const [docs, setDocs] = useState(() => (source?.requestDocuments || []).map((d) => ({ ...d })));
  const [errors, setErrors] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    const companyId = form.companyId;
    api.get('/payment-requests/hub/options', { params: companyId ? { companyId } : {}, _silent: true })
      .then((r) => {
        if (!current) return;
        setOpts(r.data.data);
        setForm((f) => ({ ...f, companyId: f.companyId || r.data.data.companyId }));
      })
      .catch((e) => { if (current) setError(errText(e, 'Could not load the form.')); });
    return () => { current = false; };
  }, [form.companyId]);

  const t = opts?.types.find((x) => x.key === type) || { label: 'Payment', bulk: false, funding: false, docs: [] };
  // A reimbursement or advance usually pays the requester: start from their salary account.
  useEffect(() => {
    if (!opts || source || !['REIMBURSEMENT', 'ADVANCE'].includes(type) || !opts.me) return;
    setLines((ls) => (ls.length === 1 && !ls[0].beneficiaryName ? [{
      ...ls[0], beneficiaryName: opts.me.name, beneficiaryType: 'EMPLOYEE',
      ...(opts.me.bank ? { paymentMethod: 'BANK_TRANSFER', bankName: opts.me.bank.bankName, accountName: opts.me.bank.accountName || opts.me.name, accountNumber: opts.me.bank.accountNumber } : opts.me.phone ? { paymentMethod: 'MOBILE_MONEY', mobileNumber: opts.me.phone } : {}),
    }] : ls));
  }, [opts, type, source]);

  const catalog = useMemo(() => (opts?.charges || []).filter((c) => c.currency === form.currency), [opts, form.currency]);
  const total = useMemo(() => {
    if (linesLocked || !fixedAmounts) return lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
    const byCode = new Map(catalog.map((charge) => [charge.code, charge]));
    return lines.reduce((sum, line) => sum + (line.chargeCodes || []).reduce((subtotal, code) => {
      const charge = byCode.get(code);
      return subtotal + (charge ? charge.amount * quantityOf(charge, fleetAssets) : 0);
    }, 0), 0);
  }, [catalog, fixedAmounts, fleetAssets, lines, linesLocked]);
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const lineOut = ({ key, documents, requestId, companyId, createdAt, updatedAt, status, paidAmount, paidAt, paymentReference, duplicateOf, sequence, amount, charges, ...l }) => fixedAmounts ? l : { ...l, amount: Number(amount) || 0 };
  const payload = (submit) => ({
    requestType: type, ...form, submit,
    companyId: form.companyId || undefined, departmentId: form.departmentId || undefined, costCentreId: form.costCentreId || undefined, dueDate: form.dueDate || undefined,
    fleetAssets: fleetAssets.map(({ id, type }) => ({ id, type })),
    lines: lines.map((l) => { const { id, ...rest } = lineOut(l); return rest; }),
    documents: [...docs.map((d) => ({ docType: d.docType, fileName: d.fileName, fileKey: d.fileKey, fileUrl: d.fileUrl })),
      ...lines.flatMap((l, i) => (l.documents || []).map((d) => ({ docType: d.docType, fileName: d.fileName, fileKey: d.fileKey, fileUrl: d.fileUrl, line: i + 1 })))],
  });
  // An amendment: the changed fields, the full list of lines (existing ones keep their id), documents added and removed.
  const amendPayload = () => {
    const before = new Set([...(amend.requestDocuments || []), ...(amend.lines || []).flatMap((l) => l.documents || [])].map((d) => d.id));
    const kept = new Set([...docs, ...lines.flatMap((l) => l.documents || [])].map((d) => d.id).filter(Boolean));
    return {
      reason: reason.trim(), description: form.description, justification: form.justification || null, department: form.department,
      departmentId: form.departmentId || null, costCentreId: form.costCentreId || null, dueDate: form.dueDate || null, priority: form.priority,
      ...(amendAs === 'FINANCE' && form.category ? { category: form.category } : {}),
      ...(linesLocked ? {} : { paymentMethod: t.funding ? undefined : form.paymentMethod, lines: lines.map(lineOut) }),
      addDocuments: [...docs.filter((d) => !d.id), ...lines.flatMap((l, i) => (l.documents || []).filter((d) => !d.id).map((d) => ({ ...d, line: i + 1 })))]
        .map((d) => ({ docType: d.docType, fileName: d.fileName, fileKey: d.fileKey, fileUrl: d.fileUrl, line: d.line })),
      removeDocumentIds: [...before].filter((x) => !kept.has(x)),
    };
  };
  const check = async () => {
    if (linesLocked || (amend && !fixedAmounts)) return [];
    try {
      const r = await api.post('/payment-requests/hub/check', { ...payload(false), companyId: form.companyId || undefined, requestId: source?.id }, { _silent: true });
      setErrors(r.data.data.errors || []); setWarnings(r.data.data.warnings || []);
      return r.data.data.errors || [];
    } catch (e) { setError(errText(e, 'Could not check the lines.')); return [{ message: 'check failed' }]; }
  };
  const save = async (submit) => {
    setBusy(true); setError('');
    const errs = await check();
    if (errs.length) { setBusy(false); setError('Fix the lines marked in red.'); return; }
    try {
      let r;
      if (amend) r = await api.post(`/payment-requests/hub/${amend.id}/amend`, amendPayload(), { _silent: true });
      else if (draft) r = await api.patch(`/payment-requests/hub/${draft.id}`, payload(submit), { _silent: true });
      else r = await api.post('/payment-requests/hub', payload(submit), { _silent: true });
      const out = r.data.data;
      toast.success(amend ? (out.amendments?.[0]?.reapproval ? `${out.number} amended: back for approval` : `${out.number} amended`) : submit ? `${out.number} sent for approval` : `${out.number} saved as a draft`);
      onSaved(out);
    } catch (e) { setError(errText(e, 'Could not save the request.')); } finally { setBusy(false); }
  };
  const importFile = async (file) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('requestType', type);
    fd.append('companyId', form.companyId || '');
    fd.append('currency', form.currency);
    fd.append('fleetAssets', JSON.stringify(fleetAssets.map(({ id, type }) => ({ id, type }))));
    setBusy(true); setError('');
    try {
      const r = await api.post('/payment-requests/hub/import', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      const kept = lines.filter((l) => l.beneficiaryName || l.chargeCodes?.length);
      const imported = r.data.data.lines.map((l) => ({ ...l, key: Math.random().toString(36).slice(2), amount: String(l.amount || ''), documents: [] }));
      setLines([...kept, ...imported]);
      setErrors((r.data.data.errors || []).map((e) => ({ ...e, line: e.line ? e.line + kept.length : 0 })));
      setWarnings((r.data.data.warnings || []).map((w) => ({ ...w, line: w.line + kept.length })));
      // Keep the schedule itself as the request's payment schedule.
      const up = await uploadRequestFile(file).catch(() => null);
      if (up) setDocs((d) => [...d, { ...up, docType: 'PAYMENT_SCHEDULE' }]);
      toast.success(`${imported.length} line${imported.length === 1 ? '' : 's'} imported: check them before submitting`);
    } catch (e) { setError(errText(e, 'Could not read the file.')); } finally { setBusy(false); }
  };

  const lineErrors = (i) => errors.filter((e) => e.line === i + 1);
  const general = errors.filter((e) => !e.line);
  const missing = t.docs?.length && !docs.some((d) => t.docs.some((x) => x.key === d.docType)) ? t.docs : [];
  const title = amend ? `${amendAs === 'FINANCE' ? 'Amend' : 'Correct'} ${amend.number}` : draft ? `Draft ${draft.number}` : `New ${t.label.toLowerCase()} request`;
  const field = (props) => ({ fullWidth: true, size: 'small', sx: roundedField, ...props });

  const typeOf = (key) => TYPE_LOOK[key] || TYPE_LOOK.PAYMENT;
  const look = typeOf(type);
  const changeCurrency = (code) => {
    // Charges are priced per currency: those not offered in the new one are cleared.
    const offered = new Set((opts?.charges || []).filter((c) => c.currency === code).map((c) => c.code));
    setForm((f) => ({ ...f, currency: code }));
    setLines((ls) => ls.map((l) => ({ ...l, chargeCodes: (l.chargeCodes || []).filter((c) => offered.has(c)) })));
  };
  const currencies = opts?.currencies?.length ? opts.currencies : [{ code: form.currency, name: form.currency }];

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth fullScreen={small} aria-labelledby="request-form-title"
      PaperProps={{ sx: { borderRadius: small ? 0 : '24px', overflow: 'hidden', bgcolor: 'background.default' } }}>
      {/* Header: what is being asked for, and the kind of request. */}
      <Box sx={{ px: { xs: 2, md: 3 }, pt: 2.5, pb: 2, background: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.22 : 0.12)} 0%, ${alpha(theme.palette.primary.main, 0.03)} 70%)`, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0, background: `linear-gradient(135deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`, boxShadow: `0 8px 20px ${alpha(theme.palette.primary.main, 0.3)}` }}>
            <look.icon />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography id="request-form-title" component="h2" sx={{ fontWeight: 900, fontSize: { xs: 19, md: 22 }, letterSpacing: '-0.01em' }} noWrap>{title}</Typography>
            <Typography variant="body2" color="text.secondary" noWrap>{amend ? 'Every change is recorded with your reason.' : look.hint}</Typography>
          </Box>
          <IconButton onClick={onClose} disabled={busy} aria-label="Close" sx={{ bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
        </Stack>
        {!amend && opts && (
          <Stack direction="row" spacing={1} sx={{ mt: 2, overflowX: 'auto', pb: 0.5 }} role="tablist" aria-label="Kind of request">
            {opts.types.map((x) => {
              const L = typeOf(x.key);
              const active = x.key === type;
              return (
                <Box key={x.key} role="tab" aria-selected={active} tabIndex={0} onClick={() => { setType(x.key); setErrors([]); if (!x.bulk) setLines((ls) => ls.slice(0, 1)); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { setType(x.key); setErrors([]); if (!x.bulk) setLines((ls) => ls.slice(0, 1)); } }}
                  sx={{
                    cursor: 'pointer', flexShrink: 0, minWidth: 128, px: 1.5, py: 1.1, borderRadius: '14px', border: 1.5, display: 'flex', alignItems: 'center', gap: 1,
                    borderColor: active ? 'primary.main' : 'divider', bgcolor: active ? 'primary.main' : 'background.paper', color: active ? 'primary.contrastText' : 'text.primary',
                    boxShadow: active ? `0 6px 16px ${alpha(theme.palette.primary.main, 0.28)}` : 'none', transition: 'all .15s',
                    '&:hover': { borderColor: 'primary.main' },
                  }}>
                  <L.icon sx={{ fontSize: 20, opacity: active ? 1 : 0.75 }} />
                  <Typography variant="body2" fontWeight={800} noWrap>{x.label}</Typography>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>

      <DialogContent sx={{ px: { xs: 2, md: 3 }, py: 2.5 }}>
        {!opts ? (error ? <Alert severity="error">{error}</Alert> : <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>) : (
          <Stack spacing={2}>
            {error && <Alert severity="error" onClose={() => setError('')} sx={{ borderRadius: '14px' }}>{error}</Alert>}
            {amend && (
              <FormSection icon={EditIcon} title={amendAs === 'FINANCE' ? 'Amendment' : 'Correction'}>
                <Stack spacing={1.25}>
                  {amendAs === 'FINANCE' && ['SUBMITTED', 'APPROVED', 'READY_FOR_PAYMENT'].includes(amend.status) && (
                    <Alert severity="info" sx={{ borderRadius: '12px' }}>Raising an amount, changing a beneficiary, their account or a payment method, or adding a beneficiary sends the request back through approval. Corrections such as the purpose, allocation, documents or a lower amount do not.</Alert>
                  )}
                  {linesLocked && <Alert severity="warning" sx={{ borderRadius: '12px' }}>{amend.me?.linesLockedBy && amend.me.linesLockedBy !== 'PAID' ? `It is in Treasury payment ${amend.me.linesLockedBy}: beneficiaries, accounts and amounts can't change until Treasury cancels that payment. The allocation, dates and documents still can.` : 'Part of it is paid: only the accounting allocation, dates and documents can change.'}</Alert>}
                  <TextField {...field({ label: amendAs === 'FINANCE' ? 'Reason for the amendment' : 'What you corrected (optional)', value: reason, onChange: (e) => setReason(e.target.value), required: amendAs === 'FINANCE' })} />
                </Stack>
              </FormSection>
            )}

            <FormSection icon={DetailsIcon} title="Request details" subtitle="What it is for, who approves it and how it should be paid">
              <Grid container spacing={1.5} alignItems="flex-start">
                {opts.companies.length > 1 && !source && (
                  <Grid item xs={12} md={4}>
                    <TextField select {...field({ label: 'Company', value: form.companyId, onChange: (e) => {
                      setForm({ ...form, companyId: e.target.value, departmentId: '', costCentreId: '' });
                      setOpts(null);
                      setFleetAssets([]);
                      setLines([blankLine(form.paymentMethod)]);
                      setErrors([]);
                      setWarnings([]);
                      setError('');
                    } })}>
                      {opts.companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
                    </TextField>
                  </Grid>
                )}
                <Grid item xs={12} md={opts.companies.length > 1 && !source ? 8 : 12}><TextField {...field({ label: 'What is it for?', value: form.description, onChange: (e) => setForm({ ...form, description: e.target.value }) })} /></Grid>

                <Grid item xs={12} sm={6} md={4}>
                  <TextField select {...field({ label: 'Department (sets the approval chain)', value: form.department, onChange: (e) => setForm({ ...form, department: e.target.value }) })}>
                    {Object.entries(opts.departments).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <TextField select {...field({ label: 'Business unit (optional)', value: form.departmentId, onChange: (e) => setForm({ ...form, departmentId: e.target.value }), disabled: !opts.orgDepartments.length })}>
                    <MenuItem value="">None</MenuItem>
                    {opts.orgDepartments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <TextField select {...field({ label: 'Cost centre (optional)', value: form.costCentreId, onChange: (e) => setForm({ ...form, costCentreId: e.target.value }), disabled: !opts.costCentres.length })}>
                    <MenuItem value="">None</MenuItem>
                    {opts.costCentres.map((c) => <MenuItem key={c.id} value={c.id}>{[c.code, c.name].filter(Boolean).join(' · ')}</MenuItem>)}
                  </TextField>
                </Grid>

                <Grid item xs={6} sm={3} md={2}>
                  <TextField select {...field({ label: 'Currency', value: form.currency, disabled: !!amend, onChange: (e) => changeCurrency(e.target.value),
                    SelectProps: { renderValue: (v) => <Stack direction="row" spacing={1} alignItems="center"><CurrencyBadge code={v} /><span>{v}</span></Stack> } })}>
                    {currencies.map((c) => (
                      <MenuItem key={c.code} value={c.code}>
                        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                          <CurrencyBadge code={c.code} />
                          <Box sx={{ flex: 1 }}>
                            <Typography variant="body2" fontWeight={800}>{c.code} · {c.name}</Typography>
                            <Typography variant="caption" color="text.secondary">{c.charges ? `${c.charges} saved charge${c.charges === 1 ? '' : 's'}` : 'No saved charges yet'}{c.rateToTzs && c.code !== 'TZS' ? ` · 1 ${c.code} = ${Number(c.rateToTzs).toLocaleString()} TZS` : ''}</Typography>
                          </Box>
                        </Stack>
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>
                <Grid item xs={6} sm={3} md={2}>
                  <TextField select {...field({ label: 'Priority', value: form.priority, disabled: form.isEmergency, onChange: (e) => setForm({ ...form, priority: e.target.value }) })}>
                    {Object.entries(opts.priorities).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6} md={4}><TextField {...field({ type: 'date', label: 'Preferred payment date', InputLabelProps: { shrink: true }, value: form.dueDate, onChange: (e) => setForm({ ...form, dueDate: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={6} md={4}>
                  {!t.funding ? (
                    <TextField select {...field({ label: 'Preferred payment method', value: form.paymentMethod, disabled: linesLocked,
                      onChange: (e) => { const m = e.target.value; setForm({ ...form, paymentMethod: m }); setLines((ls) => ls.map((l) => (l.beneficiaryName || l.chargeCodes?.length || Number(l.amount) ? l : { ...l, paymentMethod: m }))); } })}>
                      {opts.methods.filter((m) => m.key !== 'INTERNAL_TRANSFER').map((m) => <MenuItem key={m.key} value={m.key}>{m.label}</MenuItem>)}
                    </TextField>
                  ) : <TextField {...field({ label: 'Paid as', value: 'Transfer between own accounts', disabled: true })} />}
                </Grid>

                {amendAs === 'FINANCE' && (
                  <Grid item xs={12} md={4}>
                    <TextField select {...field({ label: 'Accounting category', value: form.category, onChange: (e) => setForm({ ...form, category: e.target.value }) })}>
                      {opts.categories.filter((c) => !!c.transfer === t.funding).map((c) => <MenuItem key={c.code} value={c.code}>{c.label}</MenuItem>)}
                    </TextField>
                  </Grid>
                )}
                <Grid item xs={12} md={amendAs === 'FINANCE' ? 5 : 8}><TextField {...field({ label: 'Why it is needed (optional)', value: form.justification, onChange: (e) => setForm({ ...form, justification: e.target.value }) })} /></Grid>
                <Grid item xs={12} md={amendAs === 'FINANCE' ? 3 : 4}>
                  <Box sx={{ px: 1.5, py: 0.4, borderRadius: '12px', border: 1, borderColor: form.isEmergency ? 'error.main' : 'divider', bgcolor: form.isEmergency ? alpha(theme.palette.error.main, 0.06) : 'transparent' }}>
                    <FormControlLabel disabled={!!amend} sx={{ m: 0, width: '100%', justifyContent: 'space-between' }} labelPlacement="start"
                      control={<Switch color="error" checked={form.isEmergency} onChange={(e) => setForm({ ...form, isEmergency: e.target.checked })} />}
                      label={<Stack direction="row" spacing={1} alignItems="center"><EmergencyIcon fontSize="small" color={form.isEmergency ? 'error' : 'action'} /><Typography variant="body2" fontWeight={800}>Emergency</Typography></Stack>} />
                  </Box>
                </Grid>
              </Grid>
            </FormSection>

            <FormSection icon={TruckIcon} title="Fleet" subtitle="Trucks or trailers this request is for: charges priced per truck or trailer count them">
              <Autocomplete multiple size="small" options={opts.fleetAssets || []} value={fleetAssets} getOptionLabel={assetLabel}
                getOptionKey={(a) => `${a.type}:${a.id}`} isOptionEqualToValue={(a, b) => a.id === b.id && a.type === b.type} readOnly={!!amend}
                onChange={(_, assets) => setFleetAssets(assets)} renderInput={(p) => <TextField {...p} label="Trucks or trailers (optional)" placeholder="Search registration number" sx={roundedField} />} />
            </FormSection>

            <FormSection icon={t.funding ? FundIcon : PeopleIcon} title={t.funding ? (t.bulk ? 'Accounts to fund' : 'Account to fund') : t.bulk ? 'Beneficiaries' : 'Beneficiary'}
              subtitle={`Amounts come from the saved ${form.currency} charges`}
              action={t.bulk && !t.funding && !linesLocked && fixedAmounts ? (
                <Stack direction="row" spacing={1}>
                  <Button size="small" startIcon={<DownloadIcon />} onClick={() => downloadFile('/payment-requests/hub/import-template.xlsx', 'payment-schedule-template.xlsx').catch(() => toast.error('Could not download the template.'))} sx={{ textTransform: 'none', fontWeight: 700 }}>Template</Button>
                  <Button component="label" size="small" variant="outlined" startIcon={<UploadIcon />} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>
                    Import Excel or CSV
                    <input hidden type="file" accept=".xlsx,.csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); }} />
                  </Button>
                </Stack>
              ) : null}>
              <Stack spacing={1.25}>
                {!catalog.length && !linesLocked && <Alert severity="warning" sx={{ borderRadius: '12px' }}>There are no saved {form.currency} charges yet. Choose another currency, or ask Finance to add charges in Finance settings.</Alert>}
                {general.map((e) => <Alert key={e.message} severity="error" sx={{ borderRadius: '12px' }}>{e.message}</Alert>)}
                {linesLocked ? (
                  <Stack spacing={0.75}>
                    {lines.map((l) => <Typography key={l.key} variant="body2">{l.sequence}. {l.beneficiaryName} · {money(l.amount, form.currency)}</Typography>)}
                  </Stack>
                ) : lines.map((l, i) => (
                  <LineCard key={l.key} index={i} line={l} opts={opts} catalog={catalog} fleetAssets={fleetAssets} fixedAmounts={fixedAmounts} funding={t.funding} bulk={t.bulk} currency={form.currency}
                    errors={lineErrors(i)} warning={warnings.find((w) => w.line === i + 1)?.message}
                    onChange={(patch) => setLine(i, patch)} onRemove={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blankLine(form.paymentMethod)]))} />
                ))}
                {t.bulk && !linesLocked && (
                  <Button startIcon={<AddIcon />} onClick={() => setLines((ls) => [...ls, blankLine(form.paymentMethod)])}
                    sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', border: 1.5, borderStyle: 'dashed', borderColor: 'divider', py: 1.25 }}>
                    {t.funding ? 'Add an account' : 'Add a beneficiary'}
                  </Button>
                )}
              </Stack>
            </FormSection>

            <FormSection icon={AttachIcon} title="Supporting documents"
              subtitle={t.docs?.length ? `${t.label} requests need ${t.docs.map((d) => d.label.toLowerCase()).join(' or ')} before they are submitted` : 'Invoices, quotations, receipts or anything that supports the request'}
              tone={missing.length ? 'warning' : null}>
              <Stack spacing={1.25}>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {[...(t.docs || []), ...Object.entries(opts.docTypes).filter(([k]) => !(t.docs || []).some((d) => d.key === k)).map(([key, label]) => ({ key, label }))].slice(0, 6).map((d) => (
                    <FilePick key={d.key} label={d.label} docType={d.key} onAdded={(x) => setDocs((all) => [...all, x])} />
                  ))}
                </Stack>
                <DocChips docs={docs} labels={opts.docTypes} onRemove={(i) => setDocs((all) => all.filter((_, j) => j !== i))} />
              </Stack>
            </FormSection>
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: { xs: 2, md: 3 }, py: 1.75, gap: 1, bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider', flexWrap: 'wrap' }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 220 }}>
          <Box sx={{ px: 1.75, py: 0.9, borderRadius: '14px', bgcolor: alpha(theme.palette.primary.main, 0.1) }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ display: 'block', lineHeight: 1.2 }}>TOTAL</Typography>
            <Typography sx={{ fontWeight: 900, fontSize: 20, color: 'primary.main', lineHeight: 1.25 }}>{money(total, form.currency)}</Typography>
          </Box>
          <Typography variant="caption" color="text.secondary">{lines.length} line{lines.length === 1 ? '' : 's'}<br />approved on the total</Typography>
        </Stack>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        {amend ? (
          <Button variant="contained" disableElevation onClick={() => save(false)} disabled={busy || !opts || (amendAs === 'FINANCE' && reason.trim().length < 3)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', px: 2.5 }}>Save amendment</Button>
        ) : (
          <>
            <Button variant="outlined" onClick={() => save(false)} disabled={busy || !opts} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Save as draft</Button>
            <Button variant="contained" disableElevation onClick={() => save(true)} disabled={busy || !opts} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SendIcon />} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', px: 2.5 }}>Submit for approval</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
