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
 *
 * A question can carry up to three files (photos and screenshots, PDFs, text
 * or CSV): picked, dropped on the window or pasted. They go with that one
 * question and are not kept.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Chip, Collapse, Fab, Fade, IconButton, InputBase, Paper, Stack, Tooltip, Typography,
  useMediaQuery,
} from '@mui/material';
import { alpha, keyframes, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import SparkIcon from '@mui/icons-material/AutoAwesomeRounded';
import BoltIcon from '@mui/icons-material/BoltRounded';
import SendIcon from '@mui/icons-material/ArrowUpwardRounded';
import ExpandIcon from '@mui/icons-material/OpenInFullRounded';
import ShrinkIcon from '@mui/icons-material/CloseFullscreenRounded';
import NewChatIcon from '@mui/icons-material/AddCommentOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import ReplayIcon from '@mui/icons-material/ReplayRounded';
import CopyIcon from '@mui/icons-material/ContentCopyRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import OpenIcon from '@mui/icons-material/NorthEastRounded';
import DoneIcon from '@mui/icons-material/DoneRounded';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import TableIcon from '@mui/icons-material/TableChartOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import ReportsIcon from '@mui/icons-material/LibraryBooksOutlined';
import InsightIcon from '@mui/icons-material/InsightsRounded';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import BudgetIcon from '@mui/icons-material/PieChartOutlineRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { moduleForPath } from '../../utils/moduleAccess.js';
import { TYPE } from '../../theme/typeScale.js';

const OPEN_EVENT = 'fleetops:ask-ai';
const errText = (e, f) => e?.response?.data?.message || f;
const bounce = keyframes`0%, 80%, 100% { transform: scale(0.6); opacity: .4 } 40% { transform: scale(1); opacity: 1 }`;
const breathe = keyframes`0%, 100% { transform: scale(1) } 50% { transform: scale(1.05) }`;
const rise = keyframes`from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none }`;
const shimmer = keyframes`from { background-position: 200% 0 } to { background-position: -200% 0 }`;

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

// ── Files ────────────────────────────────────────────────────────────────────

export const MAX_FILES = 3;
export const MAX_FILE_MB = 5;
const BY_EXTENSION = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain' };
export const ACCEPT = Object.keys(BY_EXTENSION).map((e) => `.${e}`).join(',');

/** A file's type for the server: its own, or from the extension when the browser gives none (pure). */
export function fileType(file) {
  const ext = String(file?.name || '').split('.').pop().toLowerCase();
  const own = String(file?.type || '').toLowerCase();
  if (Object.values(BY_EXTENSION).includes(own)) return own;
  return BY_EXTENSION[ext] || null;
}

/** Which files can be added to the ones already attached, and why any were left out (pure). */
export function pickFiles(files, attached = []) {
  const ok = [];
  const problems = [];
  for (const file of files) {
    if (attached.length + ok.length >= MAX_FILES) { problems.push(`Attach at most ${MAX_FILES} files to one question.`); break; }
    if (!fileType(file)) { problems.push(`${file.name}: attach a photo, a PDF, or a text or CSV file.`); continue; }
    if (file.size > MAX_FILE_MB * 1024 * 1024) { problems.push(`${file.name} is over ${MAX_FILE_MB} MB.`); continue; }
    ok.push(file);
  }
  return { ok, problems };
}

const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error(`${file.name} could not be read`));
  reader.readAsDataURL(file);
});
const isImage = (type) => String(type).startsWith('image/');
const sizeText = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const FILE_ICON = { 'application/pdf': PdfIcon, 'text/csv': TableIcon, 'text/plain': DocIcon };

/** A thumbnail for a photo, or an icon and name for a PDF or text file. */
function FileTile({ file, onRemove, small = false }) {
  const Icon = FILE_ICON[file.type] || DocIcon;
  const h = small ? 44 : 52;
  if (isImage(file.type)) {
    return (
      <Box sx={{ position: 'relative', width: h, height: h, borderRadius: '12px', overflow: 'hidden', border: 1, borderColor: 'divider', flexShrink: 0 }}>
        <Box component="img" src={file.preview} alt={file.name} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        {onRemove && <RemoveButton name={file.name} onClick={onRemove} />}
      </Box>
    );
  }
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ position: 'relative', height: h, pl: 1, pr: onRemove ? 3.5 : 1.5, borderRadius: '12px', border: 1, borderColor: 'divider', bgcolor: 'background.paper', maxWidth: 220, flexShrink: 0 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '9px', display: 'grid', placeItems: 'center', color: file.type === 'application/pdf' ? 'error.main' : 'success.main', bgcolor: (t) => alpha(file.type === 'application/pdf' ? t.palette.error.main : t.palette.success.main, 0.1), flexShrink: 0 }}>
        <Icon sx={{ fontSize: 18 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: TYPE.small, fontWeight: 700 }}>{file.name}</Typography>
        {file.size != null && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{sizeText(file.size)}</Typography>}
      </Box>
      {onRemove && <RemoveButton name={file.name} onClick={onRemove} />}
    </Stack>
  );
}

function RemoveButton({ name, onClick }) {
  return (
    <IconButton size="small" onClick={onClick} aria-label={`Remove ${name}`}
      sx={{ position: 'absolute', top: 3, right: 3, width: 20, height: 20, bgcolor: (t) => alpha(t.palette.common.black, 0.55), color: '#fff', '&:hover': { bgcolor: (t) => alpha(t.palette.common.black, 0.75) } }}>
      <CloseIcon sx={{ fontSize: 13 }} />
    </IconButton>
  );
}

// ── Answers ──────────────────────────────────────────────────────────────────

function Cited({ text, sources, onOpen }) {
  const by = new Map(sources.map((s) => [s.n, s]));
  return citations(text, sources).map((p, i) => (p.n
    ? (
      <Tooltip key={i} title={`${by.get(p.n).page} · ${by.get(p.n).period}`}>
        <Box component="button" type="button" onClick={() => onOpen(by.get(p.n).link)} aria-label={`Source ${p.n}: ${by.get(p.n).page}`}
          sx={{ border: 0, cursor: 'pointer', font: 'inherit', fontSize: TYPE.tiny, fontWeight: 800, lineHeight: '17px', minWidth: 17, height: 17, px: 0.5, mx: 0.25, borderRadius: '6px', verticalAlign: 'text-top', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.22) } }}>
          {p.n}
        </Box>
      </Tooltip>
    )
    : <Fragment key={i}>{p.text}</Fragment>));
}

/** The assistant's mark: a gradient orb with the spark. */
function Orb({ size = 28, glow = false }) {
  return (
    <Box aria-hidden sx={(t) => ({
      width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff',
      backgroundImage: `radial-gradient(circle at 30% 25%, ${t.palette.primary.light}, ${t.palette.primary.main} 55%, ${t.palette.primary.dark})`,
      boxShadow: glow ? `0 0 0 6px ${alpha(t.palette.primary.main, 0.10)}, 0 10px 30px ${alpha(t.palette.primary.main, 0.40)}` : `0 4px 12px ${alpha(t.palette.primary.main, 0.30)}`,
      animation: glow ? `${breathe} 3.2s ease-in-out infinite` : 'none',
    })}>
      <SparkIcon sx={{ fontSize: size * 0.52 }} />
    </Box>
  );
}

function Answer({ msg, onOpen, onDeeper, busy }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(msg.content); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };
  return (
    <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ animation: `${rise} .25s ease-out` }}>
      <Orb size={30} />
      <Box sx={{ flex: 1, minWidth: 0, pt: 0.25 }}>
        <Box sx={{ fontSize: TYPE.body, lineHeight: 1.65, '& p': { m: 0, mb: 1.1 }, '& ul': { m: 0, mb: 1.1, pl: 2.5 }, '& li': { mb: 0.4 } }}>
          {answerBlocks(msg.content).map((b, i) => (b.type === 'list'
            ? <ul key={i}>{b.items.map((it, j) => <li key={j}><Cited text={it} sources={msg.sources} onOpen={onOpen} /></li>)}</ul>
            : <p key={i}><Cited text={b.text} sources={msg.sources} onOpen={onOpen} /></p>))}
        </Box>
        {msg.caveats.length > 0 && (
          <Stack spacing={0.5} sx={{ mt: 0.5, p: 1.25, borderRadius: '12px', border: 1, borderColor: (t) => alpha(t.palette.warning.main, 0.25), bgcolor: (t) => alpha(t.palette.warning.main, 0.07) }}>
            {msg.caveats.map((c) => (
              <Stack key={c} direction="row" spacing={0.75} alignItems="flex-start">
                <WarningIcon sx={{ fontSize: 15, mt: '2px', color: 'warning.main' }} />
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{c}</Typography>
              </Stack>
            ))}
          </Stack>
        )}
        {msg.cached && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            <Chip size="small" icon={<ReplayIcon sx={{ fontSize: '14px !important' }} />} label="Answered before · no AI used"
              sx={{ height: 24, fontSize: TYPE.tiny, fontWeight: 700, bgcolor: (t) => alpha(t.palette.info.main, 0.1), color: 'info.dark' }} />
            {onDeeper && msg.question && (
              <Button size="small" disabled={busy} startIcon={<SparkIcon sx={{ fontSize: 16 }} />} onClick={() => onDeeper(msg.question)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '9px' }}>
                Ask AI again
              </Button>
            )}
          </Stack>
        )}
        {msg.quick && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            <Chip size="small" icon={<BoltIcon sx={{ fontSize: '14px !important' }} />} label="Instant answer · no AI used"
              sx={{ height: 24, fontSize: TYPE.tiny, fontWeight: 700, bgcolor: (t) => alpha(t.palette.success.main, 0.1), color: 'success.dark' }} />
            {onDeeper && msg.question && (
              <Button size="small" disabled={busy} startIcon={<SparkIcon sx={{ fontSize: 16 }} />} onClick={() => onDeeper(msg.question)} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '9px' }}>
                Ask AI for more detail
              </Button>
            )}
          </Stack>
        )}
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
          {msg.sources.map((s) => (
            <Chip key={s.n} size="small" variant="outlined" onClick={() => onOpen(s.link)} icon={<OpenIcon sx={{ fontSize: '14px !important' }} />}
              label={`${s.n} · ${s.page}`} title={s.period}
              sx={{ height: 26, fontSize: TYPE.small, fontWeight: 600, borderRadius: '9px', borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }} />
          ))}
          <Box sx={{ flex: 1 }} />
          <Tooltip title={copied ? 'Copied' : 'Copy answer'}>
            <IconButton size="small" onClick={copy} aria-label="Copy answer" sx={{ color: 'text.secondary' }}>{copied ? <DoneIcon sx={{ fontSize: 16 }} /> : <CopyIcon sx={{ fontSize: 16 }} />}</IconButton>
          </Tooltip>
        </Stack>
      </Box>
    </Stack>
  );
}

function Question({ msg }) {
  return (
    <Stack spacing={0.75} alignItems="flex-end" sx={{ alignSelf: 'flex-end', maxWidth: '85%', animation: `${rise} .2s ease-out` }}>
      {msg.files?.length > 0 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap justifyContent="flex-end">
          {msg.files.map((f, i) => <FileTile key={i} file={f} small />)}
        </Stack>
      )}
      <Box sx={(t) => ({ color: 'primary.contrastText', borderRadius: '18px 18px 6px 18px', px: 1.75, py: 1.1, backgroundImage: `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`, boxShadow: `0 6px 18px ${alpha(t.palette.primary.main, 0.25)}` })}>
        <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'pre-line', lineHeight: 1.5 }}>{msg.content}</Typography>
      </Box>
    </Stack>
  );
}

function Thinking({ label }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center">
      <Orb size={30} />
      <Stack direction="row" spacing={0.5} aria-hidden>
        {[0, 1, 2].map((i) => <Box key={i} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main', animation: `${bounce} 1.2s ${i * 0.16}s infinite ease-in-out` }} />)}
      </Stack>
      <Typography sx={(t) => ({ fontSize: TYPE.small, fontWeight: 600, color: 'transparent', backgroundClip: 'text', WebkitBackgroundClip: 'text', backgroundSize: '200% 100%', animation: `${shimmer} 2s linear infinite`, backgroundImage: `linear-gradient(90deg, ${t.palette.text.secondary} 0%, ${t.palette.primary.main} 50%, ${t.palette.text.secondary} 100%)` })}>{label}</Typography>
    </Stack>
  );
}

const SUGGESTION_ICONS = [InsightIcon, PeopleIcon, CashIcon, RouteIcon, BudgetIcon, TruckIcon];

function HeaderButton({ title, label, onClick, disabled, children }) {
  return (
    <Tooltip title={title}>
      <span>
        <IconButton onClick={onClick} disabled={disabled} aria-label={label}
          sx={{ width: 34, height: 34, borderRadius: '11px', color: 'text.secondary', '&:hover': { color: 'text.primary', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) } }}>
          {children}
        </IconButton>
      </span>
    </Tooltip>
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
  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [convos, setConvos] = useState({});
  // Saved conversations: the open one's id per module, and the History list.
  const [convIds, setConvIds] = useState({});
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showReports, setShowReports] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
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

  const addFiles = async (list) => {
    const { ok, problems } = pickFiles(Array.from(list || []), files);
    if (problems.length) setError({ message: problems.join(' ') });
    try {
      const read = await Promise.all(ok.map(async (file) => {
        const data = await readFile(file);
        const type = fileType(file);
        return { name: file.name, type, size: file.size, data, preview: isImage(type) ? data : null };
      }));
      if (read.length) { setFiles((f) => [...f, ...read].slice(0, MAX_FILES)); if (!problems.length) setError(null); }
    } catch (e) { setError({ message: e.message }); }
  };

  const openHistory = async () => {
    if (history) { setHistory(null); return; }
    setHistory({ loading: true, rows: [] });
    try {
      const { data } = await api.get('/ai/assistant/conversations', { params: { module }, _silent: true });
      setHistory({ loading: false, rows: data.data || [] });
    } catch { setHistory({ loading: false, rows: [], error: true }); }
  };
  const openConversation = async (id) => {
    try {
      const { data } = await api.get(`/ai/assistant/conversations/${id}`, { _silent: true });
      const ms = data.data.messages || [];
      setMessages(() => ms.map((m, i) => (m.role === 'user'
        ? { role: 'user', content: m.content, files: (m.files || []).map((f) => ({ name: f.name, type: f.type })) }
        : { role: 'assistant', content: m.content, sources: m.sources || [], caveats: m.caveats || [], quick: m.source === 'QUICK', cached: m.source === 'CACHED', question: ms[i - 1]?.content })));
      setConvIds((c) => ({ ...c, [module]: id }));
      setHistory(null); setError(null);
    } catch { setError({ message: 'Could not open that conversation' }); }
  };
  const removeConversation = async (id) => {
    try {
      await api.delete(`/ai/assistant/conversations/${id}`, { _silent: true });
      setHistory((h) => ({ ...h, rows: h.rows.filter((r) => r.id !== id) }));
      if (convIds[module] === id) { setMessages(() => []); setConvIds((c) => ({ ...c, [module]: null })); }
    } catch { setError({ message: 'Could not delete that conversation' }); }
  };

  const ask = async (text = question, { forceAi = false, quickId = null } = {}) => {
    const attached = files;
    const q = String(text || '').trim() || (attached.length ? 'What does this show, and how does it compare with our records?' : '');
    if (!q || busy) return;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((ms) => [...ms, { role: 'user', content: q, files: attached.map(({ name, type, size, preview }) => ({ name, type, size, preview })) }]);
    setQuestion(''); setFiles([]); setBusy(true); setError(null);
    try {
      // Simple questions get an instant answer from the reports; "Ask AI for more detail" sends it to Claude.
      const body = { question: q, history, module, ...(convIds[module] ? { conversationId: convIds[module] } : {}), ...(forceAi ? { forceAi: true } : {}), ...(quickId && !forceAi ? { quickId } : {}) };
      if (attached.length) body.attachments = attached.map(({ name, type, data }) => ({ name, type, data }));
      const { data } = await api.post('/ai/assistant/ask', body, { _silent: true });
      setMessages((ms) => [...ms, { role: 'assistant', content: data.data.answer, sources: data.data.sources || [], caveats: data.data.caveats || [], quick: !!data.data.quick, cached: !!data.data.cached, question: q }]);
      if (data.data.conversationId) setConvIds((c) => ({ ...c, [module]: data.data.conversationId }));
      // Instant and reused answers do not use the daily AI questions.
      if (!data.data.quick && !data.data.cached) setStatuses((all) => (all[module] ? { ...all, [module]: { ...all[module], usedToday: (all[module].usedToday || 0) + 1 } } : all));
    } catch (e) {
      setError({ message: errText(e, 'Could not get an answer'), question: q });
      setFiles(attached);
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

  // While the floating button shows, pages keep room at the bottom so it never
  // covers the last button on a page (e.g. Save settings). DashboardLayout reads it.
  const fabShown = !!status && !open;
  useEffect(() => {
    const root = document.documentElement;
    if (fabShown) root.style.setProperty('--ai-fab-space', '80px');
    else root.style.removeProperty('--ai-fab-space');
    return () => root.style.removeProperty('--ai-fab-space');
  }, [fabShown]);

  if (!status) return null;
  const openSource = (link) => { if (phone || wide) setOpen(false); navigate(link); };
  const firstName = user?.firstName || '';
  const where = status.moduleLabel === 'the whole business' ? 'the business' : status.moduleLabel;
  const left = status.dailyLimit ? Math.max(0, status.dailyLimit - (status.usedToday || 0)) : null;
  const canSend = !busy && (question.trim() || files.length > 0);
  const p = theme.palette.primary;

  const size = phone
    ? { inset: 0, width: '100%', height: '100%', borderRadius: 0 }
    : wide
      ? { right: 24, bottom: 24, width: 'min(920px, calc(100vw - 48px))', height: 'calc(100vh - 96px)', borderRadius: '24px' }
      : { right: 24, bottom: 24, width: 440, height: 'min(700px, calc(100vh - 112px))', borderRadius: '24px' };

  const onDrop = (e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer?.files); };
  const onPaste = (e) => {
    const pasted = Array.from(e.clipboardData?.files || []);
    if (pasted.length) { e.preventDefault(); addFiles(pasted); }
  };

  return (
    <>
      <Fade in={!open} unmountOnExit>
        <Tooltip title="Ask AI (Ctrl+J)" placement="left">
          <Fab variant="extended" color="primary" onClick={() => setOpen(true)} aria-label="Ask AI"
            sx={{ position: 'fixed', right: { xs: 16, sm: 24 }, bottom: { xs: 16, sm: 24 }, zIndex: theme.zIndex.speedDial, textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, gap: 1, pl: 1, pr: 2.25, height: 48, borderRadius: '24px', boxShadow: `0 10px 30px ${alpha(p.main, 0.40)}`, backgroundImage: `linear-gradient(135deg, ${p.main}, ${p.dark})`, transition: 'transform .15s ease, box-shadow .15s ease', '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 14px 36px ${alpha(p.main, 0.50)}` } }}>
            <Box sx={{ width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha('#fff', 0.18) }}><SparkIcon sx={{ fontSize: 18 }} /></Box>
            Ask AI
          </Fab>
        </Tooltip>
      </Fade>
      <Fade in={open} unmountOnExit>
        <Paper role="dialog" aria-label="FleetOps AI" elevation={0}
          onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
          onDrop={onDrop}
          sx={{
            position: 'fixed', ...size, zIndex: theme.zIndex.modal + 50, display: 'flex', flexDirection: 'column', overflow: 'hidden',
            border: phone ? 0 : `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
            boxShadow: `0 30px 80px ${alpha(theme.palette.common.black, theme.palette.mode === 'dark' ? 0.55 : 0.22)}`,
            backgroundImage: `radial-gradient(120% 60% at 100% 0%, ${alpha(p.main, 0.10)}, transparent 60%), radial-gradient(90% 50% at 0% 100%, ${alpha(p.main, 0.06)}, transparent 60%)`,
          }}>
          {/* Header */}
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: 2.25, py: 1.75, borderBottom: 1, borderColor: alpha(theme.palette.text.primary, 0.07), backdropFilter: 'blur(8px)' }}>
            <Orb size={40} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, lineHeight: 1.2, letterSpacing: '-0.01em' }}>FleetOps AI</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.4, minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 600 }}>
                  {`${status.moduleLabel === 'the whole business' ? 'Whole business' : status.moduleLabel} · read-only`}
                </Typography>
                {left != null && (
                  <Box component="span" sx={{ flexShrink: 0, fontSize: TYPE.tiny, fontWeight: 800, px: 0.9, py: 0.15, borderRadius: '999px', color: left ? 'primary.main' : 'error.main', bgcolor: alpha(left ? p.main : theme.palette.error.main, 0.10) }}>
                    {`${left} of ${status.dailyLimit} questions left today`}
                  </Box>
                )}
              </Stack>
            </Box>
            <HeaderButton title="History" label="Chat history" disabled={busy} onClick={openHistory}><HistoryIcon sx={{ fontSize: 19 }} /></HeaderButton>
            {messages.length > 0 && <HeaderButton title="New conversation" label="New conversation" disabled={busy} onClick={() => { setMessages(() => []); setConvIds((c) => ({ ...c, [module]: null })); setHistory(null); setError(null); setFiles([]); }}><NewChatIcon sx={{ fontSize: 19 }} /></HeaderButton>}
            {!phone && <HeaderButton title={wide ? 'Smaller' : 'Wider'} label={wide ? 'Smaller window' : 'Wider window'} onClick={() => setWide((w) => !w)}>{wide ? <ShrinkIcon sx={{ fontSize: 18 }} /> : <ExpandIcon sx={{ fontSize: 18 }} />}</HeaderButton>}
            <HeaderButton title="Close (Ctrl+J)" label="Close assistant" onClick={() => setOpen(false)}><CloseIcon sx={{ fontSize: 20 }} /></HeaderButton>
          </Stack>

          {/* Conversation */}
          <Box sx={{ flex: 1, overflowY: 'auto', px: { xs: 2, sm: 2.5 }, py: 2.5 }}>
            {history && (
              <Stack spacing={1} sx={{ maxWidth: 680, mx: 'auto' }}>
                <Typography sx={{ fontSize: TYPE.section, fontWeight: 850 }}>Your conversations here</Typography>
                {history.loading && <Typography color="text.secondary">Loading…</Typography>}
                {!history.loading && !history.rows.length && <Typography color="text.secondary">{history.error ? 'Could not load your conversations.' : 'No saved conversations yet.'}</Typography>}
                {history.rows.map((c) => (
                  <Stack key={c.id} direction="row" alignItems="center" spacing={1} sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider', bgcolor: convIds[module] === c.id ? alpha(p.main, 0.06) : 'background.paper' }}>
                    <ButtonBase onClick={() => openConversation(c.id)} sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '8px' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography noWrap sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{c.title}</Typography>
                        <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{new Date(c.updatedAt).toLocaleString()} · {c.questions} question{c.questions === 1 ? '' : 's'}</Typography>
                      </Box>
                    </ButtonBase>
                    <IconButton size="small" aria-label={`Delete ${c.title}`} onClick={() => removeConversation(c.id)}><DeleteIcon sx={{ fontSize: 18 }} /></IconButton>
                  </Stack>
                ))}
              </Stack>
            )}
            {!history && messages.length === 0 && (
              <Stack spacing={2.5} sx={{ maxWidth: 680, mx: 'auto', pt: wide ? 3 : 0.5 }}>
                <Stack spacing={1.5} alignItems={wide ? 'center' : 'flex-start'} textAlign={wide ? 'center' : 'left'}>
                  <Orb size={56} glow />
                  <Box>
                    <Typography sx={{ fontSize: TYPE.section + 4, fontWeight: 900, lineHeight: 1.25, letterSpacing: '-0.02em' }}>{`Hi${firstName ? ` ${firstName}` : ''}, what would you like to know about ${where}?`}</Typography>
                    <Typography sx={{ fontSize: TYPE.lede, color: 'text.secondary', mt: 0.75 }}>
                      I read the FleetOps reports you can open here and show where each figure comes from. You can also attach a photo, PDF or CSV. I can&apos;t change anything.
                    </Typography>
                  </Box>
                </Stack>
                {/* The suggested questions are answered instantly by FleetOps itself; typed questions go to the AI. */}
                {(status.quickQuestions || []).length > 0 && (
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: 'success.dark' }}>
                    <BoltIcon sx={{ fontSize: 16 }} />
                    <Typography sx={{ fontSize: TYPE.small, fontWeight: 700 }}>Instant answers · no AI used</Typography>
                  </Stack>
                )}
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: wide ? '1fr 1fr' : '1fr' } }}>
                  {(status.quickQuestions || (status.suggestions || []).map((question) => ({ question }))).map(({ id, question: x }, i) => {
                    const Icon = SUGGESTION_ICONS[i % SUGGESTION_ICONS.length];
                    return (
                      <ButtonBase key={x} onClick={() => ask(x, { quickId: id })}
                        sx={{ justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, p: 1.25, borderRadius: '14px', border: 1, borderColor: alpha(theme.palette.text.primary, 0.09), bgcolor: 'background.paper', transition: 'all .15s ease', '& .go': { opacity: 0, transform: 'translateX(-4px)', transition: 'all .15s ease' }, '&:hover': { borderColor: alpha(p.main, 0.5), bgcolor: alpha(p.main, 0.04), transform: 'translateY(-1px)', boxShadow: `0 6px 18px ${alpha(p.main, 0.12)}`, '& .go': { opacity: 1, transform: 'none' } } }}>
                        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: alpha(p.main, 0.10) }}><Icon sx={{ fontSize: 18 }} /></Box>
                        <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 650, lineHeight: 1.35 }}>{x}</Typography>
                        <ArrowIcon className="go" sx={{ fontSize: 18, color: 'primary.main' }} />
                      </ButtonBase>
                    );
                  })}
                </Box>
                <Box>
                  <ButtonBase onClick={() => setShowReports((v) => !v)} sx={{ gap: 0.5, borderRadius: '8px', px: 0.5, fontSize: TYPE.small, fontWeight: 700, color: 'primary.main' }}>
                    <ReportsIcon sx={{ fontSize: 16 }} />{showReports ? 'Hide what I can read' : 'What can I read here?'}
                  </ButtonBase>
                  <Collapse in={showReports}>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                      {status.reports.map((r) => <Chip key={r} size="small" label={r} sx={{ borderRadius: '8px', fontSize: TYPE.small }} />)}
                    </Stack>
                  </Collapse>
                </Box>
              </Stack>
            )}
            <Stack spacing={2.75} sx={{ maxWidth: 760, mx: 'auto', display: history ? 'none' : 'flex' }}>
              {messages.map((m, i) => (m.role === 'user' ? <Question key={i} msg={m} /> : <Answer key={i} msg={m} onOpen={openSource} busy={busy} onDeeper={status.quickOnly ? null : (q) => ask(q, { forceAi: true })} />))}
              {busy && <Thinking label={`Reading ${where} reports…`} />}
              {error && (
                <Alert severity="error" sx={{ borderRadius: '12px' }} action={error.question ? <Button color="inherit" size="small" onClick={() => ask(error.question)}>Retry</Button> : null}>{error.message}</Alert>
              )}
              <div ref={endRef} />
            </Stack>
          </Box>

          {/* Composer */}
          <Box sx={{ px: { xs: 1.5, sm: 2.25 }, pt: 1.25, pb: 1.5 }}>
            {/* Quick questions stay one tap away during a conversation: answered by FleetOps, free. */}
            {!history && messages.length > 0 && (status.quickQuestions || []).length > 0 && (
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ maxWidth: 760, mx: 'auto', mb: 1, overflowX: 'auto', pb: 0.25, '&::-webkit-scrollbar': { height: 4 } }}>
                <BoltIcon titleAccess="Instant answers, no AI used" sx={{ fontSize: 16, color: 'success.main', flexShrink: 0 }} />
                {status.quickQuestions.map((q) => (
                  <Chip key={q.id} size="small" variant="outlined" label={q.question} disabled={busy} onClick={() => ask(q.question, { quickId: q.id })}
                    sx={{ flexShrink: 0, height: 28, fontSize: TYPE.small, fontWeight: 650, borderRadius: '9px', borderColor: 'divider', '&:hover': { borderColor: 'success.main' } }} />
                ))}
              </Stack>
            )}
            <Box sx={{ maxWidth: 760, mx: 'auto', borderRadius: '20px', border: 1, borderColor: alpha(theme.palette.text.primary, 0.12), bgcolor: 'background.paper', boxShadow: `0 6px 24px ${alpha(theme.palette.common.black, 0.06)}`, transition: 'border-color .15s, box-shadow .15s', '&:focus-within': { borderColor: p.main, boxShadow: `0 0 0 4px ${alpha(p.main, 0.12)}` } }}>
              {files.length > 0 && (
                <Stack direction="row" spacing={1} sx={{ px: 1.5, pt: 1.25, overflowX: 'auto' }}>
                  {files.map((f, i) => <FileTile key={`${f.name}-${i}`} file={f} onRemove={() => setFiles((all) => all.filter((_, j) => j !== i))} />)}
                </Stack>
              )}
              <InputBase
                inputRef={inputRef} fullWidth multiline maxRows={6} value={question}
                placeholder={files.length ? 'Ask about the file, or send to have it read…' : `Ask about ${where}…`}
                onChange={(e) => setQuestion(e.target.value)} onPaste={onPaste}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }}
                inputProps={{ 'aria-label': 'Question', maxLength: 1500 }}
                sx={{ px: 2, pt: 1.5, pb: 0.5, fontSize: TYPE.body }}
              />
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, pb: 1 }}>
                <Tooltip title={`Attach a photo, PDF or CSV (up to ${MAX_FILES}, ${MAX_FILE_MB} MB each)`}>
                  <span>
                    <IconButton onClick={() => fileRef.current?.click()} disabled={busy || files.length >= MAX_FILES} aria-label="Attach files"
                      sx={{ width: 34, height: 34, borderRadius: '11px', color: 'text.secondary', '&:hover': { color: 'primary.main', bgcolor: alpha(p.main, 0.08) } }}>
                      <AttachIcon sx={{ fontSize: 20 }} />
                    </IconButton>
                  </span>
                </Tooltip>
                <input ref={fileRef} type="file" hidden multiple accept={ACCEPT} data-testid="ai-file-input"
                  onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                <Typography sx={{ flex: 1, fontSize: TYPE.tiny, color: 'text.disabled', display: { xs: 'none', sm: 'block' } }}>Enter to send · Shift+Enter for a new line</Typography>
                <IconButton onClick={() => ask()} disabled={!canSend} aria-label="Send"
                  sx={{ ml: 'auto', width: 36, height: 36, borderRadius: '12px', color: '#fff', backgroundImage: `linear-gradient(135deg, ${p.main}, ${p.dark})`, boxShadow: `0 4px 12px ${alpha(p.main, 0.35)}`, '&:hover': { filter: 'brightness(1.08)' }, '&.Mui-disabled': { backgroundImage: 'none', bgcolor: 'action.disabledBackground', boxShadow: 'none', color: 'action.disabled' } }}>
                  <SendIcon sx={{ fontSize: 19 }} />
                </IconButton>
              </Stack>
            </Box>
            <Typography sx={{ display: 'block', textAlign: 'center', mt: 0.9, fontSize: TYPE.tiny, color: 'text.secondary' }}>Answers can be wrong: open the numbered source before relying on a figure.</Typography>
          </Box>

          {dragging && (
            <Box sx={{ position: 'absolute', inset: 10, borderRadius: '20px', border: `2px dashed ${p.main}`, bgcolor: alpha(theme.palette.background.paper, 0.92), display: 'grid', placeItems: 'center', pointerEvents: 'none', zIndex: 2 }}>
              <Stack alignItems="center" spacing={1}>
                <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: alpha(p.main, 0.10) }}><UploadIcon /></Box>
                <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>Drop to attach</Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{`Photos, PDFs or CSV, up to ${MAX_FILES} files`}</Typography>
              </Stack>
            </Box>
          )}
        </Paper>
      </Fade>
    </>
  );
}
