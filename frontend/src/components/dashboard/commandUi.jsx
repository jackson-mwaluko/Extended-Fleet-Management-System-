import {
  Box, ButtonBase, IconButton, Skeleton, Stack, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { useColorMode } from '../../context/ColorModeContext.jsx';
import { ShimmerContext } from '../common/Shimmer.jsx';

/* Shared command-deck surfaces for the leadership dashboards. */

export function useDeck() {
  const t = useTheme();
  const { prefs } = useColorMode();
  const fontScale = prefs?.fontScale ?? 0.8;
  const dark = t.palette.mode === 'dark';
  const border = alpha(t.palette.text.primary, dark ? 0.12 : 0.08);
  // Already scaled, as a pixel string: the theme scales plain numbers in sx,
  // so a number here would be scaled twice.
  const fs = (n) => `${Number((n * fontScale).toFixed(2))}px`;
  return {
    t, dark, border, fs, fontScale,
    navy: t.palette.primary.main,
    gold: t.palette.secondary.main,
    page: dark ? t.palette.background.default : '#f4f6fb',
    subtle: alpha(t.palette.text.primary, dark ? 0.05 : 0.035),
    track: alpha(t.palette.text.primary, 0.08),
    tone: (name) => t.palette[name]?.main || t.palette.info.main,
    card: {
      bgcolor: t.palette.background.paper,
      border: `1px solid ${border}`,
      borderRadius: '22px',
      boxShadow: t.fleetops?.shadow?.low,
    },
    focus: { '&:focus-visible': { outline: `2px solid ${alpha(t.palette.primary.main, 0.45)}`, outlineOffset: 2 } },
  };
}

export function healthTone(health) {
  if (!Number.isFinite(health)) return 'info';
  if (health >= 90) return 'success';
  if (health >= 75) return 'warning';
  return 'error';
}

export function signalTone(severity) {
  if (severity === 'critical') return 'error';
  if (severity === 'warning') return 'warning';
  if (severity === 'info' || severity === 'approval') return 'info';
  return 'success';
}

export function Deck({ children, label, loading = false }) {
  const d = useDeck();
  return (
    <Box aria-label={label} sx={{
      bgcolor: d.page, minHeight: '100%',
      mx: { xs: -2, md: -3 }, mt: { xs: -2, md: -3 }, p: { xs: 2, md: 3 },
      // Below the related-pages tabs, don't climb up over them.
      'nav[aria-label="Related pages"] ~ * &, nav[aria-label="Related pages"] ~ &': { marginTop: 0, paddingTop: 0.5 },
      '@keyframes deckFade': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } },
      '@keyframes deckSpin': { to: { transform: 'rotate(360deg)' } },
      '@keyframes deckPulse': { '0%': { transform: 'scale(1)', opacity: 0.55 }, '100%': { transform: 'scale(2.4)', opacity: 0 } },
    }}>
      <Box sx={{ maxWidth: 1480, mx: 'auto' }} aria-busy={loading || undefined}>
        <ShimmerContext.Provider value={!!loading}>{children}</ShimmerContext.Provider>
      </Box>
    </Box>
  );
}

export function Glass({ children, sx, delay = 0, onClick }) {
  const d = useDeck();
  const frame = {
    ...d.card, position: 'relative', overflow: 'hidden',
    animation: 'deckFade .4s ease both', animationDelay: `${delay}ms`,
    ...(onClick ? { ...d.focus, display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer' } : {}),
    ...sx,
  };
  return onClick
    ? <ButtonBase onClick={onClick} sx={frame}>{children}</ButtonBase>
    : <Box sx={frame}>{children}</Box>;
}

export function Eyebrow({ children }) {
  const { fs } = useDeck();
  return (
    <Typography sx={{ fontSize: fs(11), fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'text.secondary' }}>
      {children}
    </Typography>
  );
}

export function StatusPill({ label, tone = 'info', pulse = false }) {
  const d = useDeck();
  const color = d.tone(tone);
  return (
    <Stack direction="row" alignItems="center" spacing={0.8} sx={{
      height: 32, px: 1.3, borderRadius: 999, flexShrink: 0,
      bgcolor: alpha(color, d.dark ? 0.18 : 0.1), color,
      fontSize: d.fs(12), fontWeight: 700,
    }}
    >
      <Box sx={{ position: 'relative', width: 8, height: 8 }}>
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />
        {pulse && <Box sx={{ position: 'absolute', inset: 0, borderRadius: '50%', bgcolor: color, animation: 'deckPulse 1.8s ease-out infinite' }} />}
      </Box>
      <span>{label}</span>
    </Stack>
  );
}

export function Hero({ kicker, title, lede, status, meta, refreshing, onRefresh, refreshLabel, actions, links, compact = true }) {
  const d = useDeck();
  return (
    <Glass sx={{ mb: compact ? 1.5 : 2.25 }}>
      <Box sx={{
        position: 'absolute', width: compact ? 180 : 320, height: compact ? 180 : 320, right: compact ? -50 : -90, top: compact ? -90 : -150, borderRadius: '50%', pointerEvents: 'none',
        background: `radial-gradient(circle, ${alpha(d.navy, d.dark ? 0.28 : 0.16)}, transparent 68%)`,
      }}
      />
      <Box sx={{
        position: 'absolute', width: compact ? 120 : 200, height: compact ? 120 : 200, right: compact ? 80 : 140, bottom: compact ? -80 : -120, borderRadius: '50%', pointerEvents: 'none',
        background: `radial-gradient(circle, ${alpha(d.gold, d.dark ? 0.22 : 0.18)}, transparent 70%)`,
      }}
      />
      <Box sx={{ position: 'relative', p: compact ? { xs: 1.6, md: 2 } : { xs: 2.25, md: 3 } }}>
        <Stack direction={{ xs: 'column', sm: compact ? 'row' : 'column', lg: 'row' }} spacing={compact ? 1.25 : 2.5} justifyContent="space-between" alignItems={compact ? { sm: 'center' } : undefined}>
          <Box sx={{ minWidth: 0, maxWidth: 760 }}>
            <Eyebrow>{kicker}</Eyebrow>
            <Typography component="h1" sx={{ mt: compact ? 0.25 : 0.8, fontSize: d.fs(compact ? 22 : 30), fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.12 }}>
              {title}
            </Typography>
            {lede && <Typography sx={{ mt: compact ? 0.35 : 1, fontSize: d.fs(compact ? 13 : 14), color: 'text.secondary', lineHeight: compact ? 1.4 : 1.55 }}>{lede}</Typography>}
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ alignSelf: compact ? { xs: 'flex-start', sm: 'center' } : { lg: 'flex-start' }, flexShrink: 0 }}>
            {status}
            {meta && (
              <Box sx={{ height: 32, px: 1.3, borderRadius: 999, display: 'grid', placeItems: 'center', border: `1px solid ${d.border}`, fontSize: d.fs(12), fontWeight: 700 }}>
                {meta}
              </Box>
            )}
            {onRefresh && (
              <Tooltip title="Refresh">
                <span>
                  <IconButton size="small" aria-label={refreshLabel || 'Refresh dashboard'} onClick={onRefresh} disabled={refreshing} sx={{ width: 32, height: 32, border: `1px solid ${d.border}` }}>
                    <RefreshRoundedIcon sx={{ fontSize: 16, animation: refreshing ? 'deckSpin .9s linear infinite' : 'none' }} />
                  </IconButton>
                </span>
              </Tooltip>
            )}
            {actions}
          </Stack>
        </Stack>
        {!!links?.length && (
          <Stack direction="row" spacing={1} sx={{ mt: compact ? 1.15 : 2.4, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
            {links.map((link) => (
              <ButtonBase
                key={link.label}
                onClick={link.onClick}
                onPointerEnter={link.onPointerEnter}
                sx={{
                  ...d.focus, flexShrink: 0, height: 34, px: 1.4, gap: 0.6, borderRadius: 999,
                  bgcolor: alpha(d.navy, d.dark ? 0.14 : 0.06), color: 'text.primary',
                  fontSize: d.fs(12.5), fontWeight: 700,
                  '&:hover': { bgcolor: alpha(d.navy, d.dark ? 0.24 : 0.12) },
                }}
              >
                {link.label}
                <ArrowOutwardRoundedIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
              </ButtonBase>
            ))}
          </Stack>
        )}
      </Box>
    </Glass>
  );
}

export function Stat({ icon: Icon, label, value, currency, detail, tone = 'info', onClick, loading, delay = 0, selected = false }) {
  const d = useDeck();
  const color = d.tone(tone);
  const inner = (
    <Box sx={{ p: 2.15, width: '100%', minWidth: 0, textAlign: 'left' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          {Icon && (
            <Box sx={{ width: 34, height: 34, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.18 : 0.1) }}>
              <Icon sx={{ fontSize: 18 }} />
            </Box>
          )}
          <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, color: 'text.secondary' }} noWrap>{label}</Typography>
        </Stack>
        {onClick && <ArrowOutwardRoundedIcon className="go" sx={{ fontSize: 16, color: 'text.disabled', transition: 'transform .18s ease, color .18s ease' }} />}
      </Stack>
      {loading ? <Skeleton width="58%" height={42} sx={{ mt: 1.2 }} /> : (
        <Stack direction="row" alignItems="baseline" spacing={0.7} sx={{ mt: 1.35 }}>
          {currency && <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, color: 'text.secondary' }}>{currency}</Typography>}
          <Typography sx={{ fontSize: d.fs(30), fontWeight: 700, letterSpacing: '-0.04em', lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: tone === 'error' || tone === 'success' ? `${tone}.main` : 'text.primary' }}>
            {value ?? '—'}
          </Typography>
        </Stack>
      )}
      <Box sx={{ mt: 1.15, minHeight: 18 }}>
        {loading ? <Skeleton width="70%" /> : detail}
      </Box>
    </Box>
  );
  const frame = {
    ...d.card, ...d.focus, display: 'block', width: '100%', overflow: 'hidden', textAlign: 'left',
    animation: 'deckFade .4s ease both', animationDelay: `${delay}ms`,
    ...(selected ? { borderColor: alpha(d.navy, 0.45), boxShadow: `0 0 0 3px ${alpha(d.navy, d.dark ? 0.18 : 0.08)}` } : {}),
    transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
    '&:hover': onClick ? {
      transform: 'translateY(-3px)',
      borderColor: alpha(color, 0.35),
      boxShadow: d.t.fleetops?.shadow?.medium,
      '& .go': { color: color, transform: 'translate(2px, -2px)' },
    } : undefined,
  };
  return onClick
    ? <ButtonBase onClick={onClick} sx={frame}>{inner}</ButtonBase>
    : <Box sx={frame}>{inner}</Box>;
}

export function Ring({ value, pending, size = 108, caption = 'health' }) {
  const d = useDeck();
  const known = Number.isFinite(value) && !pending;
  const v = known ? Math.max(0, Math.min(100, value)) : 0;
  const stroke = Math.max(7, Math.round(size * 0.09));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = d.tone(known ? healthTone(v) : 'info');
  return (
    <Box sx={{ width: size, height: size, position: 'relative', flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.track} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - (known ? v : 18) / 100)}
          style={{ transition: 'stroke-dashoffset .6s ease' }}
        />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <Typography sx={{ fontSize: d.fs(size > 90 ? 26 : 14), fontWeight: 700, letterSpacing: '-0.04em', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
          {known ? v : '…'}
        </Typography>
        <Typography sx={{ fontSize: d.fs(10), color: 'text.secondary', mt: 0.3 }}>{known ? '%' : caption}</Typography>
      </Box>
    </Box>
  );
}

export function MixBar({ parts, empty }) {
  const d = useDeck();
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (!total) {
    return <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary', fontWeight: 600 }}>{empty || 'Nothing to show'}</Typography>;
  }
  return (
    <Box>
      <Box sx={{ display: 'flex', height: 12, borderRadius: 99, overflow: 'hidden', gap: '3px', bgcolor: d.track }}>
        {parts.filter((part) => part.value > 0).map((part) => (
          <Tooltip key={part.key} title={`${part.label}: ${part.value}`}>
            <Box sx={{ width: `${(part.value / total) * 100}%`, bgcolor: part.color }} />
          </Tooltip>
        ))}
      </Box>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mt: 1.25 }}>
        {parts.filter((part) => part.value > 0).map((part) => (
          <Stack key={part.key} direction="row" spacing={0.7} alignItems="center">
            <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: part.color }} />
            <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>
              {part.label} <Box component="b" sx={{ color: 'text.primary' }}>{part.value}</Box>
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

export function SignalButton({ label, value, severity, onClick }) {
  const d = useDeck();
  const tone = signalTone(severity);
  const color = d.tone(tone);
  const quiet = severity === 'healthy' || severity === 'ok' || !value;
  return (
    <ButtonBase onClick={onClick} sx={{
      ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.15, py: 1.05, borderRadius: '14px', textAlign: 'left',
      '&:hover': { bgcolor: d.subtle },
    }}
    >
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: quiet ? alpha(d.t.palette.text.primary, 0.25) : color, flexShrink: 0 }} />
      <Typography sx={{ flex: 1, minWidth: 0, fontSize: d.fs(13.5), fontWeight: 600 }} noWrap>{label}</Typography>
      <Box sx={{
        minWidth: 28, height: 24, px: 0.9, borderRadius: 999, display: 'grid', placeItems: 'center',
        fontSize: d.fs(12), fontWeight: 700, fontVariantNumeric: 'tabular-nums',
        color: quiet ? 'text.secondary' : color,
        bgcolor: quiet ? d.subtle : alpha(color, d.dark ? 0.18 : 0.1),
      }}
      >
        {value}
      </Box>
    </ButtonBase>
  );
}

export function Monogram({ text, color }) {
  const d = useDeck();
  const ink = color || d.navy;
  return (
    <Box sx={{
      width: 40, height: 40, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0,
      fontSize: d.fs(12), fontWeight: 800, letterSpacing: '0.04em',
      color: ink, bgcolor: alpha(ink, d.dark ? 0.22 : 0.12),
    }}
    >
      {String(text || '').slice(0, 3).toUpperCase()}
    </Box>
  );
}

export function DeckShimmer() {
  const d = useDeck();
  const bar = {
    borderRadius: '8px',
    background: `linear-gradient(90deg, ${alpha(d.t.palette.text.primary, 0.04)} 25%, ${alpha(d.t.palette.text.primary, 0.09)} 45%, ${alpha(d.t.palette.text.primary, 0.04)} 65%)`,
    backgroundSize: '200% 100%',
    animation: 'deckShimmer 1.4s ease-in-out infinite',
    '@keyframes deckShimmer': { '0%': { backgroundPosition: '200% 0' }, '100%': { backgroundPosition: '-200% 0' } },
  };
  const Line = ({ w = '100%', h = 12 }) => <Box sx={{ ...bar, width: w, height: h }} />;
  return (
    <Box aria-label="Loading executive dashboard" aria-busy="true">
      <Glass sx={{ p: 3, mb: 2 }}><Line w={120} h={10} /><Box sx={{ mt: 1.5 }}><Line w={280} h={28} /></Box><Box sx={{ mt: 1.5 }}><Line w="60%" h={12} /></Box></Glass>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 2, mb: 2 }}>
        {[0, 1, 2, 3].map((key) => <Glass key={key} sx={{ p: 2.2, minHeight: 132 }}><Line w="50%" /><Box sx={{ mt: 2 }}><Line w="40%" h={28} /></Box></Glass>)}
      </Box>
      <Glass sx={{ p: 3, minHeight: 180 }}><Line w={160} /><Box sx={{ mt: 2 }}><Line h={14} /></Box></Glass>
    </Box>
  );
}

/* Slim one-row page header: icon, title + lede on the left; status, refresh and actions on the right. */
export function SlimHeader({ icon: Icon, title, lede, status, refreshing, onRefresh, refreshLabel, actions }) {
  const d = useDeck();
  return (
    <Box sx={{ ...d.card, borderRadius: '14px', mb: 1.25, px: 1.75, py: 1.1, animation: 'deckFade .4s ease both' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" spacing={1}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ minWidth: 0 }}>
          {Icon && (
            <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: d.navy, bgcolor: alpha(d.navy, d.dark ? 0.2 : 0.1) }}>
              <Icon sx={{ fontSize: 20 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: d.fs(17), fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
            {lede && <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }} noWrap>{lede}</Typography>}
          </Box>
        </Stack>
        <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
          {status}
          {onRefresh && (
            <Tooltip title="Refresh">
              <span>
                <IconButton size="small" aria-label={refreshLabel || 'Refresh'} onClick={onRefresh} disabled={refreshing} sx={{ width: 32, height: 32, border: `1px solid ${d.border}`, borderRadius: '8px' }}>
                  <RefreshRoundedIcon sx={{ fontSize: 17, animation: refreshing ? 'deckSpin .9s linear infinite' : 'none' }} />
                </IconButton>
              </span>
            </Tooltip>
          )}
          {actions}
        </Stack>
      </Stack>
    </Box>
  );
}

/* Compact KPI tile: icon on the left, number + label beside it, hint underneath. */
export function MiniStat({ icon: Icon, label, hint, value, tone = 'info', onClick, selected = false }) {
  const d = useDeck();
  const color = d.tone(tone);
  const Comp = onClick ? ButtonBase : Box;
  return (
    <Comp
      onClick={onClick}
      aria-pressed={onClick ? selected : undefined}
      sx={{
        ...d.card, ...(onClick ? d.focus : {}), display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.25, width: '100%', textAlign: 'left',
        px: 1.5, py: 1.1, borderRadius: '14px',
        ...(selected ? { borderColor: alpha(color, 0.55), bgcolor: alpha(color, d.dark ? 0.12 : 0.06), boxShadow: `0 0 0 3px ${alpha(color, 0.12)}` } : {}),
        transition: 'border-color .15s ease, transform .15s ease',
        '&:hover': onClick ? { transform: 'translateY(-1px)', borderColor: alpha(color, 0.45) } : undefined,
      }}
    >
      {Icon && (
        <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
          <Icon sx={{ fontSize: 20 }} />
        </Box>
      )}
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="baseline" spacing={0.75}>
          <Typography sx={{ fontSize: d.fs(20), fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums', color: tone === 'error' ? 'error.main' : 'text.primary' }}>
            {value ?? '—'}
          </Typography>
          <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }} noWrap>{label}</Typography>
        </Stack>
        {hint && <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{hint}</Typography>}
      </Box>
    </Comp>
  );
}
