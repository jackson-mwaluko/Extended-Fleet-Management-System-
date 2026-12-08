/*
 * A place name, picked from the company's places (the list behind routes,
 * shipments and rates) or typed when it is a new town. Saving a route with a
 * new name adds it to the places, so it is entered only once.
 */
import { useEffect, useState } from 'react';
import { Autocomplete, InputAdornment, TextField } from '@mui/material';
import { api } from '../../api/client.js';

let cache = null; // one load per session; a route save refreshes it
export const forgetPlaces = () => { cache = null; };

export function usePlaces() {
  const [places, setPlaces] = useState(cache || []);
  useEffect(() => {
    let alive = true;
    if (!cache) {
      cache = api.get('/fleet/cargo/locations', { _silent: true })
        .then(({ data }) => data.data || [])
        .catch(() => []);
    }
    Promise.resolve(cache).then((rows) => { if (alive) { cache = rows; setPlaces(rows); } });
    return () => { alive = false; };
  }, []);
  return places;
}

export default function PlaceField({ label, value, onChange, required, helperText, size = 'small', icon: Icon = null, placeholder }) {
  const places = usePlaces();
  const names = [...new Set(places.map((p) => p.name).filter(Boolean))].sort();
  return (
    <Autocomplete
      freeSolo
      options={names}
      value={value || ''}
      inputValue={value || ''}
      onInputChange={(_e, v) => onChange(v)}
      onChange={(_e, v) => onChange(v || '')}
      renderInput={(params) => (
        <TextField
          {...params} fullWidth size={size} label={label} required={required} helperText={helperText} placeholder={placeholder}
          InputProps={Icon ? { ...params.InputProps, startAdornment: <><InputAdornment position="start"><Icon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment>{params.InputProps.startAdornment}</> } : params.InputProps}
        />
      )}
    />
  );
}
