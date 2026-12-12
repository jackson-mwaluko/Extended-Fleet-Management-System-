import { TextField, Typography } from '@mui/material';

/** "1000000.5" → "1,000,000.5" while typing; keeps a trailing dot. */
export function withCommas(raw) {
  const clean = String(raw ?? '').replace(/[^\d.]/g, '');
  if (!clean) return '';
  const [whole, ...rest] = clean.split('.');
  const dec = rest.join('').slice(0, 2);
  return `${(whole || '0').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${clean.includes('.') ? `.${dec}` : ''}`;
}

/** An amount box that shows thousands separators; the value stays plain digits. */
export function MoneyField({ value, onChange, currency = 'TZS', ...props }) {
  return (
    <TextField {...props} value={withCommas(value)} inputProps={{ inputMode: 'decimal', ...(props.inputProps || {}) }}
      onChange={(e) => onChange(withCommas(e.target.value).replace(/,/g, ''))}
      InputProps={{ startAdornment: currency ? <Typography component="span" sx={{ color: 'text.secondary', fontWeight: 700, mr: 1, fontSize: 'inherit' }}>{currency}</Typography> : undefined, ...(props.InputProps || {}) }} />
  );
}
