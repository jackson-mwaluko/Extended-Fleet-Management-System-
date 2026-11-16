/*
 * Panels for the SHEQ command centre.
 *
 * SHEQ has no single "score" the system can stand behind — the rate metrics
 * need exposure hours nobody records yet — so nothing here invents one. The
 * gauge shows the share of open cases that are on track, which is defined and
 * countable, and every tick on the truck is a plain yes/no about something
 * that is counted on the server.
 */

import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Box, Stack, Tooltip, Typography, alpha } from '@mui/material';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import SchoolRoundedIcon from '@mui/icons-material/SchoolRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import PriorityHighRoundedIcon from '@mui/icons-material/PriorityHighRounded';
import { Glass, StatusPill, useDeck } from './commandUi.jsx';
import TruckPicture from './TruckPicture.jsx';
import { useRotationMs } from '../../utils/dashboardRotation.js';
import { MoreLink, SectionTitle, randomOther } from './journeyDeck.jsx';
import { STATUS, componentByCode } from '../fleet/truckComponents.js';

// The 3D truck only downloads when a truck with reported parts is on the card.
const Truck3DViewer = lazy(() => import('../fleet/Truck3DViewer.jsx'));


/* ────────────────────────────────────────────────────────────────────────── */
/* Operational safety status — the truck                                       */
/* ────────────────────────────────────────────────────────────────────────── */

/** The four SHEQ checks as ringed badges, ticked or flagged. */
function CheckBadges({ checks }) {
  const d = useDeck();
  return (
    <>
      {checks.map((check, index) => {
        const color = d.tone(check.ok ? 'success' : 'error');
        return (
          <Tooltip key={check.label} title={check.ok ? `${check.label} — clear` : `${check.label} — ${check.problem}`}>
            <Box
              component={check.onClick ? 'button' : 'div'}
              type={check.onClick ? 'button' : undefined}
              onClick={check.onClick}
              sx={{
                all: check.onClick ? 'unset' : undefined, cursor: check.onClick ? 'pointer' : 'default',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', minWidth: 0,
                animation: 'sheqPop .4s ease both', animationDelay: `${100 + index * 80}ms`,
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                '&:hover .ring': { transform: 'scale(1.06)' }, ...d.focus,
              }}
            >
              <Box className="ring" sx={{
                position: 'relative', width: 'clamp(30px, 42%, 46px)', aspectRatio: '1', borderRadius: '50%',
                display: 'grid', placeItems: 'center', bgcolor: '#fff',
                border: `2px solid ${alpha(color, 0.55)}`, color, transition: 'transform .15s ease',
              }}
              >
                <check.icon sx={{ fontSize: 'clamp(15px, 1.6vw, 22px)' }} />
                <Box sx={{
                  position: 'absolute', right: -3, bottom: -3, width: 15, height: 15, borderRadius: '50%',
                  display: 'grid', placeItems: 'center', bgcolor: color, color: '#fff', border: '2px solid #fff',
                }}
                >
                  {check.ok ? <CheckRoundedIcon sx={{ fontSize: 9 }} /> : <PriorityHighRoundedIcon sx={{ fontSize: 9 }} />}
                </Box>
              </Box>
              <Typography sx={{ fontSize: d.fs(9.5), fontWeight: 700, lineHeight: 1.1, color: '#0f172a', textAlign: 'center' }}>
                {check.label}
              </Typography>
              {!check.ok && (
                <Typography sx={{ fontSize: d.fs(8.5), fontWeight: 800, lineHeight: 1, color, textAlign: 'center' }} noWrap>
                  {check.problem}
                </Typography>
              )}
            </Box>
          </Tooltip>
        );
      })}
    </>
  );
}

/**
 * The SHEQ truck card.
 *
 * @param {{ label: string, icon: any, ok: boolean, problem?: string, onClick?: () => void }[]} checks
 * The remaining props are slots the rotating card fills in: a heading on the
 * trailer, a toolbar above the truck, a caption below it, and a key that
 * replays the entrance when the truck changes. With `media` (the 3D truck, for
 * a truck with reported parts) the picture is replaced by it and the four
 * checks sit in a row beneath it instead.
 */
export function SafetyStatusHero({ checks = [], heading, pill, toolbar, caption, animKey, onOpen, openLabel = 'Open', media }) {
  const d = useDeck();
  const clear = checks.length > 0 && checks.every((c) => c.ok);
  return (
    <Glass sx={{
      p: 0, height: '100%', display: 'flex', flexDirection: 'column',
      background: `linear-gradient(135deg, ${d.t.palette.background.paper} 55%, ${alpha(d.navy, d.dark ? 0.2 : 0.08)})`,
    }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: { xs: 1.8, md: 2.2 }, pt: 1.6 }}>
        <Typography sx={{ fontWeight: 700, fontSize: d.fs(15), letterSpacing: '-0.02em' }}>Operational Safety Status</Typography>
        {pill || (
          <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: clear ? 'success.main' : 'warning.main' }}>
            {clear ? 'All clear' : `${checks.filter((c) => !c.ok).length} to look at`}
          </Typography>
        )}
      </Stack>
      {toolbar}

      {media ? (
        <Box sx={{ px: { xs: 1.2, md: 1.6 }, pt: 1 }}>
          {heading && (
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ px: 0.6, mb: 0.6 }}>
              <Typography noWrap sx={{ fontSize: d.fs(13), fontWeight: 800, letterSpacing: '-0.02em' }}>{heading}</Typography>
              {onOpen && <MoreLink label={openLabel} onClick={onOpen} />}
            </Stack>
          )}
          {media}
          <Box key={animKey} sx={{
            display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, checks.length)}, minmax(0, 1fr))`, gap: 1, py: 1.2,
            '@keyframes sheqPop': { from: { opacity: 0, transform: 'scale(.8)' }, to: { opacity: 1, transform: 'none' } },
          }}
          >
            <CheckBadges checks={checks} />
          </Box>
        </Box>
      ) : (
      <Box
        component={onOpen ? 'button' : 'div'}
        type={onOpen ? 'button' : undefined}
        onClick={onOpen}
        sx={{
          all: onOpen ? 'unset' : undefined, cursor: onOpen ? 'pointer' : 'default', display: 'block',
          width: '100%', my: 'auto', ...d.focus,
        }}
      >
        {/* The truck number and the four checks, painted on the container's side. */}
        <TruckPicture dark={d.dark}>
        <Box sx={{ width: '100%', height: '100%', p: '2.5% 3%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
        {heading && (
          <Typography key={`h-${animKey}`} noWrap sx={{
            textAlign: 'center',
            fontSize: d.fs(12.5), fontWeight: 800, letterSpacing: '-0.02em', color: '#0f172a',
            '@keyframes sheqHead': { from: { opacity: 0, transform: 'translateX(20px)' }, to: { opacity: 1, transform: 'none' } },
            animation: 'sheqHead .4s ease both', '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
          >
            {heading}
          </Typography>
        )}
        <Box key={animKey} sx={{
          flex: 1, minHeight: 0,
          display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, checks.length)}, minmax(0, 1fr))`,
          alignItems: 'center', gap: '2%',
          '@keyframes sheqPop': { from: { opacity: 0, transform: 'scale(.8)' }, to: { opacity: 1, transform: 'none' } },
        }}
        >
          <CheckBadges checks={checks} />
        </Box>
        </Box>
        </TruckPicture>
      </Box>
      )}
      {caption}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Performance — a gauge and the rates behind it                               */
/* ────────────────────────────────────────────────────────────────────────── */

export function PerformanceGauge({ title, percent, caption, note, rows = [] }) {
  const d = useDeck();
  const known = percent != null;
  const value = known ? Math.max(0, Math.min(100, percent)) : 0;
  const tone = !known ? 'info' : value >= 90 ? 'primary' : value >= 70 ? 'warning' : 'error';
  const color = d.tone(tone);
  // A 270° arc, open at the bottom.
  const size = 132; const stroke = 12; const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const arc = c * 0.75;

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle>{title}</SectionTitle>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
        <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
          <svg width={size} height={size} style={{ transform: 'rotate(135deg)' }} aria-hidden>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(d.t.palette.text.primary, 0.09)} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
            {value > 0 && (
              <circle
                cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
                strokeDasharray={`${(arc * value) / 100} ${c}`} style={{ transition: 'stroke-dasharray .7s ease' }}
              />
            )}
          </svg>
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(26), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1 }}>{known ? `${value}%` : '—'}</Typography>
              <Typography sx={{ fontSize: d.fs(10.5), color: 'text.secondary', mt: 0.3 }}>{caption}</Typography>
            </Box>
          </Box>
        </Box>
        <Stack spacing={1.1} sx={{ flex: 1, minWidth: 0, width: '100%' }}>
          {rows.map((row) => {
            const rowKnown = row.percent != null;
            const rowTone = !rowKnown ? 'info' : row.percent >= 90 ? 'primary' : row.percent >= 70 ? 'warning' : 'error';
            return (
              <Stack key={row.label} direction="row" alignItems="center" spacing={1}>
                {row.icon && <row.icon sx={{ fontSize: 16, color: 'primary.main', flexShrink: 0 }} />}
                <Tooltip title={row.detail || row.label}>
                  <Typography sx={{ fontSize: d.fs(12), width: '42%', flexShrink: 0 }} noWrap>{row.label}</Typography>
                </Tooltip>
                <Box sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.07), overflow: 'hidden' }}>
                  <Box sx={{ width: `${rowKnown ? row.percent : 0}%`, height: '100%', borderRadius: 99, bgcolor: d.tone(rowTone), transition: 'width .5s ease' }} />
                </Box>
                <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, width: 36, textAlign: 'right', flexShrink: 0 }}>
                  {rowKnown ? `${row.percent}%` : '—'}
                </Typography>
              </Stack>
            );
          })}
        </Stack>
      </Stack>
      {note && <Typography sx={{ mt: 1.4, fontSize: d.fs(11), color: 'text.secondary' }}>{note}</Typography>}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Risk matrix                                                                 */
/* ────────────────────────────────────────────────────────────────────────── */

const LIKELIHOOD = ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost Certain'];
const IMPACT = ['Insignificant', 'Minor', 'Moderate', 'Major', 'Extreme'];
const band = (score) => (score >= 15 ? '#ef4444' : score >= 8 ? '#f59e0b' : score >= 4 ? '#eab308' : '#22c55e');

/** @param {{ total: number, cells: number[][] }} matrix cells[impact - 1][likelihood - 1] */
export function RiskMatrix({ matrix, onViewAll }) {
  const d = useDeck();
  const cells = matrix?.cells || [];
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onViewAll ? <MoreLink label="Register" onClick={onViewAll} /> : null}>
        Risk Matrix
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>
          (Open Risks{matrix ? ` · ${matrix.total}` : ''})
        </Box>
      </SectionTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(64px, 0.9fr) repeat(5, minmax(0, 1fr))', gap: '3px', alignItems: 'center' }}>
        <Typography sx={{ fontSize: d.fs(9.5), color: 'text.secondary', fontWeight: 700 }}>Impact ↓ · Likelihood →</Typography>
        {LIKELIHOOD.map((label) => (
          <Typography key={label} sx={{ fontSize: d.fs(9.5), fontWeight: 700, textAlign: 'center', lineHeight: 1.1 }}>{label}</Typography>
        ))}
        {[4, 3, 2, 1, 0].map((impact) => [
          <Typography key={`label-${impact}`} sx={{ fontSize: d.fs(10.5), fontWeight: 700 }} noWrap>{IMPACT[impact]}</Typography>,
          ...[0, 1, 2, 3, 4].map((likelihood) => {
            const count = cells[impact]?.[likelihood] || 0;
            const color = band((impact + 1) * (likelihood + 1));
            return (
              <Tooltip key={`${impact}-${likelihood}`} title={`${IMPACT[impact]} impact · ${LIKELIHOOD[likelihood]} · ${count} open risk${count === 1 ? '' : 's'}`}>
                <Box sx={{
                  height: 26, borderRadius: '6px', display: 'grid', placeItems: 'center',
                  bgcolor: alpha(color, count ? 0.85 : d.dark ? 0.16 : 0.2),
                  color: count ? '#fff' : alpha(d.t.palette.text.primary, 0.45),
                  fontSize: d.fs(11.5), fontWeight: count ? 800 : 600,
                }}
                >
                  {count}
                </Box>
              </Tooltip>
            );
          }),
        ])}
      </Box>
      {matrix && !matrix.total && (
        <Typography sx={{ mt: 1.2, fontSize: d.fs(11.5), color: 'text.secondary' }}>No open risk assessments are on the register.</Typography>
      )}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Lists                                                                       */
/* ────────────────────────────────────────────────────────────────────────── */

export function Chip({ children, color }) {
  const d = useDeck();
  return (
    <Box component="span" sx={{
      display: 'inline-block', px: 0.9, py: 0.15, borderRadius: 999, whiteSpace: 'nowrap',
      fontSize: d.fs(10.5), fontWeight: 800, color, bgcolor: alpha(color, 0.14),
    }}
    >
      {children}
    </Box>
  );
}

/**
 * A titled list of clickable rows: `lead` on the left, `chip` on the right.
 * Used for incidents, inspections and follow-ups so the three read as a set.
 */
export function RowList({ title, note, rows = [], empty, onViewAll, viewAllLabel = 'View All' }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onViewAll ? <MoreLink label={viewAllLabel} onClick={onViewAll} /> : null}>
        {title}
        {note && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>{note}</Box>}
      </SectionTitle>
      {!rows.length ? (
        <Typography sx={{ py: 2, color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>{empty}</Typography>
      ) : rows.map((row) => (
        <Box
          key={row.key}
          component={row.onClick ? 'button' : 'div'}
          type={row.onClick ? 'button' : undefined}
          onClick={row.onClick}
          sx={{
            all: row.onClick ? 'unset' : undefined, boxSizing: 'border-box', width: '100%',
            cursor: row.onClick ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center', gap: 1, py: 0.8,
            borderBottom: `1px dashed ${alpha(d.t.palette.text.primary, 0.07)}`,
            '&:last-of-type': { borderBottom: 0 },
            '&:hover': row.onClick ? { bgcolor: alpha(d.navy, 0.04) } : undefined, ...d.focus,
          }}
        >
          {row.icon && <row.icon sx={{ fontSize: 17, color: row.iconColor || 'primary.main', flexShrink: 0 }} />}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 600 }} noWrap title={row.lead}>{row.lead}</Typography>
            {row.sub && <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }} noWrap title={row.sub}>{row.sub}</Typography>}
          </Box>
          {row.aside && <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary', flexShrink: 0 }}>{row.aside}</Typography>}
          {row.chip}
        </Box>
      ))}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Days without an injury                                                      */
/* ────────────────────────────────────────────────────────────────────────── */

const DAY_MS = 24 * 60 * 60 * 1000;
const longDate = (value) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * How long since somebody was last hurt.
 *
 * With no injury on record the count runs from the first case ever logged —
 * as far back as the system can vouch for — and says so. With no cases at all
 * there is nothing to count from, and the card does not pretend otherwise.
 */
export function daysSafe(safety, now = Date.now()) {
  const from = safety?.lastInjuryAt || safety?.recordsSince;
  if (!from) return { days: null, note: 'No SHEQ cases have been recorded yet.' };
  const days = Math.max(0, Math.floor((now - new Date(from).getTime()) / DAY_MS));
  return safety.lastInjuryAt
    ? { days, note: `Last injury reported ${longDate(safety.lastInjuryAt)}` }
    : { days, note: `No injury on record since ${longDate(safety.recordsSince)}` };
}

export function DaysSafeCard({ safety, injuries = 0, nearMisses = 0, onOpen }) {
  const d = useDeck();
  const { days, note } = daysSafe(safety);
  const color = d.tone(days == null ? 'info' : days >= 30 ? 'success' : days >= 7 ? 'warning' : 'error');
  return (
    <Glass sx={{
      p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column',
      background: `linear-gradient(160deg, ${alpha(color, d.dark ? 0.2 : 0.1)}, ${d.t.palette.background.paper} 60%)`,
    }}
    >
      <SectionTitle action={onOpen ? <MoreLink label="Cases" onClick={onOpen} /> : null}>Days Without an Injury</SectionTitle>
      <Stack direction="row" alignItems="baseline" spacing={1} sx={{ flex: 1 }}>
        <Typography sx={{ fontSize: d.fs(54), fontWeight: 800, letterSpacing: '-0.05em', lineHeight: 1, color }}>
          {days == null ? '—' : days}
        </Typography>
        <Typography sx={{ fontSize: d.fs(13), fontWeight: 700, color: 'text.secondary' }}>{days === 1 ? 'day' : 'days'}</Typography>
      </Stack>
      <Typography sx={{ mt: 0.8, fontSize: d.fs(12), color: 'text.secondary' }}>{note}</Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 1.2 }}>
        {[['Injuries in all', injuries, 'error'], ['Near misses', nearMisses, 'warning']].map(([label, value, tone]) => (
          <Box key={label} sx={{ flex: 1, p: 1, borderRadius: '12px', bgcolor: alpha(d.t.palette.text.primary, 0.04) }}>
            <Typography sx={{ fontSize: d.fs(17), fontWeight: 800, lineHeight: 1.1, color: Number(value) > 0 ? `${tone}.main` : 'text.primary' }}>{value}</Typography>
            <Typography sx={{ fontSize: d.fs(10.5), color: 'text.secondary' }}>{label}</Typography>
          </Box>
        ))}
      </Stack>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* A pipeline: the same trucks, step by step                                   */
/* ────────────────────────────────────────────────────────────────────────── */

/** @param {{ label: string, value: number, tone?: string, hint?: string }[]} steps */
export function Pipeline({ title, steps = [], onOpen, linkLabel = 'Open', footnote }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <SectionTitle action={onOpen ? <MoreLink label={linkLabel} onClick={onOpen} /> : null}>{title}</SectionTitle>
      <Stack spacing={0.7} sx={{ flex: 1, justifyContent: 'center' }}>
        {steps.map((step, index) => {
          const raised = Number(step.value) > 0;
          const color = d.tone(raised ? step.tone || 'info' : 'info');
          return (
            <Tooltip key={step.label} title={step.hint || step.label}>
              <Stack direction="row" alignItems="center" spacing={1.1} sx={{
                p: 0.9, borderRadius: '12px', bgcolor: alpha(color, raised ? 0.1 : 0.04),
                borderLeft: `3px solid ${alpha(color, raised ? 0.9 : 0.25)}`,
              }}
              >
                <Box sx={{
                  width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  fontSize: d.fs(10.5), fontWeight: 800, color, bgcolor: alpha(color, 0.16),
                }}
                >
                  {index + 1}
                </Box>
                <Typography sx={{ flex: 1, fontSize: d.fs(12.5), fontWeight: 600, minWidth: 0 }} noWrap>{step.label}</Typography>
                <Typography sx={{ fontSize: d.fs(17), fontWeight: 800, letterSpacing: '-0.03em', color: raised ? color : 'text.disabled' }}>{step.value}</Typography>
              </Stack>
            </Tooltip>
          );
        })}
      </Stack>
      {footnote && <Typography sx={{ mt: 1.1, fontSize: d.fs(11), color: 'text.secondary' }}>{footnote}</Typography>}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The rotating truck                                                          */
/* ────────────────────────────────────────────────────────────────────────── */

export const SAFETY_CATEGORIES = [
  { key: 'DEFECTS', label: 'Not in order', tone: 'error', to: '/sheq/post-trip-reviews' },
  { key: 'HOLD', label: 'On hold', tone: 'error', to: '/sheq/fleet-safety' },
  { key: 'PARTS', label: 'Part reported', tone: 'error', to: null },
  { key: 'AWAITING_TEST', label: 'Awaiting test', tone: 'warning', to: '/sheq/workshop-releases' },
  { key: 'HIGH_RISK', label: 'High risk', tone: 'warning', to: '/sheq/fleet-safety' },
  { key: 'TRAINING', label: 'Training expired', tone: 'warning', to: '/sheq/assurance' },
  { key: 'CLEAR', label: 'Clear', tone: 'success', to: null },
];

const CHECKS = [
  ['postTrip', 'Post-trip check', HealthAndSafetyRoundedIcon],
  ['hold', 'SHEQ hold', LocalShippingRoundedIcon],
  ['training', 'Driver training', SchoolRoundedIcon],
  ['cases', 'Open cases', ReportProblemRoundedIcon],
];

/**
 * One real truck at a time, with its driver and its four SHEQ checks. It
 * lands on a random truck and moves to another every `rotateMs`; the chips
 * narrow it to one kind of concern. With no trucks to show it falls back to
 * the fleet-wide checks, so the card is never empty.
 */
/** A truck's reported parts, worst first, with their names. */
export function reportedParts(item) {
  const order = ['CRITICAL', 'WARNING', 'UNDER_REPAIR'];
  return Object.entries(item?.parts || {})
    .map(([code, state]) => ({ code, status: state.status, name: componentByCode(code)?.name || code.replace(/_/g, ' ').toLowerCase() }))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
}

/**
 * Where to go for a truck on the card, without a stop on the way: a truck with
 * a SHEQ case behind it (on hold, a reported part, a high-risk journey) opens
 * that case; a clear truck opens its full truck page; anything else (a
 * post-trip checklist to review, a job awaiting its test) opens the SHEQ
 * screen where that is done.
 */
export function spotlightLink(item, category) {
  if (item?.caseId) return `/sheq/cases/${item.caseId}`;
  if (!item || item.category === 'CLEAR' || !category?.to) return `/fleet/vehicles/${item?.vehicleId}`;
  return category.to;
}

/** A part clicked on the 3D truck: the case it was reported in, else the truck's own link. */
export function partLink(item, part, category) {
  const reportId = part ? item?.parts?.[part.code]?.reportId : null;
  return reportId ? `/sheq/cases/${reportId}` : spotlightLink(item, category);
}

/**
 * Which trucks "All" rotates through: the ones with something wrong come first
 * and are the only ones shown while there are any; clear trucks fill the card
 * on a quiet day, and are always one chip away.
 */
export function spotlightList(all = [], filter = 'ALL') {
  if (filter !== 'ALL') return all.filter((item) => item.category === filter);
  const flagged = all.filter((item) => item.category !== 'CLEAR');
  return flagged.length ? flagged : all;
}

export function SafetySpotlight({ spotlight, fallbackChecks = [], onNavigate, rotateMs: rotateOverride }) {
  const d = useDeck();
  // The admin's time for the SHEQ card (Settings → Dashboard truck rotation).
  const configuredMs = useRotationMs('sheq');
  const rotateMs = rotateOverride ?? configuredMs;
  const all = spotlight?.items || [];
  const [filter, setFilter] = useState('ALL');
  const [step, setStep] = useState(() => Math.floor(Math.random() * 100000));
  const list = useMemo(() => spotlightList(all, filter), [all, filter]);
  const item = list.length ? list[step % list.length] : null;
  const advance = () => setStep((n) => randomOther(n % Math.max(1, list.length), list.length));

  useEffect(() => {
    if (!rotateMs || list.length < 2) return undefined;
    const id = window.setInterval(advance, rotateMs);
    return () => window.clearInterval(id);
  }, [rotateMs, list.length, filter, step]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item && filter === 'ALL') return <SafetyStatusHero checks={fallbackChecks} />;

  const category = SAFETY_CATEGORIES.find((c) => c.key === item?.category);
  const counts = spotlight?.counts || {};
  const parts = reportedParts(item);
  const chips = [{ key: 'ALL', label: 'All', tone: 'primary' },
    ...SAFETY_CATEGORIES.filter((c) => Number(counts[c.key]) > 0).map((c) => ({ ...c, count: counts[c.key] }))];

  return (
    <SafetyStatusHero
      animKey={item?.vehicleId || 'none'}
      heading={item ? `${item.truck} · ${item.driver || 'No driver assigned'}` : 'No trucks of this kind'}
      pill={category ? <StatusPill label={category.label} tone={category.tone} pulse={category.tone === 'error'} /> : null}
      onOpen={item && onNavigate ? () => onNavigate(spotlightLink(item, category)) : undefined}
      openLabel={item?.caseId ? 'Open SHEQ case' : 'Open truck'}
      media={parts.length ? (
        <Suspense fallback={<Box sx={{ height: 260, borderRadius: 3, bgcolor: alpha(d.navy, 0.05) }} />}>
          <Truck3DViewer
            truckNumber={item.truck}
            componentStates={item.parts}
            onSelectComponent={(part) => onNavigate?.(partLink(item, part, category))}
            height={260}
            startOrbit="32deg 76deg 19m"
            showViews={false}
            showControls={false}
            showExterior={false}
          />
        </Suspense>
      ) : null}
      checks={item ? CHECKS.map(([key, label, icon]) => ({
        label, icon, ok: Boolean(item.checks?.[key]?.ok), problem: item.checks?.[key]?.text,
      })) : []}
      toolbar={(
        <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: { xs: 1.8, md: 2.2 }, pt: 1 }}>
          {chips.map((chip) => {
            const active = filter === chip.key;
            const color = d.tone(chip.tone);
            return (
              <Box
                key={chip.key}
                component="button"
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(chip.key)}
                sx={{
                  all: 'unset', cursor: 'pointer', px: 1.1, py: 0.35, borderRadius: 999,
                  fontSize: d.fs(11), fontWeight: 700,
                  color: active ? color : 'text.secondary',
                  bgcolor: active ? alpha(color, 0.16) : alpha(d.t.palette.text.primary, 0.05), ...d.focus,
                }}
              >
                {chip.label}{chip.count != null ? ` ${chip.count}` : ''}
              </Box>
            );
          })}
          <Box sx={{ flex: 1 }} />
          {list.length > 1 && (
            <Box
              component="button"
              type="button"
              aria-label="Show another truck"
              onClick={advance}
              sx={{
                all: 'unset', cursor: 'pointer', px: 1.1, py: 0.35, borderRadius: 999,
                fontSize: d.fs(11), fontWeight: 700, color: 'primary.main',
                bgcolor: alpha(d.navy, 0.08), '&:hover': { bgcolor: alpha(d.navy, 0.16) }, ...d.focus,
              }}
            >
              Another →
            </Box>
          )}
        </Stack>
      )}
      caption={(
        <Typography sx={{ px: { xs: 1.8, md: 2.2 }, pb: 1.6, fontSize: d.fs(11.5), color: 'text.secondary' }}>
          {item ? item.reason : 'Pick another filter to see more trucks.'}
          {parts.length > 0 && (
            <Box component="span" sx={{ display: 'block', mt: 0.4 }}>
              {parts.map((part, i) => (
                <Box component="span" key={part.code} sx={{ fontWeight: 700, color: STATUS[part.status].hex }}>
                  {i ? ', ' : ''}{part.name} ({STATUS[part.status].label.toLowerCase()})
                </Box>
              ))}
              <Box component="span"> — click the truck to open its SHEQ case.</Box>
            </Box>
          )}
          {item && list.length > 1 && rotateMs ? ` Shows another truck, picked at random, every ${Math.round(rotateMs / 1000)} seconds.` : ''}
        </Typography>
      )}
    />
  );
}
