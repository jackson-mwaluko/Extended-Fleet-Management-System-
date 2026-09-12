import { MenuItem, TextField } from '@mui/material';
import WorkflowBoard from './WorkflowBoard.jsx';

const REASONS = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'DECEASED', 'OTHER'];

export default function Offboarding() {
  return (
    <WorkflowBoard
      kind="offboarding"
      title="Offboarding"
      subtitle="Manage employee exit and clearance checklists"
      extraCreateFields={(form, setForm) => (
        <>
          <TextField select label="Reason" size="small" value={form.reason || 'RESIGNATION'}
            onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}>
            {REASONS.map((r) => <MenuItem key={r} value={r}>{r.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
          <TextField type="date" label="Last working day" size="small" InputLabelProps={{ shrink: true }}
            value={form.lastWorkingDay || ''} onChange={(e) => setForm((f) => ({ ...f, lastWorkingDay: e.target.value }))} />
        </>
      )}
      buildCreatePayload={(form) => ({
        employeeId: form.employeeId,
        reason: form.reason || 'RESIGNATION',
        lastWorkingDay: form.lastWorkingDay ? new Date(form.lastWorkingDay).toISOString() : undefined,
        notes: form.notes,
      })}
    />
  );
}
