import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import GppMaybeRoundedIcon from '@mui/icons-material/GppMaybeRounded';
import LocalFireDepartmentRoundedIcon from '@mui/icons-material/LocalFireDepartmentRounded';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import ShieldRoundedIcon from '@mui/icons-material/ShieldRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import FormatListNumberedRoundedIcon from '@mui/icons-material/FormatListNumberedRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, sheqChipSx, sheqDialogTitleSx } from './_ui.jsx';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';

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
    <Box sx={{ display: 'grid', gridTemplateColumns: '36px repeat(5, 1fr)', gap: 0.75 }}>
      <Box />
      {[1, 2, 3, 4, 5].map((i) => (
        <Box key={`h-${i}`} sx={{ py: 0.4, textAlign: 'center', fontSize: 11, fontWeight: 800, color: 'text.secondary' }}>
          I{i}
        </Box>
      ))}
      {[5, 4, 3, 2, 1].flatMap((l) => [
        <Box key={`l-${l}`} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, color: 'text.secondary' }}>L{l}</Box>,
        ...[1, 2, 3, 4, 5].map((i) => {
          const c = map[`${l}:${i}`] || {};
          const count = c.count || 0;
          const residual = c.residualCount || 0;
          return (
            <Box key={`${l}-${i}`} title={`Likelihood ${l} × Impact ${i} = ${l * i} (${rating(l * i).toLowerCase()}) · ${count} assessment(s)`} sx={{
              minHeight: 52, borderRadius: '12px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              bgcolor: cellBg(l, i), animation: 'deckFade .4s ease both', animationDelay: `${((5 - l) * 5 + i) * 18}ms`,
              transition: 'transform .18s ease, box-shadow .18s ease', boxShadow: count ? `0 6px 16px -10px ${alpha(theme.palette.text.primary, 0.6)}` : 'none',
              '&:hover': { transform: 'scale(1.06)' },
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
  const d = useDeck();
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

  const t = heat.totals || {};
  const tone = (r) => d.tone({ LOW: 'success', MEDIUM: 'info', HIGH: 'warning', EXTREME: 'error' }[r] || 'info');
  const highOrWorse = (t.high || 0) + (t.extreme || 0);
  const jsaActive = jsa.filter((x) => x.status === 'ACTIVE').length;
  const jsaWaiting = jsa.filter((x) => ['DRAFT', 'UNDER_REVIEW'].includes(x.status)).length;
  const addButton = {
    hazards: { label: 'Add hazard', open: 'hazard' },
    assessments: { label: 'New assessment', open: 'ra' },
    jsa: { label: 'New JSA', open: 'jsa' },
  }[tab];

  return (
    <SheqShell
      title="Hazards & risk"
      subtitle={`${hazards.length} hazards · ${t.assessments || 0} risk assessments · ${jsa.length} job safety analyses${highOrWorse ? ` · ${highOrWorse} high or extreme` : ''}`}
      status={<StatusPill label={t.extreme ? `${t.extreme} extreme` : t.high ? `${t.high} high` : 'Under control'} tone={t.extreme ? 'error' : t.high ? 'warning' : 'success'} pulse={!!highOrWorse} />}
      refreshing={false}
      onRefresh={load}
      refreshLabel="Refresh hazards and risk"
      action={addButton
        ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog(addButton.open)} sx={{ ...pillBtnSx, px: 2 }}>{addButton.label}</Button>
        : <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setDialog('ra')} sx={{ ...pillBtnSx, px: 2 }}>New assessment</Button>}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={AssignmentRoundedIcon} tone="info" label="Risk assessments" value={t.assessments || 0} hint="Active assessments" selected={tab === 'assessments'} onClick={() => setTab('assessments')} />
        <Kpi delay={45} icon={GppMaybeRoundedIcon} tone={t.high ? 'warning' : 'success'} label="High risk" value={t.high || 0} hint="Score 10–16 · needs controls" selected={false} onClick={() => setTab('heat')} />
        <Kpi delay={90} icon={LocalFireDepartmentRoundedIcon} tone={t.extreme ? 'error' : 'success'} label="Extreme risk" value={t.extreme || 0} hint="Score 17–25 · stop and act" selected={false} onClick={() => setTab('heat')} />
        <Kpi delay={135} icon={ShieldRoundedIcon} tone={jsaWaiting ? 'warning' : 'info'} label="Job safety analyses" value={jsa.length} hint={`${jsaActive} active · ${jsaWaiting} waiting approval`} selected={tab === 'jsa'} onClick={() => setTab('jsa')} />
      </Box>

      <Glass>
        <Box sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={tab} onChange={setTab} tabs={[
            { key: 'heat', label: 'Heat map' },
            { key: 'hazards', label: 'Hazards', count: hazards.length },
            { key: 'assessments', label: 'Assessments', count: assessments.length },
            { key: 'jsa', label: 'JSA / HIRA', count: jsa.length, hot: jsaWaiting > 0 },
          ]} />
        </Box>

        {tab === 'heat' && (
          <Box sx={{ p: { xs: 1.5, sm: 2.25 }, pt: 0.5 }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.25fr) minmax(0, 1fr)' }, gap: 2.5 }}>
              <Box>
                <Typography sx={{ fontSize: d.fs(14), fontWeight: 700 }}>Risk heat map</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.25 }}>Likelihood (L, up) × impact (I, across). Number = assessments in that cell, R = after controls.</Typography>
                <RiskHeatMap cells={heat.cells} />
                <Stack direction="row" spacing={1.5} sx={{ mt: 1.25 }} flexWrap="wrap" useFlexGap>
                  {[['LOW', '1–4'], ['MEDIUM', '5–9'], ['HIGH', '10–16'], ['EXTREME', '17–25']].map(([r, range]) => (
                    <Stack key={r} direction="row" spacing={0.6} alignItems="center">
                      <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: tone(r) }} />
                      <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>{pretty(r)} <b>{range}</b></Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
              <Box>
                <Typography sx={{ fontSize: d.fs(14), fontWeight: 700 }}>Top risks</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary', mb: 1.25 }}>Highest current score first</Typography>
                <Stack spacing={0.8}>
                  {(heat.topRisks || []).slice(0, 8).map((x, i) => (
                    <Stack key={x.id} direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.1, borderRadius: '14px', bgcolor: d.subtle, animation: 'deckFade .4s ease both', animationDelay: `${i * 40}ms` }}>
                      <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', fontWeight: 800, color: '#fff', bgcolor: tone(x.effectiveRating), flexShrink: 0 }}>{x.effectiveScore}</Box>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }} noWrap>{x.title}</Typography>
                        <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>{x.assessmentNumber} · {pretty(x.effectiveRating)}</Typography>
                      </Box>
                    </Stack>
                  ))}
                  {!(heat.topRisks || []).length && <EmptyQueue icon={ShieldRoundedIcon} title="No active risks" text="Risks appear here once assessments are recorded." />}
                </Stack>
              </Box>
            </Box>
            {(heat.highJsaSteps || []).length > 0 && (
              <Alert severity="warning" sx={{ mt: 2, borderRadius: '14px' }}><b>{heat.highJsaSteps.length} JSA steps</b> are still high or extreme after controls.</Alert>
            )}
          </Box>
        )}

        {tab !== 'heat' && (
          <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
            {tab === 'hazards' && (hazards.length ? hazards.map((x, i) => (
              <RecordCard key={x.id} index={i} accent={d.tone('warning')}
                meta={<Pill color={d.tone('secondary')}>{pretty(x.category)}</Pill>}
                title={x.name}
                body={x.description}
                pills={(
                  <>
                    {x.existingControls && <Pill color={d.tone('success')} icon={ShieldRoundedIcon}>Controls: {x.existingControls.length > 70 ? `${x.existingControls.slice(0, 70)}…` : x.existingControls}</Pill>}
                    {x.nextReviewAt && <Pill color={new Date(x.nextReviewAt) < new Date() ? d.tone('error') : d.t.palette.text.secondary} icon={EventRoundedIcon}>Review {new Date(x.nextReviewAt).toLocaleDateString()}</Pill>}
                  </>
                )} />
            )) : <EmptyQueue icon={GppMaybeRoundedIcon} title="No hazards recorded" text="List the hazards in your workplace and the controls in place." />)}

            {tab === 'assessments' && (assessments.length ? assessments.map((x, i) => {
              const eff = x.residualRating || x.initialRating;
              return (
                <RecordCard key={x.id} index={i} accent={tone(eff)}
                  meta={(
                    <>
                      <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{x.assessmentNumber}</Typography>
                      <Pill color={d.tone('secondary')}>{pretty(x.type)}</Pill>
                    </>
                  )}
                  title={x.title}
                  pills={(
                    <>
                      <Pill color={tone(x.initialRating)}>Before controls {x.initialScore} · {pretty(x.initialRating)}</Pill>
                      {x.residualScore != null && <Pill color={tone(x.residualRating)} icon={TrendingDownRoundedIcon}>After controls {x.residualScore} · {pretty(x.residualRating)}</Pill>}
                      {x.targetDate && <Pill color={d.t.palette.text.secondary} icon={EventRoundedIcon}>Target {new Date(x.targetDate).toLocaleDateString()}</Pill>}
                    </>
                  )} />
              );
            }) : <EmptyQueue icon={AssignmentRoundedIcon} title="No risk assessments yet" text="Score likelihood × impact, then record the controls that bring it down." />)}

            {tab === 'jsa' && (jsa.length ? jsa.map((x, i) => {
              const r = x.overallResidualRating || x.overallInitialRating;
              const score = x.overallResidualScore ?? x.overallInitialScore;
              return (
                <RecordCard key={x.id} index={i} accent={tone(r)}
                  meta={(
                    <>
                      <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{x.jsaNumber}</Typography>
                      <Pill color={x.status === 'ACTIVE' ? d.tone('success') : x.status === 'EXPIRED' ? d.tone('error') : d.tone('warning')}>{pretty(x.status)}</Pill>
                      {score != null && <Pill color={tone(r)}>Risk {score} · {pretty(r)}</Pill>}
                    </>
                  )}
                  title={x.title}
                  body={x.taskDescription}
                  pills={(
                    <>
                      {x.location && <Pill color={d.t.palette.text.secondary} icon={PlaceRoundedIcon}>{x.location}</Pill>}
                      <Pill color={d.t.palette.text.secondary} icon={FormatListNumberedRoundedIcon}>{x.steps?.length || 0} steps</Pill>
                    </>
                  )}
                  actions={(
                    <>
                      {x.status === 'DRAFT' && <Button size="small" variant="contained" disableElevation onClick={() => moveJsa(x.id, 'UNDER_REVIEW')} sx={pillBtnSx}>Submit for review</Button>}
                      {x.status === 'UNDER_REVIEW' && <Button size="small" variant="contained" disableElevation onClick={() => moveJsa(x.id, 'APPROVED')} sx={pillBtnSx}>Approve</Button>}
                      {x.status === 'APPROVED' && <Button size="small" variant="contained" disableElevation color="success" onClick={() => moveJsa(x.id, 'ACTIVE')} sx={pillBtnSx}>Activate</Button>}
                    </>
                  )} />
              );
            }) : <EmptyQueue icon={ShieldRoundedIcon} title="No job safety analyses yet" text="Break a task into steps, list each hazard and its controls before work starts." />)}
          </Stack>
        )}
      </Glass>

      <Dialog open={dialog === 'hazard'} onClose={() => setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={sheqDialogTitleSx}>Add hazard</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: 0.5 }}><TextField size="small" label="Name" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} /><TextField select size="small" label="Category" value={h.category} onChange={(e) => setH({ ...h, category: e.target.value })}>{HAZARD_CATS.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField><TextField size="small" multiline minRows={2} label="Description" value={h.description} onChange={(e) => setH({ ...h, description: e.target.value })} /><TextField size="small" multiline minRows={2} label="Existing controls" value={h.existingControls} onChange={(e) => setH({ ...h, existingControls: e.target.value })} /></Stack></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disableElevation onClick={saveHazard}>Save</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'ra'} onClose={() => setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={sheqDialogTitleSx}>New assessment</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: 0.5 }}><TextField size="small" label="Title" value={ra.title} onChange={(e) => setRa({ ...ra, title: e.target.value })} /><TextField select size="small" label="Type" value={ra.type} onChange={(e) => setRa({ ...ra, type: e.target.value })}>{RA_TYPES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField><TextField size="small" label="Who may be harmed" value={ra.whoMayBeHarmed} onChange={(e) => setRa({ ...ra, whoMayBeHarmed: e.target.value })} /><Grid container spacing={1}><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Likelihood 1–5" value={ra.likelihood} onChange={(e) => setRa({ ...ra, likelihood: Number(e.target.value) })} /></Grid><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Impact 1–5" value={ra.impact} onChange={(e) => setRa({ ...ra, impact: Number(e.target.value) })} /></Grid></Grid><Alert severity={ratingColor(ra.likelihood * ra.impact) === 'error' ? 'error' : 'info'} sx={{ borderRadius: 1 }}>Initial: <b>{ra.likelihood * ra.impact} · {rating(ra.likelihood * ra.impact)}</b></Alert><TextField size="small" multiline minRows={2} label="Existing controls" value={ra.existingControls} onChange={(e) => setRa({ ...ra, existingControls: e.target.value })} /><TextField size="small" multiline minRows={2} label="Additional controls" value={ra.additionalControls} onChange={(e) => setRa({ ...ra, additionalControls: e.target.value })} /><Grid container spacing={1}><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Residual L" value={ra.residualLikelihood} onChange={(e) => setRa({ ...ra, residualLikelihood: Number(e.target.value) })} /></Grid><Grid item xs={6}><TextField fullWidth size="small" type="number" label="Residual I" value={ra.residualImpact} onChange={(e) => setRa({ ...ra, residualImpact: Number(e.target.value) })} /></Grid></Grid></Stack></DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disableElevation onClick={saveRa}>Save</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'jsa'} onClose={() => setDialog(null)} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '22px' } }}>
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
