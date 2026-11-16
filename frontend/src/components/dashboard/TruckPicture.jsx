/*
 * The truck picture the dashboards draw on — one place, so changing the
 * picture is one change.
 *
 * The picture is a side view (public/images/fleet-truck-howo-side.webp,
 * transparent background). A card's content (truck number, checks,
 * compliance chips…) is laid out in an ordinary flat box and mapped onto the
 * container's side with a perspective transform, so it reads as painted on
 * the container. For a side view the side is nearly a rectangle and the
 * transform is little more than a fit; a three-quarter picture (such as
 * fleet-truck-howo.webp, kept in public/images) works too — only its SIDE
 * corners differ.
 *
 * SIDE is the container side's corners as fractions of the picture, measured
 * on the original 2173 × 724 image, inset a little from the corner castings.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Box } from '@mui/material';

export const TRUCK_PICTURE = '/images/fleet-truck-howo-side.webp';
// The truck on its own — tractor head, no trailer — wherever a truck alone is meant
// (registers, compliance pages, readiness). Transparent background.
/** The HOWO with its container, three-quarter front view: the workshop dashboard's truck. */
export const HOWO_PICTURE = '/images/fleet-truck-howo.webp';
export const TRACTOR_PICTURE = '/images/fleet-truck-tractor.webp';
// The trailer on its own, side view, transparent background (compliance → trailers).
export const TRAILER_PICTURE = '/images/fleet-trailer-side.webp';
const ASPECT = 2173 / 724;
// Top-left, top-right, bottom-right, bottom-left of the container side.
export const SIDE = [[0.3014, 0.1312], [0.9664, 0.1312], [0.9664, 0.5594], [0.3014, 0.5594]];

/*
 * Content is laid out at one fixed size and the whole box is scaled onto the
 * container. Laid out at whatever size the card happened to be, text kept its
 * size while the container shrank, and on a narrower card the rows ran into
 * each other. Fixed, it fits the same at every width — larger on a wide card,
 * smaller on a narrow one, never overlapping. The height follows the side's
 * own proportions, so nothing is stretched.
 */
export const DESIGN_WIDTH = 520;
const [TL, TR, , BL] = SIDE;
export const DESIGN_HEIGHT = Math.round(DESIGN_WIDTH * ((BL[1] - TL[1]) / ((TR[0] - TL[0]) * ASPECT)));

/** Solve a small linear system (Gaussian elimination with partial pivoting). */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * The CSS matrix3d that maps a w × h box (top-left origin) onto four points:
 * its corners go to top-left, top-right, bottom-right, bottom-left in turn.
 */
export function quadMatrix(w, h, corners) {
  const from = [[0, 0], [w, 0], [w, h], [0, h]];
  const A = []; const b = [];
  from.forEach(([x, y], i) => {
    const [u, v] = corners[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  });
  const [a, b2, c, d, e, f, g, h2] = solve(A, b);
  const n = (v) => Number(v.toFixed(8));
  return `matrix3d(${[a, d, 0, g, b2, e, 0, h2, 0, 0, 1, 0, c, f, 0, 1].map(n).join(',')})`;
}

/**
 * The truck, with `children` painted on the container side.
 *
 * Until the picture has a size (first paint, or no ResizeObserver as in
 * tests) the content sits flat over the side's bounding box, so it is never
 * missing — only not yet in perspective.
 */
export default function TruckPicture({ children, maxWidth = 760, dark = false, sx }) {
  const ref = useRef(null);
  const [size, setSize] = useState(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setSize((s) => (s && s.w === width && s.h === height ? s : { w: width, h: height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [tl, tr, , bl] = SIDE;
  let face;
  if (size) {
    const corners = SIDE.map(([x, y]) => [x * size.w, y * size.h]);
    face = {
      position: 'absolute', left: 0, top: 0, width: DESIGN_WIDTH, height: DESIGN_HEIGHT,
      transformOrigin: '0 0', transform: quadMatrix(DESIGN_WIDTH, DESIGN_HEIGHT, corners),
    };
  } else {
    face = {
      position: 'absolute', left: `${tl[0] * 100}%`, right: `${(1 - tr[0]) * 100}%`,
      top: `${tr[1] * 100}%`, bottom: `${(1 - bl[1]) * 100}%`,
    };
  }

  return (
    <Box ref={ref} sx={{ position: 'relative', width: '100%', maxWidth, mx: 'auto', aspectRatio: `${ASPECT}`, ...sx }}>
      <Box
        component="img"
        src={TRUCK_PICTURE}
        alt=""
        aria-hidden
        sx={{
          position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain',
          filter: dark ? 'brightness(.82) contrast(1.05)' : 'none',
        }}
      />
      <Box sx={{ ...face, overflow: 'hidden' }}>{children}</Box>
    </Box>
  );
}
