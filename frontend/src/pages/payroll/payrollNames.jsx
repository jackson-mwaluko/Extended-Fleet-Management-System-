/*
 * A person's names in payroll lists: the payroll name, the registered name
 * (licence for drivers, NIDA or legal name for staff) and the pay account
 * name, each shown or hidden by the company's payroll display settings.
 */
import { Box, Tooltip, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { TYPE } from '../../theme/typeScale.js';

export const REGISTERED = { LICENCE: 'Licence', NIDA: 'NIDA', LEGAL: 'Legal name' };
export const ALL_NAMES = { payroll: true, registered: true, account: true };

export function Pill({ tone = 'default', children }) {
  const theme = useTheme();
  const c = tone === 'default' ? theme.palette.text.secondary : theme.palette[tone].main;
  return <Box component="span" sx={{ display: 'inline-block', px: 1, py: 0.25, borderRadius: '7px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color: tone === 'default' ? 'text.secondary' : `${tone}.dark`, bgcolor: alpha(c, 0.13) }}>{children}</Box>;
}

/**
 * A person's names as the company chose to show them: the payroll name,
 * the registered name (licence for drivers, NIDA for staff) and the account
 * name. A difference not yet accepted by HR is flagged.
 */
export function NameCell({ person, names, display }) {
  const show = display?.names || ALL_NAMES;
  const n = names || person?.names;
  const main = show.payroll ? (n?.payrollName || person?.name) : null;
  const lines = [
    show.registered && n?.registeredName && [REGISTERED[n.registeredSource] || 'Registered', n.registeredName],
    show.account && n?.accountName && [n.accountSource === 'MOBILE' ? 'Mobile money' : 'Account', n.accountName],
  ].filter(Boolean);
  const flagged = n && n.accountName && !n.same && !n.accepted;
  return (
    <Box sx={{ minWidth: 0 }}>
      {main && <Typography fontWeight={750} title={main} sx={{ fontSize: TYPE.body }}>{main}</Typography>}
      {lines.map(([label, value], i) => (
        <Typography key={label} fontWeight={!main && i === 0 ? 750 : 400} color={!main && i === 0 ? 'text.primary' : 'text.secondary'} display="block" title={`${label}: ${value}`} sx={{ fontSize: !main && i === 0 ? TYPE.body : TYPE.small }}>
          <Box component="span" sx={{ color: 'text.disabled' }}>{`${label}: `}</Box>{value}
        </Typography>
      ))}
      {!main && !lines.length && <Typography fontWeight={750} sx={{ fontSize: TYPE.body }}>{person?.name || '—'}</Typography>}
      {flagged && (show.registered || show.account) && <Tooltip title={n.issue || 'Names differ'}><Box component="span" sx={{ display: 'inline-block', mt: 0.25 }}><Pill tone="warning">{n.issue}</Pill></Box></Tooltip>}
    </Box>
  );
}
