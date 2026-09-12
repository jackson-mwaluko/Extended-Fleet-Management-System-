import { useMemo } from 'react';
import { Autocomplete, Stack, TextField, Typography, Chip, CircularProgress } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlineOutlined';

const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

function userHay(user, extraFields = []) {
  return [
    user.firstName,
    user.lastName,
    `${user.firstName || ''} ${user.lastName || ''}`,
    user.email,
    user.jobTitle,
    user.role,
    user.phone,
    user.company?.name,
    user.company?.shortName,
    user.department?.name,
    ...extraFields.map((fn) => (typeof fn === 'function' ? fn(user) : user[fn])),
  ].filter(Boolean).join(' ').toLowerCase();
}

function displayName(user) {
  const name = `${user.firstName || ''} ${user.lastName || ''}`.trim();
  return name || user.email || 'User';
}

export function SearchableUserSelect({
  users = [],
  value = '',
  onChange,
  label = 'User',
  size = 'small',
  fullWidth = true,
  placeholder = 'Type name, email, role, or company…',
  disabled = false,
  helperText,
  sx,
  getSecondaryText,
  searchFields = [],
  allowClear = true,
  loading = false,
  onSearch,
}) {
  const selected = users.find((u) => u.id === value) || null;
  const options = useMemo(() => {
    if (!selected) return users;
    return users.some((u) => u.id === selected.id) ? users : [selected, ...users];
  }, [users, selected]);

  return (
    <Autocomplete
      fullWidth={fullWidth}
      disabled={disabled}
      loading={loading}
      sx={sx}
      options={options}
      value={selected}
      autoHighlight
      openOnFocus
      clearOnBlur={false}
      onInputChange={(_e, inputValue, reason) => {
        if (reason === 'input' && onSearch) onSearch(inputValue);
      }}
      onChange={(_e, user) => onChange(user?.id || '')}
      getOptionLabel={(u) => displayName(u)}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        const tokens = q.split(/\s+/).filter(Boolean);
        return opts.filter((u) => {
          const hay = userHay(u, searchFields);
          return tokens.every((token) => hay.includes(token));
        });
      }}
      noOptionsText="No users match your search"
      renderInput={(params) => (
        <TextField
          {...params}
          size={size}
          label={label}
          placeholder={placeholder}
          helperText={helperText}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <>
                <PersonOutlineIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
                {params.InputProps.startAdornment}
              </>
            ),
            endAdornment: (
              <>
                {loading ? <CircularProgress color="inherit" size={16} /> : null}
                {params.InputProps.endAdornment}
              </>
            ),
          }}
        />
      )}
      renderOption={(props, u) => (
        <li {...props} key={u.id}>
          <Stack sx={{ py: 0.15, minWidth: 0 }}>
            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" fontWeight={700}>{displayName(u)}</Typography>
              {u.role && <Chip size="small" label={u.role.replace(/_/g, ' ')} sx={{ height: 20, fontSize: 10.5 }} />}
            </Stack>
            <Typography variant="caption" color="text.secondary" noWrap>
              {getSecondaryText?.(u) || [u.email, u.company?.shortName || u.company?.name, u.jobTitle].filter(Boolean).join(' · ')}
            </Typography>
          </Stack>
        </li>
      )}
      {...(allowClear ? {} : { disableClearable: true })}
    />
  );
}
