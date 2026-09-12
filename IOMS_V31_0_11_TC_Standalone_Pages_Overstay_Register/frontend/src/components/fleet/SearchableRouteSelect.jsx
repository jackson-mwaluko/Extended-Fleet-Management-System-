import { Autocomplete, Chip, Stack, TextField, Typography } from '@mui/material';
import RouteIcon from '@mui/icons-material/AltRouteOutlined';

const listboxSx = {
  maxHeight: 320,
  minWidth: 340,
  '& .MuiAutocomplete-option': { alignItems: 'flex-start', py: 1, whiteSpace: 'normal' },
};

function routeTitle(route) {
  return route?.name || [route?.origin, route?.destination].filter(Boolean).join(' → ') || 'Route';
}

function routePath(route) {
  if (!route?.origin && !route?.destination) return '';
  return `${route.origin || '—'} → ${route.destination || '—'}`;
}

function routeHay(route, prettyFn) {
  return [
    route.name,
    route.origin,
    route.destination,
    route.complianceOperation,
    prettyFn?.(route.complianceOperation || 'LOCAL'),
    route.distanceKm,
  ].filter((v) => v != null && v !== '').join(' ').toLowerCase();
}

export function SearchableRouteSelect({
  routes = [],
  value = '',
  onChange,
  label = 'Route',
  size = 'small',
  fullWidth = true,
  placeholder = 'Type to search routes…',
  disabled = false,
  helperText,
  pretty = (value) => value,
  sx,
}) {
  const selected = routes.find((r) => r.id === value) || null;
  const selectedHelper = selected
    ? [routePath(selected), pretty(selected.complianceOperation || 'LOCAL'), selected.distanceKm != null ? `${Number(selected.distanceKm).toLocaleString()} km` : ''].filter(Boolean).join(' · ')
    : helperText;

  return (
    <Autocomplete
      fullWidth={fullWidth}
      disabled={disabled}
      sx={sx}
      options={routes}
      value={selected}
      autoHighlight
      openOnFocus
      onChange={(_e, route) => onChange(route?.id || '')}
      getOptionLabel={(route) => routeTitle(route)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      ListboxProps={{ sx: listboxSx }}
      slotProps={{ popper: { sx: { minWidth: 360 } } }}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        if (!q) return opts;
        return opts.filter((route) => routeHay(route, pretty).includes(q));
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          size={size}
          label={label}
          placeholder={placeholder}
          helperText={selectedHelper}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <>
                <RouteIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: 'text.disabled' }} />
                {params.InputProps.startAdornment}
              </>
            ),
            sx: { '& input': { textOverflow: 'clip' } },
          }}
        />
      )}
      renderOption={(props, route) => {
        const title = routeTitle(route);
        const path = routePath(route);
        const operation = pretty(route.complianceOperation || 'LOCAL');
        return (
          <li {...props} key={route.id}>
            <Stack sx={{ py: 0.15, width: '100%', minWidth: 0 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                <Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.35, flex: 1 }}>
                  {title}
                </Typography>
                <Chip size="small" label={operation} sx={{ flexShrink: 0, height: 22, fontWeight: 700 }} />
              </Stack>
              {path && path !== title && (
                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.35, mt: 0.25 }}>
                  {path}
                </Typography>
              )}
              {route.distanceKm != null && (
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.15 }}>
                  {Number(route.distanceKm).toLocaleString()} km
                </Typography>
              )}
            </Stack>
          </li>
        );
      }}
    />
  );
}
