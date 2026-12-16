/*
 * Shared pieces of the Document Centre: status chips, the PDF page renderer
 * (pdf.js), a drawing pad for signatures, PIN / app password fields, and
 * images that need the sign-in token (specimens of signatures and stamps).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Autocomplete, Box, Button, Chip, CircularProgress, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../../api/client.js';

export const STATUS = {
  DRAFT: { label: 'Draft', color: 'default' },
  AWAITING_SIGNATURE: { label: 'Awaiting signature', color: 'warning' },
  PARTIALLY_SIGNED: { label: 'Partially signed', color: 'info' },
  AWAITING_STAMP: { label: 'Awaiting stamp', color: 'warning' },
  RETURNED: { label: 'Returned', color: 'error' },
  REJECTED: { label: 'Rejected', color: 'error' },
  COMPLETED: { label: 'Completed', color: 'success' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
};
export const ACTION_LABEL = { SIGN: 'Sign', STAMP: 'Stamp', SIGN_AND_STAMP: 'Sign and stamp' };
export const STEP_STATUS = { WAITING: 'Waiting', PENDING: 'Their turn', DONE: 'Done', RETURNED: 'Returned', REJECTED: 'Rejected' };
export const EVENT_LABEL = {
  CREATED: 'Uploaded', UPDATED: 'Details or signers changed', FILE_REPLACED: 'New file uploaded', SUBMITTED: 'Sent for signing', RESUBMITTED: 'Sent again',
  VIEWED: 'Opened', SIGNED: 'Signed', STAMPED: 'Stamped', SIGNED_AND_STAMPED: 'Signed and stamped', RETURNED: 'Returned', REJECTED: 'Rejected',
  COMPLETED: 'Completed and sealed', CANCELLED: 'Cancelled', REMINDED: 'Reminder sent', DOWNLOADED: 'Signed copy downloaded',
};
// One colour per signer, for their boxes and their row.
export const SIGNER_COLOURS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f'];
export const pretty = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : '');
export const errorText = (e, fallback) => e?.response?.data?.message || fallback;

export function StatusChip({ status, size = 'small' }) {
  const s = STATUS[status] || { label: pretty(status), color: 'default' };
  return <Chip size={size} color={s.color} label={s.label} variant={s.color === 'default' ? 'outlined' : 'filled'} sx={{ fontWeight: 700 }} />;
}

/** An image from an endpoint that needs the sign-in token. */
export function AuthImage({ path, alt, version, sx }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true; let made = null;
    setFailed(false);
    api.get(path, { responseType: 'blob', _silent: true })
      .then((r) => { if (live) { made = URL.createObjectURL(r.data); setUrl(made); } })
      .catch(() => live && setFailed(true));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [path, version]);
  if (failed) return <Typography variant="caption" color="text.secondary">No preview</Typography>;
  if (!url) return <CircularProgress size={18} />;
  return <Box component="img" src={url} alt={alt} sx={{ maxWidth: '100%', display: 'block', ...sx }} />;
}

/** Downloads a PDF from an endpoint that needs the sign-in token. */
export async function downloadPdf(path, name) {
  const r = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(r.data);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const lib = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  pdfjs = lib;
  return lib;
}

/**
 * The pages of a PDF, one under the other, fitted to the width available.
 * `overlay(pageNumber, { width, height })` draws on top of each page (the boxes).
 * `onPageClick(pageNumber, { x, y })` gets the click as fractions of the page.
 */
export function PdfPages({ path, version, overlay, onPageClick, maxWidth = 860 }) {
  const holder = useRef(null);
  const [pages, setPages] = useState([]); // [{ width, height, canvas }]
  const [error, setError] = useState('');
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    const measure = () => setWidth(Math.min(maxWidth, el.clientWidth || maxWidth));
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [maxWidth]);

  useEffect(() => {
    if (!width) return undefined;
    let live = true; let task = null;
    setError('');
    (async () => {
      try {
        const lib = await loadPdfjs();
        const r = await api.get(path, { responseType: 'arraybuffer', _silent: true });
        task = lib.getDocument({ data: new Uint8Array(r.data) });
        const pdf = await task.promise;
        const out = [];
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        for (let n = 1; n <= pdf.numPages; n += 1) {
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const scale = width / base.width;
          const viewport = page.getViewport({ scale: scale * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
          await page.render({ canvas, viewport }).promise;
          out.push({ width, height: base.height * scale, url: canvas.toDataURL('image/png') });
          if (!live) return;
          setPages([...out]);
        }
      } catch (e) {
        if (live) setError(errorText(e, 'The document could not be shown.'));
      }
    })();
    return () => { live = false; task?.destroy?.(); };
  }, [path, version, width]);

  const click = (n, e) => {
    if (!onPageClick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onPageClick(n, { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
  };

  return (
    <Box ref={holder} sx={{ width: '100%' }}>
      {error && <Typography color="error" sx={{ p: 2 }}>{error}</Typography>}
      {!error && !pages.length && <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>}
      <Stack spacing={2} alignItems="center">
        {pages.map((p, i) => (
          <Box key={i} sx={{ position: 'relative', width: p.width, height: p.height, boxShadow: '0 1px 6px rgba(15,23,42,.18)', bgcolor: '#fff', cursor: onPageClick ? 'crosshair' : 'default', userSelect: 'none' }}
            onClick={(e) => { if (e.target === e.currentTarget || e.target.dataset.page) click(i + 1, e); }}>
            <img src={p.url} alt={`Page ${i + 1}`} data-page={i + 1} draggable={false} style={{ width: '100%', height: '100%', display: 'block' }} />
            {overlay?.(i + 1, p)}
            <Typography variant="caption" sx={{ position: 'absolute', bottom: 4, right: 8, color: 'text.disabled' }}>{i + 1}</Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

/** Draw with a mouse, pen or finger. `onChange(dataUrl | null)`. */
export function SignaturePad({ onChange, height = 180, prominent = false }) {
  const ref = useRef(null);
  const pointer = useRef(null);
  const [inked, setInked] = useState(false);
  const hintId = useId();

  const point = (event) => {
    const canvas = ref.current;
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  };
  const down = (event) => {
    if (event.button !== 0 || pointer.current) return;
    const canvas = ref.current;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (!inked) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.lineWidth = (prominent ? 3.1 : 2.4) * canvas.height / rect.height;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = '#0f1f4b';
    pointer.current = { id: event.pointerId, moved: false, last: point(event) };
    canvas.setPointerCapture?.(event.pointerId);
  };
  const move = (event) => {
    const stroke = pointer.current;
    if (!stroke || stroke.id !== event.pointerId) return;
    const context = ref.current.getContext('2d');
    const next = point(event);
    context.beginPath();
    context.moveTo(...stroke.last);
    context.lineTo(...next);
    context.stroke();
    stroke.last = next;
    if (!stroke.moved) {
      stroke.moved = true;
      setInked(true);
    }
  };
  const up = (event) => {
    const stroke = pointer.current;
    if (!stroke || stroke.id !== event.pointerId) return;
    pointer.current = null;
    if (stroke.moved) onChange?.(ref.current.toDataURL('image/png'));
  };
  const clear = () => {
    const canvas = ref.current;
    pointer.current = null;
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setInked(false);
    onChange?.(null);
  };

  return (
    <Box>
      <Box sx={{
        position: 'relative', overflow: 'hidden', bgcolor: '#fff', borderRadius: prominent ? '16px' : 2,
        border: prominent ? '2px solid' : '1px dashed', borderColor: prominent ? 'primary.main' : 'divider',
      }}>
        {prominent && !inked && (
          <Box aria-hidden="true" sx={{ position: 'absolute', top: '68%', left: '8%', right: '8%', borderBottom: '1px dashed #8490ac', pointerEvents: 'none' }}>
            <Typography sx={{ color: '#556482', fontSize: 14, fontWeight: 700, position: 'absolute', bottom: 6, left: 0 }}>× Sign here</Typography>
          </Box>
        )}
        <Box component="canvas" ref={ref} aria-label="Signature drawing area" aria-describedby={hintId}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onPointerLeave={up}
          sx={{ width: '100%', height, position: 'relative', touchAction: 'none', cursor: 'crosshair', display: 'block' }} />
      </Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.6 }}>
        <Typography id={hintId} variant={prominent ? 'body2' : 'caption'} color="text.secondary">Sign inside the box.</Typography>
        <Button size="small" onClick={clear} startIcon={prominent ? <DeleteIcon /> : undefined}
          sx={{ textTransform: 'none', fontWeight: prominent ? 750 : undefined }}>Clear</Button>
      </Stack>
    </Box>
  );
}

/** PIN or app password, as { pin } or { password }, through onChange. */
export function IdentityFields({ hasPin, value, onChange, onEnter }) {
  const [mode, setMode] = useState(hasPin ? 'PIN' : 'PASSWORD');
  useEffect(() => { setMode(hasPin ? 'PIN' : 'PASSWORD'); }, [hasPin]);
  const set = (m, v) => onChange(m === 'PIN' ? { pin: v } : { password: v });
  return (
    <Box>
      <Tabs value={mode} onChange={(_e, m) => { setMode(m); onChange({}); }} sx={{ minHeight: 36, mb: 1.5 }}>
        <Tab value="PIN" label="PIN" disabled={!hasPin} sx={{ textTransform: 'none', fontWeight: 800, minHeight: 36 }} />
        <Tab value="PASSWORD" label="App password" sx={{ textTransform: 'none', fontWeight: 800, minHeight: 36 }} />
      </Tabs>
      {/* A fixed label above the box: a floating one collides with the tabs (and with browser autofill). */}
      <Typography component="label" htmlFor="dc-identity" variant="body2" sx={{ display: 'block', fontWeight: 600, mb: 0.75, mt: 0.5 }}>
        {mode === 'PIN' ? 'Your PIN' : 'Your app password'}
      </Typography>
      {mode === 'PIN'
        ? <TextField fullWidth size="small" type="password" value={value.pin || ''} autoComplete="off" placeholder="4–6 digits"
          inputProps={{ id: 'dc-identity', inputMode: 'numeric', maxLength: 6, autoComplete: 'off' }} onChange={(e) => set('PIN', e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.(); }} />
        : <TextField fullWidth size="small" type="password" value={value.password || ''}
          inputProps={{ id: 'dc-identity', autoComplete: 'current-password' }}
          onChange={(e) => set('PASSWORD', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.(); }} />}
      {!hasPin && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>Tip: set a PIN on the My signature page to sign faster.</Typography>}
    </Box>
  );
}

export const identityReady = (v) => (v.pin && v.pin.length >= 4) || !!v.password;

/** Search the people of a company and pick one. */
export function PersonPicker({ companyId, exclude = [], onPick, label = 'Add a person' }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.get('/doc-centre/people', { params: { q: q || undefined, companyId: companyId || undefined }, _silent: true })
        .then((r) => { if (live) { setOptions(r.data.data || []); setFailed(false); } })
        .catch(() => { if (live) { setOptions([]); setFailed(true); } })
        .finally(() => live && setLoading(false));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, companyId]);
  const shown = useMemo(() => options.filter((o) => !exclude.includes(o.id)), [options, exclude]);
  return (
    <Autocomplete size="small" options={shown} loading={loading} value={null} inputValue={q} onInputChange={(_e, v, reason) => reason !== 'reset' && setQ(v)} filterOptions={(x) => x}
      openOnFocus loadingText="Searching…"
      noOptionsText={failed ? 'Could not load people. Check your connection and try again.' : q ? `No one found for “${q}”` : 'No people found in this company.'}
      getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_e, v) => { if (v) { onPick(v); setQ(''); } }}
      renderOption={(props, o) => (
        <li {...props} key={o.id}>
          <Box><Typography variant="body2" fontWeight={700}>{o.name}</Typography>
            <Typography variant="caption" color="text.secondary">{[o.jobTitle, o.department].filter(Boolean).join(' · ') || pretty(o.role)}</Typography></Box>
        </li>
      )}
      renderInput={(p) => <TextField {...p} label={label} placeholder="Search by name or job title" />} />
  );
}
