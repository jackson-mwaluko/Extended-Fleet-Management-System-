import { Autocomplete, Stack, TextField, Typography } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';

const ALL_SENTINEL = '__all_trucks__';
const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

function truckHay(vehicle, extraFields = []) {
  return [
    vehicle.registrationNumber,
    vehicle.make,
    vehicle.model,
    vehicle.status,
    vehicle.overallStatus,
    vehicle.driver?.displayName,
    vehicle.driver?.name,
    vehicle.assignedDriver?.name,
    vehicle.trailer?.registrationNumber,
    ...extraFields.map((fn) => (typeof fn === 'function' ? fn(vehicle) : vehicle[fn])),
  ].filter(Boolean).join(' ').toLowerCase();
}

export function SearchableTruckSelect({
  vehicles = [],
  value = '',
  onChange,
  label = 'Truck',
  size = 'small',
  fullWidth = true,
  allowAll = false,
  allLabel = 'All trucks',
  placeholder = 'Type to search…',
  disabled = false,
  required = false,
  error = false,
  helperText,
  inputRef,
  sx,
  getSecondaryText,
  searchFields = [],
}) {
  const allOption = allowAll ? { id: ALL_SENTINEL, registrationNumber: allLabel, _all: true } : null;
  const options = allOption ? [allOption, ...vehicles] : vehicles;

  const selected = (() => {
    if (allowAll && !value) return allOption;
    return vehicles.find((v) => v.id === value) || null;
  })();

  return (
    <Autocomplete
      fullWidth={fullWidth}
      disabled={disabled}
      sx={sx}
      options={options}
      value={selected}
      autoHighlight
      openOnFocus
      onChange={(_e, v) => onChange(v?._all ? '' : (v?.id || ''))}
      getOptionLabel={(v) => v?.registrationNumber || ''}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        return opts.filter((v) => {
          if (v._all) return allLabel.toLowerCase().includes(q);
          return truckHay(v, searchFields).includes(q);
        });
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          size={size}
          label={label}
          required={required}
          error={error}
          placeholder={placeholder}
          helperText={helperText}
          inputRef={inputRef}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <>
                <LocalShippingIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
                {params.InputProps.startAdornment}
              </>
            ),
          }}
        />
      )}
      renderOption={(props, v) => (
        <li {...props} key={v.id}>
          {v._all ? (
            <Typography variant="body2" fontWeight={700}>{allLabel}</Typography>
          ) : (
            <Stack sx={{ py: 0.15 }}>
              <Typography variant="body2" fontWeight={700}>{v.registrationNumber}</Typography>
              {(getSecondaryText?.(v) || [v.make, v.model].filter(Boolean).join(' ')) && (
                <Typography variant="caption" color="text.secondary">
                  {getSecondaryText?.(v) || [v.make, v.model].filter(Boolean).join(' ')}
                </Typography>
              )}
            </Stack>
          )}
        </li>
      )}
    />
  );
}
