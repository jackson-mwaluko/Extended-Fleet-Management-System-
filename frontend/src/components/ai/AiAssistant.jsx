/*
 * FleetOps AI: read-only questions about the module the user is in, answered
 * by Claude from FleetOps reports. In Finance it reads finance reports, in
 * Fleet routes and fuel, in Fuel fuel only; on the home dashboard everything
 * the user's access allows. In modules it does not cover yet it does not show.
 *
 * A floating "Ask AI" button (bottom right, Ctrl/⌘+J) opens a chat window that
 * can be widened. Every figure cites a numbered source that opens the report
 * it came from; data caveats show under the answer. Each module keeps its own
 * conversation. Any page can open it with a question: askAi('…').
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, Collapse, Fab, Fade, IconButton, InputBase, Link, Paper, Stack, Tooltip, Typography,
  useMediaQuery,
} from '@mui/material';
import { alpha, keyframes, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import SparkIcon from '@mui/icons-material/AutoAwesomeRounded';
import SendIcon from '@mui/icons-material/ArrowUpwardRounded';
import ExpandIcon from '@mui/icons-material/OpenInFullRounded';
import ShrinkIcon from '@mui/icons-material/CloseFullscreenRounded';
import NewChatIcon from '@mui/icons-material/AddCommentOutlined';
import CopyIcon from '@mui/icons-material/ContentCopyRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import OpenIcon from '@mui/icons-material/NorthEastRounded';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { moduleForPath } from '../../utils/moduleAccess.js';

const OPEN_EVENT = 'fleetops:ask-ai';
const errText = (e, f) => e?.response?.data?.message || f;
const bounce = keyframes`0%, 80%, 100% { transform: scale(0.6); opacity: .4 } 40% { transform: scale(1); opacity: 1 }`;

/** Open the assistant from anywhere, optionally asking a question straight away. */
export function askAi(question = '') {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { question } }));
}

/** The assistant's scope for a page: its module, or the home dashboard (pure). */
export const assistantModule = (path) => moduleForPath(path) || 'overview';

/** Split an answer into text and [n] source citations (pure). */
export function citations(text, sources = []) {
  const known = new Set(sources.map((s) => s.n));
  return String(text || '').split(/(\[\d+\])/g).filter(Boolean).map((part) => {
    const m = part.match(/^\[(\d+)\]$/);
    return m && known.has(Number(m[1])) ? { n: Number(m[1]) } : { text: part };
  });
}

/** An answer's lines grouped into paragraphs and "- " bullet lists (pure). */
export function answerBlocks(text) {
  const blocks = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-•]\s+(.*)$/);
    if (bullet) {
      const last = blocks[blocks.length - 1];
      if (last?.type === 'list') last.items.push(bullet[1]); else blocks.push({ type: 'list', items: [bullet[1]] });
    } else if (line.trim()) {
      const last = blocks[blocks.length - 1];
      if (last?.type === 'p' && !last.closed) last.text += ` ${line.trim()}`; else blocks.push({ type: 'p', text: line.trim() });
    } else if (blocks.length) blocks[blocks.length - 1].closed = true;
  }
  return blocks;
}

function Cited({ text, sources, onOpen }) {
  const by = new Map(sources.map((s) => [s.n, s]));
  return citations(text, sources).map((p, i) => (p.n
    ? (
      <Tooltip key={i} title={`${by.get(p.n).page} · ${by.get(p.n).period}`}>
        <Box component="button" type="button" onClick={() => onOpen(by.get(p.n).link)} aria-label={`Source ${p.n}: ${by.get(p.n).page}`}
          sx={{ border: 0, cursor: 'pointer', font: 'inherit', fontSize: 11, fontWeight: 800, lineHeight: '16px', minWidth: 16, height: 16, px: 0.5, mx: 0.25, borderRadius: '8px', verticalAlign: 'text-top', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>
          {p.n}
        </Box>
      </Tooltip>
    )
    : <Fragment key={i}>{p.text}</Fragment>));
}

function Answer({ msg, onOpen }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(msg.content); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start">
      <Avatar sx={{ width: 28, height: 28, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><SparkIcon sx={{ fontSize: 16 }} /></Avatar>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ typography: 'body2', lineHeight: 1.6, '& p': { m: 0, mb: 1 }, '& ul': { m: 0, mb: 1, pl: 2.5 }, '& li': { mb: 0.25 } }}>
          {answerBlocks(msg.content).map((b, i) => (b.type === 'list'
            ? <ul key={i}>{b.items.map((it, j) => <li key={j}><Cited text={it} sources={msg.sources} onOpen={onOpen} /></li>)}</ul>
            : <p key={i}><Cited text={b.text} sources={msg.sources} onOpen={onOpen} /></p>))}
        </Box>
        {msg.caveats.length > 0 && (
          <Box sx={{ mt: 0.5, p: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.warning.main, 0.08) }}>
            {msg.caveats.map((c) => (
              <Stack key={c} direction="row" spacing={0.75} alignItems="flex-start">
                <WarningIcon sx={{ fontSize: 14, mt: '2px', color: 'warning.main' }} />
                <Typography variant="caption" color="text.secondary">{c}</Typography>
              </Stack>
            ))}
          </Box>
        )}
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {msg.sources.map((s) => (
            <Chip key={s.n} size="small" variant="outlined" onClick={() => onOpen(s.link)} icon={<OpenIcon sx={{ fontSize: '14px !important' }} />}
              label={`${s.n} · ${s.page}`} title={s.period} sx={{ height: 24, fontSize: 12, borderRadius: '8px' }} />
          ))}
          <Box sx={{ flex: 1 }} />
          <Tooltip title={copied ? 'Copied' : 'Copy answer'}><IconButton size="small" onClick={copy} aria-label="Copy answer"><CopyIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
        </Stack>
      </Box>
    </Stack>
  );
}

function Thinking({ label }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center">
      <Avatar sx={{ width: 28, height: 28, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><SparkIcon sx={{ fontSize: 16 }} /></Avatar>
      <Stack direction="row" spacing={0.5} aria-hidden>
        {[0, 1, 2].map((i) => <Box key={i} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main', animation: `${bounce} 1.2s ${i * 0.16}s infinite ease-in-out` }} />)}
      </Stack>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Stack>
  );
}

export default function AiAssistant() {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth() || {};
  const module = assistantModule(location.pathname);
  const [statuses, setStatuses] = useState({});
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [question, setQuestion] = useState('');
  const [convos, setConvos] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showReports, setShowReports] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const askRef = useRef(null);

  const status = statuses[module];
  const messages = useMemo(() => convos[module] || [], [convos, module]);
  const setMessages = useCallback((fn) => setConvos((c) => ({ ...c, [module]: fn(c[module] || []) })), [module]);

  // What the assistant can do here: fetched once per module.
  useEffect(() => {
    if (statuses[module] !== undefined) return undefined;
    let live = true;
    api.get('/ai/assistant', { params: { module }, _silent: true })
      .then(({ data }) => { if (live) setStatuses((s) => ({ ...s, [module]: data?.data?.enabled === true ? data.data : null })); })
      .catch(() => { if (live) setStatuses((s) => ({ ...s, [module]: null })); });
    return () => { live = false; };
  }, [module, statuses]);
  useEffect(() => { if (status === null) setOpen(false); }, [status]);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, busy]);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus?.(), 50); }, [open, module]);

  const ask = async (text = question) => {
    const q = String(text || '').trim();
    if (!q || busy) return;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((ms) => [...ms, { role: 'user', content: q }]);
    setQuestion(''); setBusy(true); setError(null);
    try {
      const { data } = await api.post('/ai/assistant/ask', { question: q, history, module }, { _silent: true });
      setMessages((ms) => [...ms, { role: 'assistant', content: data.data.answer, sources: data.data.sources || [], caveats: data.data.caveats || [] }]);
    } catch (e) {
      setError({ message: errText(e, 'Could not get an answer'), question: q });
      setMessages((ms) => ms.slice(0, -1));
    } finally { setBusy(false); }
  };
  askRef.current = ask;

  // Other pages open the assistant (and may ask straight away) with askAi(); Ctrl/⌘+J toggles it.
  useEffect(() => {
    const onOpen = (e) => { setOpen(true); const q = e.detail?.question; if (q) setTimeout(() => askRef.current(q), 0); };
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener(OPEN_EVENT, onOpen); window.removeEventListener('keydown', onKey); };
  }, []);

  if (!status) return null;
  const openSource = (link) => { if (phone || wide) setOpen(false); navigate(link); };
  const firstName = user?.firstName || '';
  const where = status.moduleLabel === 'the whole business' ? 'the business' : status.moduleLabel;

  const size = phone
    ? { inset: 0, width: '100%', height: '100%', borderRadius: 0 }
    : wide
      ? { right: 24, bottom: 24, width: 'min(880px, calc(100vw - 48px))', height: 'calc(100vh - 96px)', borderRadius: '18px' }
      : { right: 24, bottom: 24, width: 420, height: 'min(660px, calc(100vh - 112px))', borderRadius: '18px' };

  return (
    <>
      <Fade in={!open} unmountOnExit>
        <Tooltip title="Ask AI (Ctrl+J)" placement="left">
          <Fab variant="extended" color="primary" onClick={() => setOpen(true)} aria-label="Ask AI"
            sx={{ position: 'fixed', right: { xs: 16, sm: 24 }, bottom: { xs: 16, sm: 24 }, zIndex: theme.zIndex.speedDial, textTransform: 'none', fontWeight: 800, gap: 1, pl: 2, pr: 2.5, boxShadow: `0 8px 24px ${alpha(theme.palette.primary.main, 0.35)}`, backgroundImage: `linear-gradient(135deg, ${theme.palette.primary.main}, ${theme.palette.primary.dark})` }}>
            <SparkIcon fontSize="small" />Ask AI
          </Fab>
        </Tooltip>
      </Fade>
      <Fade in={open} unmountOnExit>
        <Paper role="dialog" aria-label="FleetOps AI" elevation={16}
          sx={{ position: 'fixed', ...size, zIndex: theme.zIndex.modal + 50, display: 'flex', flexDirection: 'column', overflow: 'hidden', border: phone ? 0 : `1px solid ${theme.palette.divider}` }}>
          {/* Header */}
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', backgroundImage: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.10)}, ${alpha(theme.palette.primary.main, 0.02)})` }}>
            <Avatar sx={{ width: 34, height: 34, bgcolor: 'primary.main' }}><SparkIcon sx={{ fontSize: 19 }} /></Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={850} lineHeight={1.2}>FleetOps AI</Typography>
              <Typography variant="caption" color="text.secondary" noWrap>{`${status.moduleLabel === 'the whole business' ? 'Whole business' : status.moduleLabel} · read-only`}</Typography>
            </Box>
            {messages.length > 0 && <Tooltip title="New conversation"><span><IconButton size="small" onClick={() => { setMessages(() => []); setError(null); }} disabled={busy} aria-label="New conversation"><NewChatIcon fontSize="small" /></IconButton></span></Tooltip>}
            {!phone && <Tooltip title={wide ? 'Smaller' : 'Wider'}><IconButton size="small" onClick={() => setWide((w) => !w)} aria-label={wide ? 'Smaller window' : 'Wider window'}>{wide ? <ShrinkIcon fontSize="small" /> : <ExpandIcon fontSize="small" />}</IconButton></Tooltip>}
            <Tooltip title="Close (Ctrl+J)"><IconButton size="small" onClick={() => setOpen(false)} aria-label="Close assistant"><CloseIcon fontSize="small" /></IconButton></Tooltip>
          </Stack>

          {/* Conversation */}
          <Box sx={{ flex: 1, overflowY: 'auto', px: 2, py: 2 }}>
            {messages.length === 0 && (
              <Stack spacing={2} sx={{ maxWidth: 640, mx: 'auto' }}>
                <Box>
                  <Typography variant="h6" fontWeight={850}>{`Hi${firstName ? ` ${firstName}` : ''}, what would you like to know about ${where}?`}</Typography>
                  <Typography variant="body2" color="text.secondary">I read the FleetOps reports you can open here and show where each figure comes from. I can&apos;t change anything.</Typography>
                </Box>
                <Stack spacing={1}>
                  {(status.suggestions || []).map((x) => (
                    <Button key={x} onClick={() => ask(x)} endIcon={<ArrowIcon />} variant="outlined" color="inherit"
                      sx={{ justifyContent: 'space-between', textAlign: 'left', textTransform: 'none', fontWeight: 600, borderRadius: '12px', borderColor: 'divider', py: 1, px: 1.5, '&:hover': { borderColor: 'primary.main', bgcolor: alpha(theme.palette.primary.main, 0.04) } }}>
                      {x}
                    </Button>
                  ))}
                </Stack>
                <Box>
                  <Link component="button" variant="caption" onClick={() => setShowReports((v) => !v)}>{showReports ? 'Hide what I can read' : 'What can I read here?'}</Link>
                  <Collapse in={showReports}>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                      {status.reports.map((r) => <Chip key={r} size="small" label={r} sx={{ borderRadius: '8px' }} />)}
                    </Stack>
                  </Collapse>
                </Box>
              </Stack>
            )}
            <Stack spacing={2.5} sx={{ maxWidth: 720, mx: 'auto' }}>
              {messages.map((m, i) => (m.role === 'user'
                ? <Box key={i} sx={{ alignSelf: 'flex-end', maxWidth: '85%', bgcolor: 'primary.main', color: 'primary.contrastText', borderRadius: '16px 16px 4px 16px', px: 1.75, py: 1 }}><Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>{m.content}</Typography></Box>
                : <Answer key={i} msg={m} onOpen={openSource} />))}
              {busy && <Thinking label={`Reading ${where} reports…`} />}
              {error && (
                <Alert severity="error" action={error.question ? <Button color="inherit" size="small" onClick={() => ask(error.question)}>Retry</Button> : null}>{error.message}</Alert>
              )}
              <div ref={endRef} />
            </Stack>
          </Box>

          {/* Composer */}
          <Box sx={{ px: 2, pt: 1, pb: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Paper variant="outlined" sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, pl: 1.75, pr: 0.75, py: 0.75, borderRadius: '14px', maxWidth: 720, mx: 'auto', '&:focus-within': { borderColor: 'primary.main', boxShadow: `0 0 0 3px ${alpha(theme.palette.primary.main, 0.12)}` } }}>
              <InputBase
                inputRef={inputRef} fullWidth multiline maxRows={5} value={question} placeholder={`Ask about ${where}…`}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }}
                inputProps={{ 'aria-label': 'Question', maxLength: 1500 }}
                sx={{ py: 0.5, fontSize: 14 }}
              />
              <IconButton color="primary" onClick={() => ask()} disabled={busy || !question.trim()} aria-label="Send"
                sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', width: 32, height: 32, '&:hover': { bgcolor: 'primary.dark' }, '&.Mui-disabled': { bgcolor: 'action.disabledBackground' } }}>
                <SendIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </Paper>
            <Typography variant="caption" color="text.secondary" display="block" textAlign="center" sx={{ mt: 0.75 }}>Answers can be wrong: open the numbered source before relying on a figure.</Typography>
          </Box>
        </Paper>
      </Fade>
    </>
  );
}
