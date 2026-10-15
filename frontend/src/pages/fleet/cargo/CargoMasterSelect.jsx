import { Autocomplete, Stack, TextField, Typography } from '@mui/material';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import { normalizeMasterText } from './_shared.js';

const CREATE_PREFIX = '__create__';

const listboxSx = { maxHeight: 320, '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1 } };

function optionHay(option, getOptionLabel, searchFields = []) {
  return [
    getOptionLabel(option),
    ...searchFields.map((k) => option?.[k]),
  ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * Searchable master-data select with optional inline create ("+ Create …").
 */
export default function CargoMasterSelect({
  label,
  options = [],
  value = '',
  onChange,
  getOptionLabel = (o) => o?.name || '',
  getOptionSecondary,
  loading = false,
  disabled = false,
  required = false,
  canCreate = false,
  onCreate,
  searchFields = [],
  placeholder = 'Type to search…',
  size = 'small',
  sx,
}) {
  const selected = options.find((o) => o.id === value) || null;

  const handleChange = async (_e, option) => {
    if (!option) {
      onChange('');
      return;
    }
    if (option._create) {
      const created = await onCreate?.(option._createName);
      if (created?.id) onChange(created.id);
      return;
    }
    onChange(option.id);
  };

  return (
    <Autocomplete
      fullWidth
      sx={sx}
      disabled={disabled || loading}
      loading={loading}
      options={options}
      value={selected}
      autoHighlight
      openOnFocus
      onChange={handleChange}
      getOptionLabel={(o) => (o._create ? o.label : getOptionLabel(o))}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      ListboxProps={{ sx: listboxSx }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        const filtered = !q
          ? opts
          : opts.filter((o) => optionHay(o, getOptionLabel, searchFields).includes(q));

        if (canCreate && q) {
          const normalized = normalizeMasterText(inputValue);
          const exists = opts.some((o) => normalizeMasterText(getOptionLabel(o)) === normalized);
          if (!exists && normalized) {
            return [{
              id: `${CREATE_PREFIX}${normalized}`,
              _create: true,
              _createName: normalized,
              label: `+ Create "${normalized}"`,
            }, ...filtered];
          }
        }
        return filtered;
      }}
      renderInput={(params) => (
        <TextField {...params} size={size} label={label} required={required} placeholder={placeholder} />
      )}
      renderOption={(props, option) => (
        <li {...props} key={option.id}>
          {option._create ? (
            <Stack direction="row" spacing={1} alignItems="center">
              <AddCircleOutlineIcon fontSize="small" color="primary" />
              <Typography variant="body2" fontWeight={700} color="primary.main">{option.label}</Typography>
            </Stack>
          ) : (
            <Stack sx={{ py: 0.15 }}>
              <Typography variant="body2" fontWeight={700}>{getOptionLabel(option)}</Typography>
              {getOptionSecondary?.(option) && (
                <Typography variant="caption" color="text.secondary">{getOptionSecondary(option)}</Typography>
              )}
            </Stack>
          )}
        </li>
      )}
    />
  );
}
