/*
 * Document builder: my documents, and "New document" from a template, a
 * built-in starter, or a blank page.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardActionArea, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SearchIcon from '@mui/icons-material/Search';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import { api } from '../../api/client.js';
import { TYPE } from '../../theme/typeScale.js';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';

const when = (d) => new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function ComposeList() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => api.get('/doc-centre/composed', { params: { q: q || undefined }, _silent: true })
      .then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load your documents.')); }), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Document Centre</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Write a document</Typography>
          <Typography color="text.secondary">Letters, memos and certificates on the company letterhead, from a template. Download them, or send them for signature.</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={() => navigate('/doc-centre/templates')} sx={{ textTransform: 'none', fontWeight: 700 }}>Templates</Button>
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setChoosing(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>New document</Button>
        </Stack>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Card variant="outlined" sx={{ borderRadius: 3 }}>
        <Box sx={{ p: 2, pb: 1 }}>
          <TextField size="small" placeholder="Search title or reference" value={q} onChange={(e) => setQ(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ minWidth: 280 }} />
        </Box>
        {!rows ? <Box sx={{ p: 3 }}><CircularProgress size={22} /></Box> : !rows.length ? (
          <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>No documents yet. Start one with “New document”.</Typography>
        ) : rows.map((d) => (
          <CardActionArea key={d.id} onClick={() => navigate(d.signDocumentId && d.status === 'SENT' ? `/doc-centre/documents/${d.signDocumentId}` : `/doc-centre/compose/${d.id}`)} sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <ArticleIcon color="action" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={800} noWrap>{d.title}</Typography>
                <Typography variant="body2" color="text.secondary">{d.reference} · {pretty(d.category)} · {when(d.updatedAt)}</Typography>
              </Box>
              <Chip size="small" label={d.status === 'SENT' ? 'Sent for signature' : 'Draft'} color={d.status === 'SENT' ? 'info' : 'default'} variant={d.status === 'SENT' ? 'filled' : 'outlined'} />
            </Stack>
          </CardActionArea>
        ))}
      </Card>
      <ChooseTemplate open={choosing} onClose={() => setChoosing(false)} onCreated={(d) => navigate(`/doc-centre/compose/${d.id}`)} />
    </Stack>
  );
}

export function ChooseTemplate({ open, onClose, onCreated, preselect }) {
  const [list, setList] = useState(null);
  const [picked, setPicked] = useState(preselect || 'blank');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setError(''); setTitle(''); setPicked(preselect || 'blank');
    api.get('/doc-centre/templates', { _silent: true }).then((r) => setList(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the templates.')));
  }, [open, preselect]);
  const create = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/doc-centre/composed', { templateId: picked === 'blank' ? undefined : picked, title: title || undefined }, { _silent: true });
      onCreated(r.data.data);
    } catch (e) { setError(errorText(e, 'Could not start the document.')); } finally { setBusy(false); }
  };
  const tile = (id, name, sub, chip) => (
    <Grid item xs={12} sm={6} key={id}>
      <Card variant="outlined" sx={{ borderRadius: 2, borderColor: picked === id ? 'primary.main' : undefined, borderWidth: picked === id ? 2 : 1 }}>
        <CardActionArea onClick={() => setPicked(id)} sx={{ p: 1.5, height: '100%' }}>
          <Stack direction="row" spacing={1} alignItems="center"><Typography fontWeight={800} sx={{ flex: 1 }}>{name}</Typography>{chip && <Chip size="small" label={chip} variant="outlined" />}</Stack>
          {sub && <Typography variant="body2" color="text.secondary">{sub}</Typography>}
        </CardActionArea>
      </Card>
    </Grid>
  );
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>New document</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!list ? <CircularProgress size={22} /> : (
          <Stack spacing={2}>
            {list.templates.length > 0 && <Box>
              <Typography variant="overline" fontWeight={800} color="text.secondary">Your company's templates</Typography>
              <Grid container spacing={1}>{list.templates.map((t) => tile(t.id, t.name, t.description, pretty(t.category)))}</Grid>
            </Box>}
            <Box>
              <Typography variant="overline" fontWeight={800} color="text.secondary">Ready-made</Typography>
              <Grid container spacing={1}>
                {list.starters.map((t) => tile(t.id, t.name, t.description, pretty(t.category)))}
                {tile('blank', 'Blank document', 'Start from an empty page on the letterhead.')}
              </Grid>
            </Box>
            <TextField size="small" label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} helperText="Leave empty to use the template's name." inputProps={{ maxLength: 200 }} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={create} disabled={busy || !list}>Start writing</Button>
      </DialogActions>
    </Dialog>
  );
}
