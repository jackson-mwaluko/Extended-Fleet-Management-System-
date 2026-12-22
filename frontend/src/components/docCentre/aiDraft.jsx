/*
 * Draft with AI (E-Office spec §15): letters, memos, better wording, minutes,
 * action points and summaries. The AI only drafts: the person reads it, and
 * nothing goes into their document until they press "Use this draft"; they
 * still save, send or sign it themselves. Shown only when AI is on for the
 * company and the person (GET /doc-centre/ai/status); usage is counted under
 * E-Office in AI Settings.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AiIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { api } from '../../api/client.js';
import { errorText } from './docUi.jsx';
import { documentDialogSx } from './documentLayout.jsx';

let statusCache = null;
let statusPending = null;
function loadStatus() {
  if (!statusPending) {
    statusPending = api.get('/doc-centre/ai/status', { _silent: true })
      .then((r) => { statusCache = r.data?.data || { enabled: false }; })
      .catch(() => { statusCache = { enabled: false }; });
  }
  return statusPending;
}

/** { enabled, reason, kinds } once known; null while loading. */
export function useOfficeAi() {
  const [status, setStatus] = useState(statusCache);
  useEffect(() => {
    let live = true;
    if (!statusCache) loadStatus().then(() => { if (live) setStatus(statusCache); });
    return () => { live = false; };
  }, []);
  return status;
}

const NEEDS_TEXT = ['IMPROVE', 'MINUTES', 'ACTION_POINTS'];
const HELP = {
  LETTER: 'Say who it is to and what it must say. Facts you leave out appear as [placeholders] to fill in.',
  MEMO: 'Say who it is for and what staff must know or do.',
  IMPROVE: 'Paste your text. Add how you want it (shorter, more formal…) if you like.',
  MINUTES: 'Paste your meeting notes. The agenda is used for the items.',
  ACTION_POINTS: 'Paste the minutes or notes; only agreed actions are listed.',
  SUMMARY: 'Give the reference number of a letter, memo, meeting, task, policy or request you can open.',
};

/** The draft as text (pure): title, paragraphs, minutes items or action points. */
export function draftText(d) {
  if (!d) return '';
  if (d.items) return d.items.map((it, i) => [`${i + 1}. ${it.title}`, it.discussion, ...it.decisions.map((x) => `Decision: ${x}`), ...it.actions.map((a) => `Action: ${a.title}${a.owner ? ` (${a.owner})` : ''}${a.dueDate ? ` by ${a.dueDate}` : ''}`)].filter(Boolean).join('\n')).join('\n\n');
  if (d.actions) return d.actions.map((a) => `• ${a.title}${a.owner ? ` (${a.owner})` : ''}${a.dueDate ? ` by ${a.dueDate}` : ''}`).join('\n');
  return [d.title, ...(d.paragraphs || [])].filter(Boolean).join('\n\n');
}

/**
 * Put drafted paragraphs into document blocks (pure). replace: the paragraph
 * blocks give way to the new ones, where the first stood; otherwise they go
 * before the first signature block (or at the end).
 */
export function withParagraphs(blocks, paragraphs, replace = false) {
  const add = (paragraphs || []).filter((t) => String(t).trim()).map((t) => ({ type: 'paragraph', text: String(t).trim() }));
  const list = blocks || [];
  if (replace) {
    const first = list.findIndex((b) => b.type === 'paragraph');
    if (first >= 0) {
      const rest = list.filter((b) => b.type !== 'paragraph');
      const before = list.slice(0, first).filter((b) => b.type !== 'paragraph').length;
      return [...rest.slice(0, before), ...add, ...rest.slice(before)];
    }
  }
  const at = list.findIndex((b) => b.type === 'signatures');
  return at < 0 ? [...list, ...add] : [...list.slice(0, at), ...add, ...list.slice(at)];
}

export const paragraphsOf = (blocks) => (blocks || []).filter((b) => b.type === 'paragraph' && b.text?.trim()).map((b) => b.text.trim()).join('\n\n');

/** The participant a drafted owner name points at, when it clearly does (pure). */
export function matchPerson(name, participants) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return '';
  const hits = (participants || []).filter((p) => {
    const full = String(p.name || '').toLowerCase();
    return full === n || full.split(/\s+/).includes(n) || full.startsWith(`${n} `);
  });
  return hits.length === 1 ? hits[0].userId : '';
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const actionRow = (a, participants, key) => ({ key, title: a.title, assigneeId: matchPerson(a.owner, participants), dueDate: DATE.test(a.dueDate || '') ? a.dueDate : '' });

/** Drafted minutes as the minutes editor's items (pure). */
export function minutesItems(draft, meeting, newKey) {
  const agenda = (meeting?.agenda || []).map((a) => String(a.title || '').trim().toLowerCase());
  return (draft.items || []).map((it) => {
    const at = agenda.indexOf(String(it.title || '').trim().toLowerCase());
    return {
      title: it.title, agendaIndex: at >= 0 ? at : null, discussion: it.discussion || '',
      decisionsText: (it.decisions || []).join('\n'), resolutionsText: '',
      actions: (it.actions || []).map((a) => actionRow(a, meeting?.participants, newKey())),
    };
  });
}

/** Drafted action points as rows for the minutes editor (pure). */
export const actionRows = (draft, meeting, newKey) => (draft.actions || []).map((a) => actionRow(a, meeting?.participants, newKey()));

export function AiDraftDialog({ open, onClose, kinds, initialText = '', agenda = [], onUse, kindLabels }) {
  const status = useOfficeAi();
  const [kind, setKind] = useState(kinds[0]);
  const [instructions, setInstructions] = useState('');
  const [text, setText] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) return;
    setKind(kinds[0]); setInstructions(''); setText(initialText || ''); setReference(''); setError(''); setResult(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const labels = { ...(status?.kinds || {}), ...(kindLabels || {}) };
  const ready = kind === 'SUMMARY' ? reference.trim() : NEEDS_TEXT.includes(kind) ? text.trim() : (instructions.trim() || text.trim());

  const run = async () => {
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await api.post('/doc-centre/ai/draft', { kind, instructions, text: kind === 'SUMMARY' ? '' : text, reference, agenda }, { _silent: true });
      setResult(r.data.data);
    } catch (e) { setError(errorText(e, 'The AI could not draft this.')); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="md" sx={documentDialogSx}>
      <DialogTitle><Stack direction="row" spacing={1} alignItems="center"><AiIcon color="primary" /><span>Draft with AI</span></Stack></DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Alert severity="info">The AI writes a draft only. Read it and correct it; nothing is saved, sent or signed until you do it yourself.</Alert>
          {error && <Alert severity="error">{error}</Alert>}
          {kinds.length > 1 && (
            <TextField select size="small" label="What to draft" value={kind} onChange={(e) => { setKind(e.target.value); setResult(null); }}>
              {kinds.map((k) => <MenuItem key={k} value={k}>{labels[k] || k}</MenuItem>)}
            </TextField>
          )}
          <Typography variant="body2" color="text.secondary">{HELP[kind]}</Typography>
          {kind === 'SUMMARY' ? (
            <TextField size="small" label="Reference number" value={reference} onChange={(e) => setReference(e.target.value)} inputProps={{ maxLength: 80 }} />
          ) : (
            <>
              <TextField label={['LETTER', 'MEMO'].includes(kind) ? 'What it is about' : 'How you want it (optional)'} value={instructions} onChange={(e) => setInstructions(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 2000 }} />
              {(NEEDS_TEXT.includes(kind) || text) && (
                <TextField label={kind === 'IMPROVE' ? 'Your text' : kind === 'LETTER' || kind === 'MEMO' ? 'Notes or text to use (optional)' : 'Notes or minutes'} value={text} onChange={(e) => setText(e.target.value)} multiline minRows={6} inputProps={{ maxLength: 20000 }} />
              )}
            </>
          )}
          {busy && <Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={18} /><Typography variant="body2">Drafting…</Typography></Stack>}
          {result && (
            <Box sx={{ p: 2, border: 1, borderColor: 'primary.main', borderRadius: 3 }}>
              <Typography variant="overline" color="primary">Draft</Typography>
              <Typography component="div" variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{draftText(result)}</Typography>
              {result.notes?.length > 0 && (
                <Alert severity="warning" sx={{ mt: 1.5 }}>
                  <Typography variant="body2" fontWeight={800}>Check before using</Typography>
                  {result.notes.map((n) => <Typography key={n} variant="body2">• {n}</Typography>)}
                </Alert>
              )}
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant={result ? 'outlined' : 'contained'} onClick={run} disabled={busy || !ready}>{result ? 'Try again' : 'Draft it'}</Button>
        {result && <Button variant="contained" onClick={() => { onUse(result, kind); onClose(); }}>Use this draft</Button>}
      </DialogActions>
    </Dialog>
  );
}

/** A "Draft with AI" button that opens the dialog; hidden when AI is off. */
export function AiDraftButton({ kinds, initialText, agenda, onUse, kindLabels, size = 'small', disabled }) {
  const status = useOfficeAi();
  const [open, setOpen] = useState(false);
  if (!status?.enabled) return null;
  return (
    <>
      <Button size={size} startIcon={<AiIcon />} onClick={() => setOpen(true)} disabled={disabled} sx={{ textTransform: 'none', fontWeight: 800, alignSelf: 'flex-start' }}>Draft with AI</Button>
      <AiDraftDialog open={open} onClose={() => setOpen(false)} kinds={kinds} initialText={typeof initialText === 'function' ? (open ? initialText() : '') : initialText} agenda={agenda} onUse={onUse} kindLabels={kindLabels} />
    </>
  );
}
