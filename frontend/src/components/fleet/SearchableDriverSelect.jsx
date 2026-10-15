import { Autocomplete, Stack, TextField, Typography } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlineOutlined';

const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

export function driverDisplayName(d) {
  if (!d) return '';
  return d.displayName || d.externalName || d.employee?.fullName
    || [d.employee?.firstName, d.employee?.lastName].filter(Boolean).join(' ')
    || d.name || d.id || '';
}

function driverHay(d, searchFields = []) {
  return [
    driverDisplayName(d),
    d.externalName,
    d.employee?.fullName,
    d.employee?.firstName,
    d.employee?.lastName,
    d.assignedVehicle?.registrationNumber,
    d.licenseNumber,
    ...searchFields.map((fn) => (typeof fn === 'function' ? fn(d) : d[fn])),
  ].filter(Boolean).join(' ').toLowerCase();
}

export function SearchableDriverSelect({
  drivers = [],
  value = '',
  onChange,
  label = 'Driver',
  size = 'small',
  fullWidth = true,
  placeholder = 'Type driver name…',
  disabled = false,
  required = false,
  helperText,
  sx,
  getSecondaryText,
  searchFields = [],
}) {
  const selected = drivers.find((d) => d.id === value) || null;

  return (
    <Autocomplete
      fullWidth={fullWidth}
      disabled={disabled}
      sx={sx}
      options={drivers}
      value={selected}
      autoHighlight
      openOnFocus
      onChange={(_e, d) => onChange(d?.id || '')}
      getOptionLabel={(d) => driverDisplayName(d)}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        return opts.filter((d) => driverHay(d, searchFields).includes(q));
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
                <PersonOutlineIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
                {params.InputProps.startAdornment}
              </>
            ),
          }}
        />
      )}
      renderOption={(props, d) => (
        <li {...props} key={d.id}>
          <Stack sx={{ py: 0.15 }}>
            <Typography variant="body2" fontWeight={700}>{driverDisplayName(d)}</Typography>
            <Typography variant="caption" color="text.secondary">
              {getSecondaryText?.(d)
                || (d.assignedVehicle?.registrationNumber ? `Truck ${d.assignedVehicle.registrationNumber}` : (d.externalName ? 'External driver' : 'No truck assigned'))}
            </Typography>
          </Stack>
        </li>
      )}
    />
  );
}
