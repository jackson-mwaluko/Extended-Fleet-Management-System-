import { useEffect, useState } from 'react';
import {
  Box, Typography, Stack, Button, Chip, Alert, TextField, MenuItem,
  Dialog, DialogTitle, DialogContent, DialogActions,
  Table, TableHead, TableRow, TableCell, TableBody, TableContainer,
} from '@mui/material';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';
import { SettingsSection, settingsTableSx, settingsPanelGrey } from '../settings/_ui.jsx';

const sevColor = (s) => ({ MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' }[s] || 'default');

export default function ComplianceInsuranceReview() {
  const { toast } = useToast();
  const { can, loading: permsLoading } = useFleetPermissions();
  const canReview = can('fleet.compliance.insurance.review') || can('fleet.compliance.insurance.decide');
  const canDecide = can('fleet.compliance.insurance.decide');

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [decideRow, setDecideRow] = useState(null);
  const [form, setForm] = useState({ decision: 'COMPANY', policyRef: '', claimRef: '', notes: '' });
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    api.get('/sheq/compliance-review-queue')
      .then((r) => setRows(r.data?.data || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => { if (canReview) load(); else setLoading(false); }, [canReview]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDecide = (row) => {
    setDecideRow(row);
    setForm({ decision: 'COMPANY', policyRef: '', claimRef: '', notes: '' });
  };

  const submitDecision = async () => {
    if (form.decision === 'INSURANCE' && !form.policyRef.trim() && !form.claimRef.trim()) {
      toast.error('Provide a policy or claim reference for an insurance-covered repair');
      return;
    }
    setSaving(true);
    try {
      const { data } = await api.post(`/sheq/reports/${decideRow.id}/compliance-decision`, form);
      toast.success(data?.data?.job ? `Job card ${data.data.job.jobNumber} created` : 'Decision recorded');
      setDecideRow(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not record the compliance decision');
    } finally { setSaving(false); }
  };

  if (!permsLoading && !canReview) {
    return (
      <Box sx={pageSx}>
        <Alert severity="warning" sx={{ borderRadius: 2.5 }}>You don't have access to the Compliance insurance review queue.</Alert>
      </Box>
    );
  }

  return (
    <Box sx={pageSx}>
      <PageHero
        icon={GavelIcon}
        title="Compliance insurance review"
        subtitle="Cases SHEQ approved for Workshop, waiting on a decision: is this repair covered by insurance or the company?"
      />
      <SettingsSection
        title="Pending decisions"
        icon={GavelIcon}
        action={<Chip size="small" label={`${rows.length} pending`} color={rows.length ? 'warning' : 'default'} variant="outlined" />}
        dense
      >
        {loading ? (
          <Alert severity="info" sx={{ borderRadius: 2.5 }}>Loading…</Alert>
        ) : !rows.length ? (
          <Alert severity="success" sx={{ borderRadius: 2.5 }}>No cases are waiting on a Compliance decision.</Alert>
        ) : (
          <TableContainer sx={{ borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
            <Table size="small" sx={settingsTableSx}>
              <TableHead>
                <TableRow>
                  <TableCell>Report</TableCell>
                  <TableCell>Truck</TableCell>
                  <TableCell>Severity</TableCell>
                  <TableCell>Category</TableCell>
                  <TableCell>Submitted</TableCell>
                  <TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={800}>{row.reportNumber}</Typography>
                      <Typography variant="caption" color="text.secondary">{row.description}</Typography>
                    </TableCell>
                    <TableCell>{row.fleetContext?.vehicle?.registrationNumber || '—'}</TableCell>
                    <TableCell><Chip size="small" color={sevColor(row.severity)} label={pretty(row.severity)} /></TableCell>
                    <TableCell>{row.categoryLabel || pretty(row.categoryCode) || '—'}</TableCell>
                    <TableCell>{new Date(row.createdAt).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell align="right">
                      <Button size="small" variant="contained" disabled={!canDecide} onClick={() => openDecide(row)}>Decide</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SettingsSection>

      <Dialog open={!!decideRow} onClose={() => setDecideRow(null)} fullWidth maxWidth="sm">
        <DialogTitle>Cost responsibility · {decideRow?.reportNumber}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Alert severity="info">Deciding sends this case to Workshop and creates the job card.</Alert>
            <TextField select fullWidth label="Who covers the repair cost?" value={form.decision} onChange={(e) => setForm((f) => ({ ...f, decision: e.target.value }))}>
              <MenuItem value="COMPANY">Company</MenuItem>
              <MenuItem value="INSURANCE">Insurance</MenuItem>
            </TextField>
            {form.decision === 'INSURANCE' && (
              <>
                <TextField fullWidth label="Policy reference" value={form.policyRef} onChange={(e) => setForm((f) => ({ ...f, policyRef: e.target.value }))} />
                <TextField fullWidth label="Claim reference" value={form.claimRef} onChange={(e) => setForm((f) => ({ ...f, claimRef: e.target.value }))} />
              </>
            )}
            <TextField fullWidth multiline minRows={2} label="Notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDecideRow(null)}>Cancel</Button>
          <Button variant="contained" disabled={saving} onClick={submitDecision}>{saving ? 'Saving…' : 'Confirm & send to Workshop'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
