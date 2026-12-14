import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, DialogContent, Grid, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/AddOutlined';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckRounded';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import AlarmRoundedIcon from '@mui/icons-material/AlarmRounded';
import PendingActionsRoundedIcon from '@mui/icons-material/PendingActionsRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, sheqDialogTitleSx } from './_ui.jsx';
import SendToWorkshopDialog, { WorkshopJobChip } from '../workshop/SendToWorkshop.jsx';
import { Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { EmptyQueue, Kpi, Pill, PillTabs, RecordCard, pillBtnSx } from './sheqDeck.jsx';

const TO_DO = ['SCHEDULED', 'IN_PROGRESS'];
const when = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export default function SheqInspections() {
  const d = useDeck();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [view, setView] = useState('');
  const [tab, setTab] = useState('schedules');
  const [schedules, setSchedules] = useState([]);
  const [inspections, setInspections] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [completeTarget, setCompleteTarget] = useState(null);
  const [checklist, setChecklist] = useState([]);
  const [detail, setDetail] = useState(null);
  const [toWorkshop, setToWorkshop] = useState(null);
  const [findingJobs, setFindingJobs] = useState({});
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', inspectionType: 'Workshop safety inspection', frequency: 'WEEKLY', nextDueAt: '', location: '', templateId: '' });

  const load = useCallback(() => Promise.all([
    api.get('/sheq/inspection-schedules').then((a) => setSchedules(a.data.data || [])).catch(() => setSchedules([])),
    api.get('/sheq/inspections').then((b) => setInspections(b.data.data || [])).catch(() => setInspections([])),
    api.get('/sheq/inspection-templates').then((c) => setTemplates(c.data.data || [])).catch(() => setTemplates([])),
  ]), []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try { await api.post('/sheq/inspection-schedules', form, { _silent: true }); toast.success('Schedule created'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save schedule'); }
  };

  const run = async () => {
    try { const r = await api.post('/sheq/inspection-schedules/run', {}, { _silent: true }); toast.success(`${r.data.data.generated} generated`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Run failed'); }
  };

  const startCompletion = (inspection) => {
    const template = templates.find((t) => t.id === inspection.templateId);
    const items = Array.isArray(template?.items) ? template.items : [];
    setChecklist((items.length ? items : [{ text: inspection.inspectionType }]).map((item) => ({
      itemText: typeof item === 'string' ? item : item.text || item.label || item.name || 'Inspection item', result: '', comment: '', severity: 'MODERATE', dueDate: '', photoKey: '', requirePhoto: !!item?.requirePhoto,
    })));
    setCompleteTarget(inspection);
  };

  const saveCompletion = async () => {
    if (!completeTarget || !checklist.length) return;
    if (checklist.some((item) => !item.result)) { toast.error('Record a result for each checklist item'); return; }
    if (checklist.some((item) => item.requirePhoto && !item.photoKey)) { toast.error('Add the required photo evidence for each marked item'); return; }
    try {
      await api.patch(`/sheq/inspections/${completeTarget.id}/complete`, { findings: checklist, notes: completeTarget.notes || '' }, { _silent: true });
      toast.success('Inspection recorded'); setCompleteTarget(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not complete inspection'); }
  };

  const uploadFindingPhoto = async (index, file) => {
    if (!file) return;
    try {
      const fd = new FormData(); fd.append('file', file);
      const uploaded = await api.post('/sheq/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setChecklist((all) => all.map((x, n) => n === index ? { ...x, photoKey: uploaded.data.data.key } : x));
      toast.success('Finding evidence uploaded');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload evidence'); }
  };

  const openDetail = async (inspection) => {
    try {
      const result = await api.get(`/sheq/inspections/${inspection.id}`); setDetail(result.data.data);
      const failed = (result.data.data.findings || []).filter((x) => x.result === 'FAIL').map((x) => x.id);
      if (failed.length) api.get('/workshop/sheq-requests/links', { params: { kind: 'INSPECTION_FINDING', refs: failed.join(',') }, _silent: true }).then((l) => setFindingJobs(l.data.data || {})).catch(() => setFindingJobs({}));
      else setFindingJobs({});
    }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load inspection'); }
  };

  const raiseAction = async (finding) => {
    if (!detail) return;
    try {
      await api.post(`/sheq/inspections/${detail.id}/findings/${finding.id}/action`, {}, { _silent: true });
      toast.success('Corrective action created'); openDetail(detail); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create corrective action'); }
  };

  const now = new Date();
  const dueSchedules = schedules.filter((x) => x.isActive && new Date(x.nextDueAt) <= now);
  const toDo = inspections.filter((x) => TO_DO.includes(x.status));
  const withFindings = inspections.filter((x) => (x.failCount || 0) > 0);
  const scored = inspections.filter((x) => x.score != null);
  const avgScore = scored.length ? Math.round(scored.reduce((a, x) => a + Number(x.score), 0) / scored.length) : null;
  const q = search.trim().toLowerCase();
  const match = (...vals) => !q || vals.filter(Boolean).join(' ').toLowerCase().includes(q);
  const shownSchedules = useMemo(() => schedules.filter((x) => (view !== 'due' || (x.isActive && new Date(x.nextDueAt) <= new Date()))
    && match(x.name, x.inspectionType, x.location, x.frequency)), [schedules, view, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownRecords = useMemo(() => inspections.filter((x) => (view !== 'todo' || TO_DO.includes(x.status))
    && (view !== 'findings' || (x.failCount || 0) > 0)
    && match(x.inspectionNumber, x.inspectionType, x.location, x.status)), [inspections, view, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (t, v) => { setTab(t); setView((x) => (x === v ? '' : v)); };
  const scoreTone = (sc) => (sc == null ? 'info' : sc >= 85 ? 'success' : sc >= 60 ? 'warning' : 'error');
  const attention = dueSchedules.length + toDo.length;

  return (
    <SheqShell
      title="Inspections"
      subtitle={`${schedules.length} schedule${schedules.length === 1 ? '' : 's'} · ${toDo.length} inspection${toDo.length === 1 ? '' : 's'} to complete · ${withFindings.length} with findings${avgScore != null ? ` · average score ${avgScore}%` : ''}`}
      status={<StatusPill label={attention ? `${attention} to do` : 'All done'} tone={attention ? 'warning' : 'success'} pulse={!!attention} />}
      action={(
        <Stack direction="row" spacing={0.75}>
          <Button size="small" variant="outlined" startIcon={<AutorenewIcon />} onClick={run} sx={pillBtnSx}>Generate due</Button>
          <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setOpen(true)} sx={{ ...pillBtnSx, px: 2 }}>New schedule</Button>
        </Stack>
      )}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi delay={0} icon={EventRepeatRoundedIcon} tone="info" label="Schedules" value={schedules.filter((x) => x.isActive).length} hint="Active recurring inspections" selected={tab === 'schedules' && !view} onClick={() => { setTab('schedules'); setView(''); }} />
        <Kpi delay={45} icon={AlarmRoundedIcon} tone={dueSchedules.length ? 'warning' : 'success'} label="Due now" value={dueSchedules.length} hint="Use Generate due to create them" selected={view === 'due'} onClick={() => pick('schedules', 'due')} />
        <Kpi delay={90} icon={PendingActionsRoundedIcon} tone={toDo.length ? 'warning' : 'success'} label="To complete" value={toDo.length} hint="Scheduled or in progress" selected={view === 'todo'} onClick={() => pick('records', 'todo')} />
        <Kpi delay={135} icon={ReportProblemRoundedIcon} tone={withFindings.length ? 'error' : 'success'} label="With findings" value={withFindings.length} hint="Failed checklist items" selected={view === 'findings'} onClick={() => pick('records', 'findings')} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <PillTabs value={tab} onChange={(v) => { setTab(v); setView(''); }} tabs={[
            { key: 'schedules', label: 'Schedules', count: schedules.length },
            { key: 'records', label: 'Inspections', count: inspections.length, hot: toDo.length > 0 },
          ]} />
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, type, place…"
            inputProps={{ 'aria-label': 'Search inspections' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0, '& .MuiOutlinedInput-root': { height: 38, borderRadius: 999 } }} />
        </Stack>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {tab === 'schedules' && (shownSchedules.length ? shownSchedules.map((x, i) => {
            const due = x.isActive && new Date(x.nextDueAt) <= now;
            return (
              <RecordCard
                key={x.id}
                index={i}
                accent={!x.isActive ? d.t.palette.text.disabled : due ? d.tone('warning') : d.tone('success')}
                dim={!x.isActive}
                meta={(
                  <>
                    <Pill color={d.navy} icon={EventRepeatRoundedIcon}>{x.frequency === 'SEMI_ANNUAL' ? 'Every 6 months' : pretty(x.frequency)}</Pill>
                    <Pill color={x.isActive ? d.tone('success') : d.t.palette.text.secondary}>{x.isActive ? 'Active' : 'Inactive'}</Pill>
                  </>
                )}
                title={x.name}
                body={x.inspectionType}
                pills={(
                  <>
                    <Pill color={due ? d.tone('warning') : d.t.palette.text.secondary} icon={EventRoundedIcon}>{due ? 'Due now · ' : 'Next '}{when(x.nextDueAt)}</Pill>
                    {x.location && <Pill color={d.t.palette.text.secondary} icon={PlaceRoundedIcon}>{x.location}</Pill>}
                    {x.templateId && <Pill color={d.tone('secondary')} icon={ChecklistRoundedIcon}>Checklist</Pill>}
                  </>
                )}
              />
            );
          }) : (
            <EmptyQueue icon={q || view ? SearchRoundedIcon : EventRepeatRoundedIcon}
              title={q || view ? 'No schedules match' : 'No inspection schedules yet'}
              text={q || view ? 'Try another filter or search.' : 'Create a schedule so inspections are generated automatically.'} />
          ))}

          {tab === 'records' && (shownRecords.length ? shownRecords.map((x, i) => {
            const pending = TO_DO.includes(x.status);
            const late = pending && x.scheduledFor && new Date(x.scheduledFor) < now;
            return (
              <RecordCard
                key={x.id}
                index={i}
                accent={pending ? d.tone(late ? 'error' : 'warning') : d.tone(x.failCount ? 'error' : scoreTone(x.score))}
                meta={(
                  <>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{x.inspectionNumber}</Typography>
                    <Pill color={pending ? d.tone(late ? 'error' : 'warning') : d.tone('success')}>{late ? 'Overdue' : pretty(x.status)}</Pill>
                    {x.failCount > 0 && <Pill color={d.tone('error')} icon={ReportProblemRoundedIcon}>{x.failCount} failed item{x.failCount === 1 ? '' : 's'}</Pill>}
                  </>
                )}
                title={x.inspectionType}
                pills={(
                  <>
                    <Pill color={d.t.palette.text.secondary} icon={EventRoundedIcon}>{pending ? 'Scheduled ' : 'Done '}{when(pending ? x.scheduledFor : (x.completedAt || x.scheduledFor))}</Pill>
                    {x.location && <Pill color={d.t.palette.text.secondary} icon={PlaceRoundedIcon}>{x.location}</Pill>}
                  </>
                )}
                actions={(
                  <>
                    {x.score != null && (
                      <Box sx={{ px: 1.25, height: 34, borderRadius: '12px', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: d.fs(14), color: d.tone(scoreTone(x.score)), bgcolor: d.subtle }}>{x.score}%</Box>
                    )}
                    {pending && <Button size="small" variant="contained" disableElevation startIcon={<ChecklistRoundedIcon />} onClick={() => startCompletion(x)} sx={pillBtnSx}>Complete</Button>}
                    {x.status === 'COMPLETED' && <Button size="small" variant="outlined" onClick={() => openDetail(x)} sx={pillBtnSx}>Findings</Button>}
                  </>
                )}
              />
            );
          }) : (
            <EmptyQueue icon={q || view ? SearchRoundedIcon : FactCheckIcon}
              title={q || view ? 'No inspections match' : 'No inspections yet'}
              text={q || view ? 'Try another filter or search.' : 'Inspections appear here when a schedule comes due.'} />
          ))}
        </Stack>
      </Glass>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={sheqDialogTitleSx}>New Schedule</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}><TextField fullWidth size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Type" value={form.inspectionType} onChange={(e) => setForm({ ...form, inspectionType: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Frequency" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>{['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Next due" value={form.nextDueAt} onChange={(e) => setForm({ ...form, nextDueAt: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField select fullWidth size="small" label="Checklist template" value={form.templateId || ''} onChange={(e) => setForm({ ...form, templateId: e.target.value })}><MenuItem value="">No template</MenuItem>{templates.map((t) => <MenuItem key={t.id} value={t.id}>{t.name} · {t.inspectionType}</MenuItem>)}</TextField></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disableElevation onClick={save} disabled={!form.name || !form.inspectionType || !form.nextDueAt}>Create</Button></DialogActions>
      </Dialog>
      <Dialog open={!!completeTarget} onClose={() => setCompleteTarget(null)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle>Complete inspection · {completeTarget?.inspectionNumber}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            {checklist.map((item, index) => <Card key={`${item.itemText}-${index}`} variant="outlined" sx={{ p: 1.5 }}>
              <Typography fontWeight={800} sx={{ mb: 1 }}>{item.itemText}</Typography>
              <Grid container spacing={1}>
                <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Result" value={item.result} onChange={(e) => setChecklist((all) => all.map((x, n) => n === index ? { ...x, result: e.target.value } : x))}><MenuItem value="">Select result</MenuItem>{['PASS', 'FAIL', 'NOT_APPLICABLE'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Severity" value={item.severity} disabled={item.result !== 'FAIL'} onChange={(e) => setChecklist((all) => all.map((x, n) => n === index ? { ...x, severity: e.target.value } : x))}>{['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={12} sm={4}><TextField fullWidth size="small" type="date" label="Action due" InputLabelProps={{ shrink: true }} disabled={item.result !== 'FAIL'} value={item.dueDate} onChange={(e) => setChecklist((all) => all.map((x, n) => n === index ? { ...x, dueDate: e.target.value } : x))} /></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Notes / finding" multiline minRows={2} value={item.comment} onChange={(e) => setChecklist((all) => all.map((x, n) => n === index ? { ...x, comment: e.target.value } : x))} /></Grid>
                {(item.result === 'FAIL' || item.requirePhoto) && <Grid item xs={12}><Button component="label" size="small" variant="outlined">{item.photoKey ? 'Replace evidence photo' : item.requirePhoto ? 'Add required photo evidence' : 'Add evidence photo'}<input hidden type="file" accept="image/*,.pdf" onChange={(e) => uploadFindingPhoto(index, e.target.files?.[0])} /></Button></Grid>}
              </Grid>
            </Card>)}
            <TextField fullWidth multiline minRows={2} label="Inspection notes" value={completeTarget?.notes || ''} onChange={(e) => setCompleteTarget((x) => ({ ...x, notes: e.target.value }))} />
          </Stack>
        </DialogContent>
        <DialogActions><Button onClick={() => setCompleteTarget(null)}>Cancel</Button><Button variant="contained" onClick={saveCompletion}>Save inspection</Button></DialogActions>
      </Dialog>
      <Dialog open={!!detail} onClose={() => setDetail(null)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle>Inspection findings · {detail?.inspectionNumber}</DialogTitle>
        <DialogContent dividers><Stack spacing={1}>{(detail?.findings || []).map((finding) => <Card key={finding.id} variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction="row" justifyContent="space-between" gap={1}><Box><Typography fontWeight={800}>{finding.itemText}</Typography><Typography variant="body2" color="text.secondary">{pretty(finding.result)} · {finding.comment || 'No notes'}</Typography></Box>
          {finding.result === 'FAIL' && <Button size="small" disabled={!!finding.correctiveActionId} onClick={() => raiseAction(finding)}>{finding.correctiveActionId ? 'Action raised' : 'Raise action'}</Button>}
          {finding.result === 'FAIL' && (findingJobs[finding.id] ? <WorkshopJobChip job={findingJobs[finding.id]} /> : <Button size="small" onClick={() => setToWorkshop(finding)}>Send to workshop</Button>)}</Stack>
        </Card>)}</Stack></DialogContent>
        <DialogActions><Button onClick={() => setDetail(null)}>Close</Button></DialogActions>
      </Dialog>
      {toWorkshop && detail && (
        <SendToWorkshopDialog kind="INSPECTION_FINDING" recordId={toWorkshop.id} label={`${detail.inspectionNumber}: ${toWorkshop.itemText}${toWorkshop.comment ? ` · ${toWorkshop.comment}` : ''}`}
          onClose={() => setToWorkshop(null)} onDone={() => { setToWorkshop(null); openDetail(detail); }} />
      )}
    </SheqShell>
  );
}
