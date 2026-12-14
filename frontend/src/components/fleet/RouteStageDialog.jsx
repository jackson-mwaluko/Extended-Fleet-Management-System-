/*
 * Per-leg time frames for a route.
 *
 * A route used to carry one overstay number for the whole journey, which
 * cannot say where a truck lost its days. This edits the journey as a whole —
 * Dar to the border, the crossing, the run to offloading, the offloading
 * itself — so the person setting it sees the total they are committing to
 * while they type, rather than discovering it later on a report.
 *
 * A blank leg is not zero. It means "not measured", and the leg is skipped
 * instead of being treated as instantly overdue.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, InputAdornment, Stack, TextField, Typography,
} from '@mui/material';
import { DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ResponsiveDialog } from '../common/ui.jsx';

const num = (value) => (value === '' || value == null ? null : Number(value));

export default function RouteStageDialog({ routeId, routeName, onClose, onSaved, readOnly = false }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stages, setStages] = useState([]);
  const [meta, setMeta] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/fleet/routes/${routeId}/stages`);
      setMeta(data.data);
      setStages((data.data.stages || []).map((s) => ({
        ...s,
        targetDays: s.targetDays ?? '',
        warnDays: s.warnDays ?? '',
      })));
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the route stages');
      onClose?.();
    } finally {
      setLoading(false);
    }
  }, [routeId, toast, onClose]);

  useEffect(() => { load(); }, [load]);

  const set = (stage, field, value) => setStages((rows) => rows.map((r) => (r.stage === stage ? { ...r, [field]: value } : r)));

  // Only legs that apply to this route count towards the journey total, so a
  // local route is never shown a border allowance in its TAT.
  const applicable = stages.filter((s) => s.applies);
  const plannedTat = applicable.reduce((sum, s) => sum + (Number(s.targetDays) || 0), 0);
  const configuredCount = applicable.filter((s) => s.targetDays !== '' && s.targetDays != null).length;

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        stages: applicable
          .filter((s) => s.targetDays !== '' && s.targetDays != null)
          .map((s) => ({ stage: s.stage, targetDays: num(s.targetDays), warnDays: num(s.warnDays) })),
      };
      const { data } = await api.put(`/fleet/routes/${routeId}/stages`, payload);
      toast.success(payload.stages.length
        ? `Saved — ${routeName || 'this route'} is planned at ${data.data.plannedTatDays} day(s) end to end`
        : 'Stage time frames cleared');
      onSaved?.(data.data);
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the stage time frames');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveDialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 800, pb: 0.5 }}>
        Stage time frames
        <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
          {routeName || 'Route'}
        </Typography>
      </DialogTitle>

      <DialogContent dividers>
        {loading ? (
          <Typography variant="body2" color="text.secondary">Loading…</Typography>
        ) : (
          <Stack spacing={1.5}>
            <Alert severity="info" icon={<TimerIcon fontSize="small" />}>
              Give each leg its own allowance. When a truck passes it, the driver, their TC and —
              on a breach — the TM and OM are told which leg is holding it up.
              <strong> Leave a leg blank and it is not measured.</strong>
            </Alert>

            {!meta?.isCrossBorder && (
              <Typography variant="caption" color="text.secondary">
                This route is not marked cross-border, so the border legs are hidden. Change the
                route class to cross-border to set them.
              </Typography>
            )}

            {applicable.map((stage) => (
              <Box
                key={stage.stage}
                sx={{
                  p: 1.25, borderRadius: 2,
                  border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8),
                  bgcolor: (t) => (stage.targetDays !== '' ? alpha(t.palette.primary.main, 0.04) : 'transparent'),
                }}
              >
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle2" fontWeight={800}>{stage.label}</Typography>
                    <Typography variant="caption" color="text.secondary">{stage.description}</Typography>
                  </Box>
                  <TextField
                    size="small" type="number" label="Allowance" disabled={readOnly}
                    value={stage.targetDays}
                    onChange={(e) => set(stage.stage, 'targetDays', e.target.value)}
                    inputProps={{ min: 0, max: 365, step: 0.5 }}
                    InputProps={{ endAdornment: <InputAdornment position="end">days</InputAdornment> }}
                    sx={{ width: { xs: '100%', sm: 150 } }}
                  />
                  <TextField
                    size="small" type="number" label="Warn at" disabled={readOnly || stage.targetDays === ''}
                    value={stage.warnDays}
                    onChange={(e) => set(stage.stage, 'warnDays', e.target.value)}
                    inputProps={{ min: 0, max: 365, step: 0.5 }}
                    placeholder={stage.targetDays !== '' ? String(Math.round(Number(stage.targetDays) * 0.8 * 100) / 100) : ''}
                    InputProps={{ endAdornment: <InputAdornment position="end">days</InputAdornment> }}
                    helperText={stage.targetDays !== '' && stage.warnDays === '' ? 'Defaults to 80%' : ' '}
                    sx={{ width: { xs: '100%', sm: 150 } }}
                  />
                </Stack>
              </Box>
            ))}

            <Stack direction="row" spacing={1} alignItems="center" sx={{ pt: 0.5 }}>
              <Chip
                color={configuredCount ? 'primary' : 'default'}
                variant={configuredCount ? 'filled' : 'outlined'}
                label={`Planned turnaround: ${plannedTat ? `${Math.round(plannedTat * 100) / 100} days` : 'not set'}`}
                sx={{ fontWeight: 800 }}
              />
              <Typography variant="caption" color="text.secondary">
                {configuredCount} of {applicable.length} legs measured
              </Typography>
            </Stack>

            {meta?.overstayDays != null && plannedTat > meta.overstayDays && (
              <Alert severity="warning">
                These legs add up to {Math.round(plannedTat * 100) / 100} days, which is longer than
                the {meta.overstayDays}-day limit set for the whole trip. A truck could clear every
                leg and still be flagged as an overstay.
              </Alert>
            )}
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 700 }}>
          {readOnly ? 'Close' : 'Cancel'}
        </Button>
        {!readOnly && (
          <Button variant="contained" disableElevation onClick={save} disabled={saving || loading} sx={{ textTransform: 'none', fontWeight: 700 }}>
            {saving ? 'Saving…' : 'Save time frames'}
          </Button>
        )}
      </DialogActions>
    </ResponsiveDialog>
  );
}
