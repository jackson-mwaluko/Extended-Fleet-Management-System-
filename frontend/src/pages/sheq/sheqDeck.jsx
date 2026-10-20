import { useEffect, useState } from 'react';
import { Box, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import { Eyebrow, Glass, useDeck } from '../../components/dashboard/commandUi.jsx';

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

export function Kpi({ icon: Icon, label, value, tone = 'info', hint, delay = 0, onClick, selected = false }) {
  const d = useDeck();
  const shown = useCountUp(value);
  const color = d.tone(tone);
  const hot = tone === 'error' && value > 0;
  return (
    <Box component={onClick ? ButtonBase : 'div'} onClick={onClick} sx={{
      ...d.card, ...d.focus, p: 1.75, position: 'relative', overflow: 'hidden', display: 'block', width: '100%', textAlign: 'left',
      ...(selected ? { borderColor: alpha(color, 0.55), boxShadow: `0 0 0 3px ${alpha(color, d.dark ? 0.2 : 0.1)}` } : {}),
      animation: 'deckFade .45s ease both', animationDelay: `${delay}ms`,
      transition: 'transform .2s ease, box-shadow .2s ease, border-color .2s ease',
      '&:hover': { transform: 'translateY(-3px)', borderColor: alpha(color, 0.35), boxShadow: d.t.fleetops?.shadow?.medium },
      '&::after': { content: '""', position: 'absolute', right: -30, top: -30, width: 90, height: 90, borderRadius: '50%', background: `radial-gradient(circle, ${alpha(color, d.dark ? 0.22 : 0.14)}, transparent 70%)` },
    }}>
      <Stack direction="row" alignItems="center" spacing={1.1}>
        <Box sx={{ position: 'relative', width: 36, height: 36, borderRadius: '12px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, d.dark ? 0.18 : 0.1), flexShrink: 0 }}>
          <Icon sx={{ fontSize: 19 }} />
          {hot && <Box sx={{ position: 'absolute', top: -2, right: -2, width: 9, height: 9, borderRadius: '50%', bgcolor: color, animation: 'deckPulse 1.8s ease-out infinite' }} />}
        </Box>
        <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, color: 'text.secondary', lineHeight: 1.25 }}>{label}</Typography>
      </Stack>
      <Typography sx={{ mt: 1.25, fontSize: d.fs(28), fontWeight: 750, letterSpacing: '-0.04em', lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: value > 0 && tone !== 'info' ? color : 'text.primary' }}>
        {shown}
      </Typography>
      <Typography sx={{ mt: 0.6, fontSize: d.fs(11.5), color: 'text.secondary', minHeight: 16 }} noWrap>{hint}</Typography>
    </Box>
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
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.45, height: 24, px: 1, borderRadius: 999, fontSize: d.fs(11.5), fontWeight: 700, whiteSpace: 'nowrap', color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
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
          <ButtonBase key={tab.key} onClick={() => onChange(tab.key)} sx={{
            ...d.focus, flexShrink: 0, height: 36, px: 1.5, gap: 0.75, borderRadius: 999, fontSize: d.fs(13), fontWeight: 700,
            color: active ? '#fff' : 'text.secondary', bgcolor: active ? d.navy : 'transparent',
            boxShadow: active ? `0 8px 18px -10px ${alpha(d.navy, 0.9)}` : 'none',
            transition: 'background-color .2s ease, color .2s ease, box-shadow .2s ease',
            '&:hover': { bgcolor: active ? d.navy : d.subtle },
          }}>
            {tab.label}
            {tab.count != null && (
              <Box component="span" sx={{ minWidth: 20, height: 20, px: 0.6, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: d.fs(11), fontWeight: 700,
                color: active ? '#fff' : tab.hot ? 'warning.main' : 'inherit', bgcolor: active ? alpha('#fff', 0.22) : d.subtle }}>{tab.count}</Box>
            )}
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

/** A record row as a card: coloured strip, meta line, title, body, pills, actions on the right. */
export function RecordCard({ accent, meta, title, body, pills, actions, index = 0, dim = false, onClick }) {
  const d = useDeck();
  const color = accent || d.navy;
  return (
    <Box onClick={onClick} sx={{
      position: 'relative', overflow: 'hidden', borderRadius: '18px', border: `1px solid ${d.border}`, bgcolor: 'background.paper',
      pl: 2.5, pr: { xs: 1.5, sm: 2 }, py: 1.5, cursor: onClick ? 'pointer' : 'default', opacity: dim ? 0.78 : 1,
      animation: 'deckFade .4s ease both', animationDelay: `${Math.min(index, 10) * 45}ms`,
      transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease, opacity .18s ease',
      '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, background: `linear-gradient(180deg, ${color}, ${alpha(color, 0.5)})` },
      '&:hover': { opacity: 1, transform: 'translateY(-2px)', borderColor: alpha(color, 0.4), boxShadow: d.t.fleetops?.shadow?.medium },
    }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.25, md: 2 }} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {meta && <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>{meta}</Stack>}
          {title && <Typography sx={{ mt: meta ? 0.6 : 0, fontSize: d.fs(15), fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.3, wordBreak: 'break-word' }}>{title}</Typography>}
          {body && <Typography sx={{ mt: 0.35, fontSize: d.fs(12.5), color: 'text.secondary', lineHeight: 1.45, wordBreak: 'break-word' }}>{body}</Typography>}
          {pills && <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.9 }}>{pills}</Stack>}
        </Box>
        {actions && <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0, rowGap: 0.8 }} onClick={(e) => e.stopPropagation()}>{actions}</Stack>}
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

export const pillBtnSx = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32, px: 1.5 };
