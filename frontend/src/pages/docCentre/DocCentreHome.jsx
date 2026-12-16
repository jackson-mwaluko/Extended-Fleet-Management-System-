/*
 * Document Centre home: what needs me, what I sent, and the state of each
 * signing request, with "New signing request" (upload a PDF or Word file).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardActionArea, CardContent, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import SearchIcon from '@mui/icons-material/Search';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import ApprovalIcon from '@mui/icons-material/ApprovalOutlined';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import WebIcon from '@mui/icons-material/WebOutlined';
import MailIcon from '@mui/icons-material/MailOutlined';
import ArchiveIcon from '@mui/icons-material/Inventory2Outlined';
import HistoryEduIcon from '@mui/icons-material/HistoryEduOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import CompletedIcon from '@mui/icons-material/TaskAltRounded';
import ReturnIcon from '@mui/icons-material/UndoRounded';
import ClockIcon from '@mui/icons-material/ScheduleRounded';
import CalendarIcon from '@mui/icons-material/EventNoteOutlined';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { EVENT_LABEL, IdentityFields, PersonPicker, SIGNER_COLOURS, StatusChip, errorText, identityReady, pretty } from '../../components/docCentre/docUi.jsx';
import CloseIcon from '@mui/icons-material/Close';
import LockIcon from '@mui/icons-material/LockOutlined';
import UpIcon from '@mui/icons-material/KeyboardArrowUp';
import DownIcon from '@mui/icons-material/KeyboardArrowDown';
import NotifyIcon from '@mui/icons-material/NotificationsActiveOutlined';

const roundedField = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

const TILES = [
  { key: 'awaiting', label: 'Awaiting my signature', tone: 'warning', icon: DrawIcon },
  { key: 'stamping', label: 'Pending stamping', tone: 'primary', icon: ApprovalIcon },
  { key: 'submitted', label: 'My requests', tone: 'info', icon: SendIcon },
  { key: 'partial', label: 'Partially signed', tone: 'success', icon: CheckIcon },
  { key: 'completed', label: 'Completed', tone: 'success', icon: CompletedIcon },
  { key: 'returned', label: 'Returned or rejected', tone: 'error', icon: ReturnIcon },
  { key: 'overdue', label: 'Overdue', tone: 'primary', icon: ClockIcon },
  { key: 'drafts', label: 'Drafts', tone: 'info', icon: ArticleIcon },
];
const TABS = [['awaiting', 'Needs me'], ['submitted', 'Sent by me'], ['all', 'All mine'], ['completed', 'Completed']];

const panelSx = (theme) => ({
  height: '100%', minWidth: 0, borderRadius: '20px',
  borderColor: alpha(theme.palette.primary.main, 0.14),
  boxShadow: `0 10px 28px ${alpha(theme.palette.primary.main, 0.06)}`,
});
const shortcutSx = (theme) => ({
  px: 1.65, py: 0.85, borderRadius: '12px', textTransform: 'none', fontWeight: 700,
  borderColor: alpha(theme.palette.primary.main, 0.22), color: 'text.primary', bgcolor: 'background.paper',
  boxShadow: `0 3px 8px ${alpha(theme.palette.primary.main, 0.07)}`,
  '& .MuiButton-startIcon': { color: 'primary.main' },
});
const newRequestSx = (theme) => ({
  px: 2, py: 0.9, borderRadius: '12px', textTransform: 'none', fontWeight: 800,
  background: `linear-gradient(160deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`,
  boxShadow: `0 5px 12px ${alpha(theme.palette.primary.main, 0.26)}`,
});

function DashboardEmpty({ icon: Icon, illustration, title, children }) {
  return (
    <Stack alignItems="center" justifyContent="center" textAlign="center" spacing={0.65} sx={{ minHeight: 220, px: 2, py: 3 }}>
      {illustration ? (
        <Box component="img" src="/images/document-signing.webp" alt="" sx={{ width: 92, height: 83, objectFit: 'contain', mb: 0.35 }} />
      ) : (
        <Box sx={{ mb: 1, width: 64, height: 64, display: 'grid', placeItems: 'center', borderRadius: '20px', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}>
          <Icon sx={{ fontSize: 37 }} />
        </Box>
      )}
      <Typography component="h3" fontSize={19} fontWeight={850}>{title}</Typography>
      {children}
    </Stack>
  );
}

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export default function DocCentreHome() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'awaiting';
  const [summary, setSummary] = useState(null);
  const [options, setOptions] = useState(null);
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [corrCounts, setCorrCounts] = useState(null);
  const [picked, setPicked] = useState([]);
  const [bulk, setBulk] = useState(false);
  const [allActivity, setAllActivity] = useState(false);

  useEffect(() => {
    api.get('/doc-centre/dashboard', { _silent: true }).then((r) => setSummary(r.data.data)).catch((e) => setError(errorText(e, 'The Document Centre could not be opened.')));
    api.get('/doc-centre/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null);
    api.get('/doc-centre/correspondence/options', { _silent: true }).then((r) => setCorrCounts(r.data.data.counts)).catch(() => null);
  }, []);

  const load = useCallback(() => {
    setList(null);
    setPicked([]);
    api.get('/doc-centre/documents', { params: { box, q: q || undefined, pageSize: 50 }, _silent: true })
      .then((r) => setList(r.data.data)).catch((e) => { setList({ rows: [], total: 0 }); setError(errorText(e, 'The list could not be loaded.')); });
  }, [box, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const tabs = summary?.canSeeCompany ? [...TABS, ['company', 'Company']] : TABS;
  const tabValue = tabs.some(([k]) => k === box) ? box : false;
  const shortcuts = [
    { label: `My signature${options && !options.hasSignature ? ' (not set up)' : ''}`, icon: DrawIcon, path: 'signature' },
    ...(options?.canManageStamps ? [
      { label: 'Company stamps', icon: ApprovalIcon, path: 'stamps' },
      { label: 'Letterheads', icon: WebIcon, path: 'letterheads' },
    ] : []),
    { label: 'Write a document', icon: ArticleIcon, path: 'compose' },
    { label: `Correspondence${corrCounts?.routed ? ` (${corrCounts.routed} for me)` : ''}`, icon: MailIcon, path: 'correspondence' },
    { label: 'Archive', icon: ArchiveIcon, path: 'archive' },
  ];
  const recent = summary?.recent || [];
  const newRequest = () => setUploading(true);

  return (
    <Stack spacing={{ xs: 1.75, md: 2.25 }}>
      <Stack direction="row" alignItems="center" spacing={{ xs: 1.5, sm: 2.25 }} sx={(t) => ({
        isolation: 'isolate', position: 'relative', overflow: 'hidden', minHeight: { sm: 104, lg: 116 },
        px: { xs: 1.5, sm: 2 }, py: 1.5, pr: { md: 20, lg: 27 }, borderRadius: '20px',
        background: `linear-gradient(105deg, ${alpha(t.palette.primary.main, 0.06)} 30%, ${alpha(t.palette.primary.main, 0.24)} 100%)`,
        '&::before, &::after': {
          content: '""', position: 'absolute', pointerEvents: 'none', zIndex: -1, borderRadius: '48%',
          bgcolor: alpha(t.palette.primary.main, 0.11), display: { xs: 'none', sm: 'block' },
        },
        '&::before': { width: '52%', height: 180, right: '-5%', bottom: -144, transform: 'rotate(-12deg)' },
        '&::after': { width: '37%', height: 120, right: '-3%', bottom: -83, transform: 'rotate(10deg)' },
      })}>
        <Box sx={{ flexShrink: 0, width: { xs: 54, sm: 72 }, height: { xs: 54, sm: 72 }, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'primary.contrastText', bgcolor: 'primary.main', backgroundImage: (t) => `linear-gradient(155deg, ${t.palette.primary.light}, ${t.palette.primary.dark})`, boxShadow: (t) => `0 8px 15px ${alpha(t.palette.primary.main, 0.25)}` }}>
          <HistoryEduIcon sx={{ fontSize: { xs: 30, sm: 42 } }} />
        </Box>
        <Box>
          <Typography component="h1" sx={{ fontSize: { xs: 24, sm: 30, lg: 34 }, fontWeight: 900, letterSpacing: '-0.035em', lineHeight: 1.2 }}>Document Centre</Typography>
          <Typography color="text.secondary" sx={{ mt: 0.4, fontSize: TYPE.body }}>Send documents for signature and stamping, and keep the signed copies.</Typography>
        </Box>
        <Box component="img" src="/images/document-signing.webp" alt="" sx={{
          position: 'absolute', zIndex: -1, pointerEvents: 'none', display: { xs: 'none', md: 'block' },
          width: { md: 135, lg: 180 }, height: 'auto', right: { md: 16, lg: 30 }, bottom: { md: -16, lg: -30 }, transform: 'rotate(-8deg)',
        }} />
      </Stack>
      <Stack direction="row" spacing={1.15} flexWrap="wrap" alignItems="center" useFlexGap>
        {shortcuts.map(({ label, icon: Icon, path }) => (
          <Button key={path} variant="outlined" startIcon={<Icon />} onClick={() => navigate(`/doc-centre/${path}`)} sx={shortcutSx}>{label}</Button>
        ))}
        <Stack direction="row" justifyContent={{ xs: 'flex-start', lg: 'flex-end' }} sx={{ flexGrow: 1 }}>
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={newRequest} sx={newRequestSx}>New signing request</Button>
        </Stack>
      </Stack>

      {error && <Alert severity="warning" onClose={() => setError('')}>{error}</Alert>}
      {options && !options.hasSignature && (
        <Alert severity="info" action={<Button size="small" endIcon={<ArrowIcon />} onClick={() => navigate('/doc-centre/signature')} sx={{ textTransform: 'none', fontWeight: 800 }}>Set up now</Button>}
          sx={(t) => ({ alignItems: 'center', borderRadius: '15px', border: 1, borderColor: alpha(t.palette.primary.main, 0.22), bgcolor: alpha(t.palette.primary.main, 0.07), color: 'text.primary', '& .MuiAlert-icon': { color: 'primary.main' } })}>
          Set up your signature once, so you can sign documents sent to you.
        </Alert>
      )}

      <Grid container spacing={1.65}>
        {TILES.map(({ key, label, tone, icon: Icon }) => (
          <Grid item xs={6} md={3} key={key}>
            <Card variant="outlined" sx={(t) => {
              const color = t.palette[tone].main;
              return { height: '100%', borderRadius: '17px', borderColor: alpha(color, box === key ? 0.55 : 0.2), background: `linear-gradient(112deg, ${alpha(color, 0.10)}, ${alpha(color, 0.035)})` };
            }}>
              <CardActionArea aria-pressed={box === key} onClick={() => setParams({ box: key })} sx={{ p: { xs: 1.1, sm: 1.6 }, height: '100%' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={{ xs: 0.75, sm: 1.5 }}>
                  <Box sx={(t) => ({ flexShrink: 0, width: { xs: 36, sm: 50 }, height: { xs: 36, sm: 50 }, display: 'grid', placeItems: 'center', borderRadius: '14px', bgcolor: alpha(t.palette[tone].main, 0.15), color: t.palette.mode === 'dark' ? t.palette[tone].light : t.palette[tone].dark })}>
                    <Icon sx={{ fontSize: { xs: 22, sm: 29 } }} />
                  </Box>
                  <Box>
                    <Typography sx={{ fontSize: { xs: 23, sm: 28 }, fontWeight: 900, fontVariantNumeric: 'tabular-nums', lineHeight: 1.05 }}>
                      {summary ? summary.counts[key] ?? 0 : '·'}
                    </Typography>
                    <Typography sx={{ mt: 0.35, fontSize: TYPE.small, fontWeight: 700 }}>{label}</Typography>
                  </Box>
                </Stack>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 2.55fr) minmax(260px, 1fr)' }, gap: 1.8 }}>
          <Card variant="outlined" sx={panelSx}>
            <Stack direction="row" flexWrap="wrap" useFlexGap justifyContent="space-between" alignItems="center" sx={{ mx: 1.75, py: 0.9, borderBottom: 1, borderColor: 'divider' }} gap={0.75}>
              <Tabs aria-label="Signing requests" value={tabValue} onChange={(_e, v) => setParams({ box: v })} variant="scrollable"
                sx={{ minHeight: 39, minWidth: 0, maxWidth: '100%', '& .MuiTabs-indicator': { height: 3, borderRadius: 2 } }}>
                {tabs.map(([k, label]) => <Tab key={k} value={k} label={label} sx={{ minWidth: 0, px: 1.65, textTransform: 'none', fontWeight: 800, minHeight: 39 }} />)}
              </Tabs>
              <TextField size="small" placeholder="Search title or number" value={q} onChange={(e) => setQ(e.target.value)}
                inputProps={{ 'aria-label': 'Search title or number' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                sx={{ flexGrow: 1, minWidth: 165, maxWidth: { xs: '100%', md: 275 }, '& .MuiOutlinedInput-root': { borderRadius: 6 } }} />
            </Stack>
            {!tabValue && <Typography sx={{ px: 2, pt: 1, fontWeight: 800 }}>{TILES.find((t) => t.key === box)?.label || pretty(box)}</Typography>}
            {!list ? <LinearProgress sx={{ m: 2 }} /> : !list.rows.length ? (
              <DashboardEmpty icon={SearchIcon} illustration={!q.trim()} title={q.trim() ? 'No matching documents' : 'No documents here'}>
                {q.trim() ? <Typography variant="body2" color="text.secondary">Try a different title or reference number.</Typography> : (
                  <Button variant="contained" startIcon={<AddIcon />} onClick={newRequest} sx={newRequestSx}>New signing request</Button>
                )}
              </DashboardEmpty>
            ) : (
              <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />} sx={{ mt: 1 }}>
                {box === 'awaiting' && list.rows.some((d) => d.myTurn && d.myAction === 'SIGN') && (
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 0.75, bgcolor: 'action.hover' }}>
                    <Checkbox size="small" inputProps={{ 'aria-label': 'Choose all I can sign' }}
                      checked={picked.length > 0 && picked.length === list.rows.filter((d) => d.myTurn && d.myAction === 'SIGN').length}
                      onChange={(e) => setPicked(e.target.checked ? list.rows.filter((d) => d.myTurn && d.myAction === 'SIGN').map((d) => d.id) : [])} />
                    <Typography variant="body2" sx={{ flex: 1 }}>{picked.length ? `${picked.length} chosen` : 'Choose documents to sign together'}</Typography>
                    <Button size="small" variant="contained" disableElevation disabled={!picked.length} onClick={() => setBulk(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>Sign chosen</Button>
                  </Stack>
                )}
                {list.rows.map((d) => (
                  <CardActionArea key={d.id} onClick={() => navigate(`/doc-centre/documents/${d.id}`)} sx={{ px: 2, py: 1.5 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      {box === 'awaiting' && d.myTurn && d.myAction === 'SIGN' && (
                        <Checkbox size="small" checked={picked.includes(d.id)} inputProps={{ 'aria-label': `Choose ${d.title}` }}
                          onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
                          onChange={(e) => setPicked((p) => (e.target.checked ? [...p, d.id] : p.filter((x) => x !== d.id)))} />
                      )}
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography fontWeight={800} noWrap sx={{ maxWidth: '100%' }}>{d.title}</Typography>
                          {d.myTurn && <Chip size="small" color="warning" label={`Your turn: ${pretty(d.myAction).toLowerCase()}${d.myTurnFor ? ` for ${d.myTurnFor}` : ''}`} sx={{ fontWeight: 700 }} />}
                          {d.priority === 'URGENT' && <Chip size="small" color="error" variant="outlined" label="Urgent" />}
                          {d.overdue && <Chip size="small" color="error" label="Overdue" />}
                          {d.confidential && <Chip size="small" variant="outlined" label="Confidential" />}
                        </Stack>
                        <Typography variant="body2" color="text.secondary" noWrap>
                          {d.number} · {pretty(d.category)} · from {d.requester} · {d.signed}/{d.signers} done
                          {d.waitingOn?.length ? ` · waiting on ${d.waitingOn.join(', ')}` : ''}
                          {d.deadline ? ` · due ${when(d.deadline)}` : ''}
                        </Typography>
                      </Box>
                      <StatusChip status={d.status} />
                    </Stack>
                  </CardActionArea>
                ))}
              </Stack>
            )}
          </Card>
          <Card variant="outlined" sx={panelSx}>
            <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ pb: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ width: 32, height: 32, display: 'grid', placeItems: 'center', borderRadius: '10px', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}>
                  <ClockIcon fontSize="small" />
                </Box>
                <Typography component="h2" fontWeight={900} sx={{ flex: 1, fontSize: 16 }}>Recent activity</Typography>
                {recent.length > 4 && <Button size="small" onClick={() => setAllActivity(!allActivity)} sx={{ textTransform: 'none', fontWeight: 800 }}>{allActivity ? 'Show less' : 'View all'}</Button>}
              </Stack>
              {!summary ? <CircularProgress size={20} sx={{ m: 2 }} /> : !recent.length ? (
                <DashboardEmpty icon={CalendarIcon} title="No activity yet">
                  <Typography variant="body2" color="text.secondary">Signing and stamping updates will appear here.</Typography>
                </DashboardEmpty>
              ) : (
                <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
                  {(allActivity ? recent : recent.slice(0, 4)).map((e) => (
                    <CardActionArea key={e.id} onClick={() => navigate(`/doc-centre/documents/${e.document.id}`)} sx={{ px: 0.75, py: 1.15, borderRadius: 1 }}>
                      <Typography variant="body2"><b>{e.by}</b> · {(EVENT_LABEL[e.action] || pretty(e.action)).toLowerCase()}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{e.document.title} · {when(e.at)}</Typography>
                    </CardActionArea>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
      </Box>

      {bulk && <BulkSignDialog ids={picked} hasPin={!!options?.hasPin} hasSignature={!!options?.hasSignature} onClose={() => setBulk(false)}
        onDone={() => { setBulk(false); load(); api.get('/doc-centre/dashboard', { _silent: true }).then((r) => setSummary(r.data.data)).catch(() => null); }} />}
      <NewRequestDialog open={uploading} options={options} onClose={() => setUploading(false)} onCreated={(doc) => navigate(`/doc-centre/documents/${doc.id}`)} />
    </Stack>
  );
}

const SIGN_ACTIONS = { SIGN: 'Sign', STAMP: 'Stamp', SIGN_AND_STAMP: 'Sign & stamp' };

/** A section card of the new-request dialog. */
function DialogSection({ icon: Icon, title, subtitle, action, children }) {
  return (
    <Box component="section" aria-label={title} sx={{ p: { xs: 1.75, sm: 2 }, borderRadius: '16px', bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={900} sx={{ fontSize: 15 }}>{title}</Typography>
          {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function NewRequestDialog({ open, onClose, onCreated, options }) {
  const { toast } = useToast();
  const small = useMediaQuery((t) => t.breakpoints.down('sm'));
  const blank = { title: '', category: 'LETTER', priority: 'NORMAL', confidential: false, mode: 'SEQUENTIAL' };
  const [file, setFile] = useState(null);
  const [form, setForm] = useState(blank);
  const [signers, setSigners] = useState([]);
  const [watchers, setWatchers] = useState([]);
  const [outside, setOutside] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setFile(null); setForm(blank); setSigners([]); setWatchers([]); setOutside(null); setError(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickFile = (f) => {
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) { setError('That file is over 25 MB.'); return; }
    setError('');
    setFile(f);
    if (!form.title) setForm((x) => ({ ...x, title: f.name.replace(/\.[^.]+$/, '') }));
  };
  const taken = [...signers.map((x) => x.id), ...watchers.map((x) => x.id)].filter(Boolean);
  const move = (i, d) => setSigners((list) => { const j = i + d; if (j < 0 || j >= list.length) return list; const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; return next; });

  const send = async () => {
    setBusy(true); setError('');
    const body = new FormData();
    body.append('file', file);
    Object.entries(form).forEach(([k, v]) => body.append(k, String(v)));
    body.append('steps', JSON.stringify(signers.map((x) => (x.external ? { external: x.external, action: 'SIGN' } : { signerId: x.id, action: x.action }))));
    body.append('watchers', JSON.stringify(watchers.map((x) => x.id)));
    try {
      const r = await api.post('/doc-centre/documents', body, { _silent: true, timeout: 180000 });
      toast.success(signers.length ? 'Uploaded. Now place each signer’s box on the page, then send it.' : 'Uploaded. Now add the signers and place their boxes.');
      onCreated(r.data.data);
    } catch (e) { setError(errorText(e, 'The document could not be uploaded.')); } finally { setBusy(false); }
  };

  const outsideOk = outside && outside.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(outside.email.trim());
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth fullScreen={small} aria-labelledby="new-request-title"
      PaperProps={{ sx: { borderRadius: small ? 0 : '24px', overflow: 'hidden', bgcolor: 'background.default' } }}>
      <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: 2, borderBottom: 1, borderColor: 'divider', background: (t) => `linear-gradient(110deg, ${alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.22 : 0.12)} 0%, ${alpha(t.palette.primary.main, 0.03)} 70%)` }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', color: '#fff', flexShrink: 0, background: (t) => `linear-gradient(135deg, ${t.palette.primary.light}, ${t.palette.primary.dark})`, boxShadow: (t) => `0 8px 20px ${alpha(t.palette.primary.main, 0.3)}` }}><DrawIcon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography id="new-request-title" component="h2" sx={{ fontWeight: 900, fontSize: { xs: 19, sm: 22 } }}>New signing request</Typography>
            <Typography variant="body2" color="text.secondary" noWrap>Upload it, choose who signs and who is kept informed, then place the boxes.</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} disabled={busy} sx={{ bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon /></IconButton>
        </Stack>
      </Box>

      <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
        <Stack spacing={2}>
          {error && <Alert severity="error" sx={{ borderRadius: '12px' }}>{error}</Alert>}

          {/* The file: drop it or choose it. */}
          <Box component="label" onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]); }}
            sx={{
              display: 'flex', alignItems: 'center', gap: 2, p: 2.25, cursor: 'pointer', borderRadius: '18px', border: 2, borderStyle: 'dashed', transition: 'all .15s',
              borderColor: (t) => (dragging || file ? t.palette.primary.main : alpha(t.palette.primary.main, 0.35)),
              bgcolor: (t) => alpha(t.palette.primary.main, dragging ? 0.1 : 0.04), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08) },
            }}>
            <Box sx={{ width: 48, height: 48, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: 'background.paper', color: 'primary.main', boxShadow: 1 }}>
              {file ? <ArticleIcon /> : <UploadIcon />}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={800} noWrap>{file ? file.name : 'Choose a PDF or Word document (25 MB at most)'}</Typography>
              <Typography variant="caption" color="text.secondary">
                {file ? `${(file.size / 1048576).toFixed(1)} MB · click to choose another` : 'Or drop it here. Word files are turned into PDF.'}
              </Typography>
            </Box>
            {file && <CheckIcon color="success" />}
            <input hidden type="file" accept=".pdf,.doc,.docx,.odt,.rtf,application/pdf" onChange={(e) => pickFile(e.target.files?.[0])} />
          </Box>
          {file && /\.(docx?|odt|rtf)$/i.test(file.name) && <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>Word files are turned into PDF on the server; check the pages look right before sending.</Typography>}

          <DialogSection icon={ArticleIcon} title="Details">
            <Stack spacing={1.5}>
              <TextField label="Title" size="small" fullWidth value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} inputProps={{ maxLength: 200 }} sx={roundedField} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} sx={roundedField}>
                  {(options?.categories || ['LETTER', 'OTHER']).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                </TextField>
                <TextField select fullWidth size="small" label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} sx={roundedField}>
                  {(options?.priorities || ['NORMAL']).map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
                </TextField>
              </Stack>
              <Box sx={{ px: 1.5, py: 0.75, borderRadius: '12px', border: 1, borderColor: form.confidential ? 'primary.main' : 'divider', bgcolor: (t) => (form.confidential ? alpha(t.palette.primary.main, 0.05) : 'transparent') }}>
                <FormControlLabel sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
                  control={<Checkbox checked={form.confidential} onChange={(e) => setForm({ ...form, confidential: e.target.checked })} sx={{ mt: -0.5 }} />}
                  label={<Box><Stack direction="row" spacing={0.75} alignItems="center"><LockIcon sx={{ fontSize: 16 }} /><Typography variant="body2" fontWeight={800}>Confidential</Typography></Stack>
                    <Typography variant="caption" color="text.secondary">Only the people on it can open it, and the public check page hides the title and names.</Typography></Box>} />
              </Box>
            </Stack>
          </DialogSection>

          <DialogSection icon={DrawIcon} title="Who signs" subtitle={signers.length ? `${signers.length} ${signers.length === 1 ? 'person' : 'people'} · each is told when it is their turn` : 'Optional now: you can also add them on the next step'}
            action={signers.length > 1 && (
              <ToggleButtonGroup exclusive size="small" value={form.mode} onChange={(_e, v) => v && setForm({ ...form, mode: v })} aria-label="Signing order">
                <ToggleButton value="SEQUENTIAL" sx={{ textTransform: 'none', fontWeight: 800, px: 1.25 }}>In order</ToggleButton>
                <ToggleButton value="PARALLEL" sx={{ textTransform: 'none', fontWeight: 800, px: 1.25 }}>Any order</ToggleButton>
              </ToggleButtonGroup>
            )}>
            <Stack spacing={1}>
              {signers.map((x, i) => (
                <Stack key={x.id || x.external.email} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1, pl: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
                  <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff', fontSize: 12, fontWeight: 900, bgcolor: SIGNER_COLOURS[i % SIGNER_COLOURS.length] }}>
                    {form.mode === 'SEQUENTIAL' ? i + 1 : initials(x.name)}
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={800} noWrap>{x.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{x.external ? `Outside the company · ${x.external.email}` : x.detail}</Typography>
                  </Box>
                  {x.external ? <Chip size="small" label="Signs by email" sx={{ fontWeight: 700 }} /> : (
                    <TextField select size="small" value={x.action} onChange={(e) => setSigners((list) => list.map((y, j) => (j === i ? { ...y, action: e.target.value } : y)))}
                      inputProps={{ 'aria-label': `What ${x.name} does` }} sx={{ width: 140, ...roundedField }}>
                      {Object.entries(SIGN_ACTIONS).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                    </TextField>
                  )}
                  {form.mode === 'SEQUENTIAL' && signers.length > 1 && (
                    <Stack>
                      <IconButton size="small" aria-label={`Move ${x.name} up`} disabled={i === 0} onClick={() => move(i, -1)} sx={{ p: 0.25 }}><UpIcon fontSize="small" /></IconButton>
                      <IconButton size="small" aria-label={`Move ${x.name} down`} disabled={i === signers.length - 1} onClick={() => move(i, 1)} sx={{ p: 0.25 }}><DownIcon fontSize="small" /></IconButton>
                    </Stack>
                  )}
                  <IconButton size="small" aria-label={`Remove ${x.name}`} onClick={() => setSigners((list) => list.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>
                </Stack>
              ))}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Box sx={{ flex: 1 }}>
                  <PersonPicker label="Add someone to sign" exclude={taken}
                    onPick={(person) => setSigners((list) => [...list, { id: person.id, name: person.name, detail: [person.jobTitle, person.department].filter(Boolean).join(' · ') || pretty(person.role), action: 'SIGN' }])} />
                </Box>
                {!outside && <Button size="small" startIcon={<MailIcon />} onClick={() => setOutside({ name: '', email: '' })} sx={{ textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>Someone outside</Button>}
              </Stack>
              {outside && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 1.25, borderRadius: '12px', bgcolor: 'action.hover' }}>
                  <TextField size="small" label="Their name" value={outside.name} onChange={(e) => setOutside({ ...outside, name: e.target.value })} sx={{ flex: 1, ...roundedField }} />
                  <TextField size="small" label="Their email" type="email" value={outside.email} onChange={(e) => setOutside({ ...outside, email: e.target.value })} sx={{ flex: 1, ...roundedField }} />
                  <Button variant="contained" disableElevation disabled={!outsideOk || signers.some((x) => x.external?.email === outside.email.trim().toLowerCase())}
                    onClick={() => { setSigners((list) => [...list, { name: outside.name.trim(), external: { name: outside.name.trim(), email: outside.email.trim().toLowerCase() }, action: 'SIGN' }]); setOutside(null); }}
                    sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Add</Button>
                  <Button onClick={() => setOutside(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
                </Stack>
              )}
            </Stack>
          </DialogSection>

          <DialogSection icon={NotifyIcon} title="Keep informed" subtitle="They do not sign. They are notified when it is sent, signed, returned or cancelled, and can open it.">
            <Stack spacing={1}>
              {!!watchers.length && (
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                  {watchers.map((x) => (
                    <Chip key={x.id} avatar={<Avatar sx={{ fontSize: 11, fontWeight: 900 }}>{initials(x.name)}</Avatar>} label={x.name}
                      onDelete={() => setWatchers((list) => list.filter((y) => y.id !== x.id))} sx={{ fontWeight: 700 }} />
                  ))}
                </Stack>
              )}
              <PersonPicker label="Add someone to keep informed" exclude={taken} onPick={(person) => setWatchers((list) => [...list, { id: person.id, name: person.name }])} />
            </Stack>
          </DialogSection>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 1.75, gap: 1, bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider', flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
          {signers.length ? `Next: place ${signers.length === 1 ? 'the signature box' : 'each signer’s box'} on the page, then send.` : 'Next: add the signers and place their boxes.'}
          {watchers.length ? ` ${watchers.length} ${watchers.length === 1 ? 'person' : 'people'} kept informed.` : ''}
        </Typography>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={send} disabled={!file || !form.title.trim() || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <UploadIcon />}
          sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', px: 2.5 }}>
          {busy ? 'Uploading…' : 'Upload and continue'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function BulkSignDialog({ ids, hasPin, hasSignature, onClose, onDone }) {
  const { toast } = useToast();
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/doc-centre/bulk-sign', { ids, ...who }, { _silent: true, timeout: 600000 });
      setResults(r.data.data);
      toast.success(`${r.data.data.signed} of ${ids.length} signed.`);
      if (r.data.data.signed === ids.length) onDone();
    } catch (e) { setError(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : (results ? onDone : onClose)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Sign {ids.length} document{ids.length === 1 ? '' : 's'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!hasSignature && <Alert severity="warning">Set up your signature first (My signature).</Alert>}
          {results ? (
            <Stack spacing={0.75}>
              {results.results.map((r) => (
                <Typography key={r.id} variant="body2" color={r.ok ? 'success.main' : 'error'}>{r.ok ? `${r.number}: signed` : `Not signed: ${r.error}`}</Typography>
              ))}
            </Stack>
          ) : (
            <>
              <Typography variant="body2">Your signature goes on each one, in the boxes their senders placed, with today's date and time.</Typography>
              <IdentityFields hasPin={hasPin} value={who} onChange={setWho} onEnter={() => { if (identityReady(who) && !busy) go(); }} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {results ? <Button variant="contained" disableElevation onClick={onDone}>Close</Button> : (
          <>
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="contained" disableElevation onClick={go} disabled={busy || !hasSignature || !identityReady(who)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>Sign all</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
