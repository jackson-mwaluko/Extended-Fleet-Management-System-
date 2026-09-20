import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Stack, Button, LinearProgress,
  Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  Divider, Tooltip, Skeleton,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import WaterDropIcon from '@mui/icons-material/WaterDropOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../api/client.js';
import { EmptyState } from '../components/common/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const COLORS = ['BLACK', 'CYAN', 'MAGENTA', 'YELLOW'];
const barColor = (pct) => (pct <= 15 ? 'error' : pct <= 35 ? 'warning' : 'success');
const TONER_SWATCH = { BLACK: '#334155', CYAN: '#06b6d4', MAGENTA: '#d946ef', YELLOW: '#eab308' };

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

export default function Printers() {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN');
  const [printers, setPrinters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null); // { mode, printerId, toner }
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  // Register-printer flow: turn a PRINTER-type asset into a trackable printer.
  const [registerOpen, setRegisterOpen] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [regForm, setRegForm] = useState({ assetId: '', modelName: '', colorSupported: false });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/printers');
      setPrinters(data.data);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const runCheck = async () => { await api.post('/printers/run-check'); load(); };

  const openRegister = async () => {
    setCandidatesLoading(true);
    setRegisterOpen(true);
    try {
      const { data } = await api.get('/printers/unregistered');
      setCandidates(data.data);
      setRegForm({ assetId: '', modelName: '', colorSupported: false });
    } finally {
      setCandidatesLoading(false);
    }
  };

  const submitRegister = async () => {
    if (!regForm.assetId) { toast.error('Choose an asset to register'); return; }
    setSaving(true);
    try {
      await api.post('/printers', regForm, { _silent: true });
      toast.success('Printer registered — you can now install toner for it');
      setRegisterOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not register this printer');
    } finally {
      setSaving(false);
    }
  };

  const onPickCandidate = (assetId) => {
    const a = candidates.find((c) => c.id === assetId);
    setRegForm({ assetId, modelName: a?.model || a?.name || '', colorSupported: false });
  };

  const openInstall = (printerId) => {
    setForm({ partNumber: '', color: 'BLACK', expectedYield: 3000, installedAtPageCount: 0, currentPageCount: 0, avgDailyPages: 100, lowThresholdPct: 15 });
    setDialog({ mode: 'install', printerId });
  };
  const openUpdate = (toner) => { setForm({ currentPageCount: toner.currentPageCount, avgDailyPages: toner.avgDailyPages || 0 }); setDialog({ mode: 'update', toner }); };
  const openReplace = (toner) => { setForm({ installNew: true, partNumber: toner.partNumber, expectedYield: toner.expectedYield, currentPageCount: toner.currentPageCount }); setDialog({ mode: 'replace', toner }); };

  const submit = async () => {
    setSaving(true);
    try {
      if (dialog.mode === 'install') await api.post(`/printers/${dialog.printerId}/toners`, form);
      if (dialog.mode === 'update') await api.patch(`/toners/${dialog.toner.id}`, form);
      if (dialog.mode === 'replace') await api.post(`/toners/${dialog.toner.id}/replace`, form);
      setDialog(null); load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {/* Hero */}
      <Card sx={{
        mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
        background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
        boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
      }}>
        <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
        <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1.75} alignItems="center">
              <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><PrintIcon /></Box>
              <Box>
                <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">Printer & Toner</Typography>
                <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25, maxWidth: 560 }}>Track toner levels, expected yield, and estimated depletion — with low-toner alerts.</Typography>
              </Box>
            </Stack>
            {canManage && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button variant="outlined" startIcon={<NotificationsActiveIcon />} onClick={runCheck} sx={{ ...btnSx, bgcolor: (t) => alpha(t.palette.common.white, 0.16), color: 'primary.contrastText', borderColor: (t) => alpha(t.palette.common.white, 0.4), '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.26), borderColor: 'common.white' } }}>Run low-toner check</Button>
                <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openRegister} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 800, bgcolor: 'common.white', color: 'primary.main', '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.9) } }}>Register Printer</Button>
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>

      {loading ? (
        <Grid container spacing={2.5}>{[1, 2].map((i) => <Grid item xs={12} md={6} key={i}><Skeleton variant="rounded" height={220} sx={{ borderRadius: 4 }} /></Grid>)}</Grid>
      ) : printers.length === 0 ? (
        <Card sx={{ ...softCard }}><CardContent>
          <EmptyState icon={PrintIcon} title="No printers registered yet"
            subtitle="Adding an asset with type Printer doesn't automatically track its toner — register it here first, then you can install toner and track depletion."
            action={canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openRegister} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Register Printer</Button>} />
        </CardContent></Card>
      ) : (
        <Grid container spacing={2.5}>
          {printers.map((p) => (
            <Grid item xs={12} md={6} key={p.id}>
              <Card sx={{ ...softCard, height: '100%' }}>
                <CardContent sx={{ p: 2.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Box sx={{ width: 44, height: 44, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), flexShrink: 0 }}><PrintIcon /></Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em" noWrap>{p.asset?.name || p.modelName}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {p.asset?.serialNumber}{p.asset?.location ? ` · ${p.asset.location}` : ''}
                        </Typography>
                      </Box>
                    </Stack>
                    {canManage && <Button size="small" startIcon={<WaterDropIcon />} onClick={() => openInstall(p.id)} sx={btnSx}>Install toner</Button>}
                  </Stack>

                  <Divider sx={{ my: 2, borderColor: (t) => alpha(t.palette.divider, 0.7) }} />

                  {p.toners.length === 0 && <Typography variant="body2" color="text.secondary">No active toner installed.</Typography>}
                  <Stack spacing={2}>
                    {p.toners.map((t) => (
                      <Box key={t.id}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Chip size="small" label={t.color}
                              icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: TONER_SWATCH[t.color] || 'text.secondary', ml: 0.75 }} />}
                              sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (th) => alpha(th.palette.text.primary, 0.08), color: 'text.secondary' }} />
                            <Typography variant="body2" fontWeight={600}>{t.partNumber}</Typography>
                            {t.isLow && <Chip size="small" label="Low" sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (th) => alpha(th.palette.error.main, 0.15), color: 'error.main' }} />}
                          </Stack>
                          <Typography variant="body2" fontWeight={800} color={`${barColor(t.remainingPct)}.main`}>{t.remainingPct}%</Typography>
                        </Stack>
                        <LinearProgress variant="determinate" value={t.remainingPct} color={barColor(t.remainingPct)} sx={{ height: 9, borderRadius: 6, bgcolor: (th) => alpha(th.palette.text.primary, 0.08) }} />
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">
                            {t.pagesUsed?.toLocaleString()} / {t.expectedYield?.toLocaleString()} pages
                            {t.estimatedDepletionDate ? ` · empties ~${new Date(t.estimatedDepletionDate).toLocaleDateString()}` : ''}
                          </Typography>
                          {canManage && (
                            <Stack direction="row" spacing={0.5}>
                              <Tooltip title="Update page count"><Button size="small" onClick={() => openUpdate(t)} sx={btnSx}>Update</Button></Tooltip>
                              <Tooltip title="Replace toner"><Button size="small" color="warning" onClick={() => openReplace(t)} sx={btnSx}>Replace</Button></Tooltip>
                            </Stack>
                          )}
                        </Stack>
                      </Box>
                    ))}
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>
          {dialog?.mode === 'install' && 'Install Toner'}
          {dialog?.mode === 'update' && 'Update Page Count'}
          {dialog?.mode === 'replace' && 'Replace Toner'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialog?.mode === 'install' && (
              <>
                <TextField label="Part number" value={form.partNumber || ''} onChange={(e) => setForm({ ...form, partNumber: e.target.value })} required />
                <TextField select label="Color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })}>
                  {COLORS.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </TextField>
                <TextField label="Expected yield (pages)" type="number" value={form.expectedYield} onChange={(e) => setForm({ ...form, expectedYield: e.target.value })} />
                <TextField label="Current printer page count" type="number" value={form.currentPageCount} onChange={(e) => setForm({ ...form, currentPageCount: e.target.value, installedAtPageCount: e.target.value })} />
                <TextField label="Avg pages / day" type="number" value={form.avgDailyPages} onChange={(e) => setForm({ ...form, avgDailyPages: e.target.value })} />
                <TextField label="Low alert threshold (%)" type="number" value={form.lowThresholdPct} onChange={(e) => setForm({ ...form, lowThresholdPct: e.target.value })} />
              </>
            )}
            {dialog?.mode === 'update' && (
              <>
                <TextField label="Current page count" type="number" value={form.currentPageCount} onChange={(e) => setForm({ ...form, currentPageCount: e.target.value })} />
                <TextField label="Avg pages / day" type="number" value={form.avgDailyPages} onChange={(e) => setForm({ ...form, avgDailyPages: e.target.value })} />
              </>
            )}
            {dialog?.mode === 'replace' && (
              <>
                <Typography variant="body2" color="text.secondary">Mark the current toner as replaced and install a fresh one.</Typography>
                <TextField label="New part number" value={form.partNumber || ''} onChange={(e) => setForm({ ...form, partNumber: e.target.value })} />
                <TextField label="Expected yield (pages)" type="number" value={form.expectedYield} onChange={(e) => setForm({ ...form, expectedYield: e.target.value })} />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialog(null)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submit} disabled={saving} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      {/* Register a PRINTER-type asset so it can be tracked here */}
      <Dialog open={registerOpen} onClose={() => setRegisterOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Register Printer</DialogTitle>
        <DialogContent>
          {candidatesLoading ? (
            <Typography variant="body2" color="text.secondary">Loading…</Typography>
          ) : candidates.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No unregistered printer assets found. Add an asset with type <b>Printer</b> on the Assets page first, then come back here to register it.
            </Typography>
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField select label="Printer asset" value={regForm.assetId} onChange={(e) => onPickCandidate(e.target.value)} required
                helperText="Only Printer-type assets not already registered are shown">
                {candidates.map((a) => (
                  <MenuItem key={a.id} value={a.id}>{a.serialNumber} · {a.name}{a.location ? ` · ${a.location}` : ''}</MenuItem>
                ))}
              </TextField>
              <TextField label="Model name" value={regForm.modelName} onChange={(e) => setRegForm({ ...regForm, modelName: e.target.value })} />
              <TextField select label="Color support" value={regForm.colorSupported ? 'yes' : 'no'}
                onChange={(e) => setRegForm({ ...regForm, colorSupported: e.target.value === 'yes' })}>
                <MenuItem value="no">Mono only</MenuItem>
                <MenuItem value="yes">Color capable</MenuItem>
              </TextField>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRegisterOpen(false)} sx={btnSx}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submitRegister} disabled={saving || !regForm.assetId || candidates.length === 0} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>
            {saving ? 'Registering…' : 'Register'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}