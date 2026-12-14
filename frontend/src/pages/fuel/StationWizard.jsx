/*
 * Add / edit a petrol station in five short steps: station details, payment,
 * contract & fuel, contacts, then a review before saving.
 */
import { useState } from 'react';
import {
  Autocomplete, Box, Button, ButtonBase, IconButton, InputAdornment, MenuItem, Radio, RadioGroup, FormControlLabel, Rating, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { Dialog } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import GasIcon from '@mui/icons-material/LocalGasStationRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import TagIcon from '@mui/icons-material/SellOutlined';
import GpsIcon from '@mui/icons-material/MyLocationRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import BackIcon from '@mui/icons-material/ArrowBackRounded';
import CreditIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import VoucherIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import ContractIcon from '@mui/icons-material/HistoryEduOutlined';
import ContactIcon from '@mui/icons-material/ContactPhoneOutlined';
import ReviewIcon from '@mui/icons-material/FactCheckOutlined';
import PayIcon from '@mui/icons-material/AccountBalanceOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import FileIcon from '@mui/icons-material/DescriptionOutlined';
import OpenIcon from '@mui/icons-material/OpenInNewRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import MailIcon from '@mui/icons-material/MailOutlineRounded';
import { MoneyField } from '../../components/common/MoneyField.jsx';
import { PickDate } from '../../components/common/DatePickers.jsx';
import { clearStationOptions } from '../../components/fleet/StationPicker.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS } from '../finance/_ui.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { TERM_LABEL, cap, errorText, fmt, fmtDate } from './_fuelUi.jsx';
import { alertDaysText, contractAlertDays, longerThanMonth } from './stationPricing.js';

const KINDS = ['DIESEL', 'PETROL', 'GAS'];
const BRANDS = ['Puma', 'TotalEnergies', 'Oryx', 'Lake Oil', 'GBP', 'Mount Meru', 'Camel Oil', 'Moil', 'Engen', 'Vivo Energy', 'Rubis'];
const COUNTRIES = [['Tanzania', 'TZ'], ['Kenya', 'KE'], ['Uganda', 'UG'], ['Rwanda', 'RW'], ['Burundi', 'BI'], ['Zambia', 'ZM'], ['Malawi', 'MW'], ['DR Congo', 'CD'], ['Mozambique', 'MZ'], ['South Africa', 'ZA']];
const TZ_REGIONS = ['Arusha', 'Dar es Salaam', 'Dodoma', 'Geita', 'Iringa', 'Kagera', 'Katavi', 'Kigoma', 'Kilimanjaro', 'Lindi', 'Manyara', 'Mara', 'Mbeya', 'Morogoro', 'Mtwara', 'Mwanza', 'Njombe', 'Pwani', 'Rukwa', 'Ruvuma', 'Shinyanga', 'Simiyu', 'Singida', 'Songwe', 'Tabora', 'Tanga'];
const TERM_ICON = { CREDIT: CreditIcon, CASH: CashIcon, CARD: CardIcon, VOUCHER: VoucherIcon };
const TERM_HINT = { CREDIT: 'Fill now, pay later', CASH: 'Pay at the pump', CARD: 'Company fuel card', VOUCHER: 'Prepaid vouchers' };
const STEPS = [
  ['Station Details', 'Basic information about the petrol station.'],
  ['Payment', 'How we pay this station, and the credit it gives us.'],
  ['Contract & Fuel', 'The contract, the fuel sold here and the price agreed.'],
  ['Contacts', 'Who to call at the station.'],
  ['Review', 'Check everything before saving.'],
];
const STEP_ICON = [null, PayIcon, ContractIcon, ContactIcon, ReviewIcon];

export const emptyStation = { name: '', brand: '', country: 'Tanzania', region: '', town: '', address: '', gpsLat: '', gpsLng: '', paymentTerms: ['CASH'], defaultPaymentTerm: 'CASH', creditLimit: '', creditDays: '', accountNumber: '', currency: 'TZS', contractRef: '', contractStart: '', contractEnd: '', fuelTypes: ['DIESEL'], contacts: [], paymentDetails: '', rating: null, notes: '', isActive: true, agreedPrices: {}, priceMode: '' };
const day = (d) => (d ? String(d).slice(0, 10) : '');
const priceStrings = (m) => Object.fromEntries(Object.entries(m || {}).map(([k, p]) => [k, p?.pricePerLitre != null ? String(p.pricePerLitre) : '']));
const sizeText = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);

/* ── Little pieces ────────────────────────────────────────────────────────── */

const inputSx = {
  '& .MuiOutlinedInput-root': {
    borderRadius: '12px', bgcolor: 'background.paper', transition: 'box-shadow .15s ease',
    '&.Mui-focused': { boxShadow: (t) => `0 0 0 4px ${alpha(t.palette.primary.main, 0.12)}` },
  },
};
const icon = (Ic) => ({ startAdornment: <InputAdornment position="start"><Ic sx={{ fontSize: 20, color: 'text.secondary' }} /></InputAdornment> });

/** A label above its box, like the rest of the form. */
function Labelled({ label, required, children, hint }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 700, mb: 0.75, color: 'text.primary' }}>
        {label}{required && <Box component="span" sx={{ color: 'error.main', ml: 0.25 }}>*</Box>}
      </Typography>
      {children}
      {hint && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mt: 0.5 }}>{hint}</Typography>}
    </Box>
  );
}

function Text({ label, required, value, onChange, placeholder, start, type, multiline, minRows, hint }) {
  return (
    <Labelled label={label} required={required} hint={hint}>
      <TextField
        fullWidth size="small" value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} type={type} multiline={multiline} minRows={minRows}
        inputProps={{ 'aria-label': label }} InputProps={start ? icon(start) : undefined} sx={inputSx}
      />
    </Labelled>
  );
}

const Row = ({ cols = '1fr 1fr', children }) => <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: cols } }}>{children}</Box>;

/** A cute petrol station drawing for the first step. */
function StationArt() {
  return (
    <Box component="svg" viewBox="0 0 220 110" aria-hidden sx={{ width: { xs: 180, sm: 220 }, height: 'auto', display: 'block' }}>
      <defs>
        <linearGradient id="sw-roof" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8b7bf7" /><stop offset="1" stopColor="#6d5ae6" /></linearGradient>
        <linearGradient id="sw-pump" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#7c6cf2" /><stop offset="1" stopColor="#4f3fd1" /></linearGradient>
      </defs>
      <ellipse cx="110" cy="100" rx="105" ry="9" fill="#e6e1ff" />
      <circle cx="32" cy="92" r="14" fill="#ebe7ff" /><circle cx="48" cy="88" r="18" fill="#e4deff" />
      <circle cx="188" cy="90" r="16" fill="#ebe7ff" /><rect x="183" y="78" width="3" height="20" rx="1.5" fill="#cfc7ff" /><circle cx="185" cy="72" r="11" fill="#d9d2ff" />
      <path d="M44 22 L150 10 L176 22 L176 30 L44 30 Z" fill="url(#sw-roof)" />
      <rect x="44" y="30" width="132" height="5" rx="2" fill="#5a49d8" />
      <rect x="66" y="35" width="5" height="60" rx="2" fill="#5a49d8" /><rect x="150" y="35" width="5" height="60" rx="2" fill="#5a49d8" />
      <rect x="82" y="60" width="18" height="36" rx="4" fill="url(#sw-pump)" /><rect x="86" y="65" width="10" height="7" rx="1.5" fill="#d6d0ff" />
      <rect x="86" y="76" width="10" height="3" rx="1.5" fill="#a99ff8" /><path d="M100 70 q8 2 6 14" stroke="#4f3fd1" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <rect x="112" y="72" width="28" height="22" rx="5" fill="#4f3fd1" /><rect x="116" y="76" width="20" height="8" rx="2" fill="#c9c1ff" />
      <circle cx="119" cy="95" r="3.5" fill="#2a2170" /><circle cx="134" cy="95" r="3.5" fill="#2a2170" />
      <rect x="160" y="64" width="12" height="32" rx="3" fill="url(#sw-pump)" /><rect x="163" y="68" width="6" height="5" rx="1" fill="#d6d0ff" />
      <rect x="64" y="95" width="96" height="2.5" rx="1.25" fill="#2a2170" opacity=".85" />
    </Box>
  );
}

function StepArt({ step }) {
  if (step === 0) return <StationArt />;
  const Ic = STEP_ICON[step];
  return (
    <Box sx={{ position: 'relative', width: { xs: 150, sm: 200 }, height: 96, display: 'grid', placeItems: 'center' }} aria-hidden>
      <Box sx={{ position: 'absolute', left: 18, top: 18, width: 64, height: 64, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }} />
      <Box sx={{ position: 'absolute', right: 22, bottom: 6, width: 44, height: 44, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }} />
      <Box sx={{ position: 'relative', width: 72, height: 72, borderRadius: '20px', display: 'grid', placeItems: 'center', color: '#fff', background: 'linear-gradient(145deg, #8b7bf7, #5a49d8)', boxShadow: '0 14px 28px -12px rgba(90,73,216,.6)', transform: 'rotate(-6deg)' }}>
        <Ic sx={{ fontSize: 38 }} />
      </Box>
    </Box>
  );
}

function Stepper({ step, reached, onPick }) {
  return (
    <Stack direction="row" alignItems="flex-start" sx={{ px: { xs: 0, sm: 2 }, mb: 2.5 }}>
      {STEPS.map(([title], i) => {
        const done = i < step;
        const on = i === step;
        const can = i <= reached;
        return (
          <Stack key={title} direction="row" sx={{ flex: i === STEPS.length - 1 ? '0 0 auto' : 1, minWidth: 0 }} alignItems="flex-start">
            <ButtonBase onClick={() => can && onPick(i)} disabled={!can} aria-current={on ? 'step' : undefined} aria-label={`Step ${i + 1}: ${title}`} sx={{ flexDirection: 'column', gap: 0.75, borderRadius: '12px', px: 0.5, minWidth: { xs: 44, sm: 96 } }}>
              <Box sx={{
                width: 38, height: 38, borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: TYPE.body, transition: 'all .2s ease',
                ...(on || done
                  ? { bgcolor: 'primary.main', color: 'primary.contrastText', boxShadow: (t) => `0 0 0 5px ${alpha(t.palette.primary.main, on ? 0.16 : 0)}` }
                  : { border: '2px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.18), color: 'text.secondary', bgcolor: 'background.paper' }),
              }}
              >
                {done ? <CheckIcon sx={{ fontSize: 20 }} /> : i + 1}
              </Box>
              <Typography sx={{ display: { xs: on ? 'block' : 'none', sm: 'block' }, fontSize: TYPE.body, fontWeight: on ? 800 : 650, color: on ? 'primary.main' : 'text.secondary', whiteSpace: 'nowrap' }}>{title}</Typography>
            </ButtonBase>
            {i < STEPS.length - 1 && (
              <Box sx={{ flex: 1, height: 2, mt: '19px', mx: 0.5, borderRadius: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.12), overflow: 'hidden' }}>
                <Box sx={{ height: '100%', width: done ? '100%' : on ? '45%' : 0, bgcolor: 'primary.main', transition: 'width .3s ease' }} />
              </Box>
            )}
          </Stack>
        );
      })}
    </Stack>
  );
}

/** A choice tile (payment terms, fuel types). */
function Tile({ on, onClick, icon: Ic, title, hint, label }) {
  return (
    <ButtonBase
      onClick={onClick} role="checkbox" aria-checked={on} aria-label={label || title}
      sx={{
        justifyContent: 'flex-start', gap: 1.25, p: 1.5, borderRadius: '14px', textAlign: 'left', border: '1.5px solid', transition: 'all .15s ease',
        borderColor: on ? 'primary.main' : 'divider', bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.07) : t.palette.background.paper),
        '&:hover': { borderColor: 'primary.main' },
      }}
    >
      {Ic && <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: on ? 'primary.contrastText' : 'primary.main', bgcolor: (t) => (on ? t.palette.primary.main : alpha(t.palette.primary.main, 0.1)) }}><Ic sx={{ fontSize: 20 }} /></Box>}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800, fontSize: TYPE.body }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{hint}</Typography>}
      </Box>
      <Box sx={{ width: 20, height: 20, borderRadius: '6px', border: '2px solid', borderColor: on ? 'primary.main' : 'divider', bgcolor: on ? 'primary.main' : 'transparent', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        {on && <CheckIcon sx={{ fontSize: 15 }} />}
      </Box>
    </ButtonBase>
  );
}

function ReviewBlock({ title, onEdit, rows }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography sx={{ fontWeight: 800, fontSize: TYPE.cardTitle, flex: 1 }}>{title}</Typography>
        <Button size="small" onClick={onEdit} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px' }}>Edit</Button>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, columnGap: 2, rowGap: 0.75 }}>
        {rows.filter(([, val]) => val != null && val !== '').map(([k, val]) => (
          <Box key={k} sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{k}</Typography>
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, overflowWrap: 'anywhere' }}>{val}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/* ── The wizard ───────────────────────────────────────────────────────────── */

export default function StationWizard({ open, initial, onClose, onSaved, openContract }) {
  const { toast } = useToast();
  const [v, setV] = useState(emptyStation);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [lastOpen, setLastOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState(null); // a new signed contract to upload on save
  const [dropFile, setDropFile] = useState(false); // remove the stored one on save
  const editing = !!initial?.id;
  if (open !== lastOpen) {
    setLastOpen(open);
    setFile(null); setDropFile(false); setStep(0); setReached(editing ? STEPS.length - 1 : 0);
    if (open) setV(initial ? { ...emptyStation, ...initial, contractStart: day(initial.contractStart), contractEnd: day(initial.contractEnd), creditLimit: initial.creditLimit ?? '', creditDays: initial.creditDays ?? '', gpsLat: initial.gpsLat ?? '', gpsLng: initial.gpsLng ?? '', contacts: initial.contacts || [], agreedPrices: priceStrings(initial.agreedPrices), priceMode: initial.priceMode || 'FIXED' } : emptyStation);
  }
  const stored = !dropFile && initial?.contractFile;
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x }));
  const toggle = (k, x) => setV((s) => {
    const list = s[k].includes(x) ? s[k].filter((y) => y !== x) : [...s[k], x];
    const next = { ...s, [k]: list };
    if (k === 'paymentTerms' && !list.includes(s.defaultPaymentTerm)) next.defaultPaymentTerm = list[0] || 'CASH';
    return next;
  });
  const credit = v.paymentTerms.includes('CREDIT');
  // Only a contract longer than a month asks how its fuel price is set.
  const longContract = longerThanMonth(v.contractStart, v.contractEnd);
  const needsPriceMode = longContract && !v.priceMode;

  // What stops each step from moving on.
  const blockers = [
    !v.name.trim() ? 'Enter the station name' : !v.country ? 'Choose the country' : null,
    !v.paymentTerms.length ? 'Choose how the station is paid' : credit && v.creditLimit === '' ? 'Enter the credit limit' : null,
    !v.fuelTypes.length ? 'Choose the fuel sold here' : needsPriceMode ? 'Say whether the price is fixed or monthly' : null,
    null,
    null,
  ];
  const firstBlocked = blockers.findIndex(Boolean);
  const go = (i) => { setStep(i); setReached((r) => Math.max(r, i)); };
  const next = () => { if (!blockers[step]) go(step + 1); };

  const save = async () => {
    if (firstBlocked >= 0) { setStep(firstBlocked); toast.error(blockers[firstBlocked]); return; }
    setSaving(true);
    try {
      const agreedPrices = Object.fromEntries(v.fuelTypes.map((k) => [k, v.agreedPrices?.[k] ? Number(v.agreedPrices[k]) : null]).filter(([, n]) => n > 0));
      const body = { ...v, agreedPrices, creditLimit: v.creditLimit === '' ? null : Number(v.creditLimit), creditDays: v.creditDays === '' ? null : Number(v.creditDays), gpsLat: v.gpsLat === '' ? null : Number(v.gpsLat), gpsLng: v.gpsLng === '' ? null : Number(v.gpsLng), contractStart: v.contractStart || null, contractEnd: v.contractEnd || null, priceMode: longContract ? v.priceMode : 'FIXED' };
      for (const k of ['id', 'companyId', 'createdAt', 'updatedAt', 'createdById', 'updatedById', 'creditUsed', 'creditAvailable', 'creditUsedPct', 'creditAlert', 'unreconciledFills', 'contractExpired', 'currentPrice', 'routes', 'prices', 'fills', 'contractFile', 'priceStatus', 'contractAlertDays']) delete body[k];
      const r = editing
        ? await api.patch(`/fleet/fuel-module/stations/${initial.id}`, body, { _silent: true })
        : await api.post('/fleet/fuel-module/stations', body, { _silent: true });
      const id = initial?.id || r.data?.data?.id;
      let note = '';
      if (id && file) {
        const fd = new FormData(); fd.append('file', file);
        try { await api.post(`/fleet/fuel-module/stations/${id}/contract`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true }); } catch (e) { note = ` but the contract was not uploaded: ${errorText(e, 'upload failed')}`; }
      } else if (id && dropFile && initial?.contractFile) {
        await api.delete(`/fleet/fuel-module/stations/${id}/contract`, { _silent: true }).catch(() => null);
      }
      clearStationOptions();
      if (note) toast.error(`Station saved${note}`); else toast.success('Station saved');
      onSaved();
      onClose();
    } catch (e) { toast.error(errorText(e, 'Could not save the station')); } finally { setSaving(false); }
  };

  const pickFile = (e) => {
    const x = e.target.files?.[0];
    if (x) { if (x.size > 10 * 1048576) toast.error('The contract must be 10 MB or smaller'); else { setFile(x); setDropFile(false); } }
    e.target.value = '';
  };
  const country = COUNTRIES.find(([n]) => n === v.country);

  const body = [
    // 1 · Station details
    <Stack spacing={2} key="details">
      <Row>
        <Text label="Station Name" required value={v.name} onChange={set('name')} placeholder="Enter station name" start={PlaceIcon} />
        <Labelled label="Brand">
          <Autocomplete
            freeSolo options={BRANDS} value={v.brand || ''} onInputChange={(_, x) => set('brand')(x)}
            renderInput={(p) => <TextField {...p} size="small" placeholder="Select brand (Puma, TotalEnergies, Oryx…)" inputProps={{ ...p.inputProps, 'aria-label': 'Brand' }} InputProps={{ ...p.InputProps, startAdornment: <InputAdornment position="start"><TagIcon sx={{ fontSize: 20, color: 'text.secondary' }} /></InputAdornment> }} sx={inputSx} />}
          />
        </Labelled>
      </Row>
      <Row cols="1fr 1fr 1fr">
        <Labelled label="Country" required>
          <TextField
            select fullWidth size="small" value={v.country || ''} onChange={(e) => setV((s) => ({ ...s, country: e.target.value, region: e.target.value === s.country ? s.region : '' }))} sx={inputSx}
            inputProps={{ 'aria-label': 'Country' }}
            InputProps={{ startAdornment: country ? <InputAdornment position="start"><Box sx={{ px: 0.6, py: 0.1, borderRadius: '5px', fontSize: 11, fontWeight: 800, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{country[1]}</Box></InputAdornment> : undefined }}
          >
            {COUNTRIES.map(([n]) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
            {v.country && !country && <MenuItem value={v.country}>{v.country}</MenuItem>}
          </TextField>
        </Labelled>
        <Labelled label="Region">
          <Autocomplete
            freeSolo options={v.country === 'Tanzania' ? TZ_REGIONS : []} value={v.region || ''} onInputChange={(_, x) => set('region')(x)}
            renderInput={(p) => <TextField {...p} size="small" placeholder="Select region" inputProps={{ ...p.inputProps, 'aria-label': 'Region' }} InputProps={{ ...p.InputProps, startAdornment: <InputAdornment position="start"><PlaceIcon sx={{ fontSize: 20, color: 'text.secondary' }} /></InputAdornment> }} sx={inputSx} />}
          />
        </Labelled>
        <Text label="Town" value={v.town} onChange={set('town')} placeholder="Enter town" start={PlaceIcon} />
      </Row>
      <Row cols="2fr 1fr 1fr">
        <Text label="Address / Landmark" value={v.address} onChange={set('address')} placeholder="Enter address or landmark" start={PlaceIcon} />
        <Text label="Latitude" type="number" value={v.gpsLat} onChange={set('gpsLat')} placeholder="Enter latitude" start={GpsIcon} />
        <Text label="Longitude" type="number" value={v.gpsLng} onChange={set('gpsLng')} placeholder="Enter longitude" start={GpsIcon} />
      </Row>
    </Stack>,

    // 2 · Payment
    <Stack spacing={2} key="payment">
      <Labelled label="Accepts" required>
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          {Object.keys(TERM_LABEL).map((t) => <Tile key={t} on={v.paymentTerms.includes(t)} onClick={() => toggle('paymentTerms', t)} icon={TERM_ICON[t]} title={TERM_LABEL[t]} hint={TERM_HINT[t]} />)}
        </Box>
      </Labelled>
      <Row>
        <Labelled label="Usually paid by">
          <TextField select fullWidth size="small" value={v.defaultPaymentTerm} onChange={(e) => set('defaultPaymentTerm')(e.target.value)} inputProps={{ 'aria-label': 'Usually paid by' }} sx={inputSx}>
            {v.paymentTerms.map((t) => <MenuItem key={t} value={t}>{TERM_LABEL[t]}</MenuItem>)}
          </TextField>
        </Labelled>
        <Labelled label="Currency">
          <TextField select fullWidth size="small" value={v.currency} onChange={(e) => set('currency')(e.target.value)} inputProps={{ 'aria-label': 'Currency' }} sx={inputSx}>
            {CURRENCY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
        </Labelled>
      </Row>
      {credit && (
        <Box sx={{ p: 2, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), border: '1px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.3) }}>
          <Typography sx={{ fontWeight: 800, fontSize: TYPE.body, mb: 1.5, color: 'primary.main' }}>Credit terms</Typography>
          <Row cols="1.3fr 0.7fr 1fr">
            <Labelled label="Credit limit" required hint="Fuel on account stops when it is used up">
              <MoneyField fullWidth size="small" currency={v.currency} value={v.creditLimit} onChange={set('creditLimit')} placeholder="0" inputProps={{ 'aria-label': 'Credit limit' }} sx={inputSx} />
            </Labelled>
            <Text label="Credit days" type="number" value={v.creditDays} onChange={set('creditDays')} placeholder="e.g. 30" />
            <Text label="Our account no." value={v.accountNumber} onChange={set('accountNumber')} placeholder="At the station" />
          </Row>
        </Box>
      )}
      <Text label="Bank / mobile money for cash payments" value={v.paymentDetails} onChange={set('paymentDetails')} placeholder="e.g. CRDB 0150… or M-Pesa 07…" start={PayIcon} />
    </Stack>,

    // 3 · Contract & fuel
    <Stack spacing={2} key="contract">
      <Row cols="1fr 1fr 1fr">
        <Text label="Contract reference" value={v.contractRef} onChange={set('contractRef')} placeholder="e.g. CT-2026-014" start={ContractIcon} />
        <Labelled label="Contract start"><Box sx={inputSx}><PickDate size="small" ariaLabel="Contract start" value={v.contractStart} onChange={set('contractStart')} /></Box></Labelled>
        <Labelled label="Contract end" hint={v.contractEnd ? alertDaysText(contractAlertDays(v.contractStart, v.contractEnd)) : undefined}>
          <Box sx={inputSx}><PickDate size="small" ariaLabel="Contract end" value={v.contractEnd} minDate={v.contractStart || undefined} onChange={set('contractEnd')} /></Box>
        </Labelled>
      </Row>
      {longContract && (
        <Box sx={{ p: 1.75, borderRadius: '14px', border: '1.5px solid', borderColor: needsPriceMode ? 'warning.main' : 'divider', bgcolor: (t) => (needsPriceMode ? alpha(t.palette.warning.main, 0.06) : t.palette.background.paper) }}>
          <Typography fontWeight={800} sx={{ fontSize: TYPE.body }} id="price-mode-label">This contract is longer than a month. Does the fuel price change each month or stay fixed?</Typography>
          <RadioGroup row aria-labelledby="price-mode-label" value={v.priceMode} onChange={(e) => set('priceMode')(e.target.value)}>
            <FormControlLabel value="FIXED" control={<Radio size="small" />} label="Fixed for the whole contract" />
            <FormControlLabel value="MONTHLY" control={<Radio size="small" />} label="Changes every month" />
          </RadioGroup>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
            {v.priceMode === 'MONTHLY'
              ? 'New prices start on the first Wednesday of each month. You will be reminded to enter the new price per litre; fuel can be issued at the old price for 7 days, then it is refused at this station until the price is updated.'
              : v.priceMode === 'FIXED' ? 'The agreed price stays the same until the contract ends.' : 'Choose one before saving.'}
          </Typography>
        </Box>
      )}
      <Labelled label="Fuel sold" required>
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
          {KINDS.map((k) => <Tile key={k} on={v.fuelTypes.includes(k)} onClick={() => toggle('fuelTypes', k)} icon={GasIcon} title={cap(k)} />)}
        </Box>
      </Labelled>
      {v.fuelTypes.length > 0 && (
        <Row cols={v.fuelTypes.map(() => '1fr').join(' ')}>
          {v.fuelTypes.map((k) => (
            <Labelled key={k} label={`Agreed ${cap(k)} price per litre`} hint="Filled in when fuel is issued here">
              <MoneyField
                fullWidth size="small" currency={v.currency} placeholder="0" value={v.agreedPrices?.[k] ?? ''} onChange={(x) => set('agreedPrices')({ ...v.agreedPrices, [k]: x })}
                inputProps={{ 'aria-label': `Agreed ${cap(k)} price per litre` }} sx={inputSx}
                InputProps={{ endAdornment: <Typography component="span" sx={{ color: 'text.secondary', fontSize: TYPE.small, ml: 0.5 }}>/L</Typography> }}
              />
            </Labelled>
          ))}
        </Row>
      )}
      <Labelled label="Signed contract">
        {(file || stored) ? (
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><FileIcon /></Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700} noWrap sx={{ fontSize: TYPE.body }}>{file ? file.name : stored.fileName}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{file ? `${sizeText(file.size)} · uploads when you save` : `${sizeText(stored.sizeBytes)} · uploaded ${fmtDate(stored.uploadedAt)}`}</Typography>
            </Box>
            {!file && stored && <Button size="small" startIcon={<OpenIcon />} onClick={() => openContract?.(initial.id, toast)} sx={{ textTransform: 'none', fontWeight: 700 }}>View</Button>}
            <Button size="small" component="label" sx={{ textTransform: 'none', fontWeight: 700 }}>Replace<input hidden type="file" accept=".pdf,.doc,.docx,image/*" onChange={pickFile} /></Button>
            <IconButton aria-label="Remove contract" onClick={() => { if (file) setFile(null); else setDropFile(true); }}><DeleteIcon /></IconButton>
          </Stack>
        ) : (
          <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.75, cursor: 'pointer', borderRadius: '14px', border: '1.5px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.35), bgcolor: (t) => alpha(t.palette.primary.main, 0.03), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.07) } }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><UploadIcon /></Box>
            <Box>
              <Typography sx={{ fontWeight: 800, fontSize: TYPE.body, color: 'primary.main' }}>Upload the signed contract</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>PDF, Word or a photo, up to 10 MB</Typography>
            </Box>
            <input hidden type="file" aria-label="Contract file" accept=".pdf,.doc,.docx,image/*" onChange={pickFile} />
          </Box>
        )}
      </Labelled>
      <Labelled label="Rating">
        <Rating value={v.rating || 0} onChange={(_, x) => set('rating')(x || null)} />
      </Labelled>
    </Stack>,

    // 4 · Contacts
    <Stack spacing={1.5} key="contacts">
      {v.contacts.length === 0 && (
        <Box sx={{ p: 2.5, borderRadius: '14px', textAlign: 'center', border: '1.5px dashed', borderColor: 'divider', color: 'text.secondary' }}>
          <Typography sx={{ fontSize: TYPE.body }}>No contacts yet. Add the manager or the person who handles our account.</Typography>
        </Box>
      )}
      {v.contacts.map((c, i) => {
        const put = (k) => (x) => set('contacts')(v.contacts.map((y, j) => (j === i ? { ...y, [k]: x } : y)));
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Box key={i} sx={{ p: 1.75, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Stack direction="row" alignItems="center" sx={{ mb: 1.25 }}>
              <Typography sx={{ fontWeight: 800, fontSize: TYPE.body, flex: 1 }}>Contact {i + 1}</Typography>
              <IconButton size="small" aria-label={`Remove contact ${i + 1}`} onClick={() => set('contacts')(v.contacts.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
            </Stack>
            <Row>
              <Text label="Name" value={c.name} onChange={put('name')} placeholder="Full name" start={PersonIcon} />
              <Text label="Role" value={c.role} onChange={put('role')} placeholder="e.g. Station manager" start={TagIcon} />
              <Text label="Phone" value={c.phone} onChange={put('phone')} placeholder="07…" start={PhoneIcon} />
              <Text label="Email" value={c.email} onChange={put('email')} placeholder="name@example.com" start={MailIcon} />
            </Row>
          </Box>
        );
      })}
      <Button startIcon={<AddIcon />} onClick={() => set('contacts')([...v.contacts, { name: '', phone: '', role: '', email: '' }])} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Add contact</Button>
      <Text label="Notes" value={v.notes} onChange={set('notes')} placeholder="Anything the fuel team should know" multiline minRows={2} />
      {editing && <FormControlLabel control={<Switch checked={v.isActive !== false} onChange={(e) => set('isActive')(e.target.checked)} />} label="Active (we still buy here)" />}
    </Stack>,

    // 5 · Review
    <Stack spacing={1.5} key="review">
      <ReviewBlock title="Station details" onEdit={() => setStep(0)} rows={[['Name', v.name], ['Brand', v.brand], ['Where', [v.address, v.town, v.region, v.country].filter(Boolean).join(', ')], ['GPS', v.gpsLat && v.gpsLng ? `${v.gpsLat}, ${v.gpsLng}` : null]]} />
      <ReviewBlock title="Payment" onEdit={() => setStep(1)} rows={[['Accepts', v.paymentTerms.map((t) => TERM_LABEL[t]).join(', ')], ['Usually paid by', TERM_LABEL[v.defaultPaymentTerm]], ['Credit limit', credit && v.creditLimit !== '' ? `${v.currency} ${fmt(v.creditLimit)}` : null], ['Credit days', credit ? v.creditDays : null], ['Account no.', credit ? v.accountNumber : null], ['Cash payments', v.paymentDetails]]} />
      <ReviewBlock title="Contract & fuel" onEdit={() => setStep(2)} rows={[
        ['Contract', [v.contractRef, v.contractStart && `from ${fmtDate(v.contractStart)}`, v.contractEnd && `to ${fmtDate(v.contractEnd)}`].filter(Boolean).join(' · ')],
        ['Fuel price', longContract ? (v.priceMode === 'MONTHLY' ? 'Changes every month' : 'Fixed') : v.contractEnd ? 'Fixed' : null],
        ['Fuel sold', v.fuelTypes.map(cap).join(', ')],
        ['Agreed price', v.fuelTypes.filter((k) => v.agreedPrices?.[k]).map((k) => `${cap(k)} ${v.currency} ${fmt(v.agreedPrices[k])}/L`).join(' · ')],
        ['Signed contract', file ? file.name : stored ? stored.fileName : null],
        ['Alerts', v.contractEnd ? alertDaysText(contractAlertDays(v.contractStart, v.contractEnd)) : null],
      ]}
      />
      <ReviewBlock title="Contacts" onEdit={() => setStep(3)} rows={[...v.contacts.filter((c) => c.name || c.phone).map((c, i) => [`Contact ${i + 1}`, [c.name, c.role, c.phone, c.email].filter(Boolean).join(' · ')]), ['Notes', v.notes]]} />
    </Stack>,
  ];

  const last = step === STEPS.length - 1;
  return (
    <Dialog
      open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="md"
      PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden', border: 0, background: (t) => (t.palette.mode === 'light' ? 'linear-gradient(160deg, #f7f5ff 0%, #ffffff 45%, #f4f2ff 100%)' : t.palette.background.paper) } }}
    >
      <Box sx={{ position: 'relative', px: { xs: 2, sm: 3.5 }, pt: { xs: 2, sm: 3 }, pb: 2.5, maxHeight: '92vh', overflowY: 'auto' }}>
        {/* Soft wave at the bottom. */}
        <Box component="svg" viewBox="0 0 800 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', height: 110, pointerEvents: 'none', opacity: (t) => (t.palette.mode === 'light' ? 1 : 0.25) }}>
          <path d="M0 90 C160 40 300 120 460 80 C600 45 700 70 800 30 L800 120 L0 120 Z" fill="#ece8ff" />
          <path d="M0 110 C200 70 360 125 540 95 C660 75 740 90 800 70 L800 120 L0 120 Z" fill="#e2dcff" opacity=".7" />
        </Box>

        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', mb: 3 }}>
          <Box sx={{ width: { xs: 48, sm: 60 }, height: { xs: 48, sm: 60 }, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), flexShrink: 0 }}>
            <GasIcon sx={{ fontSize: { xs: 26, sm: 32 } }} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: TYPE.pageTitle, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{editing ? `Edit ${initial.name}` : 'Add Petrol Station'}</Typography>
            <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>{editing ? 'Update the station, its payment, contract and fuel details.' : 'Create a new petrol station with its payment, contract and fuel details.'}</Typography>
          </Box>
          <IconButton onClick={onClose} disabled={saving} aria-label="Close" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', bgcolor: 'background.paper' }}><CloseIcon /></IconButton>
        </Stack>

        <Box sx={{ position: 'relative' }}><Stepper step={step} reached={reached} onPick={(i) => setStep(i)} /></Box>

        <Box sx={{ position: 'relative', borderRadius: '20px', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), boxShadow: '0 18px 40px -28px rgba(76,61,190,.45)', overflow: 'hidden' }}>
          <Stack direction="row" spacing={{ xs: 1.5, sm: 3 }} alignItems="center" sx={{ px: { xs: 2, sm: 3 }, pt: 2, pb: 1, background: (t) => `linear-gradient(90deg, ${alpha(t.palette.primary.main, 0.06)}, transparent 70%)` }}>
            <StepArt step={step} />
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h2" sx={{ fontSize: TYPE.pageTitle, fontWeight: 850, letterSpacing: '-0.02em' }}>{STEPS[step][0]}</Typography>
              <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>{STEPS[step][1]}</Typography>
            </Box>
          </Stack>
          <Box sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>{body[step]}</Box>
        </Box>

        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ position: 'relative', mt: 3 }}>
          <Button variant="outlined" onClick={onClose} disabled={saving} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 3, py: 1, bgcolor: 'background.paper', borderColor: 'divider', color: 'text.primary' }}>Cancel</Button>
          <Box sx={{ flex: 1 }} />
          {blockers[step] && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', display: { xs: 'none', sm: 'block' } }}>{blockers[step]}</Typography>}
          {step > 0 && <Button onClick={() => setStep(step - 1)} disabled={saving} startIcon={<BackIcon />} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Back</Button>}
          {last ? (
            <Button variant="contained" disableElevation onClick={save} disabled={saving || firstBlocked >= 0} startIcon={<CheckIcon />} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 3, py: 1, boxShadow: '0 10px 22px -10px rgba(90,73,216,.7)' }}>
              {saving ? 'Saving…' : 'Save station'}
            </Button>
          ) : (
            <Button variant="contained" disableElevation onClick={next} disabled={!!blockers[step]} endIcon={<ArrowIcon />} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 3, py: 1, boxShadow: '0 10px 22px -10px rgba(90,73,216,.7)' }}>
              Next: {STEPS[step + 1][0]}
            </Button>
          )}
        </Stack>
      </Box>
    </Dialog>
  );
}
