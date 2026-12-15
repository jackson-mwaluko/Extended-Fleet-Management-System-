import { useEffect, useRef, useState } from 'react';
import {
  Autocomplete, Avatar, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, IconButton,
  InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import CloseIcon from '@mui/icons-material/CloseRounded';
import CodeIcon from '@mui/icons-material/TagRounded';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import EmailIcon from '@mui/icons-material/MailOutlineRounded';
import FacebookIcon from '@mui/icons-material/FacebookOutlined';
import GlobeIcon from '@mui/icons-material/LanguageOutlined';
import InstagramIcon from '@mui/icons-material/Instagram';
import LinkedInIcon from '@mui/icons-material/LinkedIn';
import LocationIcon from '@mui/icons-material/PlaceOutlined';
import MailboxIcon from '@mui/icons-material/MarkunreadMailboxOutlined';
import FinanceIcon from '@mui/icons-material/PaidOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import ReportIcon from '@mui/icons-material/ReceiptLongOutlined';
import TagIcon from '@mui/icons-material/SellOutlined';
import TelephoneIcon from '@mui/icons-material/CallOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import WorkIcon from '@mui/icons-material/WorkOutlineOutlined';
import companyOffice from '../assets/company-office.webp';
import BrandColourPicker from './BrandColourPicker.jsx';

const steps = [
  { label: 'Company Details', icon: BusinessIcon },
  { label: 'Address & Contact', icon: LocationIcon },
  { label: 'Finance & Tax', icon: FinanceIcon },
  { label: 'Branding', icon: PaletteIcon },
];
const entityTypes = ['Limited Company (LTD)', 'Public Limited Company (PLC)', 'Sole Proprietorship', 'Partnership', 'Company Limited by Guarantee', 'Branch', 'Cooperative'];
const businessTypes = ['Logistics', 'Transport', 'Trading', 'Manufacturing', 'Construction', 'Agriculture', 'Professional Services', 'Technology'];
const commonCurrencies = ['TZS', 'USD', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'EUR', 'GBP'];
const currencyCodes = [...new Set([...commonCurrencies, ...(Intl.supportedValuesOf?.('currency') || [])])];
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });
const colours = [['brandPrimary', 'Primary', '#6366f1'], ['brandSecondary', 'Secondary', '#f472b6'], ['brandAccent', 'Accent', '#38bdf8']];
const grid = {
  display: 'grid',
  gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(12, minmax(0, 1fr))' },
  columnGap: 1.75,
  rowGap: 1.35,
};

export default function CompanyFormDialog({ mode, form, setForm, logoFile, setLogoFile, saving, onClose, onSave }) {
  const [step, setStep] = useState(0);
  const [preview, setPreview] = useState('');
  const [nameError, setNameError] = useState(false);
  const [activeColour, setActiveColour] = useState(colours[0]);
  const [activeColourKey, activeColourLabel, activeColourFallback] = activeColour;
  const nameInput = useRef(null);
  const content = useRef(null);
  const focusCurrency = useRef(false);
  const lastStep = step === steps.length - 1;

  useEffect(() => {
    if (!logoFile) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(logoFile);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
    if (step === 0 && focusCurrency.current) {
      focusCurrency.current = false;
      content.current?.querySelector('#company-currency')?.focus();
    }
  }, [step]);

  const change = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const field = (key, label, { span = 4, icon, ...props } = {}) => (
    <CompanyField
      id={`company-${key}`}
      label={label}
      icon={icon}
      span={span}
      value={form[key] || ''}
      onChange={(event) => {
        change(key, event.target.value);
        if (key === 'name' && nameError) setNameError(false);
      }}
      {...props}
    />
  );
  const hasCompanyName = () => {
    if (form.name.trim()) return true;
    setNameError(true);
    setStep(0);
    nameInput.current?.focus();
    return false;
  };
  const goTo = (next) => {
    if (next <= step || hasCompanyName()) setStep(next);
  };
  const submit = (event) => {
    event.preventDefault();
    if (saving || !hasCompanyName()) return;
    if (lastStep) onSave();
    else setStep(step + 1);
  };
  const creating = mode === 'create';

  return (
    <Dialog open onClose={saving ? undefined : onClose} aria-labelledby="company-form-title" fullWidth maxWidth="lg"
      PaperProps={{ component: 'form', onSubmit: submit, noValidate: true, sx: {
        display: 'flex', flexDirection: 'row', alignItems: 'stretch',
        m: { xs: '12px', sm: '24px' },
        width: { xs: 'calc(100vw - 24px)', sm: 'calc(100vw - 48px)' },
        maxWidth: 1100,
        maxHeight: { xs: 'calc(100dvh - 24px)', sm: 'calc(100dvh - 48px)' },
        borderRadius: '24px',
        '& .MuiOutlinedInput-root': { borderRadius: '11px' },
      } }}>
      <Box aria-hidden sx={{
        display: { xs: 'none', md: 'grid' }, placeItems: 'center', flex: '0 0 24%', px: 2, borderRight: 1, borderColor: 'divider',
        background: (theme) => `radial-gradient(ellipse at 52% 48%, ${alpha(theme.palette.primary.light, 0.28)}, transparent 69%), ${alpha(theme.palette.primary.main, 0.075)}`,
      }}>
        <Box component="img" src={companyOffice} alt="" width="240" height="240"
          sx={{ width: '100%', height: 'auto', maxWidth: 240, objectFit: 'contain', filter: 'drop-shadow(0 12px 16px rgba(47, 30, 95, 0.16))' }} />
      </Box>

      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Stack component="header" direction="row" spacing={1.5} alignItems="center" sx={{
          px: { xs: 2, sm: 3 }, py: { xs: 1.75, sm: 2 },
          flexShrink: 0, borderBottom: 1, borderColor: 'divider',
          backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.045),
        }}>
          <Box sx={{
            width: 43, height: 43, borderRadius: '13px', display: 'grid', placeItems: 'center', flexShrink: 0,
            color: 'primary.contrastText', background: (theme) => `linear-gradient(145deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`,
          }}><BusinessIcon fontSize="small" /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h2" id="company-form-title" sx={{ fontSize: '1.32rem', fontWeight: 850, lineHeight: 1.22 }}>
              {creating ? 'Create company' : 'Edit company'}
            </Typography>
            {!creating && <Typography variant="body2" color="text.secondary" noWrap>{form.name}</Typography>}
          </Box>
          <IconButton type="button" aria-label="Close company form" onClick={onClose} disabled={saving} size="small"><CloseIcon fontSize="small" /></IconButton>
        </Stack>

        <CompanySteps current={step} onSelect={goTo} disabled={saving} />

        <DialogContent ref={content} aria-labelledby="company-step-title" sx={{ px: { xs: 2, sm: 3 }, py: { xs: 1.75, sm: 2.25 }, overflowX: 'hidden' }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.75 }}>
            <IconTile icon={steps[step].icon} size={32} />
            <Typography component="h3" id="company-step-title" aria-live="polite" sx={{ fontSize: '1.16rem', fontWeight: 850 }}>
              {steps[step].label}
            </Typography>
          </Stack>
          {step === 0 && (
            <Box sx={grid}>
              {field('name', 'Company name', { span: 6, icon: BusinessIcon, inputRef: nameInput, required: true, autoFocus: nameError, error: nameError, helperText: nameError ? 'Enter the company name.' : undefined, inputProps: { maxLength: 160 } })}
              {field('shortName', 'Short name', { span: 3, icon: TagIcon, inputProps: { maxLength: 60 } })}
              {field('code', 'Code', { span: 3, icon: CodeIcon, inputProps: { maxLength: 40 } })}
              <ProfileChoice id="company-legalEntityType" label="Legal entity type" icon={AccountBalanceIcon} value={form.legalEntityType} choices={entityTypes} maxLength={100} onChange={(value) => change('legalEntityType', value)} />
              {field('registrationNumber', 'Registration number (BRELA)', { span: 6, icon: BadgeIcon, inputProps: { maxLength: 80 } })}
              <ProfileChoice id="company-businessType" label="Industry / business type" icon={WorkIcon} value={form.businessType} choices={businessTypes} maxLength={160} onChange={(value) => change('businessType', value)} />
              {field('currency', 'Currency', { span: 6, icon: FinanceIcon, required: creating, select: true, SelectProps: { native: true }, children: (
                <>
                  {!creating && <option value="">Use Finance default</option>}
                  {!creating && form.currency && !currencyCodes.includes(form.currency) && <option value={form.currency}>{form.currency}</option>}
                  {currencyCodes.map((code) => <option key={code} value={code}>{code} – {currencyNames.of(code)}</option>)}
                </>
              ) })}
              {field('description', 'Company description', { span: 12, icon: DescriptionIcon, multiline: true, minRows: 2, maxRows: 5, inputProps: { maxLength: 1500 } })}
            </Box>
          )}

          {step === 1 && (
            <Box sx={grid}>
              {field('addressLine1', 'Address line 1', { span: 6, icon: LocationIcon })}
              {field('addressLine2', 'Address line 2', { span: 6, icon: LocationIcon })}
              {field('street', 'Street', { span: 3, icon: LocationIcon })}
              {field('city', 'City', { span: 3, icon: BusinessIcon })}
              {field('country', 'Country', { span: 3, icon: GlobeIcon })}
              {field('poBox', 'P.O. box', { span: 3, icon: MailboxIcon })}
              {field('telephone', 'Telephone', { icon: TelephoneIcon, type: 'tel' })}
              {field('email', 'Email', { icon: EmailIcon, type: 'email' })}
              {field('website', 'Website', { icon: GlobeIcon })}
              {field('facebookUrl', 'Facebook URL', { icon: FacebookIcon })}
              {field('instagramUrl', 'Instagram URL', { icon: InstagramIcon })}
              {field('linkedinUrl', 'LinkedIn URL', { icon: LinkedInIcon })}
            </Box>
          )}

          {step === 2 && (
            <Box sx={grid}>
              {field('tin', 'TIN', { span: 6, icon: BadgeIcon, helperText: 'Tax identification number', inputProps: { maxLength: 60 } })}
              {field('vrn', 'VRN', { span: 6, icon: ReportIcon, helperText: 'VAT registration number', inputProps: { maxLength: 60 } })}
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap
                sx={{ gridColumn: '1 / -1', p: 1.25, border: 1, borderColor: 'divider', borderRadius: '12px', bgcolor: 'action.hover' }}>
                <IconTile icon={FinanceIcon} />
                <Box sx={{ flex: '1 1 130px', minWidth: 0 }}>
                  <Typography variant="caption" color="text.secondary" display="block">Company currency</Typography>
                  <Typography variant="body2" fontWeight={750}>{form.currency ? `${form.currency} – ${currencyNames.of(form.currency)}` : 'Finance default'}</Typography>
                </Box>
                <Button type="button" size="small" onClick={() => { focusCurrency.current = true; goTo(0); }} sx={{ textTransform: 'none' }}>Change currency</Button>
              </Stack>
            </Box>
          )}

          {step === 3 && (
            <Stack spacing={1.75}>
              <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap
                sx={{ p: 1.25, border: 1, borderColor: 'divider', borderRadius: '12px', bgcolor: 'action.hover' }}>
                <IconTile icon={UploadIcon} size={38} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={750}>Company logo</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" noWrap>{logoFile?.name || 'Optional · up to 3 MB'}</Typography>
                </Box>
                <Button component="label" size="small" variant="outlined" startIcon={<UploadIcon />}
                  sx={{ flexShrink: 0, textTransform: 'none', '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
                  {logoFile || form.logoUrl ? 'Change logo' : 'Upload logo'}
                  <Box component="input" type="file" aria-label="Company logo file" accept=".png,.jpg,.jpeg,.gif,.webp,.svg" onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) setLogoFile(file);
                    event.target.value = '';
                  }} sx={{ position: 'absolute', width: '1px', height: '1px', p: 0, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }} />
                </Button>
              </Stack>
              <Box sx={{
                display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
                gridTemplateAreas: { xs: '"fields" "wheel" "preview"', sm: '"fields wheel" "preview wheel"' },
                gridTemplateRows: { sm: 'auto 1fr' }, gap: 1.5,
              }}>
                <Stack spacing={1} sx={{ gridArea: 'fields' }}>
                  {colours.map((colour) => {
                    const [key, label, fallback] = colour;
                    return <ColorField key={key} id={`company-${key}`} label={label} value={form[key]} fallback={fallback}
                      selected={colour === activeColour} onSelect={() => setActiveColour(colour)} onChange={(value) => change(key, value)} />;
                  })}
                </Stack>
                <BrandColourPicker label={activeColourLabel}
                  hex={expandHex(hexColour(form[activeColourKey], activeColourFallback))} onChange={(value) => change(activeColourKey, value)} />
                <BrandPreview form={form} logo={preview || form.logoUrl} />
              </Box>
            </Stack>
          )}
        </DialogContent>

        <DialogActions sx={{ flexShrink: 0, px: { xs: 2, sm: 3 }, py: 1.5, borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          {step === 0 ? (
            <Button type="button" variant="outlined" onClick={onClose} disabled={saving}>Cancel</Button>
          ) : (
            <Button type="button" variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => goTo(step - 1)} disabled={saving}>Back</Button>
          )}
          <Button type="submit" variant="contained" disableElevation disabled={saving} endIcon={lastStep ? undefined : <ArrowForwardIcon />}
            sx={{ minWidth: { sm: 132 } }}>
            {!lastStep ? 'Next' : saving ? 'Saving…' : creating ? 'Create company' : 'Save changes'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function CompanyField({ id, label, icon, span, InputProps, ...props }) {
  const input = icon ? {
    ...InputProps,
    startAdornment: <InputAdornment position="start" disablePointerEvents><IconTile icon={icon} size={27} /></InputAdornment>,
  } : InputProps;
  return (
    <Box sx={{ minWidth: 0, gridColumn: { sm: span ? `span ${span}` : undefined } }}>
      <Typography component="label" htmlFor={id} variant="caption" fontWeight={750} sx={{ mb: 0.45, display: 'block' }}>
        {label}{props.required && <Box component="span" aria-hidden color="error.main"> *</Box>}
      </Typography>
      <TextField id={id} size="small" fullWidth InputProps={input} {...props}
        sx={{ '& .MuiOutlinedInput-root': { minHeight: 42 }, '& .MuiOutlinedInput-root.MuiInputBase-adornedStart': { pl: 0.75 } }} />
    </Box>
  );
}

function IconTile({ icon: Icon, size = 34 }) {
  return (
    <Box aria-hidden sx={{
      width: size, height: size, flexShrink: 0, display: 'grid', placeItems: 'center', borderRadius: '8px',
      color: 'primary.main', bgcolor: (theme) => alpha(theme.palette.primary.main, 0.10),
    }}><Icon sx={{ fontSize: size <= 27 ? 15 : 18 }} /></Box>
  );
}

function ProfileChoice({ id, label, icon, value, choices, maxLength, onChange }) {
  return (
    <Autocomplete id={id} freeSolo forcePopupIcon size="small" options={choices} value={value || null} inputValue={value || ''}
      onChange={(_event, next) => onChange(next || '')}
      onInputChange={(_event, next, reason) => {
        if (reason === 'input' || reason === 'clear') onChange(next);
      }}
      sx={{ gridColumn: { sm: 'span 6' }, minWidth: 0 }}
      renderInput={(params) => <CompanyField {...params} label={label} icon={icon} inputProps={{ ...params.inputProps, maxLength }} />} />
  );
}

function CompanySteps({ current, onSelect, disabled }) {
  return (
    <Box component="nav" aria-label="Company setup steps" sx={{ px: { xs: 2, sm: 3 }, py: 1.5, flexShrink: 0, borderBottom: 1, borderColor: 'divider' }}>
      <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: { xs: 0.75, sm: 1.65 } }}>
        {steps.map(({ label, icon: Icon }, index) => (
          <Box component="li" key={label} sx={{ minWidth: 0, position: 'relative' }}>
            <Button type="button" fullWidth disabled={disabled} onClick={() => onSelect(index)} aria-current={index === current ? 'step' : undefined}
              sx={{
                gap: 0.6, px: { xs: 0.75, sm: 0.5 }, minHeight: 39, borderRadius: '999px', textTransform: 'none',
                fontSize: { xs: '0.73rem', md: '0.8rem' }, fontWeight: 750, lineHeight: 1.15,
                color: 'text.primary', bgcolor: (theme) => alpha(theme.palette.primary.main, 0.07),
                '&[aria-current]': {
                  color: 'primary.contrastText', background: (theme) => `linear-gradient(120deg, ${theme.palette.primary.main}, ${theme.palette.primary.dark})`,
                },
              }}>
              <Icon aria-hidden sx={{ fontSize: { xs: 15, md: 18 }, flexShrink: 0, color: index === current ? 'inherit' : 'primary.main' }} />
              {label}
            </Button>
            {index < steps.length - 1 && <ArrowForwardIcon aria-hidden sx={{ display: { xs: 'none', sm: 'block' }, position: 'absolute', top: '50%', right: -13, transform: 'translateY(-50%)', fontSize: 12, color: 'primary.main', opacity: 0.45 }} />}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

const hexColour = (value, fallback) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value || '') ? value : fallback;
const expandHex = (hex) => hex.length === 4 ? `#${[...hex.slice(1)].map((digit) => digit.repeat(2)).join('')}`.toLowerCase() : hex.toLowerCase();

function ColorField({ id, label, value, fallback, selected, onSelect, onChange }) {
  return (
    <CompanyField id={id} label={`${label} colour`} value={value || ''} onFocus={onSelect} onChange={(event) => onChange(event.target.value)}
      inputProps={{ maxLength: 7, style: { fontFamily: 'monospace' } }} InputProps={{ startAdornment: (
        <InputAdornment position="start">
          <ButtonBase type="button" aria-label={`Edit ${label.toLowerCase()} colour`} aria-pressed={selected} onClick={onSelect}
            sx={{ width: 27, height: 27, borderRadius: '50%', bgcolor: hexColour(value, fallback), border: '1px solid', borderColor: 'divider',
              '&[aria-pressed="true"], &:hover, &.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }} />
        </InputAdornment>
      ) }} />
  );
}

function BrandPreview({ form, logo }) {
  const [primary, secondary, accent] = colours.map(([key, , fallback]) => hexColour(form[key], fallback));
  return (
    <Stack spacing={1.25} sx={{ gridArea: 'preview', p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px', justifyContent: 'center',
      bgcolor: alpha(primary, 0.06) }}>
      <Typography variant="caption" fontWeight={750} color="text.secondary">Brand preview</Typography>
      <Stack direction="row" alignItems="center" spacing={1.2}>
        <Avatar variant="rounded" src={logo || undefined} alt="" sx={{ width: 44, height: 44, bgcolor: 'background.paper', color: primary, '& img': { objectFit: 'contain' } }}>
          <BusinessIcon fontSize="small" />
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{form.name || 'Company name'}</Typography>
          {form.shortName && <Typography variant="caption" color="text.secondary">{form.shortName}</Typography>}
        </Box>
      </Stack>
      <Stack direction="row" aria-hidden sx={{ height: 10, borderRadius: '999px', overflow: 'hidden' }}>
        <Box sx={{ flex: 2, bgcolor: primary }} />
        <Box sx={{ flex: 1, bgcolor: secondary }} />
        <Box sx={{ flex: 1, bgcolor: accent }} />
      </Stack>
    </Stack>
  );
}
