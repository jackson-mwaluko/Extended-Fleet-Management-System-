import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Chip, Button, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell } from './_ui.jsx';

const expiryColor = (s) => ({ VALID: 'success', EXPIRING: 'warning', EXPIRED: 'error', NONE: 'default' }[s] || 'default');
const F = (name, label, type = 'text', options) => ({ name, label, type, options });

// Each register: its endpoint, table columns, and create-form fields.
const REGISTERS = [
  { key: 'ppe', label: 'PPE', endpoint: '/sheq/ppe',
    columns: [['ppeType', 'Type', pretty], ['size', 'Size'], ['quantity', 'Qty'], ['expiryStatus', 'Expiry', null, true]],
    fields: [F('ppeType', 'PPE type', 'select', ['HELMET', 'REFLECTIVE_VEST', 'SAFETY_BOOTS', 'GLOVES', 'EYE_PROTECTION', 'HEARING_PROTECTION', 'RESPIRATOR', 'COVERALLS', 'FALL_PROTECTION', 'RAIN_GEAR', 'OTHER']), F('employeeId', 'Employee ID'), F('size', 'Size'), F('quantity', 'Quantity', 'number'), F('expiryDate', 'Expiry date', 'date')] },
  { key: 'compliance', label: 'Compliance', endpoint: '/sheq/compliance',
    columns: [['requirement', 'Requirement'], ['regulation', 'Regulation'], ['status', 'Status', pretty], ['expiryStatus', 'Expiry', null, true]],
    fields: [F('requirement', 'Requirement'), F('regulation', 'Regulation / standard'), F('licenceRef', 'Licence / permit ref'), F('expiryDate', 'Expiry date', 'date'), F('status', 'Status', 'select', ['PENDING', 'COMPLIANT', 'NON_COMPLIANT', 'NOT_APPLICABLE'])] },
  { key: 'documents', label: 'Controlled Docs', endpoint: '/sheq/documents',
    columns: [['documentNumber', 'Number'], ['title', 'Title'], ['category', 'Category', pretty], ['status', 'Status', pretty], ['expiryStatus', 'Review/Expiry', null, true]],
    fields: [F('title', 'Title'), F('category', 'Category', 'select', ['POLICY', 'PROCEDURE', 'FORM', 'CHECKLIST', 'PLAN', 'MANUAL', 'REPORT']), F('effectiveDate', 'Effective date', 'date'), F('reviewDate', 'Review date', 'date'), F('expiryDate', 'Expiry date', 'date')] },
  { key: 'training', label: 'Training', endpoint: '/sheq/training',
    columns: [['trainingName', 'Training'], ['status', 'Status', pretty], ['expiryStatus', 'Expiry', null, true]],
    fields: [F('trainingName', 'Training name'), F('employeeId', 'Employee ID'), F('completedAt', 'Completed', 'date'), F('expiryDate', 'Expiry date', 'date'), F('status', 'Status', 'select', ['PENDING', 'COMPLETED', 'EXPIRING', 'EXPIRED'])] },
  { key: 'drills', label: 'Drills', endpoint: '/sheq/drills',
    columns: [['drillType', 'Type', pretty], ['location', 'Location'], ['attendeeCount', 'Attendees'], ['conductedAt', 'Conducted', (v) => v ? new Date(v).toLocaleDateString() : '—']],
    fields: [F('drillType', 'Drill type', 'select', ['FIRE', 'SPILL_RESPONSE', 'VEHICLE_ACCIDENT', 'MEDICAL_EMERGENCY', 'SECURITY', 'EVACUATION']), F('location', 'Location'), F('conductedAt', 'Conducted on', 'date'), F('attendeeCount', 'Attendees', 'number'), F('findings', 'Findings')] },
  { key: 'audits', label: 'Audits', endpoint: '/sheq/audits',
    columns: [['auditNumber', 'Number'], ['title', 'Title'], ['status', 'Status', pretty], ['scheduledFor', 'Scheduled', (v) => v ? new Date(v).toLocaleDateString() : '—']],
    fields: [F('title', 'Audit title'), F('scope', 'Scope'), F('criteria', 'Criteria (e.g. ISO 45001)'), F('scheduledFor', 'Scheduled for', 'date'), F('status', 'Status', 'select', ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED'])] },
];

export default function SheqRegisters() {
  const { toast } = useToast();
  const [tab, setTab] = useState('ppe');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({});
  const reg = REGISTERS.find((r) => r.key === tab);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get(reg.endpoint); setRows(data.data || []); }
    catch { setRows([]); } finally { setLoading(false); }
  }, [reg.endpoint]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    const required = reg.fields[0].name;
    if (!form[required]) { toast.error(`${reg.fields[0].label} is required`); return; }
    try { await api.post(reg.endpoint, form, { _silent: true }); toast.success(`${reg.label} added`); setOpen(false); setForm({}); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <SheqShell
      icon={FactCheckIcon}
      title="SHEQ Registers"
      subtitle="PPE, compliance, controlled documents, training, drills and audits."
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({}); setOpen(true); }}>Add {reg.label}</Button>}
    >
      <Card sx={{ mb: 2 }}><Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
        {REGISTERS.map((r) => <Tab key={r.key} value={r.key} label={r.label} />)}
      </Tabs></Card>

      <Card sx={{ overflow: 'hidden' }}>
        {!loading && !rows.length ? <EmptyState title={`No ${reg.label.toLowerCase()} yet`} subtitle="Add the first entry." /> : (
          <Box sx={{ overflowX: 'auto' }}><Table size="small">
            <TableHead><TableRow>{reg.columns.map((c) => <TableCell key={c[0]}>{c[1]}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  {reg.columns.map((c) => {
                    const [field, , fmt, isExpiry] = c;
                    const v = r[field];
                    return <TableCell key={field}>
                      {isExpiry ? <Chip size="small" color={expiryColor(v)} label={v === 'NONE' ? '—' : pretty(v || 'NONE')} />
                        : fmt ? fmt(v) : (v ?? '—')}
                    </TableCell>;
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table></Box>
        )}
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add {reg.label}</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ mt: 0.5 }}>
          {reg.fields.map((f) => f.type === 'select' ? (
            <TextField key={f.name} select label={f.label} value={form[f.name] || ''} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))}>
              {f.options.map((o) => <MenuItem key={o} value={o}>{pretty(o)}</MenuItem>)}
            </TextField>
          ) : (
            <TextField key={f.name} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
              label={f.label} InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
              value={form[f.name] || ''} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))} />
          ))}
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
