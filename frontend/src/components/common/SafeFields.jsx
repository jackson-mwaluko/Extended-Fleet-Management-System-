import { useState } from 'react';
import { IconButton, InputAdornment, TextField } from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';

/**
 * Browsers treat any page with a password box as a sign-in form and drop the
 * signed-in person's saved email and password into whatever fields look close
 * enough — a phone field, a "reset password" box. On an admin form that quietly
 * gives someone else your password. These helpers stop that.
 */

/** inputProps for a plain field the browser must leave alone. */
export const noAutofill = (name) => ({
  name: `nf-${name}`,
  autoComplete: 'off',
  autoCorrect: 'off',
  spellCheck: false,
  'data-lpignore': 'true',
  'data-1p-ignore': 'true',
  'data-form-type': 'other',
});

/** A phone field that holds an email or too few digits is probably a mistake. */
export const phoneLooksWrong = (phone) => Boolean(phone) && (/@/.test(phone) || String(phone).replace(/\D/g, '').length < 6);

/**
 * A password box the browser cannot fill: marked "new-password" and read-only
 * until the person clicks into it. Has its own show / hide eye.
 */
export function SecretField({ label, value, onChange, name, sx, InputProps, ...rest }) {
  const [unlocked, setUnlocked] = useState(false);
  const [show, setShow] = useState(false);
  return (
    <TextField
      label={label} type={show ? 'text' : 'password'} fullWidth value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="new-password"
      inputProps={{
        readOnly: !unlocked, onFocus: () => setUnlocked(true),
        name: `nf-${name || String(label).replace(/\s+/g, '-').toLowerCase()}`,
        'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-form-type': 'other',
      }}
      sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' }, ...sx }}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton onClick={() => setShow((x) => !x)} edge="end" size="small" aria-label={show ? 'Hide password' : 'Show password'}>
              {show ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
            </IconButton>
          </InputAdornment>
        ),
        ...InputProps,
      }}
      {...rest}
    />
  );
}
