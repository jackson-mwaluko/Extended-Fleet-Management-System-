import { TextField } from '@mui/material';
import OnboardIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import WorkflowBoard, { fmtDate, toIso } from './WorkflowBoard.jsx';

const today = () => new Date().toISOString().slice(0, 10);

export const ONBOARDING = {
  title: 'Onboarding',
  lede: 'Track new-hire onboarding checklists, progress and completion.',
  icon: OnboardIcon,
  noun: 'Onboarding',
  plural: 'Onboardings',
  article: 'an',
  dateLabel: 'Start Date',
  overdueHint: 'Past the target date',
  monthHint: 'Starting this month',
  employeeStatus: undefined, // new hires are often still drafts
  dateOf: (wf) => wf.startDate,
  blankForm: () => ({ startDate: today(), targetCompletionDate: '', notes: '' }),
  detailsComplete: (f) => Boolean(f.startDate) && (!f.targetCompletionDate || f.targetCompletionDate >= f.startDate),
  renderDetails: (form, set, field) => (
    <>
      <TextField type="date" label="Start Date *" value={form.startDate || ''} onChange={set('startDate')} InputLabelProps={{ shrink: true }} sx={field} />
      <TextField type="date" label="Finish by (Optional)" value={form.targetCompletionDate || ''} onChange={set('targetCompletionDate')} InputLabelProps={{ shrink: true }} sx={field}
        inputProps={{ min: form.startDate || undefined }}
        error={Boolean(form.targetCompletionDate && form.startDate && form.targetCompletionDate < form.startDate)}
        helperText="Left empty, the checklist is due two weeks after the start date." />
    </>
  ),
  payload: (f) => ({ startDate: toIso(f.startDate), targetCompletionDate: toIso(f.targetCompletionDate) }),
  summary: (f) => [
    ['Start date', fmtDate(f.startDate)],
    ['Finish by', f.targetCompletionDate ? fmtDate(f.targetCompletionDate) : 'Two weeks after start'],
  ],
  facts: (wf) => [['Start date', fmtDate(wf.startDate)], ['Finish by', fmtDate(wf.targetCompletionDate)], ['Completed', fmtDate(wf.completedAt)]],
};

export default function Onboarding() {
  return <WorkflowBoard kind="onboarding" config={ONBOARDING} />;
}
