import dayjs from 'dayjs';
import { DatePicker, DateTimePicker } from '@mui/x-date-pickers';
import { TextField } from '@mui/material';

// Wraps MUI's DatePicker to work with plain 'YYYY-MM-DD' string state,
// matching how the rest of the app stores dates (so no callers need to change
// their form shape — just swap the TextField for this component).
export function AppDatePicker({ label, value, onChange, required, fullWidth = true, ...rest }) {
  return (
    <DatePicker
      label={label}
      value={value ? dayjs(value) : null}
      onChange={(d) => onChange(d && d.isValid() ? d.format('YYYY-MM-DD') : '')}
      slotProps={{ textField: { fullWidth, required, size: 'medium' } }}
      {...rest}
    />
  );
}

// Same idea, but for full date + time values stored as ISO strings
// (or a plain 'YYYY-MM-DDTHH:mm' local string, both round-trip fine).
export function AppDateTimePicker({ label, value, onChange, required, fullWidth = true, helperText, ...rest }) {
  return (
    <DateTimePicker
      label={label}
      value={value ? dayjs(value) : null}
      onChange={(d) => onChange(d && d.isValid() ? d.format('YYYY-MM-DDTHH:mm') : '')}
      slotProps={{ textField: { fullWidth, required, size: 'medium', helperText } }}
      {...rest}
    />
  );
}
