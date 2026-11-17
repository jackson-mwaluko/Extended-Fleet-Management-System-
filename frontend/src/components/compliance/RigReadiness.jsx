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
import { Alert, Box, Button, Stack, Tooltip, Typography } from '@mui/material';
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
import { TRACTOR_PICTURE, TRAILER_PICTURE } from '../dashboard/TruckPicture.jsx';

const GOOD = '#16a34a';
const BAD = '#dc2626';
const AMBER = '#d97706';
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

/** A small ring that fills to a share out of 100. */
function Ring({ value, color, size = 46, stroke = 5, children }) {
  const v = Math.max(0, Math.min(100, Number(value || 0)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(color, 0.15)} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>{children}</Box>
    </Box>
  );
}

/** One side of the rig: its picture, number and how many of its documents are in date. */
function AssetTile({ picture, kind, reg, detail, empty }) {
  if (!reg) {
    return (
      <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5, borderRadius: '16px', border: '1.5px dashed', borderColor: 'divider', color: 'text.secondary', minWidth: 0 }}>
        <LinkOffIcon fontSize="small" />
        <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{empty}</Typography>
      </Stack>
    );
  }
  const counts = combinedCounts(detail);
  const pct = detail ? (detail.compliancePercent ?? counts.percent) : null;
  const color = !detail ? '#64748b' : counts.valid === counts.total ? GOOD : pct >= 80 ? AMBER : BAD;
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ p: 1.25, borderRadius: '16px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), minWidth: 0 }}>
      <Box component="img" src={picture} alt="" aria-hidden sx={{ width: 72, height: 40, objectFit: 'contain', flexShrink: 0 }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase' }}>{kind}</Typography>
        <Typography sx={{ fontSize: 16, fontWeight: 900 }} noWrap>{reg}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{detail ? `${counts.valid}/${counts.total} documents` : 'Loading…'}</Typography>
      </Box>
      {detail && (
        <Ring value={pct} color={color}>
          <Typography sx={{ fontSize: 11.5, fontWeight: 900, color }}>{pct}%</Typography>
        </Ring>
      )}
    </Stack>
  );
}

function OperationCard({ result, owners, onRenew, onAdd }) {
  const look = OPERATION_LOOK[result.operation] || { icon: PlaceIcon, title: result.label, subtitle: '' };
  const Icon = look.icon;
  const tone = result.eligible ? GOOD : BAD;
  const passed = result.checked.filter((c) => c.status === 'OK').length;
  const pct = result.checked.length ? Math.round((passed / result.checked.length) * 100) : 100;
  const groups = [['DRIVER', 'Driver'], ['VEHICLE', 'Truck'], ['TRAILER', 'Trailer']]
    .map(([type, name]) => ({ type, name, checks: result.checked.filter((c) => c.ownerType === type) }))
    .filter((g) => g.checks.length);

  return (
    <Box sx={{ borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: alpha(tone, 0.28), boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', overflow: 'hidden' }}>
      {/* Verdict */}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.75, background: `linear-gradient(135deg, ${alpha(tone, 0.1)}, transparent 70%)` }}>
        <Ring value={pct} color={tone} size={52} stroke={5}>
          <Icon sx={{ fontSize: 22, color: tone }} />
        </Ring>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography sx={{ fontSize: 17, fontWeight: 900, letterSpacing: '-0.01em' }}>{look.title}</Typography>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1, py: 0.25, borderRadius: 999, color: '#fff', bgcolor: tone }}>
              {result.eligible ? <CheckCircleIcon sx={{ fontSize: 15 }} /> : <CancelIcon sx={{ fontSize: 15 }} />}
              <Typography sx={{ fontSize: 12, fontWeight: 850 }}>{result.eligible ? 'Ready' : 'Not ready'}</Typography>
            </Stack>
          </Stack>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>
            {result.eligible
              ? 'The rig can be dispatched on this kind of trip.'
              : `${result.blockers.length} document${result.blockers.length === 1 ? '' : 's'} hold${result.blockers.length === 1 ? 's' : ''} the rig back.`}
          </Typography>
        </Box>
        <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', flexShrink: 0 }}>{passed}/{result.checked.length} pass</Typography>
      </Stack>

      {/* Per owner: what holds it (rows, with Renew / Add), then what is fine (chips) */}
      <Box sx={{ px: 1.75, pb: 1.75 }}>
        {groups.map((group) => {
          const held = group.checks.filter((c) => c.status !== 'OK');
          const fine = group.checks.filter((c) => c.status === 'OK');
          return (
            <Box key={group.type} sx={{ mt: 1.25 }}>
              <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase', mb: 0.6 }}>
                {group.name}{owners[group.type]?.reg ? ` · ${owners[group.type].reg}` : ''}
              </Typography>
              <Stack spacing={0.6}>
                {held.map((check) => {
                  const owner = owners[check.ownerType];
                  const doc = owner?.detail?.items?.find((i) => i.typeCode === check.typeCode)?.document || null;
                  const blocking = check.blocksTrip;
                  return (
                    <Stack key={`${check.ownerType}-${check.typeCode}`} direction="row" spacing={1} alignItems="center"
                      sx={{ px: 1.1, py: 0.7, borderRadius: '12px', bgcolor: alpha(BAD, 0.06), border: '1px solid', borderColor: alpha(BAD, 0.22) }}>
                      <CancelIcon sx={{ fontSize: 18, color: BAD, flexShrink: 0 }} />
                      <Typography sx={{ fontSize: 13.5, fontWeight: 800, flex: 1, minWidth: 0 }} noWrap title={check.label}>{check.label || check.typeCode}</Typography>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: BAD, flexShrink: 0, textAlign: 'right' }}>{reasonText(check)}</Typography>
                      {blocking && owner?.id && (doc
                        ? onRenew && <Button size="small" variant="contained" disableElevation startIcon={<AutorenewIcon />} onClick={() => onRenew(check.ownerType, owner.id, doc)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 99, height: 28, bgcolor: BAD, '&:hover': { bgcolor: '#b91c1c' }, flexShrink: 0 }}>Renew</Button>
                        : onAdd && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => onAdd(check.ownerType, owner.id, check.typeCode)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 99, height: 28, bgcolor: BAD, '&:hover': { bgcolor: '#b91c1c' }, flexShrink: 0 }}>Add</Button>)}
                    </Stack>
                  );
                })}
                {fine.length > 0 && (
                  <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
                    {fine.map((check) => (
                      <Tooltip key={`${check.ownerType}-${check.typeCode}`} title={reasonText(check)}>
                        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.4, borderRadius: 99, fontSize: 12.5, fontWeight: 750, color: '#15803d', bgcolor: alpha(GOOD, 0.09), border: '1px solid', borderColor: alpha(GOOD, 0.2) }}>
                          <CheckCircleIcon sx={{ fontSize: 15 }} />{check.label || check.typeCode}
                          {check.daysLeft != null && <Box component="span" sx={{ fontWeight: 650, color: 'text.secondary' }}>· {check.daysLeft}d</Box>}
                        </Box>
                      </Tooltip>
                    ))}
                  </Stack>
                )}
              </Stack>
            </Box>
          );
        })}
        {!groups.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1.25 }}>No document is required for this operation.</Typography>}
      </Box>
    </Box>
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
  const tone = !readiness ? '#64748b' : readyFor.length === readiness.length ? GOOD : readyFor.length ? AMBER : BAD;
  const owners = { VEHICLE: truck, TRAILER: trailer, DRIVER: driver };
  const rules = readiness?.[0];
  const coupled = Boolean(trailer.reg && truck.reg);

  return (
    <Box>
      {/* ── The rig, in one slim strip ── */}
      <Box sx={{ p: 1.5, mb: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' }}>
        <Box sx={{ display: 'grid', gap: 1.25, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) auto minmax(0, 1fr) minmax(250px, 0.9fr)' } }}>
          <AssetTile picture={TRACTOR_PICTURE} kind="Truck" reg={truck.reg} detail={truck.detail} empty="Not hooked to a truck" />
          <Stack alignItems="center" spacing={0.25} sx={{ color: coupled ? 'primary.main' : 'text.disabled' }}>
            <Box sx={{ width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(coupled ? t.palette.primary.main : t.palette.text.primary, 0.08) }}>
              {coupled ? <LinkIcon sx={{ fontSize: 18 }} /> : <LinkOffIcon sx={{ fontSize: 18 }} />}
            </Box>
            <Typography sx={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{coupled ? 'Coupled' : 'Alone'}</Typography>
          </Stack>
          <AssetTile picture={TRAILER_PICTURE} kind="Trailer" reg={trailer.reg} detail={trailer.detail} empty="No trailer hooked" />
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '16px', bgcolor: alpha(tone, 0.09), border: '1px solid', borderColor: alpha(tone, 0.25) }}>
            <Ring value={combined.percent} color={tone} size={56} stroke={6}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 900, color: tone }}>{combined.percent}%</Typography>
            </Ring>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'text.secondary' }}>{driver ? 'Trip compliance' : 'Rig compliance'}</Typography>
              <Typography sx={{ fontSize: 14.5, fontWeight: 900, color: tone, lineHeight: 1.25 }}>
                {!readiness ? 'Readiness unavailable' : readyFor.length === readiness.length ? 'Ready for local and transit' : readyFor.length ? `Ready for ${readyFor.join(' and ')} only` : 'Not ready to dispatch'}
              </Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{combined.valid} of {combined.total} documents in date</Typography>
            </Box>
          </Stack>
        </Box>
      </Box>

      {/* ── Local and transit ── */}
      {readiness ? (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, alignItems: 'start' }}>
          {readiness.map((result) => <OperationCard key={result.operation} result={result} owners={owners} onRenew={onRenew} onAdd={onAdd} />)}
        </Box>
      ) : (
        <Alert severity="info" sx={{ borderRadius: '14px' }}>Local and transit readiness could not be worked out right now. Try again in a moment.</Alert>
      )}

      {rules && (
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 2, px: 1.5, py: 1.1, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), color: 'text.secondary' }}>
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
