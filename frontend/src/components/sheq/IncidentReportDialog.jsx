/*
 * SHEQ incident report: answer what the case is missing, write (or let AI
 * draft) the summary and next steps, choose the photos, issue it, then
 * download it as PDF or Word and share it (backend services/sheq/incidentReport.service.js).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, Divider, MenuItem, Stack, Step, StepLabel, Stepper,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesomeOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import ShareIcon from '@mui/icons-material/ShareOutlined';
import AddPhotoIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';

const STEPS = ['Missing information', 'Write the report', 'Issue and share'];

/** Answers to the missing-facts questions fill the matching empty boxes of the form (pure). */
export function applyAnswers(details, answers = {}) {
  const d = { ...details };
  const fill = (key, value) => { if (value != null && value !== '' && !String(d[key] || '').trim()) d[key] = value; };
  fill('location', answers.location);
  fill('immediateActions', answers.immediateAction);
  fill('thirdParty', answers.thirdPartyDetails);
  if (answers.likelyCause) fill('preliminaryCauses', `- ${answers.likelyCause}`);
  if (answers.vehicleText) fill('truck', answers.vehicleText);
  if (answers.estimatedLoss) d.costEstimation = `TZS ${Number(answers.estimatedLoss).toLocaleString()}`;
  if (answers.anyoneInjured === false) fill('injuries', 'No injuries reported.');
  if (answers.propertyDamaged === false) fill('damages', 'No damage reported.');
  return d;
}

/** One box of the form. */
function Field({ label, value, onChange, rows, hint, ...rest }) {
  return <TextField size="small" fullWidth label={label} value={value || ''} onChange={(e) => onChange(e.target.value)} multiline={!!rows} minRows={rows} helperText={hint} {...rest} />;
}
const Heading = ({ children }) => <Typography variant="overline" fontWeight={900} color="text.secondary" sx={{ display: 'block', mt: 1 }}>{children}</Typography>;

/** Download an issued report as PDF or Word. */
export async function downloadIncidentReport(ir, format, toast) {
  try {
    const res = await api.get(`/sheq/incident-reports/${ir.id}/file`, { params: { format }, responseType: 'blob', _silent: true });
    downloadBlob(res.data, `Incident_Report_${ir.number}.${format === 'docx' ? 'docx' : 'pdf'}`);
  } catch (e) {
    toast?.error(await blobErrorMessage(e, 'Could not make the report'));
  }
}

/** Share an issued report with people in the company. */
export function ShareIncidentReport({ ir, reportId, onShared }) {
  const { toast } = useToast();
  const [people, setPeople] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/sheq/incident-reports/people', { params: { reportId }, _silent: true }).then((r) => setPeople(r.data.data || [])).catch(() => setPeople([]));
  }, [reportId]);
  const share = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/sheq/incident-reports/${ir.id}/share`, { userIds: chosen.map((p) => p.id), note }, { _silent: true });
      toast.success(`Shared with ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}`);
      setChosen([]); setNote('');
      onShared?.(data.data);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not share the report'); } finally { setBusy(false); }
  };
  return (
    <Stack spacing={1.25}>
      <Autocomplete
        multiple size="small" options={people} value={chosen} onChange={(_, v) => setChosen(v)}
        getOptionLabel={(p) => p.name} isOptionEqualToValue={(a, b) => a.id === b.id}
        renderOption={(props, p) => <li {...props} key={p.id}><Box><Typography variant="body2" fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.role?.replace(/_/g, ' ').toLowerCase()].filter(Boolean).join(' · ')}{p.hasEmail ? '' : ' · no email (in-app only)'}</Typography></Box></li>}
        renderInput={(p) => <TextField {...p} label="Share with" placeholder="Management, insurance, the driver's manager …" />}
      />
      <TextField size="small" label="Message (optional)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
      <Box><Button variant="contained" disableElevation startIcon={<ShareIcon />} disabled={!chosen.length || busy} onClick={share} sx={{ textTransform: 'none', fontWeight: 800 }}>{busy ? 'Sharing…' : 'Share'}</Button></Box>
      <Typography variant="caption" color="text.secondary">They get a notification and an email with a link to open the report and download the PDF or Word file.</Typography>
      {!!ir.sharedWith?.length && <Typography variant="caption" color="text.secondary">Already shared with {ir.sharedWith.map((p) => p.name).filter(Boolean).join(', ')}.</Typography>}
    </Stack>
  );
}

function Question({ q, value, onChange, onUpload, uploading }) {
  if (q.type === 'yesno') {
    return (
      <Stack spacing={0.5}>
        <Typography variant="body2" fontWeight={700}>{q.question}</Typography>
        <ToggleButtonGroup size="small" exclusive value={value ?? null} onChange={(_, v) => onChange(v)}>
          <ToggleButton value sx={{ px: 3, textTransform: 'none' }}>Yes</ToggleButton>
          <ToggleButton value={false} sx={{ px: 3, textTransform: 'none' }}>No</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
    );
  }
  if (q.type === 'photos') {
    return (
      <Alert severity="warning" action={<Button color="inherit" size="small" component="label" startIcon={uploading ? <CircularProgress size={14} /> : <AddPhotoIcon />} disabled={uploading}>Add photos<input hidden type="file" accept="image/*" multiple onChange={(e) => onUpload(e.target.files)} /></Button>}>
        {q.question}
      </Alert>
    );
  }
  return (
    <TextField
      size="small" fullWidth label={q.question} value={value ?? ''} onChange={(e) => onChange(e.target.value)}
      type={q.type === 'datetime' ? 'datetime-local' : q.type === 'number' ? 'number' : 'text'}
      multiline={q.type === 'longtext'} minRows={q.type === 'longtext' ? 2 : undefined}
      InputLabelProps={q.type === 'datetime' ? { shrink: true } : undefined}
    />
  );
}

export default function IncidentReportDialog({ open, reportId, onClose, onIssued }) {
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [prep, setPrep] = useState(null);
  const [answers, setAnswers] = useState({});
  const [form, setForm] = useState({ title: '', summary: '', nextSteps: '', additionalInfo: '' });
  const [details, setDetails] = useState({});
  const setDetail = (key) => (value) => setDetails((d) => ({ ...d, [key]: value }));
  const [photoIds, setPhotoIds] = useState([]);
  const [drafting, setDrafting] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [issued, setIssued] = useState(null);
  const loaded = useRef(false);

  const load = async (keep = false) => {
    try {
      const { data } = await api.get(`/sheq/reports/${reportId}/incident-report`, { _silent: true });
      setPrep(data.data);
      if (!keep) {
        setForm((f) => ({ ...f, title: data.data.suggestedTitle || '' }));
        setDetails(data.data.defaults || {});
        setPhotoIds(data.data.photos.map((p) => p.id));
      } else setPhotoIds((ids) => [...new Set([...ids, ...data.data.photos.map((p) => p.id)])]);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not open the case'); }
  };
  useEffect(() => {
    if (!open) { loaded.current = false; return; }
    if (loaded.current) return;
    loaded.current = true;
    setStep(0); setAnswers({}); setIssued(null); setForm({ title: '', summary: '', nextSteps: '', additionalInfo: '' }); setPrep(null);
    load();
  }, [open, reportId]); // eslint-disable-line react-hooks/exhaustive-deps

  const questions = useMemo(() => {
    // Follow-up questions appear once their yes/no is answered "Yes".
    const all = prep?.questions || [];
    return all.filter((q) => {
      if (['medicalTreatment', 'lostTimeCase'].includes(q.key) && answers.anyoneInjured === false) return false;
      if (q.key === 'estimatedLoss' && answers.propertyDamaged === false) return false;
      if (['vehicleText', 'policeRef'].includes(q.key) && answers.vehicleInvolved === false) return false;
      if (q.key === 'thirdPartyDetails' && answers.thirdPartyInvolved === false) return false;
      return true;
    });
  }, [prep, answers]);
  const answered = questions.filter((q) => q.type !== 'photos' && answers[q.key] != null && answers[q.key] !== '').length;
  const askable = questions.filter((q) => q.type !== 'photos').length;

  const upload = async (files) => {
    setUploading(true);
    try {
      for (const file of Array.from(files || [])) {
        const fd = new FormData();
        fd.append('file', file);
        await api.post(`/sheq/reports/${reportId}/attachments`, fd, { _silent: true }); // eslint-disable-line no-await-in-loop
      }
      toast.success('Photos added to the case');
      await load(true);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add the photos'); } finally { setUploading(false); }
  };

  const aiDraft = async () => {
    setDrafting(true);
    try {
      const { data } = await api.post(`/sheq/reports/${reportId}/incident-report/draft`, { answers }, { _silent: true });
      setForm((f) => ({ ...f, title: data.data.title || f.title, summary: data.data.summary, nextSteps: data.data.nextSteps }));
      // AI fills the narrative boxes; what SHEQ already typed there stays.
      setDetails((d) => ({ ...d, ...Object.fromEntries(Object.entries(data.data.details || {}).filter(([k, v]) => v && !String(d[k] || '').trim())) }));
      toast.success('Draft written: read it and change anything before issuing');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not draft the report'); } finally { setDrafting(false); }
  };

  const issue = async () => {
    setIssuing(true);
    try {
      const { data } = await api.post(`/sheq/reports/${reportId}/incident-reports`, { ...form, answers, photoIds, details }, { _silent: true });
      setIssued(data.data);
      setStep(2);
      onIssued?.(data.data);
      toast.success(`Incident report ${data.data.number} issued`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not issue the report'); } finally { setIssuing(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Incident report{prep?.caseNumber ? ` · ${prep.caseNumber}` : ''}</DialogTitle>
      <DialogContent dividers>
        <Stepper activeStep={step} sx={{ mb: 2.5 }}>{STEPS.map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}</Stepper>
        {!prep ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : step === 0 ? (
          <Stack spacing={2}>
            {questions.length ? (
              <>
                <Alert severity="info">The case is missing some important facts. Answer what you know: answers are saved on the case. Leave anything you do not know empty.</Alert>
                {questions.map((q) => <Question key={q.key} q={q} value={answers[q.key]} uploading={uploading} onUpload={upload} onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))} />)}
                <Typography variant="caption" color="text.secondary">{answered} of {askable} answered</Typography>
              </>
            ) : <Alert severity="success">The case has every important fact. Go on to write the report.</Alert>}
          </Stack>
        ) : step === 1 ? (
          <Stack spacing={2}>
            {prep.aiAvailable && (
              <Alert severity="info" icon={<AutoAwesomeIcon />} action={<Button color="inherit" size="small" disabled={drafting} onClick={aiDraft} startIcon={drafting ? <CircularProgress size={14} /> : null}>{drafting ? 'Writing…' : form.summary ? 'Draft again' : 'Draft with AI'}</Button>}>
                AI can write the description, injuries, damages, causes, actions and recommendations from the case and your answers. It uses only what is recorded.
              </Alert>
            )}
            <Field label="Title" value={form.title} onChange={(v) => setForm({ ...form, title: v })} inputProps={{ maxLength: 200 }} />
            <Heading>Incident category</Heading>
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
              {(prep.categories || []).map((c) => {
                const on = (details.categories || []).includes(c.value);
                return <Chip key={c.value} label={c.label} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} onClick={() => setDetail('categories')(on ? details.categories.filter((x) => x !== c.value) : [...(details.categories || []), c.value])} />;
              })}
            </Stack>
            <Heading>Details</Heading>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <Field label="Route / site" value={details.routeSite} onChange={setDetail('routeSite')} />
              <Field label="Customer" value={details.customer} onChange={setDetail('customer')} />
              <Field label="Truck / trailer" value={details.truck} onChange={setDetail('truck')} />
              <Field label="Location" value={details.location} onChange={setDetail('location')} />
              <Field label="Driver / staff" value={details.driver} onChange={setDetail('driver')} />
              <Field label="Status (e.g. The truck is at Sionje, Mbeya)" value={details.status} onChange={setDetail('status')} />
              <Field label="Type of event (e.g. Vehicle Accident)" value={details.eventType} onChange={setDetail('eventType')} />
              <Field label="Cost estimation" value={details.costEstimation} onChange={setDetail('costEstimation')} />
              {[['consequenceActual', 'Consequence: actual'], ['consequencePotential', 'Consequence: potential']].map(([key, label]) => (
                <TextField key={key} select size="small" label={label} value={details[key] || ''} onChange={(e) => setDetail(key)(e.target.value)}>
                  {(prep.consequenceLevels || []).map((l) => <MenuItem key={l.value} value={l.value}>{l.label}</MenuItem>)}
                </TextField>
              ))}
            </Box>
            <Heading>What happened</Heading>
            <Field label="Brief description of the incident" value={form.summary} onChange={(v) => setForm({ ...form, summary: v })} rows={5} hint='Start a line with "- " for a bullet point.' />
            <Field label="Injuries" value={details.injuries} onChange={setDetail('injuries')} rows={2} />
            <Field label="Damages" value={details.damages} onChange={setDetail('damages')} rows={2} />
            <Heading>Causes and actions</Heading>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <Field label="Preliminary cause/s" value={details.preliminaryCauses} onChange={setDetail('preliminaryCauses')} rows={3} placeholder="- Malfunction of the trailer braking system" />
              <Field label="3rd party involvement details" value={details.thirdParty} onChange={setDetail('thirdParty')} rows={3} placeholder="- N/A" />
              <Field label="Underlying causes" value={details.underlyingCauses} onChange={setDetail('underlyingCauses')} rows={3} />
              <Field label="Immediate remedial actions" value={details.immediateActions} onChange={setDetail('immediateActions')} rows={3} />
              <Field label="Incident measures" value={details.measures} onChange={setDetail('measures')} rows={3} />
              <Field label="Recommendations" value={form.nextSteps} onChange={(v) => setForm({ ...form, nextSteps: v })} rows={3} />
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
              <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>Does the incident require further investigation?</Typography>
              <ToggleButtonGroup size="small" exclusive value={details.furtherInvestigation ?? null} onChange={(_, v) => setDetail('furtherInvestigation')(v)}>
                <ToggleButton value sx={{ px: 3, textTransform: 'none' }}>Yes</ToggleButton>
                <ToggleButton value={false} sx={{ px: 3, textTransform: 'none' }}>No</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
            {details.furtherInvestigation === false && <Field label="Why further investigation is not required" value={details.noInvestigationReason} onChange={setDetail('noInvestigationReason')} rows={2} />}
            <Heading>Contact and sign-off</Heading>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <Field label="For further information: name" value={details.contactName} onChange={setDetail('contactName')} />
              <Field label="For further information: email" value={details.contactEmail} onChange={setDetail('contactEmail')} />
              <Field label="Prepared by" value={details.preparedBy} onChange={setDetail('preparedBy')} />
              <Field label="Reviewed by" value={details.reviewedBy} onChange={() => {}} disabled hint={details.reviewedBy ? "Always the company's SHEQ Manager" : 'The company has no SHEQ Manager: left blank'} />
              <Field label="Reviewed on" type="date" value={details.reviewedAt} onChange={setDetail('reviewedAt')} InputLabelProps={{ shrink: true }} />
            </Box>
            <Field label="Additional information (optional)" value={form.additionalInfo} onChange={(v) => setForm({ ...form, additionalInfo: v })} rows={2} />
            <Divider />
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography fontWeight={800}>Photos in the report ({photoIds.length} of {prep.photos.length})</Typography>
              <Button size="small" component="label" startIcon={uploading ? <CircularProgress size={14} /> : <AddPhotoIcon />} disabled={uploading} sx={{ textTransform: 'none' }}>Add photos<input hidden type="file" accept="image/*" multiple onChange={(e) => upload(e.target.files)} /></Button>
            </Stack>
            {prep.photos.length ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 1 }}>
                {prep.photos.map((p) => {
                  const on = photoIds.includes(p.id);
                  return (
                    <Box key={p.id} onClick={() => setPhotoIds((ids) => (on ? ids.filter((x) => x !== p.id) : [...ids, p.id]))}
                      sx={{ position: 'relative', cursor: 'pointer', borderRadius: 2, overflow: 'hidden', border: 2, borderColor: on ? 'primary.main' : 'divider', opacity: on ? 1 : 0.55 }}>
                      <Box component="img" src={p.url} alt={p.name} sx={{ width: '100%', height: 100, objectFit: 'cover', display: 'block' }} />
                      <Checkbox size="small" checked={on} sx={{ position: 'absolute', top: 0, right: 0, bgcolor: 'background.paper', borderRadius: 1, p: 0.25 }} />
                    </Box>
                  );
                })}
              </Box>
            ) : <Typography variant="body2" color="text.secondary">No photos on the case yet.</Typography>}
            <Typography variant="caption" color="text.secondary">Photos in PNG or JPEG appear in the PDF and Word files (up to 12).</Typography>
          </Stack>
        ) : issued && (
          <Stack spacing={2}>
            <Alert severity="success"><b>{issued.number}</b> issued: {issued.title}</Alert>
            <Stack direction="row" spacing={1}>
              <Button variant="contained" disableElevation startIcon={<PictureAsPdfIcon />} onClick={() => downloadIncidentReport(issued, 'pdf', toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Download PDF</Button>
              <Button variant="outlined" startIcon={<DescriptionIcon />} onClick={() => downloadIncidentReport(issued, 'docx', toast)} sx={{ textTransform: 'none', fontWeight: 800 }}>Download Word</Button>
            </Stack>
            <Divider />
            <Typography fontWeight={800}>Share</Typography>
            <ShareIncidentReport ir={issued} reportId={reportId} onShared={(ir) => { setIssued(ir); onIssued?.(ir); }} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {step < 2 && <Button onClick={onClose}>Cancel</Button>}
        {step === 1 && <Button onClick={() => setStep(0)}>Back</Button>}
        {step === 0 && <Button variant="contained" disableElevation disabled={!prep} onClick={() => { setDetails((d) => applyAnswers(d, answers)); setStep(1); }}>Next</Button>}
        {step === 1 && <Button variant="contained" disableElevation disabled={issuing || !form.title.trim()} onClick={issue}>{issuing ? 'Issuing…' : 'Issue report'}</Button>}
        {step === 2 && <Button variant="contained" disableElevation onClick={onClose}>Done</Button>}
      </DialogActions>
    </Dialog>
  );
}

/** Reports issued for a case, with download and share (shown on the case page). */
export function IncidentReportsList({ reportId, reports, onChanged }) {
  const { toast } = useToast();
  const [sharing, setSharing] = useState(null);
  if (!reports?.length) return null;
  return (
    <Stack spacing={1}>
      {reports.map((ir) => (
        <Box key={ir.id} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={800} noWrap>{ir.number} · {ir.title}</Typography>
              <Typography variant="caption" color="text.secondary">
                {new Date(ir.createdAt).toLocaleString()}{ir.generatedBy ? ` · by ${ir.generatedBy}` : ''} · {ir.photoCount} photos
                {ir.sharedWith?.length ? ` · shared with ${ir.sharedWith.length}` : ''}
              </Typography>
            </Box>
            <Stack direction="row" spacing={0.5}>
              <Chip size="small" icon={<PictureAsPdfIcon />} label="PDF" onClick={() => downloadIncidentReport(ir, 'pdf', toast)} />
              <Chip size="small" icon={<DescriptionIcon />} label="Word" onClick={() => downloadIncidentReport(ir, 'docx', toast)} />
              <Chip size="small" icon={<ShareIcon />} label="Share" onClick={() => setSharing(sharing === ir.id ? null : ir.id)} color={sharing === ir.id ? 'primary' : 'default'} />
            </Stack>
          </Stack>
          {sharing === ir.id && <Box sx={{ mt: 1.5 }}><ShareIncidentReport ir={ir} reportId={reportId} onShared={() => onChanged?.()} /></Box>}
        </Box>
      ))}
    </Stack>
  );
}

