/*
 * The document builder's editor: a list of blocks (heading, paragraph, list,
 * table, signature block, space, page break), each with its own inputs.
 * Text takes **bold**, *italic* and {{placeholders}} (the {{ }} button inserts one).
 * Also the editor of a template's fields, and the form that fills them in.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Autocomplete, Box, Button, Card, Checkbox, FormControlLabel, IconButton, ListSubheader, Menu, MenuItem, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DataObjectIcon from '@mui/icons-material/DataObject';
import { api } from '../../api/client.js';

export const BLOCK_LABEL = {
  heading: 'Heading', paragraph: 'Paragraph', recipient: 'Addressee', list: 'List', table: 'Table', image: 'Picture', signatures: 'Signature block', spacer: 'Space', pageBreak: 'Page break',
};
const NEW_BLOCK = {
  heading: () => ({ type: 'heading', text: '', level: 1 }),
  paragraph: () => ({ type: 'paragraph', text: '' }),
  list: () => ({ type: 'list', items: [''], ordered: false }),
  table: () => ({ type: 'table', header: true, rows: [['', ''], ['', '']] }),
  signatures: () => ({ type: 'signatures', signatories: [{ slot: 1, stamp: false, lines: ['{{sender.name}}', '{{sender.jobTitle}}'] }] }),
  spacer: () => ({ type: 'spacer', size: 'medium' }),
  pageBreak: () => ({ type: 'pageBreak' }),
  recipient: () => ({ type: 'recipient', lines: ['Name', 'Title', 'Organisation', 'P.O. Box, City'] }),
  image: () => ({ type: 'image', key: '', width: 'medium', align: 'center', caption: '' }),
};

/** A picture of this document, loaded with the user's session. */
function ImageThumb({ url }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    let href = '';
    if (!url) return undefined;
    api.get(url, { responseType: 'blob', _silent: true }).then((r) => { if (!live) return; href = URL.createObjectURL(r.data); setSrc(href); }).catch(() => null);
    return () => { live = false; if (href) URL.revokeObjectURL(href); };
  }, [url]);
  return src ? <Box component="img" src={src} alt="" sx={{ maxWidth: '100%', maxHeight: 160, borderRadius: 1, border: 1, borderColor: 'divider' }} /> : null;
}
const ALIGN = [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justified']];

/** Placeholders available in a document: built-ins and the template's fields. */
export function placeholderGroups(options, fields = []) {
  const groups = [{ title: 'Company and document', items: (options?.placeholders || []).map((p) => ({ key: p.key, label: p.label })) }];
  const own = [];
  for (const f of fields) {
    if (f.type === 'employee') (options?.employeeKeys || []).forEach((k) => own.push({ key: `${f.key}.${k.key}`, label: `${f.label}: ${k.label}` }));
    else own.push({ key: f.key, label: f.label });
  }
  if (own.length) groups.push({ title: 'This document\'s fields', items: own });
  return groups;
}

/** A text field with a {{ }} button that inserts a placeholder where the cursor is. */
function PlaceholderText({ value, onChange, groups, multiline, label, minRows, sx, size = 'small' }) {
  const ref = useRef(null);
  const caret = useRef(null); // where the cursor was last; none yet: the end
  const [anchor, setAnchor] = useState(null);
  const remember = () => { const el = ref.current; if (el) caret.current = [el.selectionStart, el.selectionEnd]; };
  const insert = (key) => {
    const el = ref.current;
    const [at, end] = caret.current && caret.current[0] <= value.length ? caret.current : [value.length, value.length];
    const token = `{{${key}}}`;
    onChange(`${value.slice(0, at)}${token}${value.slice(end)}`);
    setAnchor(null);
    caret.current = [at + token.length, at + token.length];
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };
  return (
    <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={sx}>
      <TextField inputRef={ref} fullWidth size={size} label={label} value={value} multiline={multiline} minRows={minRows} onChange={(e) => { onChange(e.target.value); caret.current = [e.target.selectionStart, e.target.selectionEnd]; }} onSelect={remember} onKeyUp={remember} onClick={remember} />
      <Tooltip title="Insert a placeholder">
        <IconButton size="small" aria-label="Insert a placeholder" onClick={(e) => setAnchor(e.currentTarget)} sx={{ mt: 0.5 }}><DataObjectIcon fontSize="small" /></IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 380 } } }}>
        {groups.flatMap((g) => [
          <ListSubheader key={`h-${g.title}`}>{g.title}</ListSubheader>,
          ...g.items.map((p) => <MenuItem key={p.key} dense onClick={() => insert(p.key)}>{p.label}<Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{`{{${p.key}}}`}</Typography></MenuItem>),
        ])}
      </Menu>
    </Stack>
  );
}

function BlockBody({ block, set, groups, images }) {
  switch (block.type) {
    case 'recipient':
      return <PlaceholderText label="Addressee, one line each (name, title, organisation, address)" multiline minRows={3} value={(block.lines || []).join('\n')} onChange={(t) => set({ lines: t.split('\n').slice(0, 8) })} groups={groups} />;
    case 'image':
      return (
        <Stack spacing={1}>
          {block.key && images?.urlOf ? <ImageThumb url={images.urlOf(block.key)} /> : <Typography variant="body2" color="text.secondary">No picture yet.</Typography>}
          {images?.upload && (
            <Button size="small" component="label" variant="outlined" sx={{ alignSelf: 'flex-start' }}>{block.key ? 'Change the picture' : 'Upload a picture'}
              <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const img = await images.upload(f); if (img) set({ key: img.key }); }} />
            </Button>
          )}
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Width" value={block.width || 'medium'} onChange={(e) => set({ width: e.target.value })} sx={{ width: 150 }}>
              <MenuItem value="small">Small</MenuItem><MenuItem value="medium">Half page</MenuItem><MenuItem value="large">Large</MenuItem><MenuItem value="full">Full width</MenuItem>
            </TextField>
            <TextField select size="small" label="Align" value={block.align || 'center'} onChange={(e) => set({ align: e.target.value })} sx={{ width: 140 }}>
              {ALIGN.slice(0, 3).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField size="small" label="Caption (optional)" value={block.caption || ''} onChange={(e) => set({ caption: e.target.value })} inputProps={{ maxLength: 200 }} />
        </Stack>
      );
    case 'heading':
      return (
        <Stack spacing={1}>
          <PlaceholderText label="Heading" value={block.text || ''} onChange={(text) => set({ text })} groups={groups} />
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Size" value={block.level || 1} onChange={(e) => set({ level: Number(e.target.value) })} sx={{ width: 140 }}>
              <MenuItem value={1}>Large</MenuItem><MenuItem value={2}>Small</MenuItem>
            </TextField>
            <TextField select size="small" label="Align" value={block.align || 'left'} onChange={(e) => set({ align: e.target.value })} sx={{ width: 140 }}>
              {ALIGN.slice(0, 3).map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      );
    case 'paragraph':
      return (
        <Stack spacing={1}>
          <PlaceholderText label="Text" multiline minRows={3} value={block.text || ''} onChange={(text) => set({ text })} groups={groups} />
          <TextField select size="small" label="Align" value={block.align || 'left'} onChange={(e) => set({ align: e.target.value })} sx={{ width: 160 }}>
            {ALIGN.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
        </Stack>
      );
    case 'list':
      return (
        <Stack spacing={1}>
          <PlaceholderText label="One item per line" multiline minRows={3} value={(block.items || []).join('\n')} onChange={(t) => set({ items: t.split('\n') })} groups={groups} />
          <FormControlLabel control={<Switch size="small" checked={!!block.ordered} onChange={(e) => set({ ordered: e.target.checked })} />} label={<Typography variant="body2">Numbered</Typography>} />
        </Stack>
      );
    case 'table': {
      const rows = block.rows?.length ? block.rows : [['']];
      const cols = Math.max(...rows.map((r) => r.length), 1);
      const setCell = (ri, ci, v) => set({ rows: rows.map((r, i) => (i === ri ? Array.from({ length: cols }, (_, j) => (j === ci ? v : r[j] ?? '')) : r)) });
      return (
        <Stack spacing={1}>
          <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr)) 32px`, gap: 0.75, alignItems: 'center' }}>
            {rows.map((r, ri) => [
              ...Array.from({ length: cols }, (_, ci) => (
                <TextField key={`${ri}-${ci}`} size="small" value={r[ci] ?? ''} placeholder={block.header && ri === 0 ? 'Heading' : ''} onChange={(e) => setCell(ri, ci, e.target.value)}
                  inputProps={{ 'aria-label': `Row ${ri + 1} column ${ci + 1}`, style: { fontWeight: block.header && ri === 0 ? 700 : 400 } }} />
              )),
              <IconButton key={`d-${ri}`} size="small" aria-label="Remove row" disabled={rows.length < 2} onClick={() => set({ rows: rows.filter((_, i) => i !== ri) })}><DeleteIcon fontSize="inherit" /></IconButton>,
            ])}
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button size="small" onClick={() => set({ rows: [...rows, Array(cols).fill('')] })}>Add row</Button>
            <Button size="small" disabled={cols >= 8} onClick={() => set({ rows: rows.map((r) => [...Array.from({ length: cols }, (_, j) => r[j] ?? ''), '']) })}>Add column</Button>
            <Button size="small" disabled={cols < 2} onClick={() => set({ rows: rows.map((r) => r.slice(0, cols - 1)) })}>Remove last column</Button>
            <FormControlLabel control={<Switch size="small" checked={block.header !== false} onChange={(e) => set({ header: e.target.checked })} />} label={<Typography variant="body2">First row is a heading</Typography>} />
          </Stack>
          <Typography variant="caption" color="text.secondary">Placeholders work in cells too, e.g. {'{{employee.name}}'}.</Typography>
        </Stack>
      );
    }
    case 'signatures': {
      const list = block.signatories?.length ? block.signatories : [];
      const setOne = (i, patch) => set({ signatories: list.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
      return (
        <Stack spacing={1.25}>
          {list.map((s, i) => (
            <Box key={i} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.25 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <TextField select size="small" label="Signs as" value={s.slot || 1} onChange={(e) => setOne(i, { slot: Number(e.target.value) })} sx={{ width: 150 }}>
                  {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={n}>Signatory {n}</MenuItem>)}
                </TextField>
                <FormControlLabel control={<Checkbox size="small" checked={!!s.stamp} onChange={(e) => setOne(i, { stamp: e.target.checked })} />} label={<Typography variant="body2">Stamp too</Typography>} />
                <Box sx={{ flex: 1 }} />
                <IconButton size="small" aria-label="Remove signatory" onClick={() => set({ signatories: list.filter((_, j) => j !== i) })}><DeleteIcon fontSize="inherit" /></IconButton>
              </Stack>
              <PlaceholderText label="Lines under the signature (name, title)" multiline minRows={2} value={(s.lines || []).join('\n')} onChange={(t) => setOne(i, { lines: t.split('\n').slice(0, 4) })} groups={groups} />
            </Box>
          ))}
          <Button size="small" startIcon={<AddIcon />} disabled={list.length >= 3} onClick={() => set({ signatories: [...list, { slot: list.length + 1, stamp: false, lines: [''] }] })} sx={{ alignSelf: 'flex-start' }}>Add a signatory beside</Button>
          <Typography variant="caption" color="text.secondary">When you send the document for signature, you choose who is signatory 1, 2 and so on. Their boxes are placed here for you.</Typography>
        </Stack>
      );
    }
    case 'spacer':
      return (
        <TextField select size="small" label="Height" value={block.size || 'medium'} onChange={(e) => set({ size: e.target.value })} sx={{ width: 160 }}>
          <MenuItem value="small">Small</MenuItem><MenuItem value="medium">Medium</MenuItem><MenuItem value="large">Large</MenuItem>
        </TextField>
      );
    default:
      return <Typography variant="body2" color="text.secondary">What follows starts on a new page.</Typography>;
  }
}

function AddBlockButton({ onAdd, label = 'Add a block', size = 'small', withImages = false }) {
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Button size={size} startIcon={<AddIcon />} onClick={(e) => setAnchor(e.currentTarget)} sx={{ textTransform: 'none' }}>{label}</Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {Object.entries(BLOCK_LABEL).filter(([type]) => withImages || type !== 'image').map(([type, l]) => <MenuItem key={type} onClick={() => { onAdd(NEW_BLOCK[type]()); setAnchor(null); }}>{l}</MenuItem>)}
      </Menu>
    </>
  );
}

/** images (documents only): { upload(file) → { key }, urlOf(key) } for picture blocks. */
export function BlockEditor({ blocks, onChange, groups, images }) {
  const update = (i, patch) => onChange(blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const insert = (at, block) => onChange([...blocks.slice(0, at), block, ...blocks.slice(at)]);
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const out = [...blocks]; [out[i], out[j]] = [out[j], out[i]]; onChange(out);
  };
  return (
    <Stack spacing={1.25}>
      {blocks.map((b, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Card key={i} variant="outlined" sx={{ borderRadius: 2, p: 1.25 }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
            <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ flex: 1, textTransform: 'uppercase', letterSpacing: 0.5 }}>{BLOCK_LABEL[b.type] || b.type}</Typography>
            <IconButton size="small" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUpIcon fontSize="inherit" /></IconButton>
            <IconButton size="small" aria-label="Move down" disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><ArrowDownIcon fontSize="inherit" /></IconButton>
            <IconButton size="small" aria-label="Remove block" onClick={() => onChange(blocks.filter((_, j) => j !== i))}><DeleteIcon fontSize="inherit" /></IconButton>
          </Stack>
          <BlockBody block={b} set={(patch) => update(i, patch)} groups={groups} images={images} />
          <Box sx={{ mt: 0.5 }}><AddBlockButton label="Add below" withImages={!!images} onAdd={(nb) => insert(i + 1, nb)} /></Box>
        </Card>
      ))}
      {!blocks.length && <AddBlockButton label="Add the first block" size="medium" withImages={!!images} onAdd={(nb) => insert(0, nb)} />}
      <Typography variant="caption" color="text.secondary">Write **bold** or *italic*. A new line in a paragraph starts a new line in the document.</Typography>
    </Stack>
  );
}

const FIELD_LABEL = { text: 'Short text', longText: 'Long text', date: 'Date', number: 'Number', employee: 'Employee' };

/** The fields a template asks for. */
export function FieldsEditor({ fields, onChange, allowEmployee = true }) {
  const set = (i, patch) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const keyOf = (label) => label.trim().replace(/[^A-Za-z0-9]+(.)?/g, (_m, c) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toLowerCase()).slice(0, 40);
  return (
    <Stack spacing={1}>
      {fields.map((f, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Stack key={i} direction="row" spacing={1} alignItems="center">
          <TextField size="small" label="Label" value={f.label} onChange={(e) => set(i, { label: e.target.value, ...(f.auto !== false ? { key: keyOf(e.target.value) } : {}) })} sx={{ flex: 1 }} />
          <TextField size="small" label="Placeholder" value={f.key} onChange={(e) => set(i, { key: e.target.value.replace(/[^A-Za-z0-9_]/g, ''), auto: false })} sx={{ width: 150 }} />
          <TextField select size="small" label="Type" value={f.type} onChange={(e) => set(i, { type: e.target.value })} sx={{ width: 130 }}>
            {Object.entries(FIELD_LABEL).filter(([k]) => allowEmployee || k !== 'employee').map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <Tooltip title="Must be filled in before sending"><Checkbox size="small" checked={!!f.required} onChange={(e) => set(i, { required: e.target.checked })} inputProps={{ 'aria-label': 'Required' }} /></Tooltip>
          <IconButton size="small" aria-label="Remove field" onClick={() => onChange(fields.filter((_, j) => j !== i))}><DeleteIcon fontSize="inherit" /></IconButton>
        </Stack>
      ))}
      <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...fields, { key: `field${fields.length + 1}`, label: '', type: 'text', required: false }])} sx={{ alignSelf: 'flex-start', textTransform: 'none' }}>Add a field</Button>
      {fields.length > 0 && <Typography variant="caption" color="text.secondary">Use a field in the text as {'{{'}placeholder{'}}'}. An employee field gives {'{{employee.name}}'}, {'{{employee.position}}'} and more.</Typography>}
    </Stack>
  );
}

function EmployeePicker({ companyId, value, initial, onChange, label, disabled }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState(initial ? [initial] : []);
  useEffect(() => {
    if (disabled) return undefined;
    let live = true;
    const t = setTimeout(() => api.get('/doc-centre/employees', { params: { q: q || undefined, companyId }, _silent: true })
      .then((r) => live && setOptions((o) => { const map = new Map([...o, ...r.data.data].map((x) => [x.id, x])); return [...map.values()]; })).catch(() => null), 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, companyId, disabled]);
  const selected = options.find((o) => o.id === value) || null;
  return (
    <Autocomplete size="small" options={options} value={selected} disabled={disabled} onChange={(_e, v) => onChange(v?.id || '')} inputValue={q} onInputChange={(_e, v) => setQ(v)}
      filterOptions={(x) => x} getOptionLabel={(o) => `${o.name}${o.number ? ` (${o.number})` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
      renderInput={(p) => <TextField {...p} label={label} helperText={disabled ? 'Only HR and leadership can choose an employee.' : undefined} />} />
  );
}

/** Fills in a document's fields. */
export function FieldsForm({ fields, values, onChange, companyId, employees = {}, canLookupEmployees }) {
  if (!fields.length) return <Typography variant="body2" color="text.secondary">This document has no fields to fill in.</Typography>;
  const set = (k, v) => onChange({ ...values, [k]: v });
  return (
    <Stack spacing={1.5}>
      {fields.map((f) => {
        const label = `${f.label}${f.required ? ' *' : ''}`;
        const v = values?.[f.key] ?? '';
        if (f.type === 'employee') return <EmployeePicker key={f.key} label={label} companyId={companyId} value={v} initial={employees[v]} disabled={!canLookupEmployees} onChange={(id) => set(f.key, id)} />;
        if (f.type === 'date') return <TextField key={f.key} size="small" type="date" label={label} InputLabelProps={{ shrink: true }} value={v} onChange={(e) => set(f.key, e.target.value)} />;
        if (f.type === 'number') return <TextField key={f.key} size="small" type="number" label={label} value={v} onChange={(e) => set(f.key, e.target.value)} />;
        return <TextField key={f.key} size="small" label={label} value={v} multiline={f.type === 'longText'} minRows={f.type === 'longText' ? 3 : undefined} onChange={(e) => set(f.key, e.target.value)} />;
      })}
    </Stack>
  );
}

