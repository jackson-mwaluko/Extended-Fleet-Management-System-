/*
 * Finance → Settings & periods: the approved fuel rate and budget tolerance
 * used for trip budgets, the approval threshold, payment terms and tax, trip
 * expense categories, the monthly period close, and the reports and export
 * for an existing accounting system.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, DialogContent, FormControlLabel, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, Switch, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SettingsIcon from '@mui/icons-material/TuneRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import MoneyIcon from '@mui/icons-material/PaymentsOutlined';
import ApprovalIcon from '@mui/icons-material/GavelRounded';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import OpenIcon from '@mui/icons-material/LockOpenOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import WorkshopIcon from '@mui/icons-material/BuildOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import BookIcon from '@mui/icons-material/MenuBookOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import { api, baseURL } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  COST_GROUP_OPTIONS, COST_GROUPS, CURRENCY_OPTIONS, FormDialog, ReasonDialog, downloadExport, errorText, fmt, fmtDate, usePeriod,
} from './_ui.jsx';
import {
  DateField, GROUP_COLOUR, KpiCard, ModernTable, PageHeader, Panel, PresetPills, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, pageFieldSx,
} from './modernUi.jsx';
import { TableRowsShimmer } from '../../components/common/Shimmer.jsx';

const REPORTS = [
  ['trips', 'Trip profitability', 'Revenue, cost and contribution per trip'],
  ['trucks', 'Truck profitability', 'Each truck’s revenue, costs and margin'],
  ['routes', 'Route profitability', 'Which routes earn the most'],
  ['monthly-trucks', 'Monthly truck performance', 'Truck results month by month'],
  ['monthly-fleet', 'Monthly fleet performance', 'The whole fleet month by month'],
  ['fuel', 'Fuel expenses', 'Litres, cost and consumption'],
  ['trip-expenses', 'Trip expenses', 'Every expense raised on trips'],
  ['expenses', 'All expenses', 'Operational and company costs'],
  ['cost-per-km', 'Cost & revenue per km', 'Per-kilometre economics'],
  ['driver-expenses', 'Driver trip expenses', 'Allowances and costs by driver'],
  ['workshop', 'Workshop costs by truck', 'Repairs and maintenance'],
  ['reconciliation', 'Trips pending reconciliation', 'Delivered trips not yet closed'],
  ['variance', 'Trip financial variance', 'Budget against actual'],
];

const SETTINGS_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
const CLOSE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
const REOPEN_ROLES = ['SUPER_ADMIN', 'GCFO'];
const CHARGE_BASES = [['ONCE', 'Once per payment line'], ['PER_TRUCK', 'Per attached truck'], ['PER_TRAILER', 'Per attached trailer']];
const monthName = (p) => new Date(`${p}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/** Choice tiles: a clearer radio group for settings with a few options. */
function OptionTiles({ value, onChange, options, disabled }) {
  return (
    <Grid container spacing={1}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Grid item xs={12} sm={6} key={String(o.value)}>
            <ButtonBase
              disabled={disabled}
              onClick={() => onChange(o.value)}
              sx={{
                width: '100%', height: '100%', textAlign: 'left', justifyContent: 'flex-start', alignItems: 'flex-start', p: 1.5, borderRadius: '10px', border: '1.5px solid',
                borderColor: on ? 'primary.main' : 'divider', bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.06) : 'background.paper'), transition: 'border-color .15s, background-color .15s',
              }}
            >
              <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ width: '100%' }}>
                <Box sx={{ width: 18, height: 18, mt: 0.25, borderRadius: '50%', border: '2px solid', borderColor: on ? 'primary.main' : 'text.disabled', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                  {on && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main' }} />}
                </Box>
                <Box>
                  <Typography variant="body2" fontWeight={800}>{o.label}</Typography>
                  {o.help && <Typography variant="caption" color="text.secondary">{o.help}</Typography>}
                </Box>
              </Stack>
            </ButtonBase>
          </Grid>
        );
      })}
    </Grid>
  );
}

function Field({ form, setForm, name, label, help, unit, type = 'number', select = false, disabled, xs = 12, sm = 6 }) {
  return (
    <Grid item xs={xs} sm={sm}>
      <TextField
        fullWidth size="small" label={label} type={select ? undefined : type} select={select} value={form[name] ?? ''} disabled={disabled}
        onChange={(e) => setForm((s) => ({ ...s, [name]: e.target.value }))} helperText={help} sx={pageFieldSx}
        InputProps={unit ? { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> } : undefined}
      >
        {select && CURRENCY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
      </TextField>
    </Grid>
  );
}

// Images saved locally are served by the API; prefix its origin when the API is elsewhere.
const imageSrc = (url) => (!url ? null : /^https?:/i.test(url) ? url : `${String(baseURL).replace(/\/api\/?$/, '')}${url}`);

/** Upload, preview, replace or remove the signature / stamp printed on invoices. */
/* ── Invoice design: Airy or Ribbon, with small mock-ups and a sample PDF ── */
const INVOICE_DESIGNS = [
  { key: 'AIRY', name: 'Airy', blurb: 'White and light: a slim colour strip, the amount due in a soft card, thin lines.' },
  { key: 'RIBBON', name: 'Ribbon', blurb: 'Bold and playful: a colour header with bubbles, floating cards, pill rows and a wave.' },
];

function DesignMock({ design, color }) {
  const line = (w, o = 0.14) => <Box sx={{ height: 4, width: w, borderRadius: 2, bgcolor: alpha('#111827', o) }} />;
  if (design === 'RIBBON') {
    return (
      <Box sx={{ position: 'relative', height: 132, p: 0.75, bgcolor: '#fff', borderRadius: '10px', overflow: 'hidden' }}>
        <Box sx={{ position: 'relative', height: 40, borderRadius: '9px', bgcolor: color, overflow: 'hidden' }}>
          <Box sx={{ position: 'absolute', right: -10, top: -14, width: 40, height: 40, borderRadius: '50%', bgcolor: alpha('#fff', 0.14) }} />
          <Box sx={{ position: 'absolute', left: 8, top: 9, height: 5, width: 42, borderRadius: 2, bgcolor: alpha('#fff', 0.9) }} />
          <Box sx={{ position: 'absolute', left: 8, top: 19, height: 3, width: 30, borderRadius: 2, bgcolor: alpha('#fff', 0.5) }} />
        </Box>
        <Stack direction="row" spacing={0.5} sx={{ mt: -1.25, px: 0.5, position: 'relative' }}>
          {[1.6, 1, 1].map((f, i) => <Box key={i} sx={{ flex: f, height: 18, borderRadius: '6px', bgcolor: '#fff', boxShadow: `0 2px 0 ${alpha(color, 0.18)}`, border: `1px solid ${alpha(color, 0.15)}` }} />)}
        </Stack>
        <Stack spacing={0.5} sx={{ mt: 0.75 }}>
          {[0, 1, 2].map((i) => (
            <Stack key={i} direction="row" alignItems="center" spacing={0.5} sx={{ height: 11, px: 0.5, borderRadius: '6px', bgcolor: i % 2 ? '#fff' : alpha(color, 0.08), border: i % 2 ? `1px solid ${alpha(color, 0.12)}` : 0 }}>
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: color }} />{line('40%')}
            </Stack>
          ))}
        </Stack>
        <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 12, bgcolor: color, borderTopLeftRadius: '60% 10px', borderTopRightRadius: '40% 8px' }} />
      </Box>
    );
  }
  return (
    <Box sx={{ position: 'relative', height: 132, bgcolor: '#fff', borderRadius: '10px', overflow: 'hidden', borderTop: `4px solid ${color}`, p: 1 }}>
      <Stack direction="row" justifyContent="space-between">
        <Stack spacing={0.5}>{line(42, 0.5)}{line(30)}{line(36)}</Stack>
        <Stack spacing={0.5} alignItems="flex-end">{line(34, 0.6)}<Box sx={{ height: 4, width: 26, borderRadius: 2, bgcolor: color }} /></Stack>
      </Stack>
      <Stack direction="row" spacing={0.75} sx={{ mt: 1 }}>
        <Stack spacing={0.5} sx={{ flex: 1 }}>{line('60%', 0.35)}{line('70%')}</Stack>
        <Box sx={{ flex: 1, height: 22, borderRadius: '6px', bgcolor: alpha(color, 0.08), borderLeft: `3px solid ${color}` }} />
      </Stack>
      <Stack spacing={0.6} sx={{ mt: 1 }}>
        {[0, 1, 2].map((i) => <Box key={i} sx={{ pb: 0.5, borderBottom: '1px solid', borderColor: alpha('#111827', 0.08) }}>{line(`${70 - i * 8}%`)}</Box>)}
      </Stack>
      <Box sx={{ position: 'absolute', right: 8, bottom: 8, height: 9, width: 54, borderRadius: 5, bgcolor: color }} />
    </Box>
  );
}

function InvoiceDesignPicker({ value, onChange, disabled }) {
  const theme = useTheme();
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);
  const chosen = value || 'AIRY';
  const preview = async (design) => {
    setBusy(design);
    // Open the tab now (a later window.open after the download is treated as a pop-up).
    const tab = window.open('', '_blank');
    try {
      const { data } = await api.get('/finance/settings/invoice-preview', { params: { design }, responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
      if (tab) tab.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      toast.error(errorText(e, 'Could not build the sample invoice'));
    } finally { setBusy(null); }
  };
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="body2" sx={{ fontWeight: 800, mb: 0.25 }}>Invoice design</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.25 }}>
        How every customer invoice PDF looks. Both use your company colour, logo, bank details, signature and stamp.
      </Typography>
      <Grid container spacing={1.5}>
        {INVOICE_DESIGNS.map((d) => {
          const on = chosen === d.key;
          return (
            <Grid item xs={12} sm={6} key={d.key}>
              <Card variant="outlined" sx={{ borderRadius: '14px', borderWidth: on ? 2 : 1, borderColor: on ? 'primary.main' : 'divider', bgcolor: on ? alpha(theme.palette.primary.main, 0.04) : 'background.paper', transition: 'border-color .15s' }}>
                <ButtonBase
                  disabled={disabled}
                  onClick={() => onChange(d.key)}
                  aria-pressed={on}
                  aria-label={`Use the ${d.name} invoice design`}
                  sx={{ display: 'flex', alignItems: 'stretch', gap: 1.5, p: 1.25, width: '100%', textAlign: 'left', borderRadius: '14px' }}
                >
                  <Box sx={{ width: 104, flexShrink: 0, p: 0.5, borderRadius: '12px', bgcolor: alpha(theme.palette.text.primary, 0.05) }}>
                    <DesignMock design={d.key} color={theme.palette.primary.main} />
                  </Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <Typography variant="body2" sx={{ fontWeight: 800 }}>{d.name}</Typography>
                      {on && <CheckIcon color="primary" sx={{ fontSize: 18 }} />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>{d.blurb}</Typography>
                  </Box>
                </ButtonBase>
                <Box sx={{ px: 1.25, pb: 1.25, display: 'flex', justifyContent: 'flex-end' }}>
                  <Button size="small" variant="text" onClick={() => preview(d.key)} disabled={busy === d.key} sx={{ textTransform: 'none', fontWeight: 700 }}>
                    {busy === d.key ? 'Building…' : 'Preview PDF'}
                  </Button>
                </Box>
              </Card>
            </Grid>
          );
        })}
      </Grid>
    </Box>
  );
}

function InvoiceImage({ kind, label, hint, url, disabled, onChange }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const upload = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/i.test(file.type)) { toast.error('Use a PNG or JPG image'); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post(`/finance/settings/invoice-image?kind=${kind}`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      onChange(data.data);
      toast.success(`${label} saved`);
    } catch (e) { toast.error(errorText(e, `Could not save the ${label.toLowerCase()}`)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      const key = kind === 'signature' ? 'invoiceSignatureUrl' : 'invoiceStampUrl';
      const { data } = await api.put('/finance/settings', { [key]: null }, { _silent: true });
      onChange(data.data);
      toast.success(`${label} removed`);
    } catch (e) { toast.error(errorText(e, 'Could not remove it')); } finally { setBusy(false); }
  };
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: '1px dashed', borderColor: 'divider', minHeight: 92 }}>
      <Box sx={{ width: kind === 'stamp' ? 72 : 130, height: 72, flexShrink: 0, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), overflow: 'hidden' }}>
        {url ? <Box component="img" src={imageSrc(url)} alt={label} sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <Typography variant="caption" color="text.disabled">No {label.toLowerCase()}</Typography>}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={800}>{label}</Typography>
        <Typography variant="caption" color="text.secondary" display="block">{hint}</Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
          <Button component="label" size="small" variant="outlined" disabled={disabled || busy} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}>
            {busy ? 'Saving…' : url ? 'Replace' : 'Upload'}
            <input hidden type="file" accept="image/png,image/jpeg" aria-label={`Upload ${label.toLowerCase()}`} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          </Button>
          {url && <Button size="small" color="error" disabled={disabled || busy} onClick={remove} sx={{ textTransform: 'none', fontWeight: 700 }}>Remove</Button>}
        </Stack>
      </Box>
    </Stack>
  );
}

function SubHead({ icon: Icon, title, text }) {
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 1.25 }}>
      <Icon sx={{ fontSize: 18, color: 'text.secondary', mt: 0.25 }} />
      <Box>
        <Typography variant="body2" fontWeight={800}>{title}</Typography>
        {text && <Typography variant="caption" color="text.secondary">{text}</Typography>}
      </Box>
    </Stack>
  );
}

export default function FinanceSettings() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const role = user?.role;
  const settings = useApiData('/finance/settings');
  const periods = useApiData('/finance/periods');
  const categories = useApiData('/finance/expense-categories');
  const [tab, setTab] = useState('money');
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reopening, setReopening] = useState(null);
  const [closing, setClosing] = useState(null);
  const [category, setCategory] = useState(null);
  const [q, setQ] = useState('');
  const { period, setPeriod, params } = usePeriod('last');
  useEffect(() => {
    if (settings.data?.settings && !form) { setForm(settings.data.settings); setSaved(settings.data.settings); }
  }, [settings.data, form]);
  const canEdit = SETTINGS_ROLES.includes(role);
  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.put('/finance/settings', form, { _silent: true });
      setForm(data.data);
      setSaved(data.data);
      toast.success('Finance settings saved');
    } catch (e) { toast.error(errorText(e, 'Could not save settings')); } finally { setSaving(false); }
  };

  const close = async (p, force = false) => {
    try {
      await api.post(`/finance/periods/${p.period}/close`, { force }, { _silent: true });
      toast.success(`${monthName(p.period)} closed`);
      setClosing(null);
      periods.refresh();
    } catch (e) {
      const blockers = e.response?.data?.details?.blockers;
      if (e.response?.status === 409 && blockers && !force) setClosing({ ...p, blockers });
      else toast.error(errorText(e, 'Could not close the period'));
    }
  };

  const plist = periods.data || [];
  const openCount = plist.filter((p) => p.status !== 'CLOSED').length;
  const lastClosed = plist.find((p) => p.status === 'CLOSED');
  const cats = categories.data?.categories || [];
  const needle = q.trim().toLowerCase();
  const shownCats = cats.filter((r) => !needle || `${r.label} ${r.code}`.toLowerCase().includes(needle));
  const f = form || {};
  const fieldProps = { form: f, setForm, disabled: !canEdit };
  const paymentCharges = f.paymentRequestCharges || [];
  const setCharges = (paymentRequestCharges) => setForm((current) => ({ ...current, paymentRequestCharges }));
  const editCharge = (index, field, value) => setCharges(paymentCharges.map((charge, i) => i === index ? { ...charge, [field]: value } : charge));
  const TABS = [
    ['money', 'Money & approvals', MoneyIcon],
    ['payment-charges', 'Payment charges', MoneyIcon],
    ['costing', 'Trip costing', RouteIcon],
    ['categories', `Expense categories (${cats.length})`, CategoryIcon],
    ['periods', 'Periods', CalendarIcon],
    ['reports', 'Reports & export', ReportIcon],
  ];

  return (
    <Deck label="Finance settings" loading={settings.loading && !settings.data}>
      <PageHeader
        icon={SettingsIcon}
        title="Finance Settings"
        subtitle="Trip budget rates, approval limits, expense categories, period close and accounting export."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => { settings.refresh(); periods.refresh(); categories.refresh(); }} disabled={settings.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            {canEdit && <Button variant="contained" startIcon={<SaveIcon />} onClick={save} disabled={saving || !dirty} sx={actionButtonSx}>{saving ? 'Saving…' : 'Save changes'}</Button>}
          </>
        )}
      />

      {settings.error && <Alert severity="error" sx={{ mb: 2 }}>{settings.error}</Alert>}
      {!canEdit && <Alert severity="info" sx={{ mb: 2 }}>You can view these settings. Only the Finance Manager or CFO can change them.</Alert>}

      {/* At a glance */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: MoneyIcon, color: theme.palette.primary.main, label: 'Reporting currency', value: saved?.reportingCurrency || '—', foot: <Typography variant="caption" color="text.secondary">{saved?.taxRatePct ? `${saved.taxRatePct}% invoice tax` : 'no default tax'} · {saved?.defaultPaymentTermsDays ?? '—'} day terms</Typography> },
          { icon: GasIcon, color: '#f59e0b', label: 'Approved fuel rate', value: saved?.fuelPricePerLitre ? fmt(saved.fuelPricePerLitre) : '—', prefix: saved?.fuelPricePerLitre ? saved?.fuelPriceCurrency : undefined, foot: <Typography variant="caption" color="text.secondary">{saved?.fuelPriceSource === 'SETTING' ? 'used to cost trips' : 'trips use the 30-day average'}</Typography> },
          { icon: ApprovalIcon, color: theme.palette.error.main, label: 'Management approval above', value: saved?.approvalThreshold ? fmt(saved.approvalThreshold) : '—', prefix: saved?.approvalThreshold ? saved?.approvalThresholdCurrency : undefined, foot: <Typography variant="caption" color="text.secondary">budget tolerance {saved?.budgetTolerancePct ?? 0}%</Typography> },
          { icon: CalendarIcon, color: theme.palette.success.main, label: 'Open months', value: fmt(openCount), foot: <Typography variant="caption" color="text.secondary">{lastClosed ? `last closed ${monthName(lastClosed.period)}` : 'none closed yet'}</Typography> },
        ].map((k) => <Grid item xs={12} sm={6} lg={3} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      <SegmentTabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'payment-charges' && form && (
        <Panel icon={MoneyIcon} title="Payment charges" hint="Set the rates applicants can use on payment requests, including any additional charges."
          action={canEdit && <Button startIcon={<AddIcon />} disabled={paymentCharges.length >= 200}
            onClick={() => setCharges([...paymentCharges, { code: '', label: '', amount: '', currency: f.reportingCurrency || 'TZS', basis: 'ONCE' }])}>Add charge</Button>}>
          <Stack spacing={1.5}>
            {!paymentCharges.length && <Typography color="text.secondary">No payment charges have been set up for this company.</Typography>}
            {paymentCharges.map((charge, index) => (
              <Box key={index} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                <Grid container spacing={1.5} alignItems="center">
                  {[
                    ['code', 'Charge code', 2], ['label', 'Charge name', 3], ['amount', 'Rate', 2],
                    ['currency', 'Currency', 2, CURRENCY_OPTIONS.map((o) => [o.value, o.label])], ['basis', 'Charge basis', 2, CHARGE_BASES],
                  ].map(([field, label, width, options]) => (
                    <Grid item xs={6} md={width} key={field}>
                      <TextField fullWidth size="small" required disabled={!canEdit} label={label} select={!!options}
                        sx={pageFieldSx} type={field === 'amount' ? 'number' : undefined} value={charge[field]}
                        onChange={(e) => editCharge(index, field, e.target.value)}>
                        {options?.map(([value, name]) => <MenuItem key={value} value={value}>{name}</MenuItem>)}
                      </TextField>
                    </Grid>
                  ))}
                  {canEdit && <Grid item xs={6} md={1}>
                    <IconButton aria-label={`Remove ${charge.label || 'charge'}`} onClick={() => setCharges(paymentCharges.filter((_, i) => i !== index))}><DeleteIcon /></IconButton>
                  </Grid>}
                </Grid>
              </Box>
            ))}
          </Stack>
        </Panel>
      )}

      {tab === 'money' && form && (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={6}>
            <Panel icon={MoneyIcon} title="Currency, invoices & tax">
              <Grid container spacing={1.75}>
                <Field {...fieldProps} name="reportingCurrency" label="Reporting currency" select help="Default currency for dashboards and reports" />
                <Field {...fieldProps} name="invoicePrefix" label="Invoice number prefix" type="text" help="e.g. INV → INV-2611-001" />
                <Field {...fieldProps} name="defaultPaymentTermsDays" label="Default payment terms" unit="days" help="For invoices and supplier bills" />
                <Field {...fieldProps} name="taxRatePct" label="Default invoice tax" unit="%" />
              </Grid>
            </Panel>
          </Grid>
          <Grid item xs={12}>
            <Panel icon={MoneyIcon} title="Invoice letterhead & payment details">
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                Printed on every customer invoice PDF. The company name, logo, address, phone, email and website come from the company record (Settings → Company).
              </Typography>
              <InvoiceDesignPicker value={form.invoiceDesign} disabled={!canEdit} onChange={(invoiceDesign) => setForm((st) => ({ ...st, invoiceDesign }))} />
              <Grid container spacing={1.75}>
                <Field {...fieldProps} name="invoiceTin" label="Company TIN / VAT number" type="text" sm={4} />
                <Field {...fieldProps} name="invoiceBankName" label="Bank" type="text" sm={4} help="e.g. NMB Bank PLC" />
                <Field {...fieldProps} name="invoiceAccountName" label="Account name" type="text" sm={4} help="Defaults to the company name" />
                <Field {...fieldProps} name="invoiceAccountNumber" label="Account number" type="text" sm={4} />
                <Field {...fieldProps} name="invoiceBankBranch" label="Branch" type="text" sm={4} />
                <Field {...fieldProps} name="invoiceSwiftCode" label="SWIFT code" type="text" sm={4} />
                <Field {...fieldProps} name="invoiceSignatoryName" label="Signed by (name)" type="text" sm={6} help="Printed under the signature, e.g. Asha Mussa" />
                <Field {...fieldProps} name="invoiceSignatoryTitle" label="Title" type="text" sm={6} help="e.g. Finance Manager" />
                <Grid item xs={12} sm={6}>
                  <InvoiceImage kind="signature" label="Signature" hint="A scan of the signature, PNG with a transparent background looks best" url={form.invoiceSignatureUrl} disabled={!canEdit} onChange={(data) => { setForm((st) => ({ ...st, invoiceSignatureUrl: data.invoiceSignatureUrl })); setSaved((st) => ({ ...st, invoiceSignatureUrl: data.invoiceSignatureUrl })); }} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <InvoiceImage kind="stamp" label="Company stamp" hint="The round company stamp, PNG with a transparent background" url={form.invoiceStampUrl} disabled={!canEdit} onChange={(data) => { setForm((st) => ({ ...st, invoiceStampUrl: data.invoiceStampUrl })); setSaved((st) => ({ ...st, invoiceStampUrl: data.invoiceStampUrl })); }} />
                </Grid>
                <Grid item xs={12}>
                  <Typography variant="caption" color="text.secondary">
                    The signature and stamp print only on approved invoices, never on drafts. Every invoice also carries a QR code that opens it for the customer.
                  </Typography>
                  <FormControlLabel
                    sx={{ display: 'flex', mt: 0.5 }}
                    control={<Switch size="small" checked={form.invoiceAutoStamp !== false} disabled={!canEdit} onChange={(e) => setForm((st) => ({ ...st, invoiceAutoStamp: e.target.checked }))} />}
                    label={<Typography variant="body2">No stamp uploaded? Draw a round stamp with the company name and country on approved invoices</Typography>}
                  />
                </Grid>
                <Grid item xs={12}>
                  <TextField
                    fullWidth size="small" multiline minRows={3} label="Terms printed on invoices" value={form.invoiceTerms ?? ''} sx={pageFieldSx} disabled={!canEdit}
                    onChange={(e) => setForm((st) => ({ ...st, invoiceTerms: e.target.value }))}
                    helperText="One per line, e.g. Any queries should be raised within 7 days of receipt."
                  />
                </Grid>
              </Grid>
            </Panel>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Panel icon={ApprovalIcon} title="Approvals & budgets">
              <Grid container spacing={1.75}>
                <Field {...fieldProps} name="approvalThreshold" label="Management approval above" sm={8} help="Larger amounts need CFO / CEO approval" />
                <Field {...fieldProps} name="approvalThresholdCurrency" label="Currency" select sm={4} />
                <Field {...fieldProps} name="budgetTolerancePct" label="Budget tolerance" unit="%" help="Overspend beyond this raises an alert" />
              </Grid>
              <Box sx={{ mt: 2, p: 1.5, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.info.main, 0.07) }}>
                <Typography variant="caption" color="text.secondary">
                  Whoever submits an expense, bill or invoice cannot verify or approve it themselves. Above the threshold only the CFO or CEO can approve.
                </Typography>
              </Box>
            </Panel>
          </Grid>
        </Grid>
      )}

      {tab === 'costing' && form && (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={6}>
            <Panel icon={GasIcon} title="Fuel">
              <SubHead icon={GasIcon} title="Fuel price used when a trip is costed" />
              <OptionTiles
                disabled={!canEdit}
                value={f.fuelPriceSource || 'RECENT'}
                onChange={(v) => setForm((s) => ({ ...s, fuelPriceSource: v }))}
                options={[
                  { value: 'RECENT', label: 'Average paid, last 30 days', help: 'Follows what the fleet actually pays' },
                  { value: 'SETTING', label: 'The approved fuel rate', help: 'A fixed rate set by Finance' },
                ]}
              />
              <Grid container spacing={1.75} sx={{ mt: 0.5 }}>
                <Field {...fieldProps} name="fuelPricePerLitre" label="Approved fuel rate" unit="per L" sm={8} help="Costs each trip’s fuel allocation" />
                <Field {...fieldProps} name="fuelPriceCurrency" label="Currency" select sm={4} />
              </Grid>
            </Panel>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Panel icon={RouteIcon} title="Trip estimate & allocation">
              <SubHead icon={HistoryIcon} title="Learning from past trips" text="Costs seen often enough on similar past trips are added to a new trip’s estimate." />
              <Grid container spacing={1.75} sx={{ mb: 2 }}>
                <Field {...fieldProps} name="historyDays" label="History to look back over" unit="days" />
                <Field {...fieldProps} name="historyMinFrequencyPct" label="Include a cost seen on at least" unit="% of trips" />
              </Grid>
              <SubHead icon={ShieldIcon} title="Contingencies" text="Workshop emergencies and fines from history." />
              <OptionTiles
                disabled={!canEdit}
                value={f.includeContingencies === false ? 'NO' : 'YES'}
                onChange={(v) => setForm((s) => ({ ...s, includeContingencies: v === 'YES' }))}
                options={[{ value: 'YES', label: 'Include in the estimate' }, { value: 'NO', label: 'Leave out' }]}
              />
              <Box sx={{ mt: 2 }}>
                <SubHead icon={WorkshopIcon} title="General maintenance on trips" text="Workshop costs not linked to a trip." />
                <OptionTiles
                  disabled={!canEdit}
                  value={f.workshopAllocation || 'NONE'}
                  onChange={(v) => setForm((s) => ({ ...s, workshopAllocation: v }))}
                  options={[
                    { value: 'NONE', label: 'Keep on the truck', help: 'Default; trips carry only their own repairs' },
                    { value: 'DISTANCE', label: 'Spread over trips by km', help: 'Each trip takes a share of the truck’s maintenance' },
                  ]}
                />
              </Box>
            </Panel>
          </Grid>
        </Grid>
      )}

      {tab === 'categories' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1 }}>
              <CategoryIcon sx={{ color: 'primary.main' }} />
              <Box>
                <Typography fontWeight={850} sx={{ fontSize: 16 }}>Trip expense categories</Typography>
                <Typography variant="caption" color="text.secondary">What drivers and operations can raise on a trip, and where each one is reported.</Typography>
              </Box>
            </Stack>
            <TextField
              size="small" placeholder="Search categories" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 220 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
            {canEdit && <Button variant="contained" startIcon={<AddIcon />} sx={actionButtonSx} onClick={() => setCategory({ code: '', label: '', baseCategory: 'OTHER', costGroup: 'OTHER', requiresReceipt: true, isActive: true, sortOrder: 500, isNew: true })}>Add category</Button>}
          </Stack>
          <ModernTable
            rowKey="code"
            rows={shownCats}
            noun="categories"
            onRowClick={canEdit ? (r) => setCategory({ ...r }) : undefined}
            empty="No categories."
            columns={[
              { key: 'label', label: 'Category', render: (r) => <Box><Typography fontSize="inherit" fontWeight={800}>{r.label}</Typography><Typography variant="caption" color="text.secondary">{r.code}</Typography></Box> },
              {
                key: 'costGroup',
                label: 'Reports under',
                render: (r) => (
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: GROUP_COLOUR[r.costGroup] || '#94a3b8' }} />
                    <span>{COST_GROUPS[r.costGroup] || r.costGroup}</span>
                  </Stack>
                ),
              },
              { key: 'requiresReceipt', label: 'Receipt', render: (r) => (r.requiresReceipt ? <Typography variant="caption" fontWeight={700} color="warning.dark">Required</Typography> : <Typography variant="caption" color="text.secondary">Optional</Typography>) },
              {
                key: 'isActive',
                label: 'Status',
                render: (r) => (
                  <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, color: r.isActive ? 'success.dark' : 'text.secondary', bgcolor: (t) => (r.isActive ? alpha(t.palette.success.main, 0.12) : alpha(t.palette.text.primary, 0.06)) }}>
                    {r.isActive ? 'Active' : 'Retired'}
                  </Box>
                ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'periods' && (
        <>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 2, color: 'text.secondary' }}>
            <LockIcon sx={{ fontSize: 16 }} />
            <Typography variant="caption">A closed month accepts no new or changed entries. Corrections go into an open month; only the CFO can reopen a closed one.</Typography>
          </Stack>
          {periods.error && <Alert severity="warning" sx={{ mb: 2 }}>{periods.error}</Alert>}
          {periods.loading && !periods.data && <TableRowsShimmer cols={4} rows={4} />}
          <Grid container spacing={1.5}>
            {plist.map((p, i) => {
              const closed = p.status === 'CLOSED';
              const current = i === 0;
              const b = p.blockers || {};
              const tone = closed ? 'success' : b.total ? 'warning' : 'info';
              return (
                <Grid item xs={12} sm={6} md={4} lg={3} key={p.period}>
                  <Card sx={{ ...cardSx, p: 2, height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', ...(current ? { borderColor: 'primary.main' } : {}) }}>
                    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
                      <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
                        {closed ? <LockIcon fontSize="small" /> : <OpenIcon fontSize="small" />}
                      </Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography fontWeight={850} noWrap>{monthName(p.period)}</Typography>
                        <Typography variant="caption" color="text.secondary">{current ? 'Current month' : closed ? `Closed ${fmtDate(p.closedAt)}` : 'Open'}</Typography>
                      </Box>
                    </Stack>
                    <Box sx={{ flex: 1, mb: 1.25 }}>
                      {closed ? (
                        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'success.main' }}><CheckIcon sx={{ fontSize: 16 }} /><Typography variant="caption" fontWeight={700}>Locked</Typography></Stack>
                      ) : b.total ? (
                        <Stack spacing={0.25}>
                          <Typography variant="caption" fontWeight={800} color="warning.dark">{b.total} item{b.total === 1 ? '' : 's'} still pending</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {[b.pendingExpenses ? `${b.pendingExpenses} expenses` : null, b.pendingBills ? `${b.pendingBills} bills` : null, b.unissuedInvoices ? `${b.unissuedInvoices} invoices` : null, b.pendingJournals ? `${b.pendingJournals} journals` : null].filter(Boolean).join(' · ')}
                          </Typography>
                        </Stack>
                      ) : (
                        <Typography variant="caption" color="text.secondary">{current ? 'Closes after the month ends' : 'Review the G/L before closing'}</Typography>
                      )}
                    </Box>
                    {!closed && !current && CLOSE_ROLES.includes(role) && (
                      <Button size="small" variant={b.total ? 'outlined' : 'contained'} startIcon={<LockIcon />} onClick={() => close(p)} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>
                        Close month
                      </Button>
                    )}
                    {closed && REOPEN_ROLES.includes(role) && (
                      <Button size="small" color="warning" startIcon={<OpenIcon />} onClick={() => setReopening(p)} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800 }}>Reopen</Button>
                    )}
                  </Card>
                </Grid>
              );
            })}
          </Grid>
        </>
      )}

      {tab === 'reports' && (
        <>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
            <PresetPills period={period} setPeriod={setPeriod} />
            <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
            <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
          </Stack>
          <Card sx={{ ...cardSx, p: 2.25, mb: 2, bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.045 : 0.1), borderColor: (t) => alpha(t.palette.primary.main, 0.2) }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
              <Box sx={{ width: 44, height: 44, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), flexShrink: 0 }}><BookIcon /></Box>
              <Box sx={{ flex: 1 }}>
                <Typography fontWeight={850}>Accounting export</Typography>
                <Typography variant="body2" color="text.secondary">Export invoices, receipts, supplier bills, payments and expenses for import into your accounting system.</Typography>
              </Box>
              <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => downloadExport('accounting', params, toast)} sx={actionButtonSx}>Export for accounting</Button>
            </Stack>
          </Card>
          <Grid container spacing={1.5}>
            {REPORTS.map(([kind, label, help]) => (
              <Grid item xs={12} sm={6} md={4} lg={3} key={kind}>
                <ButtonBase onClick={() => downloadExport(kind, params, toast)} sx={{ width: '100%', height: '100%', borderRadius: '14px', textAlign: 'left' }}>
                  <Card sx={{ ...cardSx, p: 1.75, width: '100%', height: '100%', boxSizing: 'border-box', transition: 'border-color .15s', '&:hover': { borderColor: 'primary.main' } }}>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}><ReportIcon fontSize="small" /></Box>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800}>{label}</Typography>
                        <Typography variant="caption" color="text.secondary">{help}</Typography>
                      </Box>
                      <DownloadIcon fontSize="small" sx={{ color: 'text.secondary' }} />
                    </Stack>
                  </Card>
                </ButtonBase>
              </Grid>
            ))}
          </Grid>
        </>
      )}

      {/* Unsaved changes */}
      {dirty && canEdit && ['money', 'costing', 'payment-charges'].includes(tab) && (
        <Card sx={{ ...cardSx, position: 'sticky', bottom: 16, mt: 2.5, p: 1.5, px: 2.25, zIndex: 5, boxShadow: '0 8px 28px rgba(16,24,40,.18)' }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main' }} />
            <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>You have unsaved changes</Typography>
            <Button onClick={() => setForm(saved)} sx={{ textTransform: 'none', fontWeight: 700 }}>Discard</Button>
            <Button variant="contained" startIcon={<SaveIcon />} onClick={save} disabled={saving} sx={{ ...actionButtonSx, height: 36 }}>{saving ? 'Saving…' : 'Save changes'}</Button>
          </Stack>
        </Card>
      )}

      <FormDialog
        open={!!category}
        title={category?.isNew ? 'New expense category' : `Edit ${category?.label || ''}`}
        initial={category || {}}
        fields={[
          ...(category?.isNew ? [{ name: 'code', label: 'Code (e.g. ESCORT)', required: true, xs: 6 }] : []),
          { name: 'label', label: 'Label', required: true, xs: category?.isNew ? 6 : 12 },
          { name: 'costGroup', label: 'Reports under', type: 'select', options: COST_GROUP_OPTIONS, required: true, xs: 6 },
          { name: 'baseCategory', label: 'Fleet base category', type: 'select', options: (categories.data?.baseCategories || []).map((b) => ({ value: b, label: b.replace(/_/g, ' ').toLowerCase() })), required: true, xs: 6, help: 'Keeps older Fleet screens and reports working' },
          { name: 'sortOrder', label: 'Order', type: 'number', xs: 4 },
          { name: 'requiresReceipt', label: 'Receipt required', type: 'switch', xs: 4 },
          { name: 'isActive', label: 'Active', type: 'switch', xs: 4 },
        ]}
        onClose={() => setCategory(null)}
        onSubmit={async (v) => { await api.put(`/finance/expense-categories/${encodeURIComponent(v.code)}`, v, { _silent: true }); toast.success('Category saved'); categories.refresh(); }}
      />
      <Dialog open={!!closing} onClose={() => setClosing(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '20px' } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>Close {closing ? monthName(closing.period) : ''}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Review these items before closing. A forced close leaves them pending until the period is reopened or corrections are recorded in an open period.</Typography>
          {[['pendingExpenses', 'Expenses awaiting approval'], ['pendingBills', 'Supplier bills awaiting approval'], ['unissuedInvoices', 'Invoices not yet issued'], ['pendingJournals', 'Journals awaiting approval'], ['unpostedGlDocuments', 'Documents awaiting G/L posting']].map(([k, label]) => (
            <Stack key={k} direction="row" justifyContent="space-between" sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography variant="body2">{label}</Typography>
              <Typography variant="body2" fontWeight={800} color={closing?.blockers?.[k] ? 'warning.dark' : 'text.secondary'}>{closing?.blockers?.[k] || 0}</Typography>
            </Stack>
          ))}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setClosing(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" color="warning" startIcon={<LockIcon />} onClick={() => close(closing, true)} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>Close anyway</Button>
        </DialogActions>
      </Dialog>
      <ReasonDialog
        open={!!reopening}
        title={`Reopen ${reopening ? monthName(reopening.period) : ''}`}
        confirmLabel="Reopen"
        onClose={() => setReopening(null)}
        onConfirm={(reason) => api.post(`/finance/periods/${reopening.period}/reopen`, { reason }, { _silent: true }).then(() => { toast.success('Period reopened'); periods.refresh(); })}
      />
    </Deck>
  );
}
