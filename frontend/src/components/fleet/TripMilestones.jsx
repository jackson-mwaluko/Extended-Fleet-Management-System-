/*
 * A trip's dates: allocated, loaded, journey started, border in and out,
 * arrived at the offloading site, offloaded.
 *
 * Between two dates sits the leg they bound, with the days it took against the
 * days the route allows — so "the border took four days of three" is on the
 * same line as the dates that prove it. Whoever may record (the trip's driver,
 * a loading officer, TC, TM, OM — the server decides) records here, in the past
 * if the signal was out. Every number comes from the server.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Skeleton, Stack, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import EditCalendarIcon from '@mui/icons-material/EditCalendarOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const LEG_LOOK = {
  ON_TIME: ['On time', '#16a34a'], IN_PROGRESS: ['Running', '#0891b2'], APPROACHING: ['Near the limit', '#f59e0b'],
  BREACHED: ['Over the allowance', '#dc2626'], LATE: ['Finished late', '#dc2626'], NO_TARGET: ['No allowance set', '#64748b'], NOT_STARTED: ['Ahead', '#94a3b8'],
};
const ROLE_NAME = { DRIVER: 'driver', LOADING_OFFICER: 'loading officer', TRANSPORT_COORDINATOR: 'TC', TRANSPORT_MANAGER: 'TM', OPERATIONS_MANAGER: 'OM', SUPER_ADMIN: 'admin' };
const days = (n) => (n == null ? '—' : `${Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 })} d`);
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
/** A Date as the value a datetime-local input wants, in the browser's time. */
const localInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

/** The leg between two dates: its name, days against the allowance, and a bar. */
function Leg({ stage }) {
  if (!stage) return null;
  const [label, hex] = LEG_LOOK[stage.status] || LEG_LOOK.NOT_STARTED;
  const pct = stage.targetDays ? Math.min(100, ((stage.actualDays || 0) / stage.targetDays) * 100) : 0;
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 0.6, pl: 0.25, minWidth: 0 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 750, color: 'text.secondary', minWidth: 0 }} noWrap>{stage.label}</Typography>
      {stage.startedAt && (
        <Typography sx={{ fontSize: 12, fontWeight: 850, color: hex, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {days(stage.actualDays)}{stage.targetDays != null ? ` of ${days(stage.targetDays)}` : ''}{stage.overDays > 0 ? ` · +${days(stage.overDays)}` : ''}
        </Typography>
      )}
      {stage.targetDays != null && stage.startedAt && (
        <Box sx={{ flex: 1, minWidth: 40, maxWidth: 120, height: 5, borderRadius: 99, bgcolor: alpha(hex, 0.15), overflow: 'hidden' }}>
          <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: hex, borderRadius: 99 }} />
        </Box>
      )}
      <Box component="span" sx={{ px: 0.75, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 800, color: hex, bgcolor: alpha(hex, 0.12), whiteSpace: 'nowrap' }}>{label}</Box>
    </Stack>
  );
}

/** The leg on the line between two dots (horizontal view): days and its state, full text on hover. */
function LegChip({ stage }) {
  if (!stage) return null;
  const [label, hex] = LEG_LOOK[stage.status] || LEG_LOOK.NOT_STARTED;
  const text = stage.startedAt ? `${days(stage.actualDays)}${stage.targetDays != null ? ` / ${days(stage.targetDays)}` : ''}` : label;
  const full = `${stage.label}: ${stage.startedAt ? `${days(stage.actualDays)}${stage.targetDays != null ? ` of ${days(stage.targetDays)}` : ''} · ` : ''}${label}`;
  return (
    <Tooltip title={full}>
      <Stack alignItems="center" sx={{ minWidth: 0, maxWidth: '100%' }}>
        <Typography sx={{ fontSize: 10.5, fontWeight: 750, color: 'text.secondary', maxWidth: '100%' }} noWrap>{stage.label}</Typography>
        <Box component="span" sx={{ mt: 0.25, px: 0.75, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: hex, bgcolor: alpha(hex, 0.12), whiteSpace: 'nowrap' }}>{text}</Box>
      </Stack>
    </Tooltip>
  );
}

export default function TripMilestones({ tripId, compact = false, onChanged, vertical = false }) {
  // Left to right on a wide screen; a top-to-bottom list on a phone.
  const narrow = useMediaQuery((t) => t.breakpoints.down('sm'));
  const across = !vertical && !narrow;
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // the milestone being recorded
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { const { data: r } = await api.get(`/fleet/trips/${tripId}/timeline`, { _silent: true }); setData(r.data); setError(''); }
    catch (e) { setError(e.response?.data?.message || 'Could not load the trip dates'); }
  }, [tripId]);
  useEffect(() => { if (tripId) load(); }, [tripId, load]);

  const open = (m) => { setEditing(m); setAt(localInput(m.at || new Date())); setNote(''); };
  const save = async (clear = false) => {
    setSaving(true);
    try {
      const { data: r } = await api.patch(`/fleet/trips/${tripId}/milestones`, { milestone: editing.key, at: clear ? null : new Date(at).toISOString(), note }, { _silent: true });
      toast.success(clear ? `${editing.label} cleared` : `${editing.label} recorded`);
      if (r.data?.alerted) toast.warning(`That leg ran over its allowance — ${r.data.alerted} people notified`);
      if (r.data?.movedTo) toast.success(`Shipment is now ${r.data.movedTo === 'IN_TRANSIT' ? 'in transit' : 'awaiting offload'}`);
      setEditing(null);
      await load();
      onChanged?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the date'); }
    finally { setSaving(false); }
  };

  if (error) return <Alert severity="error" sx={{ borderRadius: '14px' }}>{error}</Alert>;
  if (!data) return <Skeleton variant="rounded" animation="wave" height={compact ? 260 : 340} sx={{ borderRadius: '18px' }} />;

  const milestones = data.milestones || [];
  const stageOf = (key) => (data.stages || []).find((s) => s.stage === key);
  const nextKey = milestones.find((m) => !m.at)?.key;

  return (
    <Box>
      {!compact && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          {[['Planned', data.plannedTatDays, '#4f46e5'], ['So far', data.actualTatDays, '#0891b2']].map(([label, v, hex]) => (
            <Box key={label} component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: hex, bgcolor: alpha(hex, 0.1) }}>{label} {days(v)}</Box>
          ))}
          {data.varianceDays != null && (
            <Box component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: data.varianceDays > 0 ? '#dc2626' : '#16a34a', bgcolor: alpha(data.varianceDays > 0 ? '#dc2626' : '#16a34a', 0.1) }}>
              {data.varianceDays > 0 ? `${days(data.varianceDays)} over plan` : 'Within plan'}
            </Box>
          )}
        </Stack>
      )}
      {!data.configured && (
        <Alert severity="info" sx={{ mb: 1.25, borderRadius: '12px', py: 0.25 }}>
          No leg allowances are set for {data.route?.name || 'this route'}, so no leg can be late yet. Set them on the route (Routes → leg allowances).
        </Alert>
      )}

      {across && (
        <Box sx={{ overflowX: 'auto', pb: 0.5 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${milestones.length}, minmax(118px, 1fr))`, minWidth: milestones.length * 118 }}>
            {milestones.map((m, i) => {
              const done = Boolean(m.at);
              const isNext = m.key === nextKey;
              const leg = m.closes ? stageOf(m.closes) : null;
              const canEdit = data.canRecord && (!done || data.canCorrect);
              const line = (on) => ({ flex: 1, height: 2, bgcolor: on ? alpha('#16a34a', 0.55) : 'divider' });
              return (
                <Box key={m.key} sx={{ position: 'relative', minWidth: 0, px: 0.5 }}>
                  {/* the leg that ends here sits on the line, between this dot and the one before */}
                  <Box sx={{ height: 38, position: 'relative' }}>
                    {i > 0 && (
                      <Box sx={{ position: 'absolute', left: 0, top: 0, width: '100%', transform: 'translateX(-50%)', display: 'flex', justifyContent: 'center', px: 0.5 }}>
                        <LegChip stage={leg} />
                      </Box>
                    )}
                  </Box>
                  <Stack direction="row" alignItems="center" sx={{ mx: -0.5 }}>
                    <Box sx={i > 0 ? line(done) : { flex: 1 }} />
                    <Box sx={{
                      width: 28, height: 28, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                      bgcolor: done ? '#16a34a' : isNext ? alpha('#4f46e5', 0.12) : 'background.paper',
                      border: '2px solid', borderColor: done ? '#16a34a' : isNext ? '#4f46e5' : 'divider', color: '#fff',
                      boxShadow: isNext ? `0 0 0 4px ${alpha('#4f46e5', 0.12)}` : 'none',
                    }}>
                      {done ? <CheckRoundedIcon sx={{ fontSize: 16 }} /> : <Typography sx={{ fontSize: 11, fontWeight: 900, color: isNext ? '#4f46e5' : 'text.disabled' }}>{i + 1}</Typography>}
                    </Box>
                    <Box sx={i < milestones.length - 1 ? line(Boolean(milestones[i + 1].at)) : { flex: 1 }} />
                  </Stack>
                  <Stack alignItems="center" sx={{ textAlign: 'center', mt: 0.75, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 850, lineHeight: 1.25, color: done || isNext ? 'text.primary' : 'text.secondary' }}>{m.label}</Typography>
                    <Typography sx={{ fontSize: 11, mt: 0.25, color: done ? 'text.primary' : 'text.disabled', fontWeight: done ? 650 : 500, lineHeight: 1.3 }}>
                      {done ? when(m.at) : 'Not recorded'}
                    </Typography>
                    {m.recorded?.by && (
                      <Typography sx={{ fontSize: 10.5, color: 'text.secondary', lineHeight: 1.3 }}>
                        by {m.recorded.by}{m.recorded.as ? ` (${ROLE_NAME[m.recorded.as] || m.recorded.as})` : ''}
                      </Typography>
                    )}
                    {canEdit && (
                      <Button size="small" variant={isNext ? 'contained' : 'text'} disableElevation onClick={() => open(m)}
                        aria-label={done ? 'Correct this date' : 'Record this date'}
                        startIcon={done ? <EditCalendarIcon sx={{ fontSize: '16px !important' }} /> : <EventAvailableIcon sx={{ fontSize: '16px !important' }} />}
                        sx={{ mt: 0.6, borderRadius: '9px', textTransform: 'none', fontWeight: 800, fontSize: 12, py: 0.25, px: 1, minWidth: 0 }}>
                        {done ? 'Change' : 'Record'}
                      </Button>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {!across && <Box>
        {milestones.map((m, i) => {
          const done = Boolean(m.at);
          const isNext = m.key === nextKey;
          const leg = m.closes ? stageOf(m.closes) : null;
          const canEdit = data.canRecord && (!done || data.canCorrect);
          return (
            <Box key={m.key}>
              {i > 0 && (
                <Box sx={{ display: 'flex', gap: 1.5 }}>
                  <Box sx={{ width: 26, display: 'flex', justifyContent: 'center' }}><Box sx={{ width: 2, bgcolor: done ? alpha('#16a34a', 0.5) : 'divider' }} /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}><Leg stage={leg} /></Box>
                </Box>
              )}
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 0.4 }}>
                <Box sx={{
                  width: 26, height: 26, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  bgcolor: done ? '#16a34a' : isNext ? alpha('#4f46e5', 0.12) : 'background.paper',
                  border: '2px solid', borderColor: done ? '#16a34a' : isNext ? '#4f46e5' : 'divider', color: '#fff',
                  boxShadow: isNext ? `0 0 0 4px ${alpha('#4f46e5', 0.12)}` : 'none',
                }}>
                  {done ? <CheckRoundedIcon sx={{ fontSize: 16 }} /> : <Typography sx={{ fontSize: 11, fontWeight: 900, color: isNext ? '#4f46e5' : 'text.disabled' }}>{i + 1}</Typography>}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850, color: done || isNext ? 'text.primary' : 'text.secondary' }}>{m.label}</Typography>
                  <Typography sx={{ fontSize: 12, color: done ? 'text.primary' : 'text.disabled', fontWeight: done ? 650 : 500 }} noWrap>
                    {done ? when(m.at) : 'Not recorded'}
                    {m.recorded?.by && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}> · by {m.recorded.by}{m.recorded.as ? ` (${ROLE_NAME[m.recorded.as] || m.recorded.as})` : ''}</Box>}
                  </Typography>
                </Box>
                {canEdit && (
                  <Tooltip title={done ? 'Correct this date' : 'Record this date'}>
                    <Button size="small" variant={isNext ? 'contained' : 'text'} disableElevation onClick={() => open(m)}
                      startIcon={done ? <EditCalendarIcon /> : <EventAvailableIcon />}
                      sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>
                      {done ? 'Change' : isNext ? 'Record' : 'Record'}
                    </Button>
                  </Tooltip>
                )}
              </Stack>
            </Box>
          );
        })}
      </Box>}

      <Dialog open={Boolean(editing)} onClose={() => !saving && setEditing(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '20px' } }}>
        {editing && (
          <>
            <DialogTitle sx={{ fontWeight: 900 }}>{editing.at ? 'Correct' : 'Record'}: {editing.label}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2}>
                <TextField type="datetime-local" label="When" value={at} onChange={(e) => setAt(e.target.value)} InputLabelProps={{ shrink: true }}
                  inputProps={{ max: localInput(new Date()) }} helperText="Use the real time it happened — earlier today or days ago is fine." />
                <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} placeholder="e.g. no network at the border; recorded on return" />
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 2.5, py: 1.5 }}>
              {editing.at && data.canClear && <Button color="error" onClick={() => save(true)} disabled={saving} sx={{ mr: 'auto', textTransform: 'none', fontWeight: 750 }}>Clear date</Button>}
              <Button onClick={() => setEditing(null)} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
              <Button variant="contained" disableElevation onClick={() => save(false)} disabled={saving || !at} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
