/*
 * Small pieces shared by the E-Office workflow pages: a colleague picker
 * (search by name, job title or email), opening a stored file, and dates.
 */
import { useEffect, useMemo, useState } from 'react';
import { Autocomplete, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import { api } from '../../api/client.js';

export const dayTime = (d) => (d ? new Date(d).toLocaleString(undefined, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const stamp = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
/** A Date as the value of a datetime-local input, in local time. */
export const localInput = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export async function openStoredFile(url) {
  const r = await api.get(url, { responseType: 'blob', _silent: true });
  const href = URL.createObjectURL(r.data);
  window.open(href, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

/** Colleagues by name (the same people you could book an appointment with). */
export function PeoplePicker({ label, value, onChange, multiple = false, required = false, helperText, exclude = [] }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => api.get('/doc-centre/appointments/hosts', { params: { q: q || undefined }, _silent: true })
      .then((r) => { if (live) setFound(r.data.data || []); }).catch(() => { if (live) setFound([]); }), q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const options = useMemo(() => {
    const all = new Map(found.map((p) => [p.id, p]));
    for (const p of multiple ? value || [] : value ? [value] : []) if (!all.has(p.id)) all.set(p.id, p);
    return [...all.values()].filter((p) => !exclude.includes(p.id));
  }, [found, value, multiple, exclude]);
  return (
    <Autocomplete multiple={multiple} options={options} value={multiple ? value || [] : value || null} onChange={(_e, v) => onChange(v)}
      getOptionLabel={(p) => p?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(x) => x}
      onInputChange={(_e, v, reason) => { if (reason === 'input') setQ(v); }}
      renderOption={(props, p) => (
        <li {...props} key={p.id}><Box><Typography fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.department].filter(Boolean).join(' · ') || ' '}</Typography></Box></li>
      )}
      renderInput={(params) => <TextField {...params} label={label} required={required} helperText={helperText} placeholder="Search by name" />} />
  );
}

/** Pick files to send with a form (kept in the parent's state). */
export function FilePicker({ files, onChange, max = 5, label = 'Attach files' }) {
  return (
    <Box>
      <Button component="label" startIcon={<AttachIcon />} variant="outlined">{label}
        <input hidden type="file" multiple onChange={(e) => { onChange([...files, ...Array.from(e.target.files || [])].slice(0, max)); e.target.value = ''; }} />
      </Button>
      {!!files.length && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {files.map((f, i) => <Chip key={`${f.name}${i}`} label={f.name} onDelete={() => onChange(files.filter((_x, j) => j !== i))} size="small" />)}
        </Stack>
      )}
    </Box>
  );
}

/** Stored files as buttons that open them. */
export function StoredFiles({ files, urlOf, onError }) {
  if (!files?.length) return <Typography variant="body2" color="text.secondary">None</Typography>;
  return files.map((f) => (
    <Button key={f.index} size="small" startIcon={<AttachIcon />} onClick={() => openStoredFile(urlOf(f)).catch(() => onError?.('Could not open the file.'))} sx={{ display: 'flex', justifyContent: 'flex-start', textAlign: 'left', px: 0.5 }}>{f.name}</Button>
  ));
}
