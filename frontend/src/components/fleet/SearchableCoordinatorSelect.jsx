import { useMemo } from 'react';
import { Autocomplete, Stack, TextField, Typography, Chip, CircularProgress } from '@mui/material';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';

const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

function coordHay(coord, extraFields = []) {
  return [
    coord.name,
    coord.employeeNo,
    coord.personalPhone,
    coord.email,
    ...extraFields.map((fn) => (typeof fn === 'function' ? fn(coord) : coord[fn])),
  ].filter(Boolean).join(' ').toLowerCase();
}

export function SearchableCoordinatorSelect({
  coordinators = [],
  value = '',
  onChange,
  label = 'Transport Coordinator',
  size = 'small',
  fullWidth = true,
  placeholder = 'Search by name, employee no, or phone…',
  disabled = false,
  helperText,
  sx,
  allowClear = true,
  loading = false,
  currentCoordinatorId = null,
}) {
  const selected = coordinators.find((c) => c.id === value) || null;
  const options = useMemo(() => {
    if (!selected) return coordinators;
    return coordinators.some((c) => c.id === selected.id) ? coordinators : [selected, ...coordinators];
  }, [coordinators, selected]);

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
      onChange={(_e, coord) => onChange(coord?.id || '')}
      getOptionLabel={(c) => c.name || 'Transport Coordinator'}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      getOptionDisabled={(c) => c.remaining <= 0 && currentCoordinatorId !== c.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        const tokens = q.split(/\s+/).filter(Boolean);
        return opts.filter((c) => {
          const hay = coordHay(c);
          return tokens.every((token) => hay.includes(token));
        });
      }}
      noOptionsText="No Transport Coordinators match your search"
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
                <ManageAccountsIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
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
      renderOption={(props, c) => {
        const full = c.remaining <= 0 && currentCoordinatorId !== c.id;
        const tone = full ? 'error' : c.percentage >= 85 ? 'warning' : 'success';
        return (
          <li {...props} key={c.id}>
            <Stack sx={{ py: 0.15, minWidth: 0, width: '100%' }}>
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2" fontWeight={700}>{c.name}</Typography>
                {currentCoordinatorId === c.id && <Chip size="small" label="Current" color="primary" sx={{ height: 20, fontSize: 10.5 }} />}
                <Chip size="small" label={full ? 'Full' : `${c.remaining} left`} sx={{ height: 20, fontSize: 10.5, bgcolor: (t) => `${t.palette[tone].main}22`, color: `${tone}.main` }} />
              </Stack>
              <Typography variant="caption" color="text.secondary" noWrap>
                {[c.employeeNo, c.personalPhone, `${c.assigned}/${c.max} trucks`].filter(Boolean).join(' · ')}
              </Typography>
            </Stack>
          </li>
        );
      }}
      {...(allowClear ? {} : { disableClearable: true })}
    />
  );
}
