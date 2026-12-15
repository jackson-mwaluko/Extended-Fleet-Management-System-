import { useState } from 'react';
import { Box, ButtonBase, Slider, Stack, Typography } from '@mui/material';

const palette = [
  '#6366f1', '#4f46e5', '#7c3aed', '#a855f7', '#d946ef', '#ec4899',
  '#f472b6', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16',
  '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#38bdf8', '#3b82f6',
  '#2563eb', '#1e3a8a', '#0f172a', '#334155', '#64748b', '#78716c',
];

function toHsv(hex) {
  const [red, green, blue] = hex.slice(1).match(/../g).map((pair) => parseInt(pair, 16) / 255);
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  let hue = 0;
  if (delta) {
    if (max === red) hue = (green - blue) / delta;
    else if (max === green) hue = 2 + (blue - red) / delta;
    else hue = 4 + (red - green) / delta;
  }
  return { hue: (hue * 60 + 360) % 360, saturation: max ? delta / max * 100 : 0, brightness: max * 100 };
}

function toHex({ hue, saturation, brightness }) {
  const value = brightness / 100;
  const chroma = value * saturation / 100;
  const segment = hue / 60;
  const secondary = chroma * (1 - Math.abs(segment % 2 - 1));
  const channels = [
    [chroma, secondary, 0], [secondary, chroma, 0], [0, chroma, secondary],
    [0, secondary, chroma], [secondary, 0, chroma], [chroma, 0, secondary],
  ][Math.floor(segment) % 6];
  return `#${channels.map((channel) => Math.round((channel + value - chroma) * 255).toString(16).padStart(2, '0')).join('')}`;
}

export default function BrandColourPicker({ label, hex, onChange }) {
  const [pick, setPick] = useState(() => ({ label, hex, hsv: toHsv(hex) }));
  const hsv = pick.label === label && pick.hex === hex ? pick.hsv : toHsv(hex);
  const { hue, saturation, brightness } = hsv;
  const angle = hue * Math.PI / 180;
  const currentHex = toHex(hsv);

  const update = (next) => {
    const nextHex = toHex(next);
    setPick({ label, hex: nextHex, hsv: next });
    onChange(nextHex);
  };
  const chooseFromWheel = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const radius = bounds.width / 2;
    const x = event.clientX - bounds.left - radius;
    const y = event.clientY - bounds.top - radius;
    const next = Math.hypot(x, y);
    update({ ...hsv, hue: next ? (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 : hue, saturation: Math.min(100, next / radius * 100) });
  };

  return (
    <Stack component="section" aria-label="Colour wheel" spacing={1.25}
      sx={{ gridArea: 'wheel', minWidth: 0, p: 1.5, border: 1, borderColor: 'divider', borderRadius: '12px', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography component="h4" variant="body2" fontWeight={800} sx={{ flex: 1 }}>Colour wheel</Typography>
        <Box aria-hidden sx={{ width: 12, height: 12, flexShrink: 0, borderRadius: '50%', bgcolor: currentHex, border: 1, borderColor: 'divider' }} />
        <Typography variant="caption" color="text.secondary" aria-live="polite">{label} colour</Typography>
      </Stack>

      <Box aria-hidden data-colour-wheel onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        chooseFromWheel(event);
      }} onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) chooseFromWheel(event);
      }} sx={{
        position: 'relative', width: 164, maxWidth: '100%', aspectRatio: '1', alignSelf: 'center', borderRadius: '50%',
        cursor: 'crosshair', touchAction: 'none',
        bgcolor: 'white', backgroundImage: `linear-gradient(rgba(0,0,0,${1 - brightness / 100}), rgba(0,0,0,${1 - brightness / 100})), radial-gradient(circle closest-side, #fff, transparent), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)`,
      }}>
        <Box sx={{ position: 'absolute', left: `${50 + Math.sin(angle) * saturation / 2}%`, top: `${50 - Math.cos(angle) * saturation / 2}%`,
          width: 14, height: 14, borderRadius: '50%', border: '2px solid white', boxShadow: '0 0 0 1px rgba(0,0,0,0.55)',
          bgcolor: currentHex, transform: 'translate(-50%, -50%)', pointerEvents: 'none' }} />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.25 }}>
        {[['hue', 'Hue', 359], ['saturation', 'Saturation', 100], ['brightness', 'Brightness', 100]].map(([key, name, max]) => (
          <Box key={key} sx={{ gridColumn: key === 'brightness' ? '1 / -1' : undefined }}>
            <Typography variant="caption" color="text.secondary" display="block">{name}</Typography>
            <Slider aria-label={name} max={max} value={Math.min(max, Math.round(hsv[key]))} size="small"
              onChange={(_event, value) => update({ ...hsv, [key]: value })} sx={{ display: 'block', my: -0.35 }} />
          </Box>
        ))}
      </Box>

      <Box role="group" aria-label="Colour presets" sx={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 0.5 }}>
        {palette.map((colour) => (
          <ButtonBase key={colour} type="button" aria-label={`Use ${colour}`} aria-pressed={currentHex === colour} title={colour}
            onClick={() => update(toHsv(colour))} sx={{
              width: '100%', aspectRatio: '1', borderRadius: '50%', bgcolor: colour, border: '1px solid', borderColor: 'divider',
              '&[aria-pressed="true"], &.Mui-focusVisible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 1 },
            }} />
        ))}
      </Box>
    </Stack>
  );
}
