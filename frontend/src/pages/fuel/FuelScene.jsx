/*
 * A soft lavender scene for Fuel page headings: a fuel station with a pump,
 * bushes and a tanker truck. Pure SVG, no image files, follows the theme.
 */
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';

export default function FuelScene({ sx }) {
  const t = useTheme();
  const dark = t.palette.mode === 'dark';
  const p = t.palette.primary.main;
  const light = dark ? '#3b3470' : '#ede9fe';
  const mid = dark ? '#5b51a8' : '#c4b5fd';
  const deep = dark ? '#8b7cf6' : '#8b5cf6';
  const white = dark ? '#c7c2f0' : '#ffffff';
  const leaf = dark ? '#4d7c4f' : '#a3d9a5';
  const leafDark = dark ? '#3f6b41' : '#7cc47f';
  return (
    <Box component="svg" viewBox="0 0 640 160" aria-hidden sx={{ display: 'block', width: '100%', height: '100%', ...sx }}>
      <defs>
        <linearGradient id="fs-canopy" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={mid} /><stop offset="1" stopColor={deep} /></linearGradient>
        <linearGradient id="fs-box" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={light} /><stop offset="1" stopColor={mid} /></linearGradient>
        <radialGradient id="fs-glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stopColor={white} stopOpacity="0.9" /><stop offset="1" stopColor={white} stopOpacity="0" /></radialGradient>
      </defs>
      {/* clouds and ground */}
      <ellipse cx="560" cy="40" rx="70" ry="26" fill="url(#fs-glow)" />
      <ellipse cx="190" cy="34" rx="60" ry="20" fill="url(#fs-glow)" />
      <ellipse cx="350" cy="152" rx="320" ry="10" fill={light} />
      {/* bushes left */}
      <circle cx="40" cy="134" r="22" fill={leaf} /><circle cx="70" cy="126" r="28" fill={leafDark} /><circle cx="100" cy="138" r="16" fill={leaf} />
      {/* station canopy */}
      <rect x="150" y="18" width="150" height="16" rx="5" fill="url(#fs-canopy)" />
      <rect x="156" y="34" width="138" height="5" rx="2" fill={mid} opacity="0.7" />
      <circle cx="270" cy="26" r="3.5" fill={white} opacity="0.9" />
      <rect x="219" y="39" width="12" height="108" rx="3" fill={deep} opacity="0.85" />
      {/* pump */}
      <rect x="236" y="92" width="38" height="56" rx="7" fill={mid} />
      <rect x="242" y="99" width="26" height="15" rx="3" fill={white} />
      <rect x="246" y="120" width="18" height="4" rx="2" fill={deep} />
      <path d="M274 104 q12 2 12 14 v18" stroke={deep} strokeWidth="3" fill="none" strokeLinecap="round" />
      {/* bushes middle */}
      <circle cx="320" cy="140" r="14" fill={leaf} /><circle cx="338" cy="136" r="18" fill={leafDark} />
      {/* truck: trailer box */}
      <rect x="440" y="44" width="160" height="82" rx="10" fill="url(#fs-box)" stroke={mid} />
      <path d="M520 70 c-8 12 -12 18 -12 24 a12 12 0 0 0 24 0 c0 -6 -4 -12 -12 -24z" fill={p} opacity="0.75" />
      {/* cab */}
      <path d="M384 126 v-48 q0 -18 18 -24 l30 -6 q8 0 8 8 v70z" fill={white} stroke={mid} />
      <path d="M392 82 q2 -14 14 -18 l22 -4 v24 h-36z" fill={mid} opacity="0.8" />
      <rect x="384" y="104" width="14" height="6" rx="2" fill={light} />
      {/* chassis and wheels */}
      <rect x="380" y="124" width="224" height="8" rx="4" fill={deep} opacity="0.7" />
      {[410, 480, 540, 575].map((x) => (
        <g key={x}><circle cx={x} cy="136" r="13" fill={dark ? '#1e1b3a' : '#374151'} /><circle cx={x} cy="136" r="5" fill={white} /></g>
      ))}
      {/* bushes right */}
      <circle cx="612" cy="138" r="16" fill={leaf} /><circle cx="632" cy="130" r="20" fill={leafDark} />
    </Box>
  );
}
