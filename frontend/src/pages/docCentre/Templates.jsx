/*
 * Templates: the company's own and the ready-made starters. Everyone writes
 * from them; Super Admin, HR Manager and managers add and change them.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, FormControlLabel, Grid, Stack, Switch, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { ChooseTemplate } from './ComposeList.jsx';

export default function Templates() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState('');
  const [using, setUsing] = useState(null);

  const load = () => api.get('/doc-centre/templates', { params: { includeArchived: archived ? 'true' : undefined }, _silent: true })
    .then((r) => setData(r.data.data)).catch((e) => setError(errorText(e, 'Could not load the templates.')));
  useEffect(() => { load(); }, [archived]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (copyFrom) => {
    try {
      const r = await api.post('/doc-centre/templates', copyFrom ? { copyFrom } : { name: 'New template', category: 'LETTER', blocks: [{ type: 'paragraph', text: '' }], fields: [] }, { _silent: true });
      navigate(`/doc-centre/templates/${r.data.data.id}`);
    } catch (e) { toast.error(errorText(e, 'Could not create the template.')); }
  };

  const card = (t, builtIn) => (
    <Grid item xs={12} sm={6} lg={4} key={t.id}>
      <Card variant="outlined" sx={{ borderRadius: 3, height: '100%', opacity: t.status === 'ARCHIVED' ? 0.6 : 1 }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography fontWeight={900} sx={{ flex: 1 }}>{t.name}</Typography>
            <Chip size="small" variant="outlined" label={pretty(t.category)} />
          </Stack>
          {t.description && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t.description}</Typography>}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {builtIn ? 'Ready-made' : `Version ${t.version}${t.companyId ? '' : ' · every company'}${t.status === 'ARCHIVED' ? ' · archived' : ''}`}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <Button size="small" variant="contained" disableElevation disabled={t.status === 'ARCHIVED'} onClick={() => setUsing(t.id)} sx={{ textTransform: 'none' }}>Use</Button>
            {data.canManage && (builtIn
              ? <Button size="small" onClick={() => create(t.id)} sx={{ textTransform: 'none' }}>Copy to edit</Button>
              : <Button size="small" onClick={() => navigate(`/doc-centre/templates/${t.id}`)} sx={{ textTransform: 'none' }}>Edit</Button>)}
          </Stack>
        </CardContent>
      </Card>
    </Grid>
  );

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/doc-centre/compose')} sx={{ textTransform: 'none', mb: 0.5, ml: -1 }}>Write a document</Button>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Templates</Typography>
        </Box>
        {data?.canManage && (
          <Stack direction="row" spacing={1} alignItems="center">
            <FormControlLabel control={<Switch size="small" checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={<Typography variant="body2">Show archived</Typography>} />
            <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => create()} sx={{ textTransform: 'none', fontWeight: 800 }}>New template</Button>
          </Stack>
        )}
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!data ? <CircularProgress /> : (
        <>
          <Typography fontWeight={900}>Your company's templates</Typography>
          {data.templates.length ? <Grid container spacing={2}>{data.templates.map((t) => card(t, false))}</Grid>
            : <Typography color="text.secondary">None yet.{data.canManage ? ' Copy a ready-made one below to start.' : ''}</Typography>}
          <Typography fontWeight={900} sx={{ pt: 1 }}>Ready-made</Typography>
          <Grid container spacing={2}>{data.starters.map((t) => card(t, true))}</Grid>
        </>
      )}
      <ChooseTemplate open={!!using} preselect={using} onClose={() => setUsing(null)} onCreated={(d) => navigate(`/doc-centre/compose/${d.id}`)} />
    </Stack>
  );
}
