/*
 * The compliance dashboard's panels.
 *
 * Everything here is drawn from /fleet/compliance/dashboard — the same scan
 * the registers and the dispatch gate use — so a truck that reads "Expired"
 * on this page is a truck the gate will also refuse. The numbers are derived
 * in `complianceFigures` below, in one place, so the tiles, the donut and the
 * tables can never disagree with each other.
 *
 * The one thing the server does not keep is history, so the trend panel says
 * "Coming soon" rather than drawing a line it cannot stand behind.
 */

import { useEffect, useMemo, useState } from 'react';
import { Box, Stack, Tooltip, Typography, alpha } from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import { Glass, StatusPill, useDeck } from './commandUi.jsx';
import TruckPicture from './TruckPicture.jsx';
import { useRotationMs } from '../../utils/dashboardRotation.js';
import { MoreLink, SectionTitle, randomOther } from './journeyDeck.jsx';

export { randomOther };


const ITEM_STATUS = {
  VALID: { label: 'Valid', tone: 'success' },
  EXPIRING: { label: 'Expiring', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'error' },
  MISSING: { label: 'Missing', tone: 'error' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  UNVERIFIED: { label: 'Unverified', tone: 'info' },
  NOT_RECORDED: { label: 'Not recorded', tone: 'info' },
};
const PROBLEM_ORDER = ['EXPIRED', 'MISSING', 'REJECTED', 'EXPIRING', 'UNVERIFIED', 'VALID', 'NOT_RECORDED'];
const NON_COMPLIANT = new Set(['EXPIRED', 'MISSING', 'REJECTED']);

const fmtDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  : '—');
const ownerWord = (type) => (type === 'TRAILER' ? 'Trailer' : type === 'DRIVER' ? 'Driver' : 'Truck');
const ownerName = (row) => (row.ownerType === 'DRIVER' ? `Driver: ${row.registrationNumber || '—'}` : row.registrationNumber || '—');
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);

/**
 * Every figure the dashboard shows, worked out once.
 *
 * A document that is expiring is still in date today, so it counts as valid
 * in the per-category bars; the asset it belongs to is shown as "Expiring",
 * which is the warning that matters.
 */
export function complianceFigures(dashboard) {
  const summary = dashboard?.summary || {};
  const trucks = dashboard?.trucks || [];
  const trailers = dashboard?.trailers || [];
  const drivers = dashboard?.drivers || [];
  const assets = [...trucks, ...trailers, ...drivers];

  const owner = (rows, fallback) => {
    const total = fallback?.total ?? rows.length;
    const compliant = fallback?.compliant ?? rows.filter((r) => r.overallStatus === 'COMPLIANT').length;
    return { total, compliant, percent: pct(compliant, total) };
  };

  const categories = new Map();
  let documentsValid = 0;
  for (const asset of assets) {
    for (const item of asset.items || []) {
      if (item.status === 'NOT_RECORDED') continue;
      const key = item.label || item.kind;
      if (!key) continue;
      if (!categories.has(key)) categories.set(key, { label: key, total: 0, inDate: 0 });
      const bucket = categories.get(key);
      bucket.total++;
      if (item.status === 'VALID' || item.status === 'EXPIRING') { bucket.inDate++; documentsValid++; }
    }
  }

  const upcoming = dashboard?.upcoming || [];
  const overdue = [
    ...upcoming.filter((row) => row.daysLeft != null && row.daysLeft < 0)
      .map((row) => ({ ...row, issue: `${row.label} expired`, state: 'Overdue', daysOverdue: Math.abs(row.daysLeft) })),
    ...(dashboard?.missing || []).map((row) => ({ ...row, issue: `${row.label} missing`, state: 'Missing', daysOverdue: null })),
    ...(dashboard?.rejected || []).map((row) => ({ ...row, issue: `${row.label} rejected`, state: 'Rejected', daysOverdue: null })),
  ].sort((a, b) => (b.daysOverdue ?? -1) - (a.daysOverdue ?? -1));

  const nonCompliantAssets = Number(summary.expired || 0) + Number(summary.missing || 0) + Number(summary.rejected || 0);

  return {
    overallPercent: assets.length ? summary.compliantPercent ?? pct(summary.compliant, assets.length) : null,
    trucks: owner(trucks, summary.byOwner?.trucks),
    trailers: owner(trailers, summary.byOwner?.trailers),
    drivers: owner(drivers, summary.byOwner?.drivers),
    documentsValid,
    expiring30: Number(summary.due7 || 0) + Number(summary.due14 || 0) + Number(summary.due30 || 0),
    nonCompliantAssets,
    mix: [
      { name: 'Compliant', value: Number(summary.compliant || 0) },
      { name: 'Expiring', value: Number(summary.expiring || 0) },
      { name: 'Unverified', value: Number(summary.unverified || 0) },
      { name: 'Non-Compliant / Overdue', value: nonCompliantAssets },
    ].filter((part) => part.value > 0),
    categories: [...categories.values()]
      .map((c) => ({ ...c, percent: pct(c.inDate, c.total) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 7),
    expiries: upcoming.filter((row) => row.daysLeft != null && row.daysLeft >= 0 && row.daysLeft <= 30),
    overdue,
  };
}

/*
 * The asset the hero opens on: the one with the most trip-blocking problems,
 * then the one whose next document runs out soonest. A clean fleet shows its
 * first asset, all ticks.
 */
export function rankAssets(rows = []) {
  return [...rows].sort((a, b) => (
    (b.blockingCount || 0) - (a.blockingCount || 0)
    || (NON_COMPLIANT.has(b.overallStatus) ? 1 : 0) - (NON_COMPLIANT.has(a.overallStatus) ? 1 : 0)
    || (a.nextExpiryDays ?? 99999) - (b.nextExpiryDays ?? 99999)
  ));
}

export function pickFeaturedAsset(rows = []) {
  return rankAssets(rows)[0] || null;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The truck, carrying one asset's documents                                   */
/* ────────────────────────────────────────────────────────────────────────── */

/*
 * The card does not sit on one truck. It opens on a random one and jumps to
 * another random one every `rotateMs`, so a screen left on the wall samples
 * the whole register rather than reading it top to bottom. Each change is
 * animated: the old documents slide out of the trailer and the new ones in.
 */
export function ComplianceHero({ trucks = [], trailers = [], onOpen, rotateMs: rotateOverride }) {
  const d = useDeck();
  // The admin's time for the Compliance card (Settings → Dashboard truck rotation).
  const configuredMs = useRotationMs('compliance');
  const rotateMs = rotateOverride ?? configuredMs;
  const [kind, setKind] = useState('TRUCK');
  const [step, setStep] = useState(() => Math.floor(Math.random() * 100000));
  const ranked = useMemo(() => rankAssets(kind === 'TRAILER' ? trailers : trucks), [kind, trucks, trailers]);
  const position = ranked.length ? step % ranked.length : 0;
  const advance = () => setStep((n) => randomOther(n % Math.max(1, ranked.length), ranked.length));
  const asset = ranked[position] || null;

  // Restarted whenever someone picks a side or steps on by hand, so a manual
  // choice always gets its full 30 seconds on screen.
  useEffect(() => {
    if (!rotateMs || ranked.length < 2) return undefined;
    const id = window.setInterval(advance, rotateMs);
    return () => window.clearInterval(id);
  }, [rotateMs, ranked.length, kind, step]); // eslint-disable-line react-hooks/exhaustive-deps
  const word = kind === 'TRAILER' ? 'trailer' : 'truck';

  // Problems first, so the five that fit on the trailer are the five that matter.
  const items = [...(asset?.items || [])]
    .filter((item) => item.status !== 'NOT_RECORDED')
    .sort((a, b) => PROBLEM_ORDER.indexOf(a.status) - PROBLEM_ORDER.indexOf(b.status))
    .slice(0, 5);
  const compliant = asset?.overallStatus === 'COMPLIANT';
  const statusLabel = !asset ? 'No record' : compliant ? 'Compliant' : (ITEM_STATUS[asset.overallStatus]?.label || 'Needs action');
  const statusTone = !asset ? 'info' : compliant ? 'success' : (ITEM_STATUS[asset.overallStatus]?.tone || 'warning');

  return (
    <Glass sx={{ p: 0, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: { xs: 1.8, md: 2.2 }, pt: 1.4 }}>
        {[['TRUCK', 'Truck'], ['TRAILER', 'Trailer']].map(([key, label]) => {
          const active = kind === key;
          return (
            <Box
              key={key}
              component="button"
              type="button"
              aria-pressed={active}
              onClick={() => setKind(key)}
              sx={{
                all: 'unset', cursor: 'pointer', px: 1.3, py: 0.4, borderRadius: 999,
                fontSize: d.fs(11.5), fontWeight: 700,
                color: active ? d.t.palette.primary.contrastText : 'text.secondary',
                bgcolor: active ? d.navy : alpha(d.t.palette.text.primary, 0.05),
                ...d.focus,
              }}
            >
              {label}
            </Box>
          );
        })}
        <Box sx={{ flex: 1 }} />
        {ranked.length > 1 && (
          <>
            <Box
              component="button"
              type="button"
              aria-label={`Show another ${word}`}
              onClick={advance}
              sx={{
                all: 'unset', cursor: 'pointer', px: 1.1, py: 0.4, borderRadius: 999,
                fontSize: d.fs(11.5), fontWeight: 700, color: 'primary.main',
                bgcolor: alpha(d.navy, 0.08), '&:hover': { bgcolor: alpha(d.navy, 0.16) }, ...d.focus,
              }}
            >
              Another →
            </Box>
          </>
        )}
      </Stack>

      <Box
        component={asset && onOpen ? 'button' : 'div'}
        type={asset && onOpen ? 'button' : undefined}
        onClick={asset && onOpen ? () => onOpen({ ownerType: asset.ownerType, assetId: asset.id }) : undefined}
        sx={{
          all: asset && onOpen ? 'unset' : undefined, display: 'block', width: '100%',
          cursor: asset && onOpen ? 'pointer' : 'default', ...d.focus,
        }}
      >
        {/* Painted on the container's side. Keyed on the asset, so each change
            remounts the panel and replays the entrance; the clip keeps the
            slide on the container. */}
        <TruckPicture dark={d.dark}>
          <Box sx={{ width: '100%', height: '100%', p: '3% 4%', boxSizing: 'border-box' }}>
          <Box
            key={`${kind}-${asset?.id || 'none'}`}
            sx={{
              width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minWidth: 0,
              '@keyframes heroSwap': {
                from: { opacity: 0, transform: 'translateX(28px)' },
                to: { opacity: 1, transform: 'none' },
              },
              '@keyframes heroChip': {
                from: { opacity: 0, transform: 'translateY(10px) scale(.96)' },
                to: { opacity: 1, transform: 'none' },
              },
              animation: 'heroSwap .45s cubic-bezier(.2,.8,.2,1) both',
              '& .hero-chip': { animation: 'heroChip .4s ease both' },
              '@media (prefers-reduced-motion: reduce)': { animation: 'none', '& .hero-chip': { animation: 'none' } },
            }}
          >
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: d.fs(14), fontWeight: 800, letterSpacing: '-0.02em', color: '#0f172a' }} noWrap>
                {asset ? `Compliance Status – ${asset.registrationNumber || asset.name || word}` : `No ${word}s registered`}
              </Typography>
              <StatusPill label={statusLabel} tone={statusTone} />
            </Stack>

            <Box sx={{
              flex: 1, mt: 0.6, minHeight: 0, display: 'grid', gap: '2.5%', alignItems: 'stretch',
              gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))`,
            }}
            >
              {items.map((item, index) => {
                const meta = ITEM_STATUS[item.status] || ITEM_STATUS.NOT_RECORDED;
                const color = d.tone(meta.tone);
                return (
                  <Tooltip
                    key={`${item.kind}-${item.label}`}
                    title={`${item.label} · ${meta.label}${item.daysLeft != null ? ` · ${item.daysLeft < 0 ? `${Math.abs(item.daysLeft)}d overdue` : `${item.daysLeft}d left`}` : ''}`}
                  >
                    <Box className="hero-chip" style={{ animationDelay: `${120 + index * 70}ms` }} sx={{
                      borderRadius: '8px', bgcolor: '#fff', border: `1px solid ${alpha('#0f172a', 0.1)}`,
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                      gap: '3px', px: 0.4, py: 0.3, minWidth: 0, textAlign: 'center',
                    }}
                    >
                      <Typography sx={{
                        fontSize: d.fs(9), fontWeight: 700, lineHeight: 1.1, color: '#0f172a', width: '100%',
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                      }}
                      >
                        {item.label}
                      </Typography>
                      <Stack direction="row" alignItems="center" spacing={0.2} sx={{
                        px: 0.5, borderRadius: 999, bgcolor: alpha(color, 0.14), color, maxWidth: '100%',
                      }}
                      >
                        {item.status === 'VALID' && <CheckRoundedIcon sx={{ fontSize: 9 }} />}
                        <Typography sx={{ fontSize: d.fs(8.5), fontWeight: 800 }} noWrap>{meta.label}</Typography>
                      </Stack>
                    </Box>
                  </Tooltip>
                );
              })}
              {asset && !items.length && (
                <Typography sx={{ alignSelf: 'center', fontSize: d.fs(11), fontWeight: 600, color: '#64748b' }}>
                  No documents are required for this {word} yet.
                </Typography>
              )}
            </Box>
          </Box>
          </Box>
        </TruckPicture>
      </Box>

      <Typography sx={{ px: { xs: 1.8, md: 2.2 }, pb: 1.6, mt: -0.5, fontSize: d.fs(11.5), color: 'text.secondary' }}>
        {asset
          ? `${ranked.length > 1 && rotateMs ? `Shows another ${word}, picked at random, every ${Math.round(rotateMs / 1000)} seconds. ` : ''}Click the ${word} to open its full record.`
          : `Add a ${word} to the register to see its documents here.`}
      </Typography>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Bars, tables and the placeholder trend                                      */
/* ────────────────────────────────────────────────────────────────────────── */

export function PercentBars({ title, note, rows = [], empty, action, neutral = false }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={action}>
        {title}
        {note && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>{note}</Box>}
      </SectionTitle>
      {!rows.length ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>{empty}</Typography>
      ) : (
        <Stack spacing={1.05}>
          {rows.map((row) => {
            const value = row.percent ?? 0;
            // `neutral` is for bars that measure volume, where a short bar is not a bad one.
            const tone = neutral ? 'primary' : row.percent == null ? 'info' : value >= 95 ? 'primary' : value >= 80 ? 'warning' : 'error';
            return (
              <Stack key={row.label} direction="row" alignItems="center" spacing={1.2}>
                <Tooltip title={row.detail || row.label}>
                  <Typography sx={{ fontSize: d.fs(12), width: '38%', flexShrink: 0 }} noWrap>{row.label}</Typography>
                </Tooltip>
                <Box sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.07), overflow: 'hidden' }}>
                  <Box sx={{ width: `${value}%`, height: '100%', borderRadius: 99, bgcolor: d.tone(tone), transition: 'width .4s ease' }} />
                </Box>
                <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, width: 38, textAlign: 'right', flexShrink: 0 }}>
                  {row.valueLabel ?? (row.percent == null ? '—' : `${value}%`)}
                </Typography>
              </Stack>
            );
          })}
        </Stack>
      )}
    </Glass>
  );
}

function ListTable({ title, note, columns, rows, empty, onOpen, onViewAll }) {
  const d = useDeck();
  const template = columns.map((c) => c.width || 'minmax(0, 1fr)').join(' ');
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onViewAll ? <MoreLink label="View All" onClick={onViewAll} /> : null}>
        {title}
        {note && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>{note}</Box>}
      </SectionTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: template, columnGap: 1, pb: 0.6, borderBottom: `1px solid ${d.border}` }}>
        {columns.map((c) => (
          <Typography key={c.header} sx={{ fontSize: d.fs(11), fontWeight: 700, color: 'text.secondary', textAlign: c.align || 'left' }} noWrap>
            {c.header}
          </Typography>
        ))}
      </Box>
      {!rows.length ? (
        <Typography sx={{ py: 2.5, color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>{empty}</Typography>
      ) : rows.map((row, index) => (
        <Box
          key={`${row.assetId}-${row.kind}-${index}`}
          component="button"
          type="button"
          onClick={() => onOpen?.(row)}
          sx={{
            all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer',
            display: 'grid', gridTemplateColumns: template, columnGap: 1, alignItems: 'center', py: 0.75,
            borderBottom: `1px dashed ${alpha(d.t.palette.text.primary, 0.07)}`,
            '&:hover': { bgcolor: alpha(d.navy, 0.04) }, ...d.focus,
          }}
        >
          {columns.map((c) => (
            <Box key={c.header} sx={{ minWidth: 0, textAlign: c.align || 'left', fontSize: d.fs(12) }}>
              {c.render(row, index)}
            </Box>
          ))}
        </Box>
      ))}
    </Glass>
  );
}

const cellText = (text, strong) => (
  <Tooltip title={text || ''}>
    <Typography sx={{ fontSize: 'inherit', fontWeight: strong ? 700 : 500 }} noWrap>{text}</Typography>
  </Tooltip>
);

function Badge({ children, tone }) {
  const d = useDeck();
  const color = d.tone(tone);
  return (
    <Box component="span" sx={{
      display: 'inline-block', minWidth: 30, px: 0.8, py: 0.15, borderRadius: 999, textAlign: 'center',
      fontSize: d.fs(11), fontWeight: 800, color, bgcolor: alpha(color, 0.14),
    }}
    >
      {children}
    </Box>
  );
}

export function UpcomingExpiries({ rows = [], onOpen, onViewAll }) {
  return (
    <ListTable
      title="Upcoming Expiries"
      note="(Next 30 Days)"
      rows={rows.slice(0, 5)}
      empty="Nothing expires in the next 30 days."
      onOpen={onOpen}
      onViewAll={onViewAll}
      columns={[
        { header: '#', width: '18px', render: (_, i) => i + 1 },
        { header: 'Asset / Person', render: (row) => cellText(ownerName(row), true) },
        { header: 'Document', render: (row) => cellText(row.label) },
        { header: 'Expiry Date', width: '86px', render: (row) => cellText(fmtDate(row.expiryDate)) },
        { header: 'Days Left', width: '62px', align: 'right', render: (row) => <Badge tone={row.daysLeft <= 7 ? 'error' : 'warning'}>{row.daysLeft}</Badge> },
      ]}
    />
  );
}

export function NonCompliantList({ rows = [], onOpen, onViewAll }) {
  return (
    <ListTable
      title="Non-Compliant / Overdue"
      note={`(${rows.length})`}
      rows={rows.slice(0, 5)}
      empty="Nothing is overdue, missing or rejected."
      onOpen={onOpen}
      onViewAll={onViewAll}
      columns={[
        { header: '#', width: '18px', render: (_, i) => i + 1 },
        { header: 'Asset / Person', render: (row) => cellText(ownerName(row), true) },
        { header: 'Issue', render: (row) => cellText(row.issue) },
        { header: 'Status', width: '72px', render: (row) => <Badge tone="error">{row.state}</Badge> },
        {
          header: 'Days Overdue', width: '78px', align: 'right',
          render: (row) => <Typography sx={{ fontSize: 'inherit', fontWeight: 800, color: 'error.main' }}>{row.daysOverdue ?? '—'}</Typography>,
        },
      ]}
    />
  );
}

/**
 * Compliance over time needs a daily snapshot the server does not take yet.
 * The panel keeps its place and says so, rather than plotting a guess.
 */
export function ComplianceTrendSoon({ currentPercent, title = 'Compliance Trend', message = 'Month-by-month compliance will appear here once history is recorded.', standing = 'Today the fleet stands at' }) {
  const d = useDeck();
  const months = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'];
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <SectionTitle>{title}</SectionTitle>
      <Box sx={{ position: 'relative', flex: 1, minHeight: 150, borderRadius: '14px', overflow: 'hidden', border: `1px solid ${d.border}` }}>
        <Box component="svg" viewBox="0 0 340 150" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.35 }}>
          {[30, 60, 90, 120].map((y) => <line key={y} x1="0" x2="340" y1={y} y2={y} stroke={alpha(d.t.palette.text.primary, 0.15)} strokeWidth="1" />)}
          <path d="M20 112 L80 100 L140 94 L200 84 L260 74 L320 62 L320 150 L20 150 Z" fill={alpha(d.navy, 0.18)} />
          <path d="M20 112 L80 100 L140 94 L200 84 L260 74 L320 62" fill="none" stroke={d.navy} strokeWidth="2.5" />
          {months.map((m, i) => <circle key={m} cx={20 + i * 60} cy={[112, 100, 94, 84, 74, 62][i]} r="3.5" fill="#fff" stroke={d.navy} strokeWidth="2" />)}
        </Box>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', p: 1.5, bgcolor: alpha(d.t.palette.background.paper, 0.55) }}>
          <Box>
            <Box sx={{
              display: 'inline-block', px: 1.6, py: 0.55, borderRadius: 999, bgcolor: d.navy,
              color: d.t.palette.primary.contrastText, fontSize: d.fs(12), fontWeight: 800, letterSpacing: '0.06em',
            }}
            >
              COMING SOON
            </Box>
            <Typography sx={{ mt: 0.8, fontSize: d.fs(11.5), fontWeight: 600, color: 'text.secondary' }}>
              {message}
              {currentPercent != null ? ` ${standing} ${currentPercent}%.` : ''}
            </Typography>
          </Box>
        </Box>
      </Box>
    </Glass>
  );
}
