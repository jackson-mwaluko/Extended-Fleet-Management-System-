/*
 * Writing one document: fill in the fields, adjust the wording, see it on the
 * letterhead (saved and re-drawn as you type), then download PDF / Word or
 * send it for signature: choose who signs as each signatory, and the boxes
 * are placed where the signature blocks are.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardContent, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PdfPages, PersonPicker, downloadPdf, errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { BlockEditor, FieldsForm, placeholderGroups } from '../../components/docCentre/BlockEditor.jsx';

const SAVE_AFTER_MS = 1200;

/** Signatory numbers in the signature blocks, with their first line as a hint (pure). */
export function signatoriesOf(blocks) {
  const map = new Map();
  for (const b of blocks || []) {
    if (b.type !== 'signatures') continue;
    for (const s of b.signatories || []) {
      const cur = map.get(s.slot) || { slot: s.slot, stamp: false, hint: '' };
      cur.stamp = cur.stamp || !!s.stamp;
      cur.hint = cur.hint || (s.lines || []).find((l) => l.trim()) || '';
      map.set(s.slot, cur);
    }
  }
  return [...map.values()].sort((a, b) => a.slot - b.slot);
}

export default function ComposeDocument() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [doc, setDoc] = useState(null);
  const [draft, setDraft] = useState(null);
  const [options, setOptions] = useState(null);
  const [letterheads, setLetterheads] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [version, setVersion] = useState(0);
  const [sending, setSending] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    api.get(`/doc-centre/composed/${id}`, { _silent: true }).then((r) => { setDoc(r.data.data); setDraft(r.data.data); })
      .catch((e) => setError(errorText(e, 'This document could not be opened.')));
    api.get('/doc-centre/builder/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
    api.get('/doc-centre/letterheads', { _silent: true }).then((r) => setLetterheads(r.data.data)).catch(() => null);
  }, [id]);

  const save = useCallback(async (d) => {
    setSaving(true); setSaveError('');
    try {
      const r = await api.patch(`/doc-centre/composed/${id}`, { title: d.title, category: d.category, letterheadId: d.letterheadId || null, values: d.values, blocks: d.blocks, confidential: d.confidential }, { _silent: true });
      setDoc(r.data.data);
      dirty.current = false;
      setVersion((v) => v + 1);
      return true;
    } catch (e) { setSaveError(errorText(e, 'Not saved.')); return false; } finally { setSaving(false); }
  }, [id]);

  // Save a moment after the last change, then re-draw the preview.
  useEffect(() => {
    if (!draft || !dirty.current) return undefined;
    const t = setTimeout(() => save(draft), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [draft, save]);
  const change = (patch) => { dirty.current = true; setDraft((d) => ({ ...d, ...patch })); };
  const flush = async () => (dirty.current ? save(draft) : true);

  if (error) return <Alert severity="warning" action={<Button onClick={() => navigate('/doc-centre/compose')}>Back</Button>}>{error}</Alert>;
  if (!draft) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;

  const locked = doc.status !== 'DRAFT';
  const groups = placeholderGroups(options, draft.fields);
  const missing = draft.fields.filter((f) => f.required && !draft.values?.[f.key]).map((f) => f.label);
  const slots = signatoriesOf(draft.blocks);
  const base = `/doc-centre/composed/${id}`;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'flex-end' }} spacing={1.5}>
        <Box sx={{ minWidth: 0 }}>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={async () => { await flush(); navigate('/doc-centre/compose'); }} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>My documents</Button>
          <Typography variant="overline" color="text.secondary" fontWeight={800} sx={{ display: 'block' }}>{doc.reference}</Typography>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }} noWrap>{draft.title}</Typography>
          <Typography variant="caption" color={saveError ? 'error' : 'text.secondary'}>{saveError || (saving ? 'Saving…' : locked ? 'Sent for signature: this copy can no longer change.' : 'Saved')}</Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" startIcon={<DownloadIcon />} sx={{ textTransform: 'none' }}
            onClick={async () => { if (await flush()) downloadPdf(`${base}/pdf?download=1`, `${doc.reference.replace(/\//g, '-')}.pdf`).catch(() => toast.error('Download failed')); }}>PDF</Button>
          <Button variant="outlined" startIcon={<DownloadIcon />} sx={{ textTransform: 'none' }}
            onClick={async () => { if (await flush()) downloadPdf(`${base}/docx`, `${doc.reference.replace(/\//g, '-')}.docx`).catch(() => toast.error('Download failed')); }}>Word</Button>
          {locked ? (
            <Button variant="contained" disableElevation onClick={() => navigate(`/doc-centre/documents/${doc.signDocumentId}`)} sx={{ textTransform: 'none', fontWeight: 800 }}>Open the signing request</Button>
          ) : (
            <Button variant="contained" disableElevation startIcon={<SendIcon />} disabled={!slots.length} onClick={async () => { if (await flush()) setSending(true); }} sx={{ textTransform: 'none', fontWeight: 800 }}>Send for signature</Button>
          )}
          {locked && <Button sx={{ textTransform: 'none' }} onClick={async () => { const r = await api.post(`${base}/copy`, {}, { _silent: true }); navigate(`/doc-centre/compose/${r.data.data.id}`); }}>Make a copy</Button>}
        </Stack>
      </Stack>
      {!slots.length && !locked && <Alert severity="info">To send this for signature, add a signature block (Edit the wording → Add below → Signature block).</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Stack spacing={2}>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Stack spacing={1.5}>
                  <TextField size="small" label="Title" value={draft.title} disabled={locked} onChange={(e) => change({ title: e.target.value })} inputProps={{ maxLength: 200 }} />
                  <Stack direction="row" spacing={1}>
                    <TextField select fullWidth size="small" label="Category" value={draft.category} disabled={locked} onChange={(e) => change({ category: e.target.value })}>
                      {(options?.categories || [draft.category]).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                    </TextField>
                    <TextField select fullWidth size="small" label="Letterhead" value={draft.letterheadId || ''} disabled={locked} onChange={(e) => change({ letterheadId: e.target.value })}>
                      <MenuItem value="">Company default</MenuItem>
                      {letterheads.filter((l) => l.companyId === draft.companyId && l.isActive).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}{l.isDefault ? ' (default)' : ''}</MenuItem>)}
                    </TextField>
                  </Stack>
                  <FormControlLabel control={<Checkbox size="small" checked={!!draft.confidential} disabled={locked} onChange={(e) => change({ confidential: e.target.checked })} />} label={<Typography variant="body2">Confidential when sent for signature</Typography>} />
                </Stack>
              </CardContent>
            </Card>
            <Card variant="outlined" sx={{ borderRadius: 3 }}>
              <CardContent>
                <Typography fontWeight={900} gutterBottom>Fill in</Typography>
                {missing.length > 0 && !locked && <Alert severity="info" sx={{ mb: 1.5 }}>Still needed: {missing.join(', ')}.</Alert>}
                <FieldsForm fields={draft.fields} values={draft.values || {}} onChange={(values) => !locked && change({ values })} companyId={draft.companyId}
                  employees={doc.employees} canLookupEmployees={!!doc.canLookupEmployees && !locked} />
              </CardContent>
            </Card>
            <Accordion variant="outlined" disableGutters sx={{ borderRadius: 3, '&:before': { display: 'none' } }} defaultExpanded={!draft.fields.length}>
              <AccordionSummary expandIcon={<ExpandMoreIcon />}><Typography fontWeight={900}>Edit the wording</Typography></AccordionSummary>
              <AccordionDetails>
                {locked ? <Typography variant="body2" color="text.secondary">Make a copy to change the wording.</Typography>
                  : <BlockEditor blocks={draft.blocks} onChange={(blocks) => change({ blocks })} groups={groups} />}
              </AccordionDetails>
            </Accordion>
          </Stack>
        </Grid>
        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ borderRadius: 3, bgcolor: 'action.hover', p: { xs: 1, sm: 2 }, position: { md: 'sticky' }, top: { md: 80 } }}>
            <PdfPages path={`${base}/pdf`} version={version} />
          </Card>
        </Grid>
      </Grid>

      {sending && <SendDialog id={id} companyId={draft.companyId} slots={slots} missing={missing} onClose={() => setSending(false)}
        onSent={(signId) => { toast.success('Ready. Check the signing request, then send it.'); navigate(`/doc-centre/documents/${signId}`); }} />}
    </Stack>
  );
}

function SendDialog({ id, companyId, slots, missing, onClose, onSent }) {
  const [signers, setSigners] = useState({});
  const [mode, setMode] = useState('SEQUENTIAL');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = !missing.length && slots.every((s) => signers[s.slot]);
  const send = async () => {
    setBusy(true); setError('');
    try {
      const body = { mode, instructions, signers: Object.fromEntries(Object.entries(signers).map(([k, v]) => [k, v.id])) };
      const r = await api.post(`/doc-centre/composed/${id}/send`, body, { _silent: true, timeout: 180000 });
      onSent(r.data.data.signDocumentId);
    } catch (e) { setError(errorText(e, 'Could not send it.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Send for signature</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {missing.length > 0 && <Alert severity="warning">Fill in first: {missing.join(', ')}.</Alert>}
          {slots.map((s) => (
            <Box key={s.slot}>
              <Typography variant="body2" fontWeight={800}>Signatory {s.slot}{s.hint ? ` · ${s.hint.replace(/\{\{|\}\}/g, '')}` : ''}{s.stamp ? ' · signs and stamps' : ''}</Typography>
              {signers[s.slot]
                ? <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}><Typography sx={{ flex: 1 }}>{signers[s.slot].name}</Typography><Button size="small" onClick={() => setSigners((x) => ({ ...x, [s.slot]: null }))}>Change</Button></Stack>
                : <Box sx={{ mt: 0.75 }}><PersonPicker companyId={companyId} label="Choose a person" onPick={(p) => setSigners((x) => ({ ...x, [s.slot]: p }))} /></Box>}
            </Box>
          ))}
          {slots.length > 1 && (
            <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_e, v) => v && setMode(v)}>
              <ToggleButton value="SEQUENTIAL" sx={{ textTransform: 'none' }}>In order (1, then 2…)</ToggleButton>
              <ToggleButton value="PARALLEL" sx={{ textTransform: 'none' }}>All at once</ToggleButton>
            </ToggleButtonGroup>
          )}
          <TextField size="small" label="Instructions for signers (optional)" multiline minRows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} inputProps={{ maxLength: 2000 }} />
          <Typography variant="caption" color="text.secondary">You will see the signing request before it goes out, and can move the boxes if needed.</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={send} disabled={!ready || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Continue</Button>
      </DialogActions>
    </Dialog>
  );
}
