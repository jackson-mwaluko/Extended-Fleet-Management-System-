import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid,
  IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqMiniCard, SheqQueueTabs, SheqDeskTable, sheqChipSx, sheqActionBtnSx, sheqDialogTitleSx } from './_ui.jsx';

const HAZARD_CATS = ['PHYSICAL', 'MECHANICAL', 'ELECTRICAL', 'CHEMICAL', 'BIOLOGICAL', 'ERGONOMIC', 'PSYCHOSOCIAL', 'FIRE', 'TRAFFIC', 'ENVIRONMENTAL', 'SECURITY', 'OPERATIONAL', 'QUALITY'];
const RA_TYPES = ['GENERAL_WORKPLACE', 'JOB_SAFETY', 'VEHICLE_ROUTE', 'WORKSHOP', 'ENVIRONMENTAL', 'FIRE', 'CONTRACTOR', 'TASK_SPECIFIC', 'CHEMICAL'];
const ratingColor = (r) => ({ LOW: 'success', MEDIUM: 'info', HIGH: 'warning', EXTREME: 'error' }[r] || 'default');
const rating = (score) => (score <= 4 ? 'LOW' : score <= 9 ? 'MEDIUM' : score <= 16 ? 'HIGH' : 'EXTREME');
const blankStep = (i = 1) => ({ stepOrder: i, taskStep: '', hazard: '', whoAtRisk: '', existingControls: '', likelihood: 3, impact: 3, additionalControls: '', residualLikelihood: 2, residualImpact: 2 });

function RiskHeatMap({ cells }) {
  const theme = useTheme();
  const map = useMemo(() => {
    const m = {};
    (cells || []).forEach((x) => { m[`${x.likelihood}:${x.impact}`] = x; });
    return m;
  }, [cells]);

  const cellBg = (l, i) => {
    const r = rating(l * i);
    const c = theme.palette[r === 'LOW' ? 'success' : r === 'MEDIUM' ? 'info' : r === 'HIGH' ? 'warning' : 'error'].main;
    const has = (map[`${l}:${i}`]?.count || 0) > 0;
    return alpha(c, has ? 0.55 : theme.palette.mode === 'light' ? 0.12 : 0.22);
  };

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '36px repeat(5, 1fr)', gap: 0, border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
      <Box sx={{ bgcolor: 'action.hover' }} />
      {[1, 2, 3, 4, 5].map((i) => (
        <Box key={`h-${i}`} sx={{ py: 0.6, textAlign: 'center', fontSize: 10, fontWeight: 800, letterSpacing: '0.04em', color: 'text.secondary', bgcolor: 'action.hover', borderBottom: '1px solid', borderColor: 'divider' }}>
          {i}
        </Box>
      ))}
      {[5, 4, 3, 2, 1].flatMap((l) => [
        <Box key={`l-${l}`} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 800, color: 'text.secondary', bgcolor: 'action.hover', borderRight: '1px solid', borderColor: 'divider' }}>L{l}</Box>,
        ...[1, 2, 3, 4, 5].map((i) => {
          const c = map[`${l}:${i}`] || {};
          const count = c.count || 0;
          const residual = c.residualCount || 0;
          return (
            <Box key={`${l}-${i}`} sx={{
              minHeight: 44, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              bgcolor: cellBg(l, i), borderRight: '1px solid', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6),
              transition: 'background-color .15s',
            }}>
              <Typography variant="body2" fontWeight={900} lineHeight={1} sx={{ fontVariantNumeric: 'tabular-nums', fontSize: count ? 14 : 12, opacity: count ? 1 : 0.45 }}>{count}</Typography>
              {residual > 0 && <Typography variant="caption" sx={{ fontSize: 9, fontWeight: 700, opacity: 0.85, lineHeight: 1.2 }}>R{residual}</Typography>}
            </Box>
          );
        }),
      ])}
    </Box>
  );
}

export default function RiskRegister() {
  const { toast } = useToast();
  const [tab, setTab] = useState('heat');
  const [hazards, setHazards] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [jsa, setJsa] = useState([]);
  const [heat, setHeat] = useState({ cells: [], topRisks: [], highJsaSteps: [], totals: {} });
  const [dialog, setDialog] = useState(null);
  const [h, setH] = useState({ name: '', category: 'PHYSICAL', description: '', existingControls: '' });
  const [ra, setRa] = useState({ title: '', type: 'GENERAL_WORKPLACE', likelihood: 3, impact: 3, whoMayBeHarmed: '', existingControls: '', additionalControls: '', residualLikelihood: 2, residualImpact: 2 });
  const [jf, setJf] = useState({ title: '', taskDescription: '', location: '', ppeRequired: 'Safety boots, Reflective vest', permitsRequired: '', emergencyControls: '', validTo: '', steps: [blankStep()] });

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      api.get('/sheq/hazards').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/risk-assessments').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/jsa').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/risk/heat-map').catch(() => ({ data: { data: { cells: [], topRisks: [], highJsaSteps: [], totals: {} } } })),
    ]);
    setHazards(a.data.data || []); setAssessments(b.data.data || []); setJsa(c.data.data || []); setHeat(d.data.data || {});
  }, []);
  useEffect(() => { load(); }, [load]);

  const saveHazard = async () => { try { await api.post('/sheq/hazards', h, { _silent: true }); toast.success('Hazard added'); setDialog(null); setH({ name: '', category: 'PHYSICAL', description: '', existingControls: '' }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not save hazard'); } };
  const saveRa = async () => { try { await api.post('/sheq/risk-assessments', { ...ra, matrixSize: 5 }, { _silent: true }); toast.success('Assessment saved'); setDialog(null); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not save assessment'); } };
  const saveJsa = async () => { try { await api.post('/sheq/jsa', { ...jf, steps: jf.steps }, { _silent: true }); toast.success('JSA created'); setDialog(null); setJf({ title: '', taskDescription: '', location: '', ppeRequired: 'Safety boots, Reflective vest', permitsRequired: '', emergencyControls: '', validTo: '', steps: [blankStep()] }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not create JSA'); } };
  const moveJsa = async (id, status) => { try { await api.patch(`/sheq/jsa/${id}/transition`, { status }, { _silent: true }); toast.success(`JSA → ${pretty(status)}`); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not update JSA'); } };

  const tabs = [
    { key: 'heat', label: 'Heat Map' },
    { key: 'hazards', label: 'Hazards', count: hazards.length },
    { key: 'assessments', label: 'Assessments', count: assessments.length },
    { key: 'jsa', label: 'JSA / HIRA', count: jsa.length },
  ];

  const headerAction = tab === 'hazards' ? (
    <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog('hazard')}>Add</Button>
  ) : tab === 'assessments' ? (
    <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog('ra')}>New</Button>
  ) : tab === 'jsa' ? (
    <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog('jsa')}>New JSA</Button>
  ) : (
    <Button size="small" variant="outlined" startIcon={<AutorenewIcon />} onClick={load}>Refresh</Button>
  );

  return (
    <SheqShell icon={HealthAndSafetyIcon} title="Hazards & Risk" action={headerAction}>
      <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><SheqMiniCard label="Assessments" value={heat.totals?.assessments || 0} icon={HealthAndSafetyIcon} color="primary" /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="High" value={heat.totals?.high || 0} icon={WarningAmberIcon} color="warning" alert={!!heat.totals?.high} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Extreme" value={heat.totals?.extreme || 0} icon={WarningAmberIcon} color="error" alert={!!heat.totals?.extreme} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="JSA / HIRA" value={jsa.length} icon={HealthAndSafetyIcon} color="secondary" /></Grid>
      </Grid>

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs tabs={tabs} value={tab} onChange={setTab} />

        {tab === 'heat' && (
          <Box sx={{ p: 2 }}>
            <Grid container spacing={2}>
              <Grid item xs={12} lg={7}>
                <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.05em" sx={{ display: 'block', mb: 1, textTransform: 'uppercase' }}>5×5 matrix · impact →</Typography>
                <RiskHeatMap cells={heat.cells} />
              </Grid>
              <Grid item xs={12} lg={5}>
                <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.05em" sx={{ display: 'block', mb: 1, textTransform: 'uppercase' }}>Top risks</Typography>
                <Stack spacing={0.75}>
                  {(heat.topRisks || []).slice(0, 8).map((x) => (
                    <Box key={x.id} sx={{ px: 1.25, py: 0.85, border: '1px solid', borderColor: 'divider', borderRadius: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700} noWrap sx={{ fontSize: 13 }}>{x.title}</Typography>
                        <Typography variant="caption" color="text.secondary">{x.assessmentNumber}</Typography>
                      </Box>
                      <Chip size="small" label={`${x.effectiveScore} · ${x.effectiveRating}`} sx={sheqChipSx(ratingColor(x.effectiveRating))} />
                    </Box>
                  ))}
                  {!(heat.topRisks || []).length && <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No active risks</Typography>}
                </Stack>
              </Grid>
              {(heat.highJsaSteps || []).length > 0 && (
                <Grid item xs={12}>
                  <Alert severity="warning" sx={{ borderRadius: 1 }}><b>{heat.highJsaSteps.length} JSA steps</b> remain High/Extreme.</Alert>
                </Grid>
              )}
            </Grid>
          </Box>
        )}

        {tab === 'hazards' && (
          !hazards.length ? <Box sx={{ p: 3 }}><EmptyState title="No hazards" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Hazard', 'Category', 'Controls', 'Review']}
              columnWidths={['30%', '18%', '34%', '18%']}
              rows={hazards}
              maxHeight={520}
              renderRow={(x) => [
                <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={800} sx={{ fontSize: 13 }}>{x.name}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{x.description}</Typography></Box>,
                <Chip size="small" label={pretty(x.category)} sx={sheqChipSx('default')} />,
                <Typography variant="caption" noWrap display="block">{x.existingControls || '—'}</Typography>,
                <Typography variant="caption">{x.nextReviewAt ? new Date(x.nextReviewAt).toLocaleDateString() : '—'}</Typography>,
              ]}
            />
          )
        )}

        {tab === 'assessments' && (
          !assessments.length ? <Box sx={{ p: 3 }}><EmptyState title="No assessments" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Assessment', 'Type', 'Initial', 'Residual', 'Target']}
              columnWidths={['24%', '16%', '14%', '14%', '12%']}
              rows={assessments}
              maxHeight={520}
              renderRow={(x) => [
                <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={800} sx={{ fontSize: 13 }}>{x.assessmentNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{x.title}</Typography></Box>,
                <Typography variant="caption">{pretty(x.type)}</Typography>,
                <Chip size="small" label={`${x.initialScore} · ${x.initialRating}`} sx={sheqChipSx(ratingColor(x.initialRating))} />,
                x.residualScore != null ? <Chip size="small" label={`${x.residualScore} · ${x.residualRating}`} sx={sheqChipSx(ratingColor(x.residualRating))} /> : '—',
                <Typography variant="caption">{x.targetDate ? new Date(x.targetDate).toLocaleDateString() : '—'}</Typography>,
              ]}
            />
          )
        )}

        {tab === 'jsa' && (
          !jsa.length ? <Box sx={{ p: 3 }}><EmptyState title="No JSA records" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['JSA', 'Task', 'Risk', 'Steps', 'Status', 'Actions']}
              columnWidths={['12%', '24%', '12%', '8%', '12%', '22%']}
              rows={jsa}
              maxHeight={520}
              renderRow={(x) => [
                <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={800} sx={{ fontSize: 13 }}>{x.jsaNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{x.title}</Typography></Box>,
                <Box sx={{ minWidth: 0 }}><Typography variant="caption" noWrap display="block">{x.taskDescription}</Typography><Typography variant="caption" color="text.secondary">{x.location || '—'}</Typography></Box>,
                <Chip size="small" label={`${x.overallResidualScore ?? x.overallInitialScore ?? '—'}`} sx={sheqChipSx(ratingColor(x.overallResidualRating || x.overallInitialRating))} />,
                <Typography variant="body2" fontWeight={700}>{x.steps?.length || 0}</Typography>,
                <Chip size="small" label={pretty(x.status)} sx={sheqChipSx(x.status === 'ACTIVE' ? 'success' : x.status === 'EXPIRED' ? 'error' : 'default')} />,
                <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                  {x.status === 'DRAFT' && <Button size="small" variant="outlined" onClick={() => moveJsa(x.id, 'UNDER_REVIEW')} sx={sheqActionBtnSx}>Submit</Button>}
                  {x.status === 'UNDER_REVIEW' && <Button size="small" variant="contained" disableElevation onClick={() => moveJsa(x.id, 'APPROVED')} sx={sheqActionBtnSx}>Approve</Button>}
                  {x.status === 'APPROVED' && <Button size="small" variant="contained" disableElevation color="success" onClick={() => moveJsa(x.id, 'ACTIVE')} sx={sheqActionBtnSx}>Activate</Button>}
                </Stack>,
              ]}
            />
          )
        )}
      </Card>

      <Dialog open={dialog === 'hazard'} onClose={() => setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Add hazard</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: 0.5 }}><TextField size="small" label="Name" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} /><TextField select size="small" label="Category" value={h.category} onChange={(e) => setH({ ...h, category: e.target.value })}>{HAZARD_CATS.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField><TextField size="small" multiline minRows={2} label="Description" value={h.description} onChange={(e) => setH({ ...h, description: e.target.value })} /><TextField size="small" multiline minRows={2} label="Existing controls" value={h.existingControls} onChange={(e) => setH({ ...h, existingControls: e.target.value })} /></Stack></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disableElevation onClick={saveHazard}>Save</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'ra'} onClose={() => setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>New assessment</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: 0.5 }}><TextField size="small" label="Title" value={ra.title} onChange={(e) => setRa({ ...ra, title: e.target.value })} /><TextField select size="small" label="Type" value={ra.type} onChange={(e) => setRa({ ...ra, type: e.target.value })}>{RA_TYPES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField><TextField size="small" label="Who may be harmed" value={ra.whoMayBeHarmed} onChange={(e) => setRa({ ...ra, whoMayBeHarmed: e.target.value })} /><Grid container spacing={1}><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Likelihood 1–5" value={ra.likelihood} onChange={(e) => setRa({ ...ra, likelihood: Number(e.target.value) })} /></Grid><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Impact 1–5" value={ra.impact} onChange={(e) => setRa({ ...ra, impact: Number(e.target.value) })} /></Grid></Grid><Alert severity={ratingColor(ra.likelihood * ra.impact) === 'error' ? 'error' : 'info'} sx={{ borderRadius: 1 }}>Initial: <b>{ra.likelihood * ra.impact} · {rating(ra.likelihood * ra.impact)}</b></Alert><TextField size="small" multiline minRows={2} label="Existing controls" value={ra.existingControls} onChange={(e) => setRa({ ...ra, existingControls: e.target.value })} /><TextField size="small" multiline minRows={2} label="Additional controls" value={ra.additionalControls} onChange={(e) => setRa({ ...ra, additionalControls: e.target.value })} /><Grid container spacing={1}><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Residual L" value={ra.residualLikelihood} onChange={(e) => setRa({ ...ra, residualLikelihood: Number(e.target.value) })} /></Grid><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Residual I" value={ra.residualImpact} onChange={(e) => setRa({ ...ra, residualImpact: Number(e.target.value) })} /></Grid></Grid></Stack></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disableElevation onClick={saveRa}>Save</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'jsa'} onClose={() => setDialog(null)} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>New JSA / HIRA</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Grid container spacing={1}><Grid item xs={12} md={6}><TextField fullWidth size="small" label="Title" value={jf.title} onChange={(e) => setJf({ ...jf, title: e.target.value })} /></Grid><Grid item xs={12} md={6}><TextField fullWidth size="small" label="Location" value={jf.location} onChange={(e) => setJf({ ...jf, location: e.target.value })} /></Grid></Grid>
            <TextField size="small" multiline minRows={2} label="Task description" value={jf.taskDescription} onChange={(e) => setJf({ ...jf, taskDescription: e.target.value })} />
            <Grid container spacing={1}><Grid item xs={12} md={4}><TextField fullWidth size="small" label="PPE" value={jf.ppeRequired} onChange={(e) => setJf({ ...jf, ppeRequired: e.target.value })} /></Grid><Grid item xs={12} md={4}><TextField fullWidth size="small" label="Permits" value={jf.permitsRequired} onChange={(e) => setJf({ ...jf, permitsRequired: e.target.value })} /></Grid><Grid item xs={12} md={4}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Valid to" value={jf.validTo} onChange={(e) => setJf({ ...jf, validTo: e.target.value })} /></Grid></Grid>
            <TextField size="small" multiline minRows={2} label="Emergency controls" value={jf.emergencyControls} onChange={(e) => setJf({ ...jf, emergencyControls: e.target.value })} />
            <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.05em" sx={{ textTransform: 'uppercase' }}>Task steps</Typography>
            {jf.steps.map((s, i) => (
              <Card key={i} variant="outlined" sx={{ borderRadius: 1 }}><CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                <Stack spacing={1}>
                  <Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="caption" fontWeight={800}>Step {i + 1}</Typography><IconButton size="small" disabled={jf.steps.length === 1} onClick={() => setJf({ ...jf, steps: jf.steps.filter((_x, j) => j !== i) })}><DeleteOutlineIcon fontSize="small" /></IconButton></Stack>
                  <Grid container spacing={1}><Grid item xs={12} md={5}><TextField fullWidth size="small" label="Task step" value={s.taskStep} onChange={(e) => setJf({ ...jf, steps: jf.steps.map((x, j) => (j === i ? { ...x, taskStep: e.target.value } : x)) })} /></Grid><Grid item xs={12} md={5}><TextField fullWidth size="small" label="Hazard" value={s.hazard} onChange={(e) => setJf({ ...jf, steps: jf.steps.map((x, j) => (j === i ? { ...x, hazard: e.target.value } : x)) })} /></Grid><Grid item xs={3} md={1}><TextField fullWidth size="small" type="number" label="L" value={s.likelihood} onChange={(e) => setJf({ ...jf, steps: jf.steps.map((x, j) => (j === i ? { ...x, likelihood: Number(e.target.value) } : x)) })} /></Grid><Grid item xs={3} md={1}><TextField fullWidth size="small" type="number" label="I" value={s.impact} onChange={(e) => setJf({ ...jf, steps: jf.steps.map((x, j) => (j === i ? { ...x, impact: Number(e.target.value) } : x)) })} /></Grid></Grid>
                  <Stack direction="row" spacing={0.5}><Chip size="small" label={`Init ${s.likelihood * s.impact}`} sx={sheqChipSx(ratingColor(rating(s.likelihood * s.impact)))} /><Chip size="small" label={`Res ${s.residualLikelihood * s.residualImpact}`} sx={sheqChipSx(ratingColor(rating(s.residualLikelihood * s.residualImpact)))} /></Stack>
                </Stack>
              </CardContent></Card>
            ))}
            <Button size="small" startIcon={<AddIcon />} onClick={() => setJf({ ...jf, steps: [...jf.steps, blankStep(jf.steps.length + 1)] })}>Add step</Button>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disableElevation onClick={saveJsa}>Create</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
