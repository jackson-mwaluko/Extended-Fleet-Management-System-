/*
 * The app's page design kit (from the Treasury mockups): every redesigned page
 * is built from these, so the look stays the same everywhere.
 *
 *   PageHero     the banner: gradient, icon tile, title, one line, a drawing
 *   StatCard     a tinted figure card: icon tile, label, value, change, hint
 *   ChangePill   "+12.4%" against the previous period, green or red
 *   TonePill     a tinted status / date / type pill
 *   PillTabs     tab buttons with counts
 *   SearchField  the rounded search box
 *   Picker       a rounded drop-down filter with an icon
 *   TableCard    the rounded card a table sits in (tableSx styles its header)
 *   Paging       "Showing 1 – 10 of N" with page numbers
 *   Panel        a dashboard section: icon, title, optional "View all"
 *   SidePanel    the drawer opened by tapping a row
 *   IconTile     a tinted square with an icon (table rows, lists)
 *
 * Colours come from the theme palette tones (primary, success, warning,
 * error, info), so light and dark mode both work.
 */
import {
  Box, Button, Card, Chip, Divider, Drawer, IconButton, InputAdornment, MenuItem, Pagination, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import UpIcon from '@mui/icons-material/ArrowUpward';
import DownIcon from '@mui/icons-material/ArrowDownward';
import ArrowIcon from '@mui/icons-material/ArrowForward';
import CloseIcon from '@mui/icons-material/Close';

const toneOf = (theme, tone) => (theme.palette[tone] ? tone : 'primary');
/** Text on a tinted surface: the dark step on light, the light step on dark. */
export const inkOf = (theme, tone) => (theme.palette.mode === 'dark' ? theme.palette[toneOf(theme, tone)].light : theme.palette[toneOf(theme, tone)].dark);
const cardShadow = (theme) => (theme.palette.mode === 'dark' ? 'none' : '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.04)');
/** Small icons inside pills. */
export const pillIcon = (Icon) => <Icon sx={{ fontSize: '15px !important' }} />;

/** A tinted pill: style = { label, icon, color } with color a palette tone. */
export function TonePill({ style, sx }) {
  const theme = useTheme();
  const tone = toneOf(theme, style.color);
  return <Chip size="small" icon={style.icon} label={style.label} sx={{ fontWeight: 800, height: 26, borderRadius: '9px', bgcolor: alpha(theme.palette[tone].main, 0.12), color: inkOf(theme, tone), '& .MuiChip-icon': { color: 'inherit' }, ...sx }} />;
}

/** "+12.4%" (value in %); a rise is green unless goodWhenUp is false. Nothing when value is null. */
export function ChangePill({ value, goodWhenUp = true, title = 'Against the previous period' }) {
  const theme = useTheme();
  if (value == null || Number.isNaN(Number(value))) return null;
  const up = value >= 0;
  const tone = up === goodWhenUp ? 'success' : 'error';
  return (
    <Tooltip title={title}>
      <Chip size="small" icon={up ? pillIcon(UpIcon) : pillIcon(DownIcon)} label={`${up ? '+' : ''}${value}%`}
        sx={{ height: 24, fontWeight: 800, bgcolor: alpha(theme.palette[tone].main, 0.12), color: inkOf(theme, tone), '& .MuiChip-icon': { color: 'inherit' } }} />
    </Tooltip>
  );
}

/** A tinted square with an icon. */
export function IconTile({ icon: Icon, tone = 'primary', size = 36, radius = 10 }) {
  const theme = useTheme();
  const c = theme.palette[toneOf(theme, tone)].main;
  return <Box sx={{ width: size, height: size, borderRadius: `${radius}px`, display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.1), color: c, flexShrink: 0 }}><Icon sx={{ fontSize: size * 0.55 }} /></Box>;
}

/** A tinted figure card. value may be a node (several currencies). */
export function StatCard({ icon: Icon, label, tone = 'primary', value, change, goodWhenUp = true, changeTitle, hint, onClick, size = 25 }) {
  const theme = useTheme();
  const c = theme.palette[toneOf(theme, tone)].main;
  return (
    <Box onClick={onClick} sx={{
      p: 2, borderRadius: '18px', height: '100%', display: 'flex', gap: 1.75, alignItems: 'center', cursor: onClick ? 'pointer' : 'default',
      border: 1, borderColor: alpha(c, 0.2), background: `linear-gradient(135deg, ${alpha(c, theme.palette.mode === 'dark' ? 0.16 : 0.08)} 0%, ${theme.palette.background.paper} 75%)`,
      '&:hover': onClick ? { borderColor: alpha(c, 0.5) } : {},
    }}>
      <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.14), color: c, flexShrink: 0 }}><Icon sx={{ fontSize: 27 }} /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={800} noWrap>{label}</Typography>
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <Box sx={{ fontWeight: 900, fontSize: size, lineHeight: 1.3, minWidth: 0 }}>{value}</Box>
          <ChangePill value={change} goodWhenUp={goodWhenUp} title={changeTitle} />
        </Stack>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Box>
    </Box>
  );
}

/** Tab buttons with counts: tabs = [{ key, label, icon, count }]. */
export function PillTabs({ tabs, value, onChange }) {
  const theme = useTheme();
  return (
    <Stack direction="row" spacing={1.25} sx={{ overflowX: 'auto', pb: 0.5 }} role="tablist">
      {tabs.map((t) => {
        const active = t.key === value;
        const Icon = t.icon;
        return (
          <Button key={t.key} role="tab" aria-selected={active} onClick={() => onChange(t.key)} startIcon={Icon ? <Icon /> : null} variant={active ? 'contained' : 'outlined'} disableElevation
            sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 2, py: 0.9, whiteSpace: 'nowrap', flexShrink: 0, ...(active ? {} : { bgcolor: 'background.paper', borderColor: 'divider', color: 'text.primary' }) }}>
            {t.label}
            {t.count != null && <Box component="span" sx={{ ml: 1, px: 1, borderRadius: '8px', fontSize: 12.5, fontWeight: 900, bgcolor: active ? alpha('#fff', 0.22) : alpha(theme.palette.primary.main, 0.1), color: active ? 'inherit' : 'primary.main' }}>{t.count}</Box>}
          </Button>
        );
      })}
    </Stack>
  );
}

export function SearchField({ value, onChange, placeholder = 'Search', sx }) {
  return (
    <TextField size="small" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
      sx={{ flex: 1, minWidth: 220, '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper' }, ...sx }} />
  );
}

/** A rounded drop-down filter: options = { value: label } ('' for "any"). */
export function Picker({ value, onChange, options, icon, label, sx }) {
  return (
    <TextField select size="small" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ 'aria-label': label }} SelectProps={{ displayEmpty: true }}
      InputProps={{ startAdornment: icon ? <InputAdornment position="start">{icon}</InputAdornment> : null }}
      sx={{ minWidth: 170, '& .MuiOutlinedInput-root': { borderRadius: '14px', fontWeight: 700, bgcolor: 'background.paper' }, ...sx }}>
      {Object.entries(options).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
    </TextField>
  );
}

/** Table styles: a grey rounded header row, roomy rows. */
export const tableSx = {
  '& td': { borderColor: 'divider', py: 1.25 },
  '& th': { border: 0, bgcolor: 'action.hover', fontWeight: 800, fontSize: 12, letterSpacing: 0.4, textTransform: 'uppercase', color: 'text.secondary', py: 1.25, whiteSpace: 'nowrap' },
  '& th:first-of-type': { borderRadius: '12px 0 0 12px' },
  '& th:last-of-type': { borderRadius: '0 12px 12px 0' },
};

/** The rounded card a table (or list) sits in. */
export function TableCard({ children, sx }) {
  const theme = useTheme();
  return <Card variant="outlined" sx={{ borderRadius: '20px', boxShadow: cardShadow(theme), ...sx }}>{children}</Card>;
}

/** Wraps a table: horizontal scroll and the kit's header styles. */
export function TableScroll({ children }) {
  return <Box sx={{ overflowX: 'auto', px: 1, pt: 1, '& table': tableSx }}>{children}</Box>;
}

/** "Showing 1 – 10 of N things" and page numbers. */
export function Paging({ page, total, pageSize = 10, onChange, noun = 'item', extra }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (!total) return null;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 2.5, py: 2 }}>
      <Typography variant="body2" fontWeight={600}>Showing {(page - 1) * pageSize + 1} – {Math.min(page * pageSize, total)} of {total} {noun}{total === 1 ? '' : 's'}{extra ? ` · ${extra}` : ''}</Typography>
      {pages > 1 && <Pagination count={pages} page={page} onChange={(_, v) => onChange(v)} shape="rounded" color="primary" sx={{ '& .MuiPaginationItem-root': { borderRadius: '10px', fontWeight: 800 } }} />}
    </Stack>
  );
}

/** A dashboard section card. */
export function Panel({ icon: Icon, title, subtitle, action, onAction, children, sx }) {
  const theme = useTheme();
  return (
    <Card variant="outlined" sx={{ borderRadius: '18px', p: 2.25, height: '100%', boxShadow: cardShadow(theme), ...sx }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: subtitle ? 0.25 : 1.5 }}>
        {Icon && <Icon sx={{ color: 'primary.main', fontSize: 22 }} />}
        <Typography sx={{ fontWeight: 900, fontSize: 17, flex: 1 }}>{title}</Typography>
        {action && <Button size="small" endIcon={<ArrowIcon fontSize="small" />} onClick={onAction} sx={{ textTransform: 'none', fontWeight: 800 }}>{action}</Button>}
      </Stack>
      {subtitle && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>{subtitle}</Typography>}
      {children}
    </Card>
  );
}

/** The drawer opened by tapping a row. */
export function SidePanel({ open, onClose, title, children, actions, width = 480 }) {
  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: width }, borderRadius: { sm: '20px 0 0 20px' } } }}>
      <Stack sx={{ height: '100%' }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2.5, pt: 2, pb: 1 }}>
          <Typography sx={{ fontWeight: 900, fontSize: 18, flex: 1 }} noWrap>{title}</Typography>
          <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
        <Divider />
        <Box sx={{ flex: 1, overflowY: 'auto', px: 2.5, py: 2 }}>{children}</Box>
        {actions && (<><Divider /><Stack direction="row" spacing={1} sx={{ p: 2 }}>{actions}</Stack></>)}
      </Stack>
    </Drawer>
  );
}

/** Label / value rows in a side panel or dialog. rows = [[label, value], …]. */
export function Facts({ rows, labelWidth = 120 }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: `${labelWidth}px 1fr`, rowGap: 1, columnGap: 1.5 }}>
      {rows.filter(Boolean).map(([k, v]) => [
        <Typography key={`${k}k`} variant="body2" color="text.secondary">{k}</Typography>,
        <Typography key={`${k}v`} variant="body2" fontWeight={700} component="div">{v ?? '—'}</Typography>,
      ])}
    </Box>
  );
}

/* ── The hero banner and its drawings ─────────────────────────────────── */

function Coins({ cx, base, n, rx }) {
  return Array.from({ length: n }, (_, i) => <ellipse key={i} cx={cx} cy={base - i * 9} rx={rx} ry={rx / 3.6} fill="#E9B949" stroke="#C99419" strokeWidth="1.2" />);
}

function Art({ kind, p }) {
  const a = (o) => alpha(p, o);
  switch (kind) {
    case 'bank':
      return (
        <g>
          <polygon points="210,40 290,12 370,40" fill={a(0.55)} />
          <rect x="214" y="40" width="152" height="9" rx="2" fill={a(0.45)} />
          {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={224 + i * 28} y="52" width="14" height="52" rx="3" fill={a(0.3 + i * 0.05)} />)}
          <rect x="208" y="104" width="164" height="10" rx="2" fill={a(0.5)} />
          <Coins cx={150} base={112} n={7} rx={22} /><Coins cx={186} base={114} n={4} rx={18} />
        </g>
      );
    case 'card':
      return (
        <g>
          <g transform="rotate(-12 300 60)">
            <rect x="235" y="18" width="120" height="78" rx="12" fill={a(0.55)} />
            <rect x="235" y="36" width="120" height="12" fill={a(0.75)} />
            <rect x="249" y="62" width="40" height="7" rx="3" fill={alpha('#ffffff', 0.55)} />
            <circle cx="328" cy="74" r="9" fill={alpha('#ffffff', 0.45)} /><circle cx="338" cy="74" r="9" fill={alpha('#ffffff', 0.3)} />
          </g>
          <Coins cx={170} base={112} n={6} rx={22} /><Coins cx={210} base={114} n={4} rx={18} /><Coins cx={132} base={114} n={2} rx={16} />
        </g>
      );
    case 'drop': // liquidity: a water level over bars
      return (
        <g>
          {[30, 46, 40, 62, 56, 78].map((h, i) => <rect key={i} x={200 + i * 26} y={118 - h} width="16" height={h} rx="4" fill={a(0.15 + i * 0.05)} />)}
          <path d="M282 10 C300 36 316 52 316 70 a34 34 0 0 1 -68 0 C248 52 264 36 282 10 Z" fill={a(0.45)} />
          <path d="M268 72 a14 14 0 0 0 14 14" fill="none" stroke={alpha('#ffffff', 0.6)} strokeWidth="4" strokeLinecap="round" />
          <Coins cx={150} base={112} n={4} rx={20} />
        </g>
      );
    case 'swap': // transfers: two cards and arrows
      return (
        <g>
          <rect x="170" y="30" width="80" height="52" rx="10" fill={a(0.35)} />
          <rect x="280" y="52" width="80" height="52" rx="10" fill={a(0.55)} />
          <path d="M210 98 C230 116 260 116 284 104" fill="none" stroke={a(0.6)} strokeWidth="4" strokeLinecap="round" />
          <polygon points="282,96 296,104 282,112" fill={a(0.6)} />
          <path d="M320 40 C300 20 268 18 246 26" fill="none" stroke={a(0.4)} strokeWidth="4" strokeLinecap="round" />
          <polygon points="248,18 234,28 250,34" fill={a(0.4)} />
          <Coins cx={130} base={112} n={4} rx={18} />
        </g>
      );
    case 'chart': // reports: a bar chart with a trend line
      return (
        <g>
          <rect x="190" y="14" width="160" height="100" rx="12" fill={a(0.12)} />
          {[26, 44, 34, 58, 70].map((h, i) => <rect key={i} x={206 + i * 28} y={104 - h} width="16" height={h} rx="4" fill={a(0.25 + i * 0.08)} />)}
          <path d="M212 70 L240 56 L268 62 L296 40 L324 26" fill="none" stroke={a(0.8)} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <Coins cx={150} base={112} n={4} rx={20} />
        </g>
      );
    case 'document': // a document with a seal
      return (
        <g>
          <rect x="230" y="10" width="96" height="112" rx="10" fill={a(0.3)} />
          {[30, 44, 58, 72].map((y, i) => <rect key={y} x="246" y={y} width={i % 2 ? 50 : 64} height="7" rx="3" fill={alpha('#ffffff', 0.55)} />)}
          <circle cx="306" cy="98" r="16" fill={a(0.6)} />
          <path d="M298 98 l6 6 l11 -12" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <Coins cx={180} base={114} n={4} rx={20} />
        </g>
      );
    case 'calendar': // recurring: a calendar with a repeat arrow
      return (
        <g>
          <rect x="220" y="18" width="110" height="96" rx="12" fill={a(0.3)} />
          <rect x="220" y="18" width="110" height="24" rx="12" fill={a(0.6)} />
          {[0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={232 + c * 24} y={52 + r * 15} width="14" height="9" rx="2" fill={alpha('#ffffff', r === 1 && c === 2 ? 0.9 : 0.45)} />))}
          <path d="M160 70 a30 30 0 1 1 30 30" fill="none" stroke={a(0.55)} strokeWidth="5" strokeLinecap="round" />
          <polygon points="182,92 196,100 182,110" fill={a(0.55)} />
        </g>
      );
    case 'wallet': // petty cash: a wallet with notes and coins
      return (
        <g>
          <rect x="226" y="20" width="96" height="44" rx="6" fill="#6FCF97" opacity="0.85" transform="rotate(-8 274 42)" />
          <rect x="210" y="40" width="140" height="74" rx="14" fill={a(0.55)} />
          <rect x="300" y="64" width="50" height="26" rx="8" fill={a(0.8)} />
          <circle cx="314" cy="77" r="5" fill="#fff" />
          <Coins cx={160} base={112} n={5} rx={20} />
        </g>
      );
    default: // growth: rising bars, a trend line and coins
      return (
        <g>
          {[18, 30, 26, 44, 38, 58, 52, 74, 68, 92].map((h, i) => <rect key={i} x={120 + i * 20} y={120 - h} width="12" height={h} rx="3" fill={a(0.1 + i * 0.025)} />)}
          <path d="M110 92 C150 80 170 88 200 70 S260 52 290 36 S330 22 352 12" fill="none" stroke={a(0.35)} strokeWidth="2" />
          <Coins cx={70} base={110} n={5} rx={26} /><Coins cx={112} base={112} n={3} rx={22} />
        </g>
      );
  }
}

/**
 * The page banner. art: growth (default), bank, card, drop, swap, chart,
 * document, calendar, wallet. actions: buttons shown on the right;
 * overline: a line above the title (a back link); children: under the subtitle (pills).
 */
export function PageHero({ icon: Icon, title, subtitle, art = 'growth', actions, children, overline, compact = false }) {
  const theme = useTheme();
  const p = theme.palette.primary.main;
  const dark = theme.palette.mode === 'dark';
  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', borderRadius: compact ? '18px' : '22px',
      px: compact ? { xs: 2, md: 2.5 } : { xs: 2.5, md: 3 },
      py: compact ? { xs: 1.5, md: 2 } : { xs: 2.5, md: 3 },
      background: `linear-gradient(100deg, ${alpha(p, dark ? 0.22 : 0.1)} 0%, ${alpha(p, dark ? 0.08 : 0.04)} 55%, ${alpha(p, dark ? 0.2 : 0.14)} 100%)`,
    }}>
      <Stack direction={compact ? 'row' : { xs: 'column', md: 'row' }} spacing={compact ? 1.5 : 2} alignItems={{ md: 'center' }}
        flexWrap={compact ? 'wrap' : undefined} useFlexGap={compact} sx={{ position: 'relative', zIndex: 1, ...(compact && { pr: { xl: 15 } }) }}>
        <Stack direction="row" spacing={compact ? 1.5 : 2.5} alignItems="center" sx={{ flex: compact ? '1 1 290px' : 1, minWidth: 0, pr: compact ? 0 : { md: actions ? 2 : 34 } }}>
          <Box sx={{ width: compact ? 52 : 72, height: compact ? 52 : 72, flexShrink: 0, borderRadius: compact ? '14px' : '20px', display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`, boxShadow: `0 10px 24px ${alpha(p, 0.35)}` }}>
            <Icon sx={{ fontSize: compact ? 28 : 38 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            {overline && <Box sx={{ mb: 0.25 }}>{overline}</Box>}
            <Typography component="h1" sx={{ fontWeight: 900, fontSize: compact ? { xs: 21, md: 25 } : { xs: 26, md: 32 }, letterSpacing: '-0.02em' }}>{title}</Typography>
            {subtitle && <Typography variant={compact ? 'body2' : 'body1'} color="text.secondary" sx={{ fontWeight: 500 }}>{subtitle}</Typography>}
            {children && <Box sx={{ mt: 1 }}>{children}</Box>}
          </Box>
        </Stack>
        {actions && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={compact ? { maxWidth: '100%' } : { pr: { md: 30 } }}>{actions}</Stack>}
      </Stack>
      <Box component="svg" viewBox="0 0 360 120" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, height: '100%', width: compact ? 220 : { xs: 200, md: 380 }, opacity: dark ? 0.5 : 0.9, display: compact ? { xs: 'none', xl: 'block' } : { xs: 'none', sm: 'block' }, pointerEvents: 'none' }}>
        <path d="M0 120 C80 95 150 110 230 80 S330 60 360 50 L360 120 Z" fill={alpha(p, 0.08)} />
        <Art kind={art} p={p} />
      </Box>
    </Box>
  );
}

/** The kit's primary action button (rounded, bold). */
export function ActionButton({ children, sx, ...props }) {
  return <Button variant="contained" disableElevation {...props} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 2.5, py: 1, whiteSpace: 'nowrap', ...sx }}>{children}</Button>;
}
