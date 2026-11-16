/*
 * The truck and its trailer as one rig: could it be dispatched today on a
 * local job, and on a transit job?
 *
 * Top: the rig — truck coupled to trailer, each with its own compliance, and
 * the two combined. Below: one card per operation with the verdict, every
 * document the dispatch gate checks for it (truck's and trailer's, grouped),
 * and Renew / Add on whatever is holding it.
 *
 * The verdicts come from the server (GET /fleet/compliance/assets/:type/:id →
 * readiness), which previews the same gate dispatch applies: the documents
 * that block a trip for that operation, the company's minimum validity, and
 * verification when the company requires it. Drivers are checked at dispatch,
 * not here — this is about the rig's papers.
 */
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import AddIcon from '@mui/icons-material/Add';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { Glass } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';

const GOOD = '#16a34a';
const BAD = '#dc2626';
const OPERATION_LOOK = {
  LOCAL: { icon: PlaceIcon, title: 'Local', subtitle: 'Domestic trips inside the country' },
  TRANSIT: { icon: PublicIcon, title: 'Transit', subtitle: 'Transit goods across borders' },
};

/** Why a document holds the rig, in words. */
export function reasonText(check) {
  const d = check.daysLeft;
  switch (check.reason) {
    case 'MISSING': return 'Missing';
    case 'EXPIRY_DATE_MISSING': return 'No expiry date';
    case 'REJECTED': return 'Rejected at verification';
    case 'UNVERIFIED': return 'Awaiting verification';
    case 'EXPIRED': return `Expired ${Math.abs(d ?? 0)} day${Math.abs(d ?? 0) === 1 ? '' : 's'} ago`;
    case 'EXPIRES_BEFORE_TRIP_END': return `Runs out before the trip ends (${d} days)`;
    case 'LESS_THAN_MINIMUM_VALIDITY': return `Only ${d} day${d === 1 ? '' : 's'} left — needs ${check.minimumValidityDays}`;
    default: return check.daysLeft == null ? 'Valid' : `Valid · ${check.daysLeft} days left`;
  }
}

/** The rig's combined documents: every required one on the truck and on the trailer. */
export function combinedCounts(...details) {
  const items = details.filter(Boolean).flatMap((d) => (d.items || []).filter((i) => i.required !== false));
  const valid = items.filter((i) => ['VALID', 'UNVERIFIED', 'EXPIRING'].includes(i.status)).length;
  return { total: items.length, valid, percent: items.length ? Math.round((valid / items.length) * 100) : 0 };
}

function AssetTile({ picture, kind, reg, detail, empty }) {
  if (!reg) {
    return (
      <Stack alignItems="center" justifyContent="center" spacing={0.75} sx={{ minHeight: 150, p: 2, borderRadius: 3.5, border: '2px dashed', borderColor: 'divider', color: 'text.secondary', textAlign: 'center' }}>
        <LinkOffIcon />
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{empty}</Typography>
      </Stack>
    );
  }
  const counts = combinedCounts(detail);
  const ok = detail && counts.valid === counts.total;
  return (
    <Box sx={{ p: 1.5, borderRadius: 3.5, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), bgcolor: 'background.paper', minWidth: 0 }}>
      <Box component="img" src={picture} alt="" aria-hidden sx={{ width: '100%', height: 84, objectFit: 'contain', display: 'block' }} />
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mt: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase' }}>{kind}</Typography>
          <Typography sx={{ fontSize: 18, fontWeight: 900, letterSpacing: '0.01em' }} noWrap>{reg}</Typography>
        </Box>
        {detail ? (
          <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
            <Typography sx={{ fontSize: 18, fontWeight: 900, color: ok ? GOOD : BAD, lineHeight: 1.1 }}>{detail.compliancePercent ?? counts.percent}%</Typography>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{counts.valid}/{counts.total} documents</Typography>
          </Box>
        ) : <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Loading…</Typography>}
      </Stack>
    </Box>
  );
}

function OperationCard({ result, owners, onRenew, onAdd }) {
  const look = OPERATION_LOOK[result.operation] || { icon: PlaceIcon, title: result.label, subtitle: '' };
  const Icon = look.icon;
  const tone = result.eligible ? GOOD : BAD;
  const passed = result.checked.filter((c) => c.status === 'OK').length;
  const groups = [['DRIVER', 'Driver'], ['VEHICLE', 'Truck'], ['TRAILER', 'Trailer']]
    .map(([type, name]) => ({ type, name, checks: result.checked.filter((c) => c.ownerType === type) }))
    .filter((g) => g.checks.length);

  return (
    <Glass sx={{ p: 0, overflow: 'hidden', border: '1px solid', borderColor: alpha(tone, 0.35) }}>
      {/* Verdict */}
      <Box sx={{ p: 2.25, background: `linear-gradient(135deg, ${alpha(tone, 0.14)}, ${alpha(tone, 0.03)} 65%, transparent)`, borderBottom: '1px solid', borderColor: alpha(tone, 0.18) }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ width: 46, height: 46, borderRadius: 3, display: 'grid', placeItems: 'center', color: '#fff', bgcolor: tone, flexShrink: 0, boxShadow: `0 10px 22px -10px ${tone}` }}>
            <Icon sx={{ fontSize: 26 }} />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography sx={{ fontSize: 19, fontWeight: 900, letterSpacing: '-0.01em', lineHeight: 1.15 }}>{look.title}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{look.subtitle}</Typography>
          </Box>
          <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1.3, py: 0.6, borderRadius: 999, color: '#fff', bgcolor: tone, flexShrink: 0 }}>
            {result.eligible ? <CheckCircleIcon sx={{ fontSize: 18 }} /> : <CancelIcon sx={{ fontSize: 18 }} />}
            <Typography sx={{ fontSize: 13, fontWeight: 850 }}>{result.eligible ? 'Ready' : 'Not ready'}</Typography>
          </Stack>
        </Stack>
        <Typography sx={{ mt: 1.5, fontSize: 14, fontWeight: 750 }}>
          {result.eligible
            ? 'The rig can be dispatched on this kind of trip.'
            : `${result.blockers.length} document${result.blockers.length === 1 ? '' : 's'} hold${result.blockers.length === 1 ? 's' : ''} the rig back.`}
        </Typography>
        <Stack direction="row" spacing={1.2} alignItems="center" sx={{ mt: 1 }}>
          <LinearProgress variant="determinate" value={result.checked.length ? (passed / result.checked.length) * 100 : 100} sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: alpha(tone, 0.14), '& .MuiLinearProgress-bar': { bgcolor: tone, borderRadius: 99 } }} />
          <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', flexShrink: 0 }}>{passed}/{result.checked.length} pass</Typography>
        </Stack>
      </Box>

      {/* Every document checked, truck's then trailer's */}
      <Box sx={{ p: 2.25, pt: 1.5 }}>
        {groups.map((group) => (
          <Box key={group.type} sx={{ mt: 1 }}>
            <Typography sx={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase', mb: 0.5 }}>
              {group.name}{owners[group.type]?.reg ? ` · ${owners[group.type].reg}` : ''}
            </Typography>
            <Stack spacing={0.5}>
              {group.checks.map((check) => {
                const ok = check.status === 'OK';
                const blocking = !ok && check.blocksTrip;
                const owner = owners[check.ownerType];
                const doc = owner?.detail?.items?.find((i) => i.typeCode === check.typeCode)?.document || null;
                return (
                  <Stack
                    key={`${check.ownerType}-${check.typeCode}`}
                    direction="row" spacing={1.1} alignItems="center"
                    sx={{ px: 1.1, py: 0.8, borderRadius: 2.25, bgcolor: ok ? 'transparent' : alpha(BAD, 0.06), border: '1px solid', borderColor: ok ? 'transparent' : alpha(BAD, 0.22) }}
                  >
                    {ok ? <CheckCircleIcon sx={{ fontSize: 19, color: GOOD, flexShrink: 0 }} /> : <CancelIcon sx={{ fontSize: 19, color: BAD, flexShrink: 0 }} />}
                    <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap title={check.label}>{check.label || check.typeCode}</Typography>
                    <Typography sx={{ fontSize: 12.5, fontWeight: ok ? 600 : 750, color: ok ? 'text.secondary' : BAD, flexShrink: 0, textAlign: 'right' }}>{reasonText(check)}</Typography>
                    {blocking && owner?.id && (doc
                      ? onRenew && <Button size="small" startIcon={<AutorenewIcon />} onClick={() => onRenew(check.ownerType, owner.id, doc)} sx={{ textTransform: 'none', fontWeight: 750, flexShrink: 0 }}>Renew</Button>
                      : onAdd && <Button size="small" startIcon={<AddIcon />} onClick={() => onAdd(check.ownerType, owner.id, check.typeCode)} sx={{ textTransform: 'none', fontWeight: 750, flexShrink: 0 }}>Add</Button>)}
                  </Stack>
                );
              })}
            </Stack>
          </Box>
        ))}
        {!groups.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1 }}>No document is required for this operation.</Typography>}
      </Box>
    </Glass>
  );
}

/**
 * @param readiness  the server's verdicts, one per operation (null when it could not be worked out)
 * @param truck      { id, reg, detail } — detail is that truck's compliance record
 * @param trailer    { id, reg, detail }
 * @param onRenew    (ownerType, id, document)  — null when the user may not manage documents
 * @param onAdd      (ownerType, id, typeCode)
 */
export default function RigReadiness({ readiness, truck, trailer, driver = null, onRenew, onAdd }) {
  const combined = combinedCounts(truck.detail, trailer.detail, driver?.detail);
  const readyFor = (readiness || []).filter((r) => r.eligible).map((r) => (OPERATION_LOOK[r.operation]?.title || r.label).toLowerCase());
  const tone = !readiness ? '#64748b' : readyFor.length === readiness.length ? GOOD : readyFor.length ? '#f59e0b' : BAD;
  const owners = { VEHICLE: truck, TRAILER: trailer, DRIVER: driver };
  const rules = readiness?.[0];

  return (
    <Box>
      {/* ── The rig ── */}
      <Glass sx={{ p: 2.25, mb: 2 }}>
        <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) auto minmax(0, 1fr) minmax(230px, 0.8fr)' } }}>
          <AssetTile picture={TRACTOR_PICTURE} kind="Truck" reg={truck.reg} detail={truck.detail} empty="Not hooked to a truck" />
          <Stack alignItems="center" spacing={0.4} sx={{ color: trailer.reg && truck.reg ? 'primary.main' : 'text.disabled' }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', border: '2px solid', borderColor: 'currentColor', bgcolor: 'background.paper' }}>
              {trailer.reg && truck.reg ? <LinkIcon /> : <LinkOffIcon />}
            </Box>
            <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{trailer.reg && truck.reg ? 'Coupled' : 'Alone'}</Typography>
          </Stack>
          <AssetTile picture={TRAILER_PICTURE} kind="Trailer" reg={trailer.reg} detail={trailer.detail} empty="No trailer hooked" />
          <Box sx={{ p: 2, borderRadius: 3.5, color: '#fff', background: `linear-gradient(140deg, ${tone}, ${alpha(tone, 0.78)})`, boxShadow: `0 16px 34px -20px ${tone}` }}>
            <Typography sx={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', opacity: 0.9 }}>{driver ? 'Trip compliance' : 'Rig compliance'}</Typography>
            <Typography sx={{ fontSize: 38, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em' }}>{combined.percent}%</Typography>
            <Typography sx={{ fontSize: 12.5, opacity: 0.92 }}>{combined.valid} of {combined.total} documents in date</Typography>
            <Box sx={{ mt: 1.25, pt: 1.25, borderTop: '1px solid rgba(255,255,255,.3)' }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>
                {!readiness ? 'Readiness unavailable' : readyFor.length === readiness.length ? 'Ready for local and transit' : readyFor.length ? `Ready for ${readyFor.join(' and ')} only` : 'Not ready to dispatch'}
              </Typography>
            </Box>
          </Box>
        </Box>
      </Glass>

      {/* ── Local and transit ── */}
      {readiness ? (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, alignItems: 'start' }}>
          {readiness.map((result) => <OperationCard key={result.operation} result={result} owners={owners} onRenew={onRenew} onAdd={onAdd} />)}
        </Box>
      ) : (
        <Alert severity="info" sx={{ borderRadius: 3 }}>Local and transit readiness could not be worked out right now. Try again in a moment.</Alert>
      )}

      {rules && (
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 2, px: 1.5, py: 1.2, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.primary.main, 0.05), color: 'text.secondary' }}>
          <InfoIcon sx={{ fontSize: 18, mt: 0.1, color: 'primary.main' }} />
          <Typography sx={{ fontSize: 12.5 }}>
            Checked the way dispatch checks it: every document that blocks a trip on that operation must be in date with at least {rules.minimumValidityDays} days left
            {rules.requireVerifiedDocuments ? ', and verified' : ''}.
            {!rules.hasTrailer ? ' No trailer is hooked, so only the truck was checked.' : ''}
            {!rules.hasTruck ? ' The trailer is not hooked to a truck, so only the trailer was checked.' : ''}
            {rules.hasDriver ? ` ${driver?.reg || 'The driver'}'s own required documents are checked too.` : " The driver's papers are checked when the trip is dispatched."}
          </Typography>
        </Stack>
      )}
    </Box>
  );
}
