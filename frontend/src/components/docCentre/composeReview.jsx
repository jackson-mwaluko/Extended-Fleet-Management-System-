/*
 * Review before signing, comments and version history for a builder
 * document (pages/docCentre/ComposeDocument.jsx).
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { api } from '../../api/client.js';
import { TonePill } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';
import { PeoplePicker, stamp } from './officeShared.jsx';

const REVIEW = { PENDING: { label: 'Reviewing', color: 'warning' }, APPROVED: { label: 'Approved', color: 'success' }, CHANGES_REQUESTED: { label: 'Asked for changes', color: 'error' } };
const REASON = { AUTO: 'Saved while writing', MANUAL: 'Saved by hand', REVIEW: 'Sent for review', RESTORE: 'Before putting back an older version', FINAL: 'Sent for signature' };

/** Choose one to five reviewers, with a note. */
export function ReviewDialog({ onClose, onSend }) {
  const [people, setPeople] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Send for review</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <PeoplePicker multiple label="Reviewers (up to five)" value={people} onChange={(v) => setPeople(v.slice(0, 5))} helperText="Each must approve before it can be sent for signature" />
          <TextField label="Note to the reviewers (optional)" multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 1000 }} />
          <Typography variant="caption" color="text.secondary">While it is in review it cannot be changed. If a reviewer asks for changes it comes back to you.</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !people.length} onClick={async () => { setBusy(true); await onSend({ reviewerIds: people.map((p) => p.id), note: note || undefined }); setBusy(false); }}>Send</Button>
      </DialogActions>
    </Dialog>
  );
}

/** A reviewer approves, or asks for changes (note needed). */
export function DecideDialog({ approve, forName, onClose, onSend }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{approve ? 'Approve' : 'Ask for changes'}{forName ? ` for ${forName}` : ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {forName && <Alert severity="info">You act for {forName}. Your own name is recorded, marked “for {forName}”.</Alert>}
          <TextField autoFocus label={approve ? 'Note (optional)' : 'What needs to change'} required={!approve} multiline minRows={3} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 1000 }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={approve ? 'success' : 'warning'} disableElevation disabled={busy || (!approve && !note.trim())} onClick={async () => { setBusy(true); await onSend(note); setBusy(false); }}>{approve ? 'Approve' : 'Send back'}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Who reviews it in this round, and what they decided. */
export function ReviewCard({ doc }) {
  const round = doc.reviewRound;
  const current = (doc.reviews || []).filter((r) => r.round === round);
  const earlier = (doc.reviews || []).filter((r) => r.round !== round);
  return (
    <Card variant="outlined" sx={{ borderRadius: 3 }}>
      <CardContent>
        <Typography fontWeight={900} gutterBottom>Review{round > 1 ? ` (round ${round})` : ''}</Typography>
        {!current.length ? <Typography variant="body2" color="text.secondary">Not sent for review.</Typography> : (
          <Stack spacing={1}>
            {current.map((r) => (
              <Stack key={r.id} direction="row" spacing={1} alignItems="center">
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2" fontWeight={800}>{r.reviewer}</Typography>
                  {r.decidedAt && <Typography variant="caption" color="text.secondary">{stamp(r.decidedAt)}{r.actedBy ? ` · by ${r.actedBy} for them` : ''}</Typography>}
                  {r.note && <Typography variant="body2" color="text.secondary">{r.note}</Typography>}
                </Box>
                <TonePill style={REVIEW[r.status] || REVIEW.PENDING} />
              </Stack>
            ))}
          </Stack>
        )}
        {earlier.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{earlier.length} earlier review decision{earlier.length > 1 ? 's' : ''} are in the comments.</Typography>}
      </CardContent>
    </Card>
  );
}

const blockName = (b, i) => {
  const text = b.text || b.items?.[0] || b.lines?.[0] || b.caption || '';
  return `${i + 1}. ${b.type === 'paragraph' ? 'Paragraph' : b.type[0].toUpperCase() + b.type.slice(1)}${text ? `: ${String(text).replace(/\*|\{\{|\}\}/g, '').slice(0, 40)}` : ''}`;
};

/** Review comments: on the whole document or one part of it; resolved by the writer or the comment's author. */
export function CommentsCard({ id, blocks, canComment, isOwner, tick }) {
  const [rows, setRows] = useState(null);
  const [text, setText] = useState('');
  const [block, setBlock] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const load = () => api.get(`/doc-centre/composed/${id}/comments`, { _silent: true }).then((r) => setRows(r.data.data)).catch(() => setRows([]));
  useEffect(() => { load(); }, [id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    setBusy(true); setError('');
    try { await api.post(`/doc-centre/composed/${id}/comments`, { body: text, blockIndex: block === '' ? undefined : Number(block) }, { _silent: true }); setText(''); setBlock(''); load(); }
    catch (e) { setError(errorText(e, 'Could not add the comment.')); } finally { setBusy(false); }
  };
  const resolve = async (c) => {
    try { await api.post(`/doc-centre/composed/${id}/comments/${c.id}/resolve`, {}, { _silent: true }); load(); } catch (e) { setError(errorText(e, 'Could not change it.')); }
  };
  const open = (rows || []).filter((c) => !c.resolvedAt);
  const shown = showResolved ? rows || [] : open;
  return (
    <Card variant="outlined" sx={{ borderRadius: 3 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
          <Typography fontWeight={900} sx={{ flex: 1 }}>Comments{open.length ? ` (${open.length} open)` : ''}</Typography>
          {(rows || []).some((c) => c.resolvedAt) && <Button size="small" onClick={() => setShowResolved((x) => !x)}>{showResolved ? 'Hide resolved' : 'Show resolved'}</Button>}
        </Stack>
        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
        {!rows ? <CircularProgress size={18} /> : !shown.length ? <Typography variant="body2" color="text.secondary">No comments.</Typography> : (
          <Stack spacing={1.25}>
            {shown.map((c) => (
              <Box key={c.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: c.resolvedAt ? 'divider' : 'primary.main', opacity: c.resolvedAt ? 0.6 : 1 }}>
                <Typography variant="caption" color="text.secondary">{c.author} · {stamp(c.createdAt)}{c.blockIndex != null && blocks[c.blockIndex] ? ` · on ${blockName(blocks[c.blockIndex], c.blockIndex)}` : ''}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.body}</Typography>
                {(isOwner || c.mine) && <Button size="small" onClick={() => resolve(c)} sx={{ px: 0 }}>{c.resolvedAt ? 'Open again' : 'Resolve'}</Button>}
              </Box>
            ))}
          </Stack>
        )}
        {canComment && (
          <Stack spacing={1} sx={{ mt: 1.5 }}>
            <TextField select size="small" label="On" value={block} onChange={(e) => setBlock(e.target.value)}>
              <MenuItem value="">The whole document</MenuItem>
              {blocks.map((b, i) => <MenuItem key={i} value={String(i)}>{blockName(b, i)}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={1}>
              <TextField size="small" fullWidth multiline maxRows={4} placeholder="Write a comment" value={text} onChange={(e) => setText(e.target.value)} />
              <Button variant="outlined" disabled={busy || !text.trim()} onClick={add}>Add</Button>
            </Stack>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

/** Version history: earlier copies of the content, to look at or put back. */
export function VersionsDialog({ id, canRestore, onClose, onRestored }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const load = () => api.get(`/doc-centre/composed/${id}/versions`, { _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the versions.')); });
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNow = async () => {
    setBusy(true);
    try { await api.post(`/doc-centre/composed/${id}/versions`, {}, { _silent: true }); load(); } catch (e) { setError(errorText(e, 'Could not save a version.')); } finally { setBusy(false); }
  };
  const restore = async (n) => {
    setBusy(true);
    try { await api.post(`/doc-centre/composed/${id}/versions/${n}/restore`, {}, { _silent: true }); onRestored?.(); } catch (e) { setError(errorText(e, 'Could not put it back.')); } finally { setBusy(false); }
  };
  const look = (n) => api.get(`/doc-centre/composed/${id}/versions/${n}`, { _silent: true }).then((r) => setPreview(r.data.data)).catch((e) => setError(errorText(e, 'Could not open it.')));
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>Versions</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
        {!rows ? <CircularProgress /> : !rows.length ? <Typography color="text.secondary">No earlier versions yet. A version is kept every ten minutes while you write, when it goes for review and when it is sent for signature.</Typography> : (
          <Stack spacing={1}>
            {rows.map((v) => (
              <Stack key={v.id} direction="row" spacing={1} alignItems="center" sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2" fontWeight={800}>Version {v.number} · {stamp(v.createdAt)}</Typography>
                  <Typography variant="caption" color="text.secondary">{REASON[v.reason] || v.reason} · {v.savedBy}{v.title ? ` · “${v.title}”` : ''}</Typography>
                </Box>
                <Button size="small" onClick={() => look(v.number)}>Look</Button>
                {canRestore && <Button size="small" disabled={busy} onClick={() => restore(v.number)}>Put back</Button>}
              </Stack>
            ))}
          </Stack>
        )}
        {preview && (
          <Box sx={{ mt: 2, p: 2, bgcolor: 'action.hover', borderRadius: 2 }}>
            <Typography fontWeight={900} gutterBottom>Version {preview.number}: {preview.title}</Typography>
            {(preview.blocks || []).map((b, i) => (
              <Typography key={i} variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 0.75, fontWeight: b.type === 'heading' ? 800 : 400 }}>
                {b.text || (b.items || []).map((x) => `• ${x}`).join('\n') || (b.lines || []).join('\n') || (b.rows || []).map((r) => r.join(' | ')).join('\n') || (b.type === 'signatures' ? '[Signature block]' : b.type === 'image' ? '[Picture]' : '')}
              </Typography>
            ))}
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {canRestore && <Button disabled={busy} onClick={saveNow}>Save a version now</Button>}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
