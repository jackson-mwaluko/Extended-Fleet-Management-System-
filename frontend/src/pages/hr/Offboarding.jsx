import { MenuItem, TextField } from '@mui/material';
import OffboardIcon from '@mui/icons-material/PersonRemoveOutlined';
import WorkflowBoard, { fmtDate, toIso } from './WorkflowBoard.jsx';

export const REASONS = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'DECEASED', 'OTHER'];
const words = (r) => (r ? r.charAt(0) + r.slice(1).toLowerCase().replace(/_/g, ' ') : '—');

export const OFFBOARDING = {
  title: 'Offboarding',
  lede: 'Track employee exits, clearance checklists, progress and completion.',
  icon: OffboardIcon,
  noun: 'Offboarding',
  plural: 'Offboardings',
  article: 'an',
  dateLabel: 'Last Working Day',
  overdueHint: 'Past the last day, not cleared',
  monthHint: 'Leaving this month',
  employeeStatus: undefined,
  dateOf: (wf) => wf.lastWorkingDay || wf.exitDate,
  blankForm: () => ({ reason: 'RESIGNATION', noticeDate: '', lastWorkingDay: '', notes: '' }),
  detailsComplete: (f) => Boolean(f.reason && f.lastWorkingDay) && (!f.noticeDate || f.lastWorkingDay >= f.noticeDate),
  renderDetails: (form, set, field) => (
    <>
      <TextField select label="Reason *" value={form.reason || 'RESIGNATION'} onChange={set('reason')} sx={field}>
        {REASONS.map((r) => <MenuItem key={r} value={r}>{words(r)}</MenuItem>)}
      </TextField>
      <TextField type="date" label="Notice Date (Optional)" value={form.noticeDate || ''} onChange={set('noticeDate')} InputLabelProps={{ shrink: true }} sx={field} />
      <TextField type="date" label="Last Working Day *" value={form.lastWorkingDay || ''} onChange={set('lastWorkingDay')} InputLabelProps={{ shrink: true }} sx={field}
        inputProps={{ min: form.noticeDate || undefined }}
        error={Boolean(form.noticeDate && form.lastWorkingDay && form.lastWorkingDay < form.noticeDate)}
        helperText={form.noticeDate && form.lastWorkingDay && form.lastWorkingDay < form.noticeDate ? 'The last day cannot be before the notice date.' : ' '} />
    </>
  ),
  payload: (f) => ({ reason: f.reason, noticeDate: toIso(f.noticeDate), lastWorkingDay: toIso(f.lastWorkingDay) }),
  summary: (f) => [
    ['Reason', words(f.reason)],
    ['Notice date', f.noticeDate ? fmtDate(f.noticeDate) : '—'],
    ['Last working day', fmtDate(f.lastWorkingDay)],
  ],
  facts: (wf) => [['Reason', words(wf.reason)], ['Last working day', fmtDate(wf.lastWorkingDay)], ['Completed', fmtDate(wf.completedAt)]],
};

export default function Offboarding() {
  return <WorkflowBoard kind="offboarding" config={OFFBOARDING} />;
}
