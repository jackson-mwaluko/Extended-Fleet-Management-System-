/*
 * The brand colour from Settings, in the shades the pages use.
 *
 * Banners, buttons, tabs and accents read these instead of fixed hex, so
 * changing the brand colour in Settings (app-wide or a company's own) recolours
 * them. Status colours (red, amber, green…) are meanings, not brand, and stay.
 */
import { useMemo } from 'react';
import { useTheme } from '@mui/material/styles';

const toRgb = (hex) => {
  const h = String(hex || '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return Number.isNaN(n) ? [99, 102, 241] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
/** Towards white (amount > 0) or black (amount < 0), 0–1. */
export const mix = (hex, amount) => {
  const rgb = toRgb(hex);
  return toHex(rgb.map((v) => (amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))));
};

/** Every shade the pages use, from one brand colour. */
export function brandPalette(primary) {
  const main = /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(primary || '')) ? (primary.startsWith('#') ? primary : `#${primary}`) : '#6366f1';
  return {
    main,
    mid: mix(main, 0.1),
    soft: mix(main, 0.22),
    light: mix(main, 0.4),
    pale: mix(main, 0.6),
    wash: mix(main, 0.86),
    mist: mix(main, 0.94),
    dark: mix(main, -0.16),
    deep: mix(main, -0.32),
    /** The banner: deep to light, left to right. */
    banner: `linear-gradient(110deg, ${mix(main, -0.32)} 0%, ${main} 38%, ${mix(main, 0.1)} 62%, ${mix(main, 0.4)} 100%)`,
  };
}

/** The brand palette for the theme in force; re-renders when the brand colour changes. */
export function useBrand() {
  const theme = useTheme();
  const primary = theme?.palette?.primary?.main;
  return useMemo(() => brandPalette(primary), [primary]);
}
