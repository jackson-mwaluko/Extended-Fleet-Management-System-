import { Autocomplete, Stack, TextField, Typography } from '@mui/material';
import RvHookupOutlinedIcon from '@mui/icons-material/RvHookupOutlined';

const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

export function SearchableTrailerSelect({
  trailers = [],
  value = '',
  onChange,
  label = 'Trailer',
  size = 'small',
  fullWidth = true,
  placeholder = 'Type to search…',
  disabled = false,
  required = false,
  helperText,
  sx,
  getSecondaryText,
}) {
  const selected = trailers.find((t) => t.id === value) || null;

  return (
    <Autocomplete
      fullWidth={fullWidth}
      disabled={disabled}
      sx={sx}
      options={trailers}
      value={selected}
      autoHighlight
      openOnFocus
      onChange={(_e, t) => onChange(t?.id || '')}
      getOptionLabel={(t) => t.registrationNumber || ''}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        return opts.filter((t) => t.registrationNumber?.toLowerCase().includes(q));
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          size={size}
          label={label}
          required={required}
          placeholder={placeholder}
          helperText={helperText}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <>
                <RvHookupOutlinedIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
                {params.InputProps.startAdornment}
              </>
            ),
          }}
        />
      )}
      renderOption={(props, t) => (
        <li {...props} key={t.id}>
          <Stack sx={{ py: 0.15 }}>
            <Typography variant="body2" fontWeight={700}>{t.registrationNumber}</Typography>
            {(getSecondaryText?.(t) || (!t.available && 'Currently allocated')) && (
              <Typography variant="caption" color={t.available === false ? 'warning.main' : 'text.secondary'}>
                {getSecondaryText?.(t) || 'Currently allocated'}
              </Typography>
            )}
          </Stack>
        </li>
      )}
    />
  );
}
