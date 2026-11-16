import { useEffect, useState } from 'react';
import { Box, ButtonBase, Stack, Tooltip, Typography, alpha } from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { Eyebrow, Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';

/* Shared animated pieces for the SHEQ dashboard and SHEQ reports. */

export const SEV_COLOR = { MINOR: '#94a3b8', MODERATE: '#38bdf8', SERIOUS: '#f59e0b', CRITICAL: '#ef4444' };
export const AREA_COLORS = ['#6366f1', '#22c55e', '#f59e0b', '#06b6d4', '#ec4899', '#a855f7'];

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts from 0 to `value` once, easing out. */
export function useCountUp(value, duration = 900) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) { setShown(value); return undefined; }
    let raf; const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - start) / duration);
      setShown(Math.round(value * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return shown;
}

/** True one frame after mount, so CSS width/height transitions run from zero. */
export function useGrown(delay = 60) {
  const [grown, setGrown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGrown(true), delay); return () => clearTimeout(t); }, [delay]);
  return grown;
}

/** A figure tile: tinted in its colour, icon and number on one line, label under — counts up once. */
export function Kpi({ icon: Icon, label, value, tone = 'info', hint, delay = 0, onClick, selected = false }) {
  const d = useDeck();
  const shown = useCountUp(value);
  const color = d.tone(tone);
  const hot = tone === 'error' && value > 0;
  return (
    <Tooltip title={hint || ''} describeChild>
      <Box component={onClick ? ButtonBase : 'div'} onClick={onClick} aria-pressed={onClick ? selected : undefined} sx={{
        ...d.focus, display: 'block', width: '100%', textAlign: 'left', minWidth: 0, px: 1.5, py: 1.3, borderRadius: '16px',
        bgcolor: alpha(color, d.dark ? 0.16 : 0.07), border: '1.5px solid', borderColor: selected ? alpha(color, 0.65) : alpha(color, 0.16),
        animation: 'deckFade .45s ease both', animationDelay: `${delay}ms`,
        transition: 'transform .15s ease, box-shadow .15s ease, border-color .15s ease',
        '&:hover': { transform: 'translateY(-1px)', boxShadow: `0 10px 22px -16px ${color}` },
      }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ position: 'relative', width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.15), flexShrink: 0 }}>
            <Icon sx={{ fontSize: 20 }} />
            {hot && <Box sx={{ position: 'absolute', top: -1, right: -1, width: 9, height: 9, borderRadius: '50%', bgcolor: color, animation: 'deckPulse 1.8s ease-out infinite' }} />}
          </Box>
          <Typography sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{shown}</Typography>
        </Stack>
        <Typography sx={{ fontSize: 12.5, fontWeight: 750, color, mt: 0.75 }} noWrap title={label}>{label}</Typography>
      </Box>
    </Tooltip>
  );
}

export function BarList({ rows, emptyText }) {
  const d = useDeck();
  const grown = useGrown();
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value > 0)) {
    return <Typography sx={{ py: 4, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>{emptyText}</Typography>;
  }
  return (
    <Stack spacing={1.35}>
      {rows.map((r, i) => (
        <Box key={r.name}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.55 }}>
            <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 600 }} noWrap>{r.name}</Typography>
            <Typography sx={{ fontSize: d.fs(13), fontWeight: 750, fontVariantNumeric: 'tabular-nums', color: r.value ? r.color : 'text.secondary' }}>{r.value}</Typography>
          </Stack>
          <Box sx={{ height: 8, borderRadius: 99, bgcolor: d.track, overflow: 'hidden' }}>
            <Box sx={{
              height: '100%', borderRadius: 99, width: grown ? `${Math.max(r.value ? 4 : 0, (r.value / max) * 100)}%` : 0,
              background: `linear-gradient(90deg, ${alpha(r.color, 0.65)}, ${r.color})`,
              transition: `width .9s cubic-bezier(.2,.8,.2,1) ${i * 70}ms`,
            }} />
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

export function Panel({ title, subtitle, action, children, delay = 0, sx }) {
  const d = useDeck();
  return (
    <Glass delay={delay} sx={{ p: { xs: 2, md: 2.4 }, height: '100%', ...sx }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1} sx={{ mb: 1.75 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: d.fs(15), fontWeight: 700, letterSpacing: '-0.01em' }}>{title}</Typography>
          {subtitle && <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
      {children}
    </Glass>
  );
}

export function SectionLabel({ children }) {
  return <Box sx={{ mt: 1, mb: 1.25, px: 0.5 }}><Eyebrow>{children}</Eyebrow></Box>;
}

export function ChartTip({ active, payload, label }) {
  const d = useDeck();
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{ ...d.card, borderRadius: '14px', px: 1.4, py: 1, boxShadow: d.t.shadows[8] }}>
      {label && <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: 'text.secondary', mb: 0.4 }}>{label}</Typography>}
      {payload.map((p) => (
        <Stack key={p.dataKey || p.name} direction="row" spacing={0.8} alignItems="center">
          <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: p.color || p.payload?.fill }} />
          <Typography sx={{ fontSize: d.fs(12.5) }}>{p.name}: <b>{p.value}</b></Typography>
        </Stack>
      ))}
    </Box>
  );
}


export const ago = (v) => {
  if (!v) return '';
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

export function Pill({ color, icon: Icon, children }) {
  const d = useDeck();
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.45, height: 22, px: 0.9, borderRadius: 999, lineHeight: 1, fontSize: d.fs(11.5), fontWeight: 750, whiteSpace: 'nowrap', color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
      {Icon && <Icon sx={{ fontSize: 14 }} />}{children}
    </Box>
  );
}

/** Filled pill tabs; `count` is optional. */
export function PillTabs({ tabs, value, onChange }) {
  const d = useDeck();
  return (
    <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
      {tabs.map((tab) => {
        const active = value === tab.key;
        return (
          <ButtonBase key={tab.key} onClick={() => onChange(tab.key)} aria-pressed={active} sx={{
            ...d.focus, flexShrink: 0, height: 34, px: 1.3, gap: 0.6, borderRadius: '10px', fontSize: 12.5, fontWeight: 750,
            border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
            color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper',
            transition: 'background-color .15s ease, color .15s ease, border-color .15s ease',
            '&:hover': { borderColor: 'primary.main' },
          }}>
            {tab.label}
            {tab.count != null && (
              <Box component="span" sx={{ fontSize: 12, fontWeight: 800, opacity: active ? 0.85 : 1, color: active ? '#fff' : tab.hot && tab.count ? 'warning.main' : 'text.secondary' }}>{tab.count}</Box>
            )}
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

/** A record row: a thin colour edge, an optional picture on the left, meta line, title, body, pills, actions on the right. */
export function RecordCard({ accent, lead, meta, title, body, pills, actions, index = 0, dim = false, onClick }) {
  const d = useDeck();
  const color = accent || d.navy;
  return (
    <Box onClick={onClick} sx={{
      position: 'relative', overflow: 'hidden', borderRadius: '14px', border: `1px solid ${d.border}`, bgcolor: 'background.paper',
      pl: 1.75, pr: { xs: 1.25, sm: 1.5 }, py: 1.1, cursor: onClick ? 'pointer' : 'default', opacity: dim ? 0.8 : 1,
      animation: 'deckFade .4s ease both', animationDelay: `${Math.min(index, 10) * 35}ms`,
      transition: 'box-shadow .15s ease, border-color .15s ease, opacity .15s ease',
      '&::before': { content: '""', position: 'absolute', left: 0, top: 10, bottom: 10, width: 3, borderRadius: '0 3px 3px 0', bgcolor: color },
      '&:hover': { opacity: 1, borderColor: alpha(color, 0.45), boxShadow: `0 12px 24px -20px ${color}` },
    }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 1.5 }} alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          {lead && <Box sx={{ flexShrink: 0 }}>{lead}</Box>}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {meta && <Stack direction="row" spacing={0.7} alignItems="center" flexWrap="wrap" useFlexGap>{meta}</Stack>}
            {title && <Typography sx={{ mt: meta ? 0.4 : 0, fontSize: 14, fontWeight: 800, letterSpacing: '-0.01em', lineHeight: 1.3, wordBreak: 'break-word' }}>{title}</Typography>}
            {body && <Typography sx={{ mt: 0.25, fontSize: 12.5, color: 'text.secondary', lineHeight: 1.45, wordBreak: 'break-word', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{body}</Typography>}
            {pills && <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.7 }}>{pills}</Stack>}
          </Box>
        </Stack>
        {actions && <Stack direction="row" spacing={0.7} alignItems="center" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0, rowGap: 0.7 }} onClick={(e) => e.stopPropagation()}>{actions}</Stack>}
      </Stack>
    </Box>
  );
}

export function EmptyQueue({ icon: Icon, title, text }) {
  const d = useDeck();
  return (
    <Box sx={{ py: 6, textAlign: 'center', animation: 'deckFade .4s ease both' }}>
      <Box sx={{ width: 64, height: 64, mx: 'auto', mb: 1.5, borderRadius: '22px', display: 'grid', placeItems: 'center', color: d.tone('success'), bgcolor: alpha(d.tone('success'), 0.1) }}>
        {Icon && <Icon sx={{ fontSize: 32 }} />}
      </Box>
      <Typography sx={{ fontWeight: 700, fontSize: d.fs(15) }}>{title}</Typography>
      {text && <Typography sx={{ mt: 0.5, fontSize: d.fs(13), color: 'text.secondary' }}>{text}</Typography>}
    </Box>
  );
}

export const pillBtnSx = { borderRadius: '10px', textTransform: 'none', fontWeight: 750, height: 34, px: 1.5 };

/** The round score badge: the number inside a ring filled to it. */
export function ScoreRing({ score, size = 44 }) {
  const c = score == null ? '#94a3b8' : score >= 80 ? '#16a34a' : score >= 60 ? '#f59e0b' : '#dc2626';
  return (
    <Tooltip title={score == null ? 'No safety score yet' : `Safety score ${score} / 100`}>
      <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0, borderRadius: '50%', background: `conic-gradient(${c} ${(score || 0) * 3.6}deg, ${alpha(c, 0.15)} 0deg)` }}>
        <Box sx={{ position: 'absolute', inset: 4, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center' }}>
          <Typography sx={{ fontSize: score == null ? 10 : 13, fontWeight: 900, color: c, fontVariantNumeric: 'tabular-nums' }}>{score == null ? 'N/A' : score}</Typography>
        </Box>
      </Box>
    </Tooltip>
  );
}

/** A round picture for the left of a row. */
export function LeadPicture({ src, ring, size = 40, contain = false }) {
  return (
    <Box component="img" src={src} alt="" aria-hidden sx={{
      width: size, height: size, borderRadius: contain ? '12px' : '50%', objectFit: contain ? 'contain' : 'cover', flexShrink: 0,
      bgcolor: contain ? alpha(ring || '#4f46e5', 0.06) : undefined, p: contain ? 0.5 : 0,
      boxShadow: ring && !contain ? `0 0 0 2px #fff, 0 0 0 3.5px ${alpha(ring, 0.55)}` : 'none',
    }} />
  );
}

/** A round icon for the left of a row, in its colour. */
export function LeadIcon({ icon: Icon, color, size = 40 }) {
  return <Box sx={{ width: size, height: size, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon sx={{ fontSize: 21 }} /></Box>;
}

/** Small filled trend line. Renders nothing unless there are at least two
 *  real points — we never draw a flat line to imply data we do not have. */
export function Sparkline({ series, color, height = 34 }) {
  const d = useDeck();
  const grown = useGrown(120);
  const pts = (series || []).filter((v) => Number.isFinite(v));
  if (pts.length < 2) return null;
  const W = 150, H = height;
  const max = Math.max(...pts), min = Math.min(...pts, 0);
  const span = max - min || 1;
  const x = (i) => (i / (pts.length - 1)) * W;
  const y = (v) => H - ((v - min) / span) * (H - 3) - 1.5;
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const gid = `spark-${color.replace('#', '')}-${pts.length}`;
  return (
    <Box sx={{ opacity: grown ? 1 : 0, transition: 'opacity .5s ease' }}>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden
        sx={{ display: 'block', width: '100%', height: H, overflow: 'visible' }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.3} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} />
        <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <circle cx={x(pts.length - 1).toFixed(1)} cy={y(pts[pts.length - 1]).toFixed(1)} r={2.8} fill={color} />
      </Box>
    </Box>
  );
}

/** One SHEQ domain: a headline figure, an optional trend, and every metric in
 *  that domain as a compact row. Replaces a row of separate KPI cards. */
export function DomainCard({ icon: Icon, name, subtitle, identity, lead, rows = [], series, trendNote, onOpen, delay = 0 }) {
  const d = useDeck();
  const shown = useCountUp(Number(lead?.value) || 0);
  const attention = rows.filter((r) => r.tone && r.tone !== 'info' && Number(r.value) > 0);
  const worst = attention.some((r) => r.tone === 'error') ? 'error' : attention.length ? 'warning' : 'success';
  const leadTone = Number(lead?.value) > 0 ? (lead.tone || (worst === 'success' ? 'info' : worst)) : 'success';
  return (
    <Glass delay={delay} onClick={onOpen} sx={{
      p: { xs: 2, md: 2.25 }, display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start',
      gap: 1.6, height: '100%', borderRadius: '24px',
      '&::before': {
        content: '""', position: 'absolute', inset: '0 0 auto', height: 100, pointerEvents: 'none',
        background: `linear-gradient(170deg, ${alpha(identity, d.dark ? 0.2 : 0.11)}, transparent 78%)`,
      },
      '& > *': { position: 'relative' },
      transition: 'transform .2s cubic-bezier(.2,.7,.3,1), box-shadow .2s ease',
      '&:hover': { transform: 'translateY(-3px)', boxShadow: d.t.fleetops?.shadow?.medium },
      '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
    }}>
      <Stack direction="row" alignItems="center" spacing={1.3}>
        <Box sx={{ width: d.fs(38), height: d.fs(38), borderRadius: '13px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: alpha(identity, d.dark ? 0.24 : 0.15), color: identity }}>
          <Icon sx={{ fontSize: d.fs(20) }} />
        </Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: d.fs(15.5), fontWeight: 800, letterSpacing: '-0.025em' }} noWrap>{name}</Typography>
          <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{subtitle}</Typography>
        </Box>
      </Stack>

      <Stack direction="row" alignItems="baseline" spacing={1.1} flexWrap="wrap" useFlexGap>
        <Typography sx={{ fontSize: d.fs(33), fontWeight: 800, letterSpacing: '-0.05em', lineHeight: 1, color: d.tone(leadTone), fontVariantNumeric: 'tabular-nums' }}>
          {shown.toLocaleString()}
        </Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary', fontWeight: 600 }}>{lead?.label}</Typography>
      </Stack>

      {series ? (
        <Box>
          <Sparkline series={series} color={identity} />
          {trendNote && <Typography sx={{ fontSize: d.fs(10.5), color: 'text.disabled', mt: 0.4 }}>{trendNote}</Typography>}
        </Box>
      ) : null}

      <Box sx={{ display: 'grid', gap: '1px', bgcolor: d.border, borderRadius: '12px', overflow: 'hidden', border: `1px solid ${d.border}` }}>
        {rows.map((r) => (
          <Stack key={r.label} direction="row" justifyContent="space-between" alignItems="center" spacing={1}
            sx={{ bgcolor: 'background.paper', px: 1.3, py: 0.7 }}>
            <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary', minWidth: 0 }} noWrap>{r.label}</Typography>
            <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, fontVariantNumeric: 'tabular-nums', flexShrink: 0,
              color: r.tone && r.tone !== 'info' && Number(r.value) > 0 ? d.tone(r.tone) : 'text.disabled' }}>
              {r.display ?? Number(r.value).toLocaleString()}
            </Typography>
          </Stack>
        ))}
      </Box>

      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap
        sx={{ mt: 'auto', pt: 1.4, borderTop: `1px solid ${d.border}` }}>
        <StatusPill
          label={worst === 'success' ? 'All clear' : `${attention.length} need${attention.length === 1 ? 's' : ''} attention`}
          tone={worst}
          pulse={worst === 'error'}
        />
        <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: d.navy, fontWeight: 700, fontSize: d.fs(12.5) }}>
          <span>Open</span><ChevronRightRoundedIcon sx={{ fontSize: d.fs(17) }} />
        </Stack>
      </Stack>
    </Glass>
  );
}
