/*
 * One signing request.
 *  - The sender, while it is a draft (or returned): details, who signs or
 *    stamps and in what order, and where each box goes on the pages.
 *  - A signer, on their turn: sign / stamp / sign and stamp, return, reject.
 *  - Everyone on it: progress, the signing record, the signed copy.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControlLabel, Grid, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import DocPageIcon from '@mui/icons-material/HistoryEduOutlined';
import { DocumentHeader, DocumentWorkspace, documentDialogSx } from '../../components/docCentre/documentLayout.jsx';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  ACTION_LABEL, AuthImage, EVENT_LABEL, IdentityFields, PdfPages, PersonPicker, SIGNER_COLOURS, STEP_STATUS, StatusChip, downloadPdf, errorText, identityReady, pretty,
} from '../../components/docCentre/docUi.jsx';

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const toLocalInput = (d) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const signs = (a) => a === 'SIGN' || a === 'SIGN_AND_STAMP';
const stamps = (a) => a === 'STAMP' || a === 'SIGN_AND_STAMP';
// Default box sizes, as fractions of an A4 page.
const BOX_SIZE = { SIGNATURE: { width: 0.26, height: 0.085 }, STAMP: { width: 0.17, height: 0.12 } };
const NEEDED = { SIGN: 'signature', STAMP: 'stamp', SIGN_AND_STAMP: 'signature and stamp' };
let nextKey = 1;

export default function DocumentPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [doc, setDoc] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState('');
  const [pdfVersion, setPdfVersion] = useState(0);
  const [dialog, setDialog] = useState(null); // 'sign' | 'return' | 'reject' | 'cancel'

  const load = useCallback(() => api.get(`/doc-centre/documents/${id}`, { _silent: true })
    .then((r) => setDoc(r.data.data)).catch((e) => setError(errorText(e, 'This document could not be opened.'))), [id]);
  useEffect(() => { load(); api.get('/doc-centre/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null); }, [load]);

  const refresh = (data) => { setDoc(data); setPdfVersion((v) => v + 1); };

  if (error) return <Alert severity="warning" action={<Button onClick={() => navigate('/doc-centre')}>Back</Button>}>{error}</Alert>;
  if (!doc) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;

  const completed = doc.status === 'COMPLETED';
  const fileBase = `/doc-centre/documents/${doc.id}/file`;

  return (
    <DocumentWorkspace>
      <DocumentHeader icon={DocPageIcon} title={doc.title}
        onBack={() => navigate('/doc-centre')}
        reference={<>{doc.number} · {doc.company?.name}</>}
        actions={(
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {completed && !doc.disposedAt && <Button variant="contained" disableElevation startIcon={<DownloadIcon />} sx={{ textTransform: 'none', fontWeight: 800 }}
                onClick={() => downloadPdf(`${fileBase}?version=final&download=1`, `${doc.number}-signed.pdf`).catch(() => toast.error('Download failed'))}>Signed PDF</Button>}
              {doc.me.canRemind && <Button variant="outlined" sx={{ textTransform: 'none' }} onClick={async () => {
                try { const r = await api.post(`/doc-centre/documents/${doc.id}/remind`, {}, { _silent: true }); toast.success(`Reminder sent to ${r.data.data.reminded} ${r.data.data.reminded === 1 ? 'person' : 'people'}.`); load(); } catch (e) { toast.error(errorText(e, 'Could not send a reminder.')); }
              }}>Send reminder</Button>}
              {doc.me.canCancel && !doc.me.canEdit && <Button color="error" sx={{ textTransform: 'none' }} onClick={() => setDialog('cancel')}>Cancel request</Button>}
            </Stack>
          </>
        )}>
        <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
          <StatusChip status={doc.status} />
          <Chip size="small" variant="outlined" label={pretty(doc.category)} />
          {doc.priority !== 'NORMAL' && <Chip size="small" color={doc.priority === 'URGENT' ? 'error' : 'default'} variant="outlined" label={`${pretty(doc.priority)} priority`} />}
          {doc.deadline && <Chip size="small" color={doc.overdue ? 'error' : 'default'} variant={doc.overdue ? 'filled' : 'outlined'} label={`${doc.overdue ? 'Overdue: was due' : 'Due'} ${when(doc.deadline)}`} />}
          {doc.confidential && <Chip size="small" variant="outlined" label="Confidential" />}
          <Chip size="small" variant="outlined" label={`From ${doc.requester}`} />
        </Stack>
      </DocumentHeader>

      {doc.me.step && (
        <Alert severity="warning" icon={false} sx={{
          alignItems: { xs: 'flex-start', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' },
          '& .MuiAlert-action': { ml: { xs: 0, sm: 'auto' }, pl: { xs: 0, sm: 1 }, py: { xs: 0.5, sm: 0 } },
        }} action={(
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="contained" disableElevation color="primary" onClick={() => setDialog('sign')} sx={{ textTransform: 'none', fontWeight: 800 }}>{ACTION_LABEL[doc.me.step.action]}</Button>
            <Button color="inherit" onClick={() => setDialog('return')} sx={{ textTransform: 'none' }}>Return</Button>
            <Button color="error" onClick={() => setDialog('reject')} sx={{ textTransform: 'none' }}>Reject</Button>
          </Stack>
        )}>
          <Typography fontWeight={800}>Your {NEEDED[doc.me.step.action]} is needed{doc.me.step.onBehalfOf ? ` (you sign for ${doc.me.step.onBehalfOf})` : ''}.</Typography>
          {doc.instructions && <Typography variant="body2">{doc.instructions}</Typography>}
        </Alert>
      )}
      {doc.disposedAt && <Alert severity="info">Its files were destroyed under the retention rules ({doc.disposalReason}). The record and fingerprint remain, so copies can still be checked on the verification page.</Alert>}
      {doc.legalHold && !doc.disposedAt && <Alert severity="info">On legal hold: it cannot be disposed of.</Alert>}
      {doc.status === 'RETURNED' && doc.me.isRequester && (
        <Alert severity="error">Returned{(() => { const s = doc.steps.find((x) => x.status === 'RETURNED'); return s ? ` by ${s.signer}: “${s.comment}”` : ''; })()}. Make the changes (upload a new file if needed) and send it again.</Alert>
      )}

      {doc.me.canEdit
        ? <SetupView doc={doc} options={options} fileBase={fileBase} pdfVersion={pdfVersion} onSaved={refresh} />
        : (
          <Grid container spacing={2}>
            <Grid item xs={12} md={4}>
              <Stack spacing={2}>
                <ProgressCard doc={doc} />
                {completed && <SealCard doc={doc} />}
                <RecordCard doc={doc} />
              </Stack>
            </Grid>
            <Grid item xs={12} md={8}>
              <Card variant="outlined" sx={{ borderRadius: 3, bgcolor: 'action.hover', p: { xs: 1, sm: 2 } }}>
                {doc.disposedAt ? <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>Destroyed under the retention rules.</Typography> : (
                  <PdfPages path={`${fileBase}?version=${completed ? 'final' : 'working'}`} version={pdfVersion}
                    overlay={completed ? null : (page) => <ViewBoxes doc={doc} page={page} />} />
                )}
              </Card>
            </Grid>
          </Grid>
        )}

      {dialog === 'sign' && <SignDialog doc={doc} hasPin={!!options?.hasPin} onClose={() => setDialog(null)} onDone={(d) => { setDialog(null); refresh(d); toast.success(d.status === 'COMPLETED' ? 'Done. The document is complete and sealed.' : 'Done. The next person has been told.'); }} />}
      {(dialog === 'return' || dialog === 'reject' || dialog === 'cancel') && (
        <DecisionDialog kind={dialog} doc={doc} hasPin={!!options?.hasPin} onClose={() => setDialog(null)} onDone={(d) => { setDialog(null); refresh(d); }} />
      )}
    </DocumentWorkspace>
  );
}

/* ── Viewing ──────────────────────────────────────────────────────────── */

function ViewBoxes({ doc, page }) {
  const colour = Object.fromEntries(doc.steps.map((s, i) => [s.id, SIGNER_COLOURS[i % SIGNER_COLOURS.length]]));
  const step = Object.fromEntries(doc.steps.map((s) => [s.id, s]));
  return doc.placements.filter((p) => p.page === page && step[p.stepId]?.status !== 'DONE').map((p) => {
    const mine = doc.me.step?.id === p.stepId;
    return (
      <Box key={p.id} sx={{
        position: 'absolute', left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.width * 100}%`, height: `${p.height * 100}%`,
        border: `2px ${mine ? 'solid' : 'dashed'} ${colour[p.stepId]}`, bgcolor: `${colour[p.stepId]}${mine ? '22' : '10'}`, borderRadius: 1,
        display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none',
      }}>
        <Typography sx={{ fontSize: 11, fontWeight: 800, color: colour[p.stepId], textAlign: 'center', px: 0.5 }}>
          {mine ? (p.kind === 'STAMP' ? 'Your stamp' : 'Your signature') : `${step[p.stepId]?.signer} · ${p.kind === 'STAMP' ? 'stamp' : 'signature'}`}
        </Typography>
      </Box>
    );
  });
}

function ProgressCard({ doc }) {
  return (
    <Card variant="outlined" sx={{ borderRadius: 3 }}>
      <CardContent>
        <Typography fontWeight={900}>Signers</Typography>
        <Typography variant="caption" color="text.secondary">{doc.mode === 'PARALLEL' ? 'In any order' : 'In this order'} · {doc.signed}/{doc.signers} done</Typography>
        <Stack spacing={1.25} sx={{ mt: 1.5 }}>
          {doc.steps.map((s, i) => (
            <Stack key={s.id} direction="row" spacing={1.25} alignItems="flex-start">
              <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: SIGNER_COLOURS[i % SIGNER_COLOURS.length], color: '#fff', fontSize: 12, fontWeight: 800, display: 'grid', placeItems: 'center', flex: 'none' }}>{s.order}</Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800}>{s.signer}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {s.external ? `Outside signer · ${s.external.email}` : ACTION_LABEL[s.action]}{s.designation ? ` · ${s.designation}` : ''}{s.usedStamp ? ` · ${s.usedStamp}` : ''}
                </Typography>
                {s.actedBy && <Typography variant="caption" sx={{ display: 'block' }}>Signed by {s.actedBy} for them</Typography>}
                {s.external?.linkExpiresAt && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Link sent by email, works until {when(s.external.linkExpiresAt)}</Typography>}
                {s.actedAt && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{when(s.actedAt)}</Typography>}
                {s.comment && <Typography variant="caption" sx={{ display: 'block', fontStyle: 'italic' }}>“{s.comment}”</Typography>}
              </Box>
              <Chip size="small" label={STEP_STATUS[s.status] || s.status}
                color={s.status === 'DONE' ? 'success' : s.status === 'PENDING' ? 'warning' : ['RETURNED', 'REJECTED'].includes(s.status) ? 'error' : 'default'}
                variant={s.status === 'WAITING' ? 'outlined' : 'filled'} />
            </Stack>
          ))}
        </Stack>
        {!!doc.watchers?.length && (
          <>
            <Divider sx={{ my: 1.5 }} />
            <Typography variant="body2" fontWeight={800}>Kept informed</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>Notified as it moves; they do not sign.</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              {doc.watchers.map((w) => <Chip key={w.id} size="small" label={w.name} variant="outlined" />)}
            </Stack>
          </>
        )}
        {doc.description && <><Divider sx={{ my: 1.5 }} /><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{doc.description}</Typography></>}
      </CardContent>
    </Card>
  );
}

function SealCard({ doc }) {
  return (
    <Card variant="outlined" sx={{ borderRadius: 3, borderColor: 'success.main' }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center"><VerifiedIcon color="success" /><Typography fontWeight={900}>Signed and sealed</Typography></Stack>
        <Typography variant="body2" sx={{ mt: 1 }}>Completed {when(doc.completedAt)}. Anyone with the signed PDF can check it on the verification page.</Typography>
        <Typography variant="body2" sx={{ mt: 1 }}>Verification code: <b>{doc.verifyCode}</b></Typography>
        <Button size="small" href={`/verify/${doc.verifyCode}`} target="_blank" rel="noopener" sx={{ textTransform: 'none', px: 0 }}>Open the verification page</Button>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', wordBreak: 'break-all', mt: 0.5 }}>SHA-256: {doc.finalHash}</Typography>
      </CardContent>
    </Card>
  );
}

function RecordCard({ doc }) {
  return (
    <Card variant="outlined" sx={{ borderRadius: 3 }}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography fontWeight={900}>Signing record</Typography>
          {doc.recordIntact
            ? <Chip size="small" color="success" variant="outlined" icon={<VerifiedIcon />} label="Unbroken" />
            : <Chip size="small" color="error" icon={<WarningIcon />} label="Changed outside FleetOps" />}
        </Stack>
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {[...doc.events].reverse().map((e) => (
            <Box key={e.id}>
              <Typography variant="body2"><b>{EVENT_LABEL[e.action] || pretty(e.action)}</b> · {e.by}</Typography>
              <Typography variant="caption" color="text.secondary">
                {when(e.at)}{e.detail?.ip ? ` · ${e.detail.ip}` : ''}{e.detail?.comment ? ` · “${e.detail.comment}”` : ''}{e.detail?.reason ? ` · “${e.detail.reason}”` : ''}
              </Typography>
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

/* ── Signing ──────────────────────────────────────────────────────────── */

function SignDialog({ doc, hasPin, onClose, onDone }) {
  const navigate = useNavigate();
  const step = doc.me.step;
  const [stampId, setStampId] = useState(step.stampId || doc.me.stamps?.[0]?.id || '');
  const [designation, setDesignation] = useState(step.designation || '');
  const [comment, setComment] = useState('');
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsSig = signs(step.action);
  const needsStamp = stamps(step.action);
  const blocked = (needsSig && !doc.me.hasSignature) || (needsStamp && !doc.me.stamps?.length);

  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post(`/doc-centre/documents/${doc.id}/act`, { decision: 'COMPLETE', stampId: needsStamp ? stampId : undefined, designation, comment, ...who }, { _silent: true, timeout: 180000 });
      onDone(r.data.data);
    } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{ACTION_LABEL[step.action]}: {doc.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {needsSig && (doc.me.hasSignature ? (
            <Box>
              <Typography variant="caption" color="text.secondary">Your signature (the real one goes on the document)</Typography>
              <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1, mt: 0.5, maxWidth: 280 }}><AuthImage path="/doc-centre/signature/preview" alt="Your signature" /></Box>
            </Box>
          ) : (
            <Alert severity="warning" action={<Button size="small" onClick={() => navigate('/doc-centre/signature')}>Set up</Button>}>Set up your signature first.</Alert>
          ))}
          {needsStamp && (doc.me.stamps?.length ? (
            <Stack direction="row" spacing={2} alignItems="center">
              <TextField select size="small" label="Stamp" value={stampId} onChange={(e) => setStampId(e.target.value)} disabled={!!step.stampId} sx={{ minWidth: 220 }}>
                {doc.me.stamps.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
              </TextField>
              {stampId && <Box sx={{ width: 120 }}><AuthImage path={`/doc-centre/stamps/${stampId}/preview`} alt="Stamp" /></Box>}
            </Stack>
          ) : (
            <Alert severity="warning">You are not allowed to use any of this company's stamps. Ask your HR Manager or Super Admin.</Alert>
          ))}
          {needsSig && <TextField size="small" label="Designation (printed under your name)" value={designation} onChange={(e) => setDesignation(e.target.value)} inputProps={{ maxLength: 120 }} />}
          <TextField size="small" label="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
          <Divider />
          <Typography variant="body2">Confirm it is you. Your {needsSig ? 'signature' : 'stamp'} is applied to the boxes the sender placed, with the date and time.</Typography>
          <IdentityFields hasPin={hasPin} value={who} onChange={setWho} onEnter={() => { if (!blocked && identityReady(who) && !busy) go(); }} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Not now</Button>
        <Button variant="contained" disableElevation onClick={go} disabled={blocked || !identityReady(who) || (needsStamp && !stampId) || busy}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>{busy ? 'Applying…' : ACTION_LABEL[step.action]}</Button>
      </DialogActions>
    </Dialog>
  );
}

const DECISION = {
  return: { title: 'Return to the sender', label: 'What needs to change?', button: 'Return', color: 'warning', identity: false },
  reject: { title: 'Reject this document', label: 'Why are you rejecting it?', button: 'Reject', color: 'error', identity: true },
  cancel: { title: 'Cancel this signing request', label: 'Reason (optional)', button: 'Cancel request', color: 'error', identity: false },
};

function DecisionDialog({ kind, doc, hasPin, onClose, onDone }) {
  const d = DECISION[kind];
  const [text, setText] = useState('');
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = (kind === 'cancel' || text.trim()) && (!d.identity || identityReady(who));
  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = kind === 'cancel'
        ? await api.post(`/doc-centre/documents/${doc.id}/cancel`, { reason: text }, { _silent: true })
        : await api.post(`/doc-centre/documents/${doc.id}/act`, { decision: kind.toUpperCase(), comment: text, ...who }, { _silent: true });
      onDone(r.data.data);
    } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth sx={documentDialogSx}>
      <DialogTitle sx={{ fontWeight: 900 }}>{d.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField autoFocus label={d.label} value={text} onChange={(e) => setText(e.target.value)} multiline minRows={3} inputProps={{ maxLength: 1000 }} />
          {d.identity && <IdentityFields hasPin={hasPin} value={who} onChange={setWho} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" disableElevation color={d.color} onClick={go} disabled={!ready || busy}>{d.button}</Button>
      </DialogActions>
    </Dialog>
  );
}

/* ── Setting up (sender, draft or returned) ───────────────────────────── */

function SetupView({ doc, options, fileBase, pdfVersion, onSaved }) {
  const { toast } = useToast();
  const [form, setForm] = useState(() => ({
    title: doc.title, category: doc.category, priority: doc.priority, mode: doc.mode, confidential: doc.confidential,
    description: doc.description || '', instructions: doc.instructions || '', deadline: toLocalInput(doc.deadline),
  }));
  const [signers, setSigners] = useState(() => doc.steps.map((s) => ({ key: nextKey++, signerId: s.signerId, name: s.signer, action: s.action, designation: s.designation || '', external: s.external ? { name: s.external.name, email: s.external.email } : null })));
  const [outside, setOutside] = useState(null); // { name, email } while adding someone outside the company
  const [watchers, setWatchers] = useState(() => (doc.watchers || []).map((w) => ({ id: w.id, name: w.name })));
  const [boxes, setBoxes] = useState(() => {
    const index = Object.fromEntries(doc.steps.map((s, i) => [s.id, i]));
    return doc.placements.map((p) => ({ key: nextKey++, step: index[p.stepId], kind: p.kind, page: p.page, x: p.x, y: p.y, width: p.width, height: p.height }));
  });
  const [active, setActive] = useState({ step: 0, kind: 'SIGNATURE' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);

  const change = (fn) => (...a) => { setDirty(true); fn(...a); };
  const activeSigner = signers[active.step];
  const kindsFor = (s) => [signs(s?.action) && 'SIGNATURE', stamps(s?.action) && 'STAMP'].filter(Boolean);
  useEffect(() => {
    if (!activeSigner) return;
    const kinds = kindsFor(activeSigner);
    if (!kinds.includes(active.kind)) setActive((a) => ({ ...a, kind: kinds[0] }));
  }, [activeSigner, active.kind]);

  const addSigner = change((person) => {
    if (!person) return;
    setSigners((list) => [...list, { key: nextKey++, signerId: person.id, name: person.name, action: 'SIGN', designation: person.jobTitle || '' }]);
    setActive({ step: signers.length, kind: 'SIGNATURE' });
  });
  const updateSigner = change((i, patch) => {
    setSigners((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    if (patch.action) setBoxes((bs) => bs.filter((b) => b.step !== i || kindsFor({ action: patch.action }).includes(b.kind)));
  });
  const removeSigner = change((i) => {
    setSigners((list) => list.filter((_, j) => j !== i));
    setBoxes((bs) => bs.filter((b) => b.step !== i).map((b) => ({ ...b, step: b.step > i ? b.step - 1 : b.step })));
    setActive({ step: 0, kind: 'SIGNATURE' });
  });
  const moveSigner = change((i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= signers.length) return;
    setSigners((list) => { const out = [...list]; [out[i], out[j]] = [out[j], out[i]]; return out; });
    setBoxes((bs) => bs.map((b) => ({ ...b, step: b.step === i ? j : b.step === j ? i : b.step })));
    setActive((a) => ({ ...a, step: a.step === i ? j : a.step === j ? i : a.step }));
  });

  const pageSize = (page) => doc.pageSizes?.[page - 1] || { width: 595, height: 842 };
  const addBox = change((page, { x, y }) => {
    if (!activeSigner) { toast.info('Add a signer first, then click on the page where they sign.'); return; }
    const size = BOX_SIZE[active.kind];
    const ps = pageSize(page);
    // Keep the shape on landscape or unusual pages: sizes are for a 595 × 842 page.
    const width = Math.min(0.9, size.width * (595 / ps.width));
    const height = Math.min(0.5, size.height * (842 / ps.height));
    setBoxes((bs) => [...bs, { key: nextKey++, step: active.step, kind: active.kind, page,
      x: Math.min(1 - width, Math.max(0, x - width / 2)), y: Math.min(1 - height, Math.max(0, y - height / 2)), width, height }]);
  });
  const moveBox = change((key, patch) => setBoxes((bs) => bs.map((b) => (b.key === key ? { ...b, ...patch } : b))));
  const removeBox = change((key) => setBoxes((bs) => bs.filter((b) => b.key !== key)));

  const payload = () => ({
    ...form, deadline: form.deadline ? new Date(form.deadline).toISOString() : null,
    steps: signers.map((s) => (s.external ? { external: s.external, action: 'SIGN', designation: s.designation } : { signerId: s.signerId, action: s.action, designation: s.designation })),
    placements: boxes.map(({ step, kind, page, x, y, width, height }) => ({ step, kind, page, x, y, width, height })),
    watchers: watchers.map((w) => w.id),
  });
  const save = async (thenSend) => {
    setBusy(true); setError('');
    try {
      let r = await api.patch(`/doc-centre/documents/${doc.id}`, payload(), { _silent: true });
      setDirty(false);
      if (thenSend) {
        r = await api.post(`/doc-centre/documents/${doc.id}/submit`, {}, { _silent: true });
        toast.success('Sent. The first signer has been told.');
      } else toast.success('Saved.');
      onSaved(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const replace = async (file) => {
    if (!file) return;
    setBusy(true); setError('');
    const body = new FormData(); body.append('file', file);
    try {
      if (dirty) await api.patch(`/doc-centre/documents/${doc.id}`, payload(), { _silent: true });
      const r = await api.post(`/doc-centre/documents/${doc.id}/file`, body, { _silent: true, timeout: 180000 });
      toast.success('New file uploaded. Check the boxes are still in the right places.');
      onSaved(r.data.data);
    } catch (e) { setError(errorText(e, 'The file could not be uploaded.')); } finally { setBusy(false); }
  };

  const missing = signers.filter((s, i) => kindsFor(s).some((k) => !boxes.some((b) => b.step === i && b.kind === k)));

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={4}>
        <Stack spacing={2} sx={{ position: { md: 'sticky' }, top: { md: 80 } }}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900} gutterBottom>1. Who signs or stamps</Typography>
              <Stack spacing={1.25}>
                {signers.map((s, i) => (
                  <Box key={s.key} onClick={() => setActive((a) => ({ ...a, step: i }))} sx={{
                    border: 2, borderColor: active.step === i ? SIGNER_COLOURS[i % SIGNER_COLOURS.length] : 'divider', borderRadius: 2, p: 1.25, cursor: 'pointer',
                  }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: SIGNER_COLOURS[i % SIGNER_COLOURS.length], color: '#fff', fontSize: 12, fontWeight: 800, display: 'grid', placeItems: 'center', flex: 'none' }}>{i + 1}</Box>
                      <Typography fontWeight={800} sx={{ flex: 1, minWidth: 0 }} noWrap>{s.name}{s.external ? <Typography component="span" variant="caption" color="text.secondary"> · outside · {s.external.email}</Typography> : null}</Typography>
                      {form.mode === 'SEQUENTIAL' && <>
                        <IconButton size="small" aria-label="Move up" disabled={i === 0} onClick={(e) => { e.stopPropagation(); moveSigner(i, -1); }}><ArrowUpIcon fontSize="inherit" /></IconButton>
                        <IconButton size="small" aria-label="Move down" disabled={i === signers.length - 1} onClick={(e) => { e.stopPropagation(); moveSigner(i, 1); }}><ArrowDownIcon fontSize="inherit" /></IconButton>
                      </>}
                      <IconButton size="small" aria-label="Remove signer" onClick={(e) => { e.stopPropagation(); removeSigner(i); }}><DeleteIcon fontSize="inherit" /></IconButton>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                      <TextField select size="small" label="Does" value={s.action} disabled={!!s.external} onChange={(e) => updateSigner(i, { action: e.target.value })} sx={{ minWidth: 140 }}>
                        {Object.entries(ACTION_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                      </TextField>
                      <TextField size="small" label="Designation" value={s.designation} onChange={(e) => updateSigner(i, { designation: e.target.value })} fullWidth inputProps={{ maxLength: 120 }} />
                    </Stack>
                  </Box>
                ))}
                <PersonPicker companyId={doc.company?.id} exclude={signers.map((s) => s.signerId).filter(Boolean)} onPick={addSigner} />
                {outside ? (
                  <Stack spacing={1} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.25 }}>
                    <TextField size="small" label="Their name" value={outside.name} onChange={(e) => setOutside({ ...outside, name: e.target.value })} inputProps={{ maxLength: 120 }} />
                    <TextField size="small" type="email" label="Their email" value={outside.email} onChange={(e) => setOutside({ ...outside, email: e.target.value })} inputProps={{ maxLength: 200 }} />
                    <Typography variant="caption" color="text.secondary">They get a link by email when it is their turn, and confirm with a code sent to that address. They can sign, not stamp.</Typography>
                    <Stack direction="row" spacing={1}>
                      <Button size="small" variant="contained" disableElevation disabled={!outside.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(outside.email.trim())}
                        onClick={() => { change(setSigners)((list) => [...list, { key: nextKey++, signerId: null, name: outside.name.trim(), action: 'SIGN', designation: '', external: { name: outside.name.trim(), email: outside.email.trim() } }]); setActive({ step: signers.length, kind: 'SIGNATURE' }); setOutside(null); }}>Add</Button>
                      <Button size="small" onClick={() => setOutside(null)}>Cancel</Button>
                    </Stack>
                  </Stack>
                ) : <Button size="small" onClick={() => setOutside({ name: '', email: '' })} sx={{ alignSelf: 'flex-start', textTransform: 'none' }}>Add someone outside the company</Button>}
                <ToggleButtonGroup size="small" exclusive value={form.mode} onChange={(_e, v) => v && change(setForm)({ ...form, mode: v })}>
                  <ToggleButton value="SEQUENTIAL" sx={{ textTransform: 'none' }}>One after another</ToggleButton>
                  <ToggleButton value="PARALLEL" sx={{ textTransform: 'none' }}>All at once</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
            </CardContent>
          </Card>

          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900}>2. Place the boxes</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Choose a signer, then click on the page. Drag a box to move it.</Typography>
              {activeSigner ? (
                <ToggleButtonGroup size="small" exclusive value={active.kind} onChange={(_e, v) => v && setActive({ ...active, kind: v })}>
                  {kindsFor(activeSigner).map((k) => <ToggleButton key={k} value={k} sx={{ textTransform: 'none' }}>{k === 'STAMP' ? 'Stamp box' : 'Signature box'} for {activeSigner.name.split(' ')[0]}</ToggleButton>)}
                </ToggleButtonGroup>
              ) : <Typography variant="body2" color="text.secondary">Add a signer first.</Typography>}
              {missing.length > 0 && <Alert severity="info" sx={{ mt: 1.5 }}>Still to place: {missing.map((s) => s.name).join(', ')}.</Alert>}
            </CardContent>
          </Card>

          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent>
              <Typography fontWeight={900} gutterBottom>3. Details</Typography>
              <Stack spacing={1.5}>
                <TextField size="small" label="Title" value={form.title} onChange={(e) => change(setForm)({ ...form, title: e.target.value })} inputProps={{ maxLength: 200 }} />
                <Stack direction="row" spacing={1}>
                  <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => change(setForm)({ ...form, category: e.target.value })}>
                    {(options?.categories || [form.category]).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                  </TextField>
                  <TextField select fullWidth size="small" label="Priority" value={form.priority} onChange={(e) => change(setForm)({ ...form, priority: e.target.value })}>
                    {(options?.priorities || [form.priority]).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                  </TextField>
                </Stack>
                <TextField size="small" type="datetime-local" label="Deadline (optional)" InputLabelProps={{ shrink: true }} value={form.deadline} onChange={(e) => change(setForm)({ ...form, deadline: e.target.value })} />
                <TextField size="small" label="Instructions for signers" multiline minRows={2} value={form.instructions} onChange={(e) => change(setForm)({ ...form, instructions: e.target.value })} inputProps={{ maxLength: 2000 }} />
                <TextField size="small" label="Description" multiline minRows={2} value={form.description} onChange={(e) => change(setForm)({ ...form, description: e.target.value })} inputProps={{ maxLength: 2000 }} />
                <FormControlLabel control={<Checkbox checked={form.confidential} onChange={(e) => change(setForm)({ ...form, confidential: e.target.checked })} />} label="Confidential" />
                <Box>
                  <Typography variant="body2" fontWeight={800}>Keep informed</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>Notified when it is sent, signed, returned or cancelled; they do not sign.</Typography>
                  {!!watchers.length && (
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                      {watchers.map((w) => <Chip key={w.id} size="small" label={w.name} onDelete={() => change(setWatchers)((list) => list.filter((x) => x.id !== w.id))} />)}
                    </Stack>
                  )}
                  <PersonPicker companyId={doc.company?.id} label="Add someone to keep informed" exclude={[...watchers.map((w) => w.id), ...signers.map((x) => x.signerId).filter(Boolean)]}
                    onPick={(person) => change(setWatchers)((list) => [...list, { id: person.id, name: person.name }])} />
                </Box>
              </Stack>
            </CardContent>
          </Card>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="contained" disableElevation startIcon={<SendIcon />} disabled={busy || !signers.length || missing.length > 0 || !form.title.trim()} onClick={() => save(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>
              {doc.status === 'RETURNED' ? 'Send again' : 'Send for signing'}
            </Button>
            <Button variant="outlined" disabled={busy || !form.title.trim()} onClick={() => save(false)} sx={{ textTransform: 'none' }}>Save draft</Button>
            <Button component="label" disabled={busy} sx={{ textTransform: 'none' }}>
              Replace file<input hidden type="file" accept=".pdf,.doc,.docx,.odt,.rtf,application/pdf" onChange={(e) => replace(e.target.files?.[0])} />
            </Button>
          </Stack>
          {busy && <CircularProgress size={22} />}
        </Stack>
      </Grid>
      <Grid item xs={12} md={8}>
        <Card variant="outlined" sx={{ borderRadius: 3, bgcolor: 'action.hover', p: { xs: 1, sm: 2 } }}>
          <PdfPages path={`${fileBase}?version=working`} version={`${pdfVersion}-${doc.version}`} onPageClick={addBox}
            overlay={(page) => boxes.filter((b) => b.page === page).map((b) => (
              <EditableBox key={b.key} box={b} signer={signers[b.step]} colour={SIGNER_COLOURS[b.step % SIGNER_COLOURS.length]}
                onMove={(patch) => moveBox(b.key, patch)} onRemove={() => removeBox(b.key)} />
            ))} />
        </Card>
      </Grid>
    </Grid>
  );
}

function EditableBox({ box, signer, colour, onMove, onRemove }) {
  const start = useRef(null);
  const down = (e) => {
    e.stopPropagation();
    const page = e.currentTarget.parentElement.getBoundingClientRect();
    start.current = { mx: e.clientX, my: e.clientY, x: box.x, y: box.y, w: page.width, h: page.height };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    const s = start.current;
    if (!s) return;
    onMove({
      x: Math.min(1 - box.width, Math.max(0, s.x + (e.clientX - s.mx) / s.w)),
      y: Math.min(1 - box.height, Math.max(0, s.y + (e.clientY - s.my) / s.h)),
    });
  };
  const up = () => { start.current = null; };
  return (
    <Box onPointerDown={down} onPointerMove={move} onPointerUp={up} onClick={(e) => e.stopPropagation()} sx={{
      position: 'absolute', left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`,
      border: `2px solid ${colour}`, bgcolor: `${colour}22`, borderRadius: 1, cursor: 'move', touchAction: 'none',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <Typography sx={{ fontSize: 11, fontWeight: 800, color: colour, textAlign: 'center', px: 0.5, pointerEvents: 'none' }}>
        {signer?.name || 'Signer'} · {box.kind === 'STAMP' ? 'stamp' : 'signature'}
      </Typography>
      <Tooltip title="Remove box">
        <IconButton size="small" aria-label="Remove box" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onRemove(); }}
          sx={{ position: 'absolute', top: -12, right: -12, bgcolor: colour, color: '#fff', width: 20, height: 20, '&:hover': { bgcolor: colour } }}>
          <CloseIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Tooltip>
    </Box>
  );
}
