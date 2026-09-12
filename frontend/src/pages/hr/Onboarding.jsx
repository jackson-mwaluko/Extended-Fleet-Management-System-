import { MenuItem, TextField } from '@mui/material';
import WorkflowBoard from './WorkflowBoard.jsx';

export default function Onboarding() {
  return (
    <WorkflowBoard
      kind="onboarding"
      title="Onboarding"
      subtitle="Track new-hire onboarding checklists"
      extraCreateFields={(form, setForm) => (
        <TextField type="date" label="Start date" size="small" InputLabelProps={{ shrink: true }}
          value={form.startDate || ''} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
      )}
      buildCreatePayload={(form) => ({
        employeeId: form.employeeId,
        startDate: form.startDate ? new Date(form.startDate).toISOString() : undefined,
        notes: form.notes,
      })}
    />
  );
}
