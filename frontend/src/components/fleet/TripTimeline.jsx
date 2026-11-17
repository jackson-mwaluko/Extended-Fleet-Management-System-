/*
 * What one trip actually did, leg by leg.
 *
 * The point of this view is attribution. A truck eight days late tells you
 * nothing; a truck that cleared the run to the border on time and then sat at
 * the crossing for seven days tells you who to call. So each leg shows its
 * allowance, what it actually took, and how far over it went — and the refuels
 * that happened during it sit on the same line, because "it lost two days and
 * refuelled twice there" is a different story from "it lost two days".
 *
 * Every number here comes from the server's timeline; nothing is recomputed in
 * the browser, so this view, the alerts and the report can never disagree.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Chip, CircularProgress, Divider, Stack, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import { api } from '../../api/client.js';

const TONE = {
  ON_TIME: { color: 'success', label: 'On time' },
  IN_PROGRESS: { color: 'info', label: 'Running' },
  APPROACHING: { color: 'warning', label: 'Approaching limit' },
  BREACHED: { color: 'error', label: 'Over the allowance' },
  LATE: { color: 'error', label: 'Finished late' },
  NOT_STARTED: { color: 'default', label: 'Not reached' },
  NO_TARGET: { color: 'default', label: 'No allowance set' },
};

const days = (n) => (n == null ? '—' : `${n} day${n === 1 ? '' : 's'}`);
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function StageRow({ stage, isLast }) {
  const tone = TONE[stage.status] || TONE.NOT_STARTED;
  const over = stage.overDays > 0;
  return (
    <Box sx={{ display: 'flex', gap: 1.5 }}>
      {/* The rail: a filled dot for a leg that has begun, hollow for one ahead. */}
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', pt: 0.5 }}>
        <Box sx={{
          width: 12, height: 12, borderRadius: '50%', flexShrink: 0,
          border: '2px solid', borderColor: (t) => (tone.color === 'default' ? t.palette.divider : t.palette[tone.color].main),
          bgcolor: (t) => (stage.startedAt ? (tone.color === 'default' ? t.palette.divider : t.palette[tone.color].main) : 'transparent'),
        }} />
        {!isLast && <Box sx={{ width: 2, flex: 1, minHeight: 28, bgcolor: (t) => alpha(t.palette.divider, 0.9), my: 0.5 }} />}
      </Box>

      <Box sx={{ flex: 1, minWidth: 0, pb: isLast ? 0 : 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="subtitle2" fontWeight={800}>{stage.label}</Typography>
          <Chip size="small" color={tone.color} variant={stage.status === 'NOT_STARTED' || stage.status === 'NO_TARGET' ? 'outlined' : 'filled'} label={tone.label} sx={{ fontWeight: 700, height: 20 }} />
          {over && <Chip size="small" color="error" variant="outlined" label={`+${days(stage.overDays)} over`} sx={{ fontWeight: 800, height: 20 }} />}
          {!!stage.refuelLitres && (
            <Tooltip title={stage.refuels.map((f) => `${f.litres} L${f.stationName ? ` at ${f.stationName}` : ''} — ${when(f.filledAt)}`).join('\n')}>
              <Chip size="small" variant="outlined" icon={<LocalGasStationIcon sx={{ fontSize: 14 }} />} label={`${stage.refuels.length} refuel · ${stage.refuelLitres} L`} sx={{ fontWeight: 700, height: 20 }} />
            </Tooltip>
          )}
        </Stack>

        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
          {stage.targetDays != null
            ? <>Allowed {days(stage.targetDays)} · took <strong>{days(stage.actualDays)}</strong></>
            : <>No allowance configured · took {days(stage.actualDays)}</>}
        </Typography>

        <Typography variant="caption" color="text.disabled" display="block">
          {when(stage.startedAt)} → {stage.endedAt ? when(stage.endedAt) : (stage.startedAt ? 'still running' : 'not reached')}
        </Typography>

        {stage.dataIssue && <Alert severity="warning" sx={{ mt: 0.5, py: 0 }}>{stage.dataIssue}</Alert>}
      </Box>
    </Box>
  );
}

export default function TripTimeline({ tripId, highlightStage }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(`/fleet/trips/${tripId}/timeline`);
      setData(res.data.data);
      setError(null);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not load the trip timeline');
    } finally {
      setLoading(false);
    }
  }, [tripId]);

  useEffect(() => { load(); }, [load]);

  // Only the first load shows a spinner; a refresh keeps the legs on screen.
  if (loading && !data) return <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={22} /></Stack>;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return null;

  const variance = data.varianceDays;

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Chip size="small" variant="outlined" label={`Planned ${days(data.plannedTatDays)}`} sx={{ fontWeight: 700 }} />
        <Chip size="small" variant="outlined" label={`Actual ${days(data.actualTatDays)}`} sx={{ fontWeight: 700 }} />
        {variance != null && (
          <Chip
            size="small"
            color={variance > 0 ? 'error' : 'success'}
            label={variance > 0 ? `${days(variance)} over plan` : variance < 0 ? `${days(Math.abs(variance))} under plan` : 'Exactly on plan'}
            sx={{ fontWeight: 800 }}
          />
        )}
        {data.route && <Chip size="small" variant="outlined" label={data.route.name} sx={{ fontWeight: 700 }} />}
        {!!data.fuel?.totalLitres && <Chip size="small" variant="outlined" icon={<LocalGasStationIcon sx={{ fontSize: 14 }} />} label={`${data.fuel.totalLitres} L`} sx={{ fontWeight: 700 }} />}
      </Stack>

      {!data.configured && (
        <Alert severity="info">
          No stage time frames are set for {data.route?.name || 'this route'}, so no leg can be
          measured. Set them on the route to start tracking where the days go.
        </Alert>
      )}

      {data.worstStage && (
        <Alert severity="warning">
          Most of the delay is on <strong>{data.stages.find((s) => s.stage === data.worstStage)?.label}</strong>.
          {data.overstay?.explanation ? ` Driver's explanation: ${data.overstay.explanation}` : ' No explanation has been submitted.'}
        </Alert>
      )}

      <Divider />

      <Box>
        {data.stages.map((stage, index) => (
          <Box
            key={stage.stage}
            sx={highlightStage === stage.stage
              ? { borderRadius: 2, px: 1, mx: -1, bgcolor: (t) => alpha(t.palette.warning.main, 0.08) }
              : undefined}
          >
            <StageRow stage={stage} isLast={index === data.stages.length - 1} />
          </Box>
        ))}
      </Box>
    </Stack>
  );
}
