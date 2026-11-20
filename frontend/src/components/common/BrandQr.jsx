/*
 * A branded QR code: rounded dots in the brand colours, rounded corner
 * markers, and the FleetOps mark in the middle. Uses the highest error
 * correction (H, ~30%) so the logo in the centre does not stop it scanning.
 */
import { useId, useMemo } from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import FleetOpsMark from './FleetOpsMark.jsx';
import QRCode from 'qrcode';

/** The dark modules of the QR, as a size and a lookup. Exported for the tests. */
export function qrMatrix(value) {
  const qr = QRCode.create(String(value || ' '), { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  return { n, dark: (r, c) => Boolean(qr.modules.get(r, c)) };
}

const inFinder = (r, c, n) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);

export default function BrandQr({ value, size = 240, label = 'QR code', colours }) {
  const theme = useTheme();
  const a = colours?.a || theme.palette.primary.main;
  const b = colours?.b || theme.palette.primary.dark;
  const { n, dark } = useMemo(() => qrMatrix(value), [value]);
  // Each QR its own gradient: with several on a page, a shared id would paint them all alike.
  const inkId = `qrInk-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const quiet = 2; // white margin, in modules
  const total = n + quiet * 2;
  // The middle left clear for the logo (about a fifth of the code).
  const hole = Math.max(5, Math.round(n * 0.22) | 1);
  const h0 = Math.floor((n - hole) / 2);
  const inHole = (r, c) => r >= h0 && r < h0 + hole && c >= h0 && c < h0 + hole;

  const dots = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!dark(r, c) || inFinder(r, c, n) || inHole(r, c)) continue;
      dots.push(<rect key={`${r}-${c}`} x={c + quiet + 0.06} y={r + quiet + 0.06} width={0.88} height={0.88} rx={0.3} />);
    }
  }
  const finder = (r, c) => (
    <g key={`f${r}-${c}`}>
      <rect x={c + quiet + 0.5} y={r + quiet + 0.5} width={6} height={6} rx={1.3} fill="none" stroke={`url(#${inkId})`} strokeWidth={1} />
      <rect x={c + quiet + 2} y={r + quiet + 2} width={3} height={3} rx={0.7} fill={`url(#${inkId})`} />
    </g>
  );
  const logo = size * (hole / total) * 0.92;

  return (
    <Box sx={{ position: 'relative', width: size, height: size }}>
      <svg role="img" aria-label={label} viewBox={`0 0 ${total} ${total}`} width={size} height={size} shapeRendering="geometricPrecision">
        <defs>
          <linearGradient id={inkId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={a} />
            <stop offset="100%" stopColor={b} />
          </linearGradient>
        </defs>
        <rect width={total} height={total} rx={2.2} fill="#fff" />
        <g fill={`url(#${inkId})`}>{dots}</g>
        {finder(0, 0)}{finder(0, n - 7)}{finder(n - 7, 0)}
      </svg>
      {/* The FleetOps mark in the middle */}
      <Box sx={{ position: 'absolute', left: '50%', top: '50%', width: logo, height: logo, transform: 'translate(-50%, -50%)', borderRadius: `${logo * 0.26}px`, p: `${Math.max(3, logo * 0.1)}px`, bgcolor: '#fff', boxShadow: '0 4px 12px -4px rgba(15,23,42,.35)', boxSizing: 'border-box' }}>
        <FleetOpsMark size="100%" />
      </Box>
    </Box>
  );
}
