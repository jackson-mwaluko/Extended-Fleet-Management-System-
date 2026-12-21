/*
 * The "Delayed" card's answer: which journeys are running late, by how many
 * days, and why — in words a coordinator can act on.
 *
 * It reads the journey board rows (GET /fleet/journeys) the card counts, so
 * the list always matches the number. A journey is late when it is past its
 * route's overall time limit (what sends the "Trip overstay" alert), past the
 * allowance for one leg, or marked Delayed by a coordinator.
 */
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ScheduleIcon from '@mui/icons-material/ScheduleRounded';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import { SidePanel } from '../design/index.jsx';
import { delayReasonLabel } from './OverstayBadge.jsx';

const PHASE = { LOADING: 'Loading', TRANSIT: 'On the road', BORDER: 'At the border', OFFLOADING: 'Offloading' };

const days = (n) => {
  const v = Math.round(Number(n || 0) * 10) / 10;
  return `${v} day${v === 1 ? '' : 's'}`;
};
const date = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : null);

/** Why one journey is late, one plain sentence per cause. Exported for the tests. */
export function lateReasons(journey) {
  const out = [];
  const o = journey?.overstay;
  if (o?.status === 'OVERSTAY') {
    out.push({
      kind: 'route',
      text: `Over the route's time limit: allowed ${days(o.limitDays)} for the whole trip, now ${days(o.daysOver)} over${o.deadline ? ` (was due ${date(o.deadline)})` : ''}.`,
    });
  }
  for (const s of journey?.stages || []) {
    if (s.status !== 'BREACHED' && s.status !== 'LATE') continue;
    out.push({
      kind: 'leg',
      text: `${s.label}: took ${days(s.actualDays)}${s.running ? ' so far' : ''} against a ${days(s.targetDays)} allowance — ${days(s.overDays)} over.`,
    });
  }
  if (String(journey?.status || '').toUpperCase() === 'DELAYED') {
    out.push({ kind: 'marked', text: 'Marked "Delayed" by a coordinator.' });
  }
  return out;
}

/** The headline: the most days lost to any one cause. Exported for the tests. */
export function daysLate(journey) {
  const legs = (journey?.stages || []).map((s) => Number(s.overDays || 0));
  return Math.max(0, journey?.overstay?.status === 'OVERSTAY' ? Number(journey.overstay.daysOver || 0) : 0, ...legs);
}

const ICON = { route: RouteIcon, leg: ScheduleIcon, marked: FlagIcon };

function JourneyCard({ journey, onOpen }) {
  const late = daysLate(journey);
  const reasons = lateReasons(journey);
  const o = journey.overstay;
  const leg = (journey.stages || []).find((s) => s.running)?.label;
  const phase = PHASE[journey.phase] || journey.phase;
  const where = leg && leg !== phase ? `${phase} · ${leg}` : phase;
  return (
    <Box sx={(t) => ({ border: 1, borderColor: alpha(t.palette.error.main, 0.25), borderRadius: 3, p: 2, bgcolor: alpha(t.palette.error.main, 0.03) })}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 900 }} noWrap>{journey.number}{journey.truck ? ` · ${journey.truck}` : ''}</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {[journey.origin && journey.destination ? `${journey.origin} → ${journey.destination}` : journey.route, journey.driver].filter(Boolean).join(' · ') || '—'}
          </Typography>
        </Box>
        <Chip size="small" color="error" label={late > 0 ? `${days(late)} late` : 'Delayed'} sx={{ fontWeight: 800 }} />
      </Stack>

      <Stack direction="row" spacing={2} sx={{ mt: 1.25, flexWrap: 'wrap', rowGap: 0.5 }}>
        <Typography variant="caption" color="text.secondary">Now: <b>{where || '—'}</b></Typography>
        {journey.startedAt && <Typography variant="caption" color="text.secondary">Started: <b>{date(journey.startedAt)}</b></Typography>}
        {journey.elapsedDays != null && <Typography variant="caption" color="text.secondary">On the road: <b>{days(journey.elapsedDays)}</b></Typography>}
      </Stack>

      <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: 1.25, lineHeight: 1.6 }}>Why it is late</Typography>
      <Stack spacing={0.75}>
        {reasons.map((r) => {
          const Icon = ICON[r.kind];
          return (
            <Stack key={r.text} direction="row" spacing={1} alignItems="flex-start">
              <Icon fontSize="small" color="error" sx={{ mt: '1px' }} />
              <Typography variant="body2">{r.text}</Typography>
            </Stack>
          );
        })}
      </Stack>

      {o?.status === 'OVERSTAY' && (
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1 }}>
          <ChatIcon fontSize="small" color="action" sx={{ mt: '1px' }} />
          <Typography variant="body2" color={o.explanation ? 'text.primary' : 'warning.main'}>
            {o.explanation
              ? `Driver's explanation${o.reason ? ` (${delayReasonLabel(o.reason)})` : ''}: ${o.explanation}${o.reviewStatus ? ` — ${delayReasonLabel(o.reviewStatus).toLowerCase()}` : ''}`
              : 'No delay explanation from the driver yet.'}
          </Typography>
        </Stack>
      )}

      <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => onOpen?.(journey)} sx={{ mt: 1, px: 0 }}>Open journey</Button>
    </Box>
  );
}

export default function DelayedJourneysPanel({ open, journeys = [], onClose, onOpenJourney, onOverstayBoard }) {
  const late = journeys.filter((j) => j.late).sort((a, b) => daysLate(b) - daysLate(a));
  return (
    <SidePanel
      open={open}
      onClose={onClose}
      width={560}
      title={late.length ? `${late.length} delayed ${late.length === 1 ? 'journey' : 'journeys'}` : 'Delayed journeys'}
      actions={onOverstayBoard ? <Button onClick={onOverstayBoard} endIcon={<ArrowForwardIcon />}>Overstay board &amp; explanations</Button> : null}
    >
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        A journey is late when it is past its route&apos;s time limit, past the allowance for one leg, or marked Delayed by a coordinator.
      </Typography>
      {late.length ? (
        <Stack spacing={1.5}>
          {late.map((j) => <JourneyCard key={j.id} journey={j} onOpen={onOpenJourney} />)}
        </Stack>
      ) : (
        <Typography sx={{ py: 6, textAlign: 'center' }} color="text.secondary">No journey is running late right now.</Typography>
      )}
    </SidePanel>
  );
}
