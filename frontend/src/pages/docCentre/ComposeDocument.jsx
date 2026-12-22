/*
 * Writing one document: fill in the fields, adjust the wording, see it on the
 * letterhead (saved and re-drawn as you type), then download PDF / Word or
 * send it for signature: choose who signs as each signatory, and the boxes
 * are placed where the signature blocks are.
 *
 * Before signing it can go to reviewers (all must approve; they comment and
 * may ask for changes). Every few minutes of writing a version is kept, and
 * an earlier version can be put back. Once sent for signature it is final:
 * a new revision starts from it with the same reference (-R2, -R3 …).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, CardContent, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import DocPageIcon from '@mui/icons-material/EditNoteRounded';
import { DocumentHeader, DocumentWorkspace, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import ReviewIcon from '@mui/icons-material/RateReviewOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import { ReviewDialog, ReviewCard, CommentsCard, VersionsDialog, DecideDialog } from '../../components/docCentre/composeReview.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PdfPages, PersonPicker, downloadPdf, errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { AiDraftButton, paragraphsOf, withParagraphs } from '../../components/docCentre/aiDraft.jsx';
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
  const [reviewing, setReviewing] = useState(false);
  const [deciding, setDeciding] = useState(null);
  const [versions, setVersions] = useState(false);
  const [commentsTick, setCommentsTick] = useState(0);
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
      const r = await api.patch(`/doc-centre/composed/${id}`, { title: d.title, category: d.category, letterheadId: d.letterheadId || null, values: d.values, blocks: d.blocks, confidential: d.confidential, margin: d.margin }, { _silent: true });
      setDoc((cur) => ({ ...cur, ...r.data.data }));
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
  const reload = () => api.get(`/doc-centre/composed/${id}`, { _silent: true }).then((r) => { setDoc(r.data.data); setDraft(r.data.data); setVersion((v) => v + 1); }).catch(() => null);
  const act = async (fn, done) => {
    try { const r = await fn(); if (r?.data?.data?.reference) { setDoc(r.data.data); setDraft(r.data.data); } else await reload(); setCommentsTick((t) => t + 1); if (done) toast.success(done); return true; }
    catch (e) { toast.error(errorText(e, 'That did not work.')); return false; }
  };
  const images = {
    upload: async (file) => {
      const fd = new FormData(); fd.append('image', file);
      try { const r = await api.post(`/doc-centre/composed/${id}/images`, fd, { _silent: true }); setDoc((d) => ({ ...d, images: [...(d.images || []), r.data.data] })); return r.data.data; }
      catch (e) { toast.error(errorText(e, 'Could not upload the picture.')); return null; }
    },
    urlOf: (key) => `/doc-centre/composed/${id}/images?key=${encodeURIComponent(key)}`,
  };

  if (error) return <Alert severity="warning" action={<Button onClick={() => navigate('/doc-centre/compose')}>Back</Button>}>{error}</Alert>;
  if (!draft) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;

  const me = doc.me || { owner: true, edit: doc.status === 'DRAFT', send: doc.status === 'DRAFT' };
  const locked = !me.edit;
  const STATUS_LINE = {
    IN_REVIEW: 'In review: it cannot change until the reviewers decide (or you take it back).',
    APPROVED: 'Approved by every reviewer: send it for signature, or reopen it to change it.',
    SENT: 'Sent for signature: this version is final. Start a new revision to change it.',
  };
  const groups = placeholderGroups(options, draft.fields);
  const missing = draft.fields.filter((f) => f.required && !draft.values?.[f.key]).map((f) => f.label);
  const slots = signatoriesOf(draft.blocks);
  const base = `/doc-centre/composed/${id}`;

  return (
    <DocumentWorkspace>
      <DocumentHeader icon={DocPageIcon} title={draft.title} backLabel="My documents"
        onBack={async () => { await flush(); navigate('/doc-centre/compose'); }}
        reference={<>{doc.reference}</>}
        actions={(
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {me.decide && <Button variant="contained" color="success" disableElevation sx={{ textTransform: 'none', fontWeight: 800 }} onClick={() => setDeciding('approve')}>Approve{me.decideFor ? ` for ${me.decideFor}` : ''}</Button>}
              {me.decide && <Button variant="outlined" color="warning" sx={{ textTransform: 'none' }} onClick={() => setDeciding('changes')}>Ask for changes</Button>}
              <Button variant="outlined" startIcon={<HistoryIcon />} sx={{ textTransform: 'none' }} onClick={async () => { await flush(); setVersions(true); }}>Versions</Button>
              <Button variant="outlined" startIcon={<DownloadIcon />} sx={{ textTransform: 'none' }}
                onClick={async () => { if (await flush()) downloadPdf(`${base}/pdf?download=1`, `${doc.reference.replace(/\//g, '-')}.pdf`).catch(() => toast.error('Download failed')); }}>PDF</Button>
              <Button variant="outlined" startIcon={<DownloadIcon />} sx={{ textTransform: 'none' }}
                onClick={async () => { if (await flush()) downloadPdf(`${base}/docx`, `${doc.reference.replace(/\//g, '-')}.docx`).catch(() => toast.error('Download failed')); }}>Word</Button>
              {doc.status === 'SENT' && me.owner && (
                <Button variant="contained" disableElevation onClick={() => navigate(`/doc-centre/documents/${doc.signDocumentId}`)} sx={{ textTransform: 'none', fontWeight: 800 }}>Open the signing request</Button>
              )}
              {me.submitReview && <Button variant="outlined" startIcon={<ReviewIcon />} sx={{ textTransform: 'none' }} onClick={async () => { if (await flush()) setReviewing(true); }}>Send for review</Button>}
              {me.withdrawReview && <Button sx={{ textTransform: 'none' }} onClick={() => act(() => api.post(`${base}/review/withdraw`, {}, { _silent: true }), doc.status === 'APPROVED' ? 'Reopened — it will need a new review' : 'Taken back from review')}>{doc.status === 'APPROVED' ? 'Reopen to change' : 'Take back from review'}</Button>}
              {me.send && (
                <Button variant="contained" disableElevation startIcon={<SendIcon />} disabled={!slots.length} onClick={async () => { if (await flush()) setSending(true); }} sx={{ textTransform: 'none', fontWeight: 800 }}>Send for signature</Button>
              )}
              {me.revise && <Button sx={{ textTransform: 'none' }} onClick={async () => { try { const r = await api.post(`${base}/revision`, {}, { _silent: true }); toast.success(`Revision ${r.data.data.revision} started`); navigate(`/doc-centre/compose/${r.data.data.id}`); } catch (e) { toast.error(errorText(e, 'Could not start a revision.')); } }}>New revision</Button>}
              {doc.status === 'SENT' && me.owner && <Button sx={{ textTransform: 'none' }} onClick={async () => { const r = await api.post(`${base}/copy`, {}, { _silent: true }); navigate(`/doc-centre/compose/${r.data.data.id}`); }}>Make a copy</Button>}
            </Stack>
          </>
        )}>
        <Typography variant="caption" color={saveError ? 'error' : 'text.secondary'}>{saveError || (saving ? 'Saving…' : STATUS_LINE[doc.status] || (me.owner ? `Saved${doc.revision > 1 ? ` · revision ${doc.revision}` : ''}` : `Written by ${doc.author || 'a colleague'}: you are reviewing it.`))}</Typography>
      </DocumentHeader>
      {!slots.length && me.edit && <Alert severity="info">To send this for signature, add a signature block (Edit the wording → Add below → Signature block).</Alert>}
      {me.owner && doc.status === 'DRAFT' && doc.reviewRound > 0 && <Alert severity="warning">The reviewers asked for changes. Make them, then send it for review again.</Alert>}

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
                    <TextField select size="small" label="Margins" value={draft.margin || 'NORMAL'} disabled={locked} onChange={(e) => change({ margin: e.target.value })} sx={{ minWidth: 120 }}>
                      <MenuItem value="NARROW">Narrow</MenuItem><MenuItem value="NORMAL">Normal</MenuItem><MenuItem value="WIDE">Wide</MenuItem>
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
                {locked ? <Typography variant="body2" color="text.secondary">{STATUS_LINE[doc.status] || 'Only the writer changes the wording.'}</Typography>
                  : (
                    <Stack spacing={1}>
                      <AiDraftButton kinds={['LETTER', 'IMPROVE', 'SUMMARY']} initialText={() => paragraphsOf(draft.blocks)}
                        kindLabels={{ IMPROVE: 'Better wording for the paragraphs' }}
                        onUse={(r, kind) => change({ blocks: withParagraphs(draft.blocks, r.paragraphs, kind === 'IMPROVE'), ...(!draft.title?.trim() && r.title ? { title: r.title.slice(0, 200) } : {}) })} />
                      <BlockEditor blocks={draft.blocks} onChange={(blocks) => change({ blocks })} groups={groups} images={images} />
                    </Stack>
                  )}
              </AccordionDetails>
            </Accordion>
            {(doc.reviews?.length > 0 || me.reviewer) && <ReviewCard doc={doc} />}
            <CommentsCard id={id} blocks={draft.blocks} canComment={!!me.comment} isOwner={!!me.owner} tick={commentsTick} />
          </Stack>
        </Grid>
        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ borderRadius: 3, bgcolor: 'action.hover', p: { xs: 1, sm: 2 }, position: { md: 'sticky' }, top: { md: 80 } }}>
            <PdfPages path={`${base}/pdf`} version={version} />
          </Card>
        </Grid>
      </Grid>

      {reviewing && <ReviewDialog companyId={draft.companyId} onClose={() => setReviewing(false)} onSend={(body) => act(() => api.post(`${base}/review`, body, { _silent: true }), 'Sent for review — the reviewers were told').then((ok) => ok && setReviewing(false))} />}
      {deciding && <DecideDialog approve={deciding === 'approve'} forName={me.decideFor} onClose={() => setDeciding(null)} onSend={(note) => act(() => api.post(`${base}/review/decide`, { approve: deciding === 'approve', note: note || undefined }, { _silent: true }), deciding === 'approve' ? 'Approved' : 'Sent back to the writer').then((ok) => ok && setDeciding(null))} />}
      {versions && <VersionsDialog id={id} canRestore={me.edit} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); reload(); toast.success('That version is back'); }} />}
      {sending && <SendDialog id={id} companyId={draft.companyId} slots={slots} missing={missing} onClose={() => setSending(false)}
        onSent={(signId) => { toast.success('Ready. Check the signing request, then send it.'); navigate(`/doc-centre/documents/${signId}`); }} />}
    </DocumentWorkspace>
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
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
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
