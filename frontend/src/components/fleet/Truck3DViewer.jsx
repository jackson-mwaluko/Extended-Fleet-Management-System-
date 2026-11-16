/*
 * The 3D truck, as one reusable piece.
 *
 *   <Truck3DViewer truckNumber="T101EPN" trailerNumber="T795EPU"
 *     componentStates={states} selectedComponent={part} onSelectComponent={setPart} />
 *
 * Pass onSelectComponent and the parts become clickable (truckComponents.js
 * resolves a click to a part); pass componentStates and parts in trouble are
 * coloured red / orange / blue and carry a marker.
 *
 * The model is public/models/fleet-truck.glb — the supplied "3D Model/Truck 3D Model.glb",
 * compressed for the web (26 MB → 3.4 MB) by scripts/build-truck-model.mjs,
 * which also gives each part its own materials and adds six blank plate surfaces. On load the truck's registration
 * is painted on the front plate and both cab doors, and the trailer's on the
 * rear plate and both trailer sides (truckPlates.js), so the numbers turn with
 * the truck like real paint.
 *
 * Geometry: metres, Y up, the cab facing +Z. model-viewer's theta is 0° at +Z
 * (the front) and 90° at +X, which is the truck's left (nearside) side.
 * Distances are from the middle of the rig, which is why front and rear sit
 * further out than the sides.
 *
 * The mouse wheel does not zoom: on a page that scrolls, a wheel over the
 * truck should scroll the page, not fly the camera into the cab. Zoom is on
 * the + / − buttons instead (and pinch is off with it, for the same reason).
 */
import { cardShadow } from '../../theme/tokens.js';
import { useEffect, useRef, useState } from 'react';
import '@google/model-viewer';
import { Box, Button, ButtonBase, LinearProgress, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ThreeSixtyIcon from '@mui/icons-material/ThreeSixty';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrongOutlined';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import PauseIcon from '@mui/icons-material/PauseRounded';
import ZoomInIcon from '@mui/icons-material/ZoomInRounded';
import ZoomOutIcon from '@mui/icons-material/ZoomOutRounded';
import SwipeIcon from '@mui/icons-material/SwipeOutlined';
import { formatPlate, paintTruckPlates } from './truckPlates.js';
import {
  COLOURED, DEFAULT_TWIN, STATUS, applyComponentColours, camerasFor, codeFromMaterialName, componentByCode, statusOf,
} from './truckComponents.js';

const BASE = import.meta.env?.BASE_URL || '/';
const MESHOPT_DECODER = `${BASE}models/meshopt_decoder.js`;
/*
 * Where the model is downloaded from: the public Supabase copy by default.
 * VITE_TRUCK_MODEL_URL can point elsewhere, or be "local" for the copy bundled
 * with the website. backend/scripts/upload-truck-model.mjs refreshes Supabase.
 * Exported for the tests.
 */
// The public Supabase copy (bucket fleet-models). Not a secret: the file is
// public. Kept here, not only in .env, because .env files never reach the build
// server, and a build without it fell back to a site copy the host did not have.
export const SUPABASE_TRUCK_MODEL = 'https://tvqwrggiwcuhcfpqbynm.supabase.co/storage/v1/object/public/fleet-models/fleet-truck.glb';
export const FLEET_TRUCK_SRC = 'models/fleet-truck.glb';
export const modelUrl = (twinSrc, configured = import.meta.env?.VITE_TRUCK_MODEL_URL) => {
  // Only the fleet truck lives in Supabase; any other model keeps its own file.
  if (twinSrc !== FLEET_TRUCK_SRC) return `${BASE}${twinSrc}`;
  const value = String(configured ?? '').trim();
  // "local" serves the copy bundled with the website (public/models/).
  if (value.toLowerCase() === 'local') return `${BASE}${twinSrc}`;
  return value || SUPABASE_TRUCK_MODEL;
};
/** Where the fleet truck is downloaded from (Supabase by default). */
export const TRUCK_MODEL = modelUrl(DEFAULT_TWIN.src);

/*
 * The model is meshopt-compressed. model-viewer carries the decoder but only
 * switches it on once told where one lives, and it must know before the first
 * model loads — so this runs as the module loads, with a copy served from our
 * own public folder rather than a CDN.
 */
/**
 * Why the 3D truck did not show, in words a person can act on. Checks, in
 * order: 3D graphics (WebGL) in the browser, then what the server sent for the
 * model file — a missing file, or the web page sent in its place (a server
 * that answers every unknown address with the app). Exported for the tests.
 */
export async function diagnoseModel(url, { fetchImpl = (typeof fetch === 'function' ? fetch : null), hasWebGL = webglAvailable } = {}) {
  if (!hasWebGL()) return 'This browser has 3D graphics (WebGL) switched off or blocked. Turn on hardware acceleration in the browser settings.';
  if (!fetchImpl) return 'The 3D model could not be loaded.';
  try {
    const res = await fetchImpl(url, { cache: 'no-store' });
    if (!res.ok) return `The 3D model file is missing on the server (${res.status} for ${url}). Redeploy so public/models/ is included.`;
    const type = String(res.headers?.get?.('content-type') || '');
    if (type.includes('text/html')) return `The server sent a web page instead of the 3D model (${url}). The model file is not on the server, or the web server sends the app for unknown files.`;
    return 'The 3D model downloaded but could not be drawn on this device.';
  } catch {
    return `The 3D model could not be downloaded (${url}). Check the connection or the server.`;
  }
}

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch { return false; }
}

const ModelViewer = typeof customElements !== 'undefined' ? customElements.get('model-viewer') : null;
if (ModelViewer && !ModelViewer.meshoptDecoderLocation) ModelViewer.meshoptDecoderLocation = MESHOPT_DECODER;

const FIELD_OF_VIEW = '30deg';
const AUTO_TARGET = 'auto auto auto';

const VIEW_LABELS = [
  ['3D', '3D View', '3d'], ['FRONT', 'Front', 'front'],
  // Sides are named as the component register names its parts: its RIGHT
  // door, tyres and tank are on +X (right as seen standing in front).
  ['LEFT', 'Left Side', 'left'], ['RIGHT', 'Right Side', 'right'],
  ['REAR', 'Rear', 'rear'], ['TOP', 'Top', 'top'],
];
const CLOSE_UP_LABELS = { INTERIOR: 'Interior', TRUCK_PLATE: 'Truck No.', TRAILER_PLATE: 'Trailer No.' };

/**
 * A model's camera presets: the six views along the bottom (with a picture
 * each, where the model has them) and its close-ups (interior, the plates).
 */
export function viewsFor(twin = DEFAULT_TWIN) {
  const cams = camerasFor(twin);
  const thumbs = twin.thumbs ? `${BASE}${twin.thumbs}` : null;
  const views = VIEW_LABELS.map(([key, label, file]) => ({
    key, label, ...cams.views[key], thumb: thumbs ? `${thumbs}/${file}.webp` : null,
  }));
  const closeUps = Object.entries(cams.closeUps || {}).map(([key, cam]) => ({ key, label: CLOSE_UP_LABELS[key] || key, ...cam }));
  return { views, closeUps, all: [...views, ...closeUps] };
}

/** The default model's presets, for anything that needs them without a model in hand. */
export const VIEWS = viewsFor(DEFAULT_TWIN).views;
export const CLOSE_UPS = viewsFor(DEFAULT_TWIN).closeUps;

function ControlButton({ title, icon: Icon, onClick, active }) {
  return (
    <Tooltip title={title} placement="right">
      <ButtonBase
        onClick={onClick}
        aria-label={title}
        sx={{
          width: 36, height: 36, borderRadius: '50%',
          color: active ? '#fff' : 'primary.main',
          bgcolor: active ? 'primary.main' : 'transparent',
          '&:hover': { bgcolor: (t) => (active ? t.palette.primary.dark : alpha(t.palette.primary.main, 0.1)) },
        }}
      >
        <Icon fontSize="small" />
      </ButtonBase>
    </Tooltip>
  );
}

function Segmented({ value, options, onChange }) {
  return (
    <Stack direction="row" sx={{ p: 0.4, borderRadius: 999, bgcolor: (t) => alpha(t.palette.background.paper, 0.92), boxShadow: cardShadow }}>
      {options.map((option) => {
        const active = value === option.key;
        return (
          <ButtonBase
            key={option.key}
            aria-pressed={active}
            onClick={() => onChange(option.key)}
            sx={{
              px: 1.6, py: 0.6, borderRadius: 999, fontSize: 12.5, fontWeight: 700,
              color: active ? '#fff' : 'text.secondary', bgcolor: active ? 'primary.main' : 'transparent',
              transition: 'background-color .15s ease',
            }}
          >
            {option.label}
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

/**
 * @param truckNumber    painted on the front plate and the cab doors
 * @param trailerNumber  painted on the rear plate and the trailer sides;
 *                       `undefined` = not known yet, `null` = no trailer hooked
 * @param componentStates  { CODE: { status } } — parts in trouble are coloured and marked
 * @param selectedComponent  the part picked, glowing and marked
 * @param onSelectComponent  makes parts clickable; called with the part (or null)
 * @param twin           the 3D model to draw (truckComponents.js); the default if left out
 * @param chips          anything to pin top-left (status chips)
 * @param height         viewer height (sx value)
 * @param startOrbit     where the camera starts, when not the model's 3D view
 *                       (a short card wants the truck closer)
 */
export default function Truck3DViewer({
  truckNumber, trailerNumber, chips, height = { xs: 340, md: 500 },
  componentStates = null, selectedComponent = null, onSelectComponent, twin = DEFAULT_TWIN,
  showViews = true, showControls = true, showExterior = true, autoRotate = true, startOrbit = null, sx,
}) {
  const frame = useRef(null);
  const viewer = useRef(null);
  const [view, setView] = useState('3D');
  const [spinning, setSpinning] = useState(autoRotate);
  const [progress, setProgress] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failReason, setFailReason] = useState('');
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState(null); // { code, x, y } under the pointer
  const pressed = useRef(null);
  const lastHover = useRef(0);
  const pickable = typeof onSelectComponent === 'function';
  const presets = viewsFor(twin);
  // A different model is a different file: start over on it.
  useEffect(() => { setLoaded(false); setView('3D'); setProgress(0); setFailed(false); }, [twin.key]);

  const goTo = (key) => {
    const preset = presets.all.find((v) => v.key === key);
    const el = viewer.current;
    setView(key);
    setSpinning(false);
    if (!el || !preset) return;
    el.cameraTarget = preset.target || AUTO_TARGET;
    el.cameraOrbit = preset.orbit;
  };
  const reset = () => { goTo('3D'); setSpinning(true); };
  const zoom = (factor) => {
    const el = viewer.current;
    const orbit = el?.getCameraOrbit?.();
    if (!orbit) return;
    el.cameraOrbit = `${orbit.theta}rad ${orbit.phi}rad ${Math.min(50, Math.max(3, orbit.radius * factor))}m`;
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else frame.current?.requestFullscreen?.();
  };

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const onRef = (el) => {
    viewer.current = el;
    if (!el || el.dataset.wired) return;
    el.dataset.wired = '1';
    el.addEventListener('progress', (e) => setProgress(Number(e.detail?.totalProgress || 0)));
    el.addEventListener('load', () => setLoaded(true));
    el.addEventListener('error', (e) => {
      setFailed(true);
      // eslint-disable-next-line no-console
      console.error('3D truck failed to load', e?.detail || e);
      diagnoseModel(el.getAttribute('src') || '').then(setFailReason);
    });
    // Dragging the truck is a choice of view; stop the turntable so it stays put.
    el.addEventListener('camera-change', (e) => { if (e.detail?.source === 'user-interaction') setSpinning(false); });
  };

  /*
   * A click picks the part under the pointer, from the material it hit. A drag
   * that turns the truck also ends in a click, so anything that moved more
   * than a few pixels is a turn, not a pick.
   */
  const pickAt = (event) => {
    const el = viewer.current;
    if (!el?.materialFromPoint) return null;
    const box = el.getBoundingClientRect();
    return codeFromMaterialName(el.materialFromPoint(event.clientX - box.left, event.clientY - box.top)?.name, twin);
  };
  const onPointerDown = (event) => { pressed.current = { x: event.clientX, y: event.clientY }; };
  const onClick = (event) => {
    if (!pickable || !loaded) return;
    const start = pressed.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    const code = pickAt(event);
    setSpinning(false);
    onSelectComponent(code ? componentByCode(code, twin) : null);
  };
  const onPointerMove = (event) => {
    if (!pickable || !loaded || event.buttons) return;
    const now = performance.now();
    if (now - lastHover.current < 120) return; // a pick is a ray through the whole truck
    lastHover.current = now;
    const box = viewer.current.getBoundingClientRect();
    const code = pickAt(event);
    setHover(code ? { code, x: event.clientX - box.left, y: event.clientY - box.top } : null);
  };

  // Colour the parts by condition, and the selected one, whenever either changes.
  useEffect(() => {
    if (!loaded || !viewer.current) return;
    applyComponentColours(viewer.current, componentStates || {}, selectedComponent?.code || null, twin);
  }, [loaded, componentStates, selectedComponent?.code, twin]);

  // Paint the numbers once the model is in, and again whenever they change
  // (the trailer is often only known a moment after the page opens).
  useEffect(() => {
    if (!loaded || !viewer.current) return;
    paintTruckPlates(viewer.current, { truck: truckNumber, trailer: trailerNumber }).catch(() => {});
  }, [loaded, truckNumber, trailerNumber]);

  const plates = [
    truckNumber && { key: 'TRUCK_PLATE', text: formatPlate(truckNumber), title: 'Show the truck number plate' },
    trailerNumber && { key: 'TRAILER_PLATE', text: formatPlate(trailerNumber), title: 'Show the trailer number plate' },
  ].filter(Boolean);
  const interior = view === 'INTERIOR';
  // A marker on every part in trouble, and on the one picked.
  const markers = twin.components.filter((part) => COLOURED.has(statusOf(componentStates, part.code)) || part.code === selectedComponent?.code);

  return (
    <Box
      ref={frame}
      sx={{
        position: 'relative', borderRadius: full ? 0 : '16px', overflow: 'hidden', border: '1px solid',
        borderColor: (t) => alpha(t.palette.divider, 0.7),
        // A studio: light from above, a soft glow on the floor.
        background: (t) => [
          `radial-gradient(90% 55% at 50% 78%, ${alpha(t.palette.primary.main, 0.13)}, transparent 70%)`,
          `linear-gradient(180deg, ${alpha(t.palette.primary.main, 0.06)} 0%, ${t.palette.background.paper} 42%, ${alpha(t.palette.primary.main, 0.035)} 100%)`,
        ].join(', '),
        display: 'flex', flexDirection: 'column',
        ...sx,
      }}
    >
      {/* A faint dotted floor, fading out towards the top — decoration only. */}
      <Box aria-hidden sx={{
        position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0,
        backgroundImage: (t) => `radial-gradient(${alpha(t.palette.text.primary, 0.09)} 1px, transparent 1.2px)`,
        backgroundSize: '22px 22px',
        maskImage: 'linear-gradient(180deg, transparent 18%, #000 75%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(180deg, transparent 18%, #000 75%, transparent 100%)',
      }}
      />
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1} sx={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 3, pointerEvents: 'none' }}>
        <Stack direction="row" spacing={0.75} sx={{ pointerEvents: 'auto' }} flexWrap="wrap" useFlexGap>{chips}</Stack>
        <Box sx={{ pointerEvents: 'auto', display: showExterior && presets.all.some((v) => v.key === 'INTERIOR') ? 'block' : 'none' }}>
          <Segmented
            value={interior ? 'INTERIOR' : 'EXTERIOR'}
            options={[{ key: 'EXTERIOR', label: 'Exterior' }, { key: 'INTERIOR', label: 'Interior' }]}
            onChange={(key) => (key === 'INTERIOR' ? goTo('INTERIOR') : reset())}
          />
        </Box>
      </Stack>

      {showControls && (
        <Stack spacing={0.6} sx={{
          position: 'absolute', left: 14, top: '42%', transform: 'translateY(-50%)', zIndex: 3, p: 0.6, borderRadius: 999,
          bgcolor: (t) => alpha(t.palette.background.paper, 0.72), backdropFilter: 'blur(12px)',
          border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6),
          boxShadow: cardShadow,
        }}
        >
          <ControlButton title={spinning ? 'Stop turning' : 'Turn 360°'} icon={spinning ? PauseIcon : ThreeSixtyIcon} active={spinning} onClick={() => setSpinning((s) => !s)} />
          <ControlButton title="Zoom in" icon={ZoomInIcon} onClick={() => zoom(0.8)} />
          <ControlButton title="Zoom out" icon={ZoomOutIcon} onClick={() => zoom(1.25)} />
          <ControlButton title={full ? 'Leave full screen' : 'Full screen'} icon={full ? FullscreenExitIcon : FullscreenIcon} onClick={toggleFullscreen} />
          <ControlButton title="Reset view" icon={CenterFocusStrongIcon} onClick={reset} />
        </Stack>
      )}

      <Box sx={{ height: full ? 'auto' : height, flex: full ? 1 : 'none', position: 'relative' }}>
        {/* The turntable ring under the truck — decoration, behind the canvas. */}
        {/* Only on the full viewer: on a short card it sits over the truck. */}
        {!interior && showViews && (
          <Box aria-hidden sx={{ position: 'absolute', left: '50%', bottom: '9%', transform: 'translateX(-50%)', width: '72%', maxWidth: 820, pointerEvents: 'none', zIndex: 0 }}>
            {/* A lit platform: a glowing disc, a fine outer ring and a dashed inner track. */}
            <Box sx={{
              position: 'relative', width: '100%', aspectRatio: '6.2 / 1', borderRadius: '50%',
              background: (t) => `radial-gradient(closest-side, ${alpha(t.palette.primary.main, 0.16)}, ${alpha(t.palette.primary.main, 0.06)} 62%, transparent 100%)`,
              border: '1.5px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.3),
              boxShadow: (t) => `0 0 0 8px ${alpha(t.palette.primary.main, 0.04)}, 0 18px 40px -18px ${alpha(t.palette.primary.main, 0.45)}`,
            }}
            >
              <Box sx={{ position: 'absolute', inset: '16% 9%', borderRadius: '50%', border: '1.5px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.22) }} />
            </Box>
            <Stack direction="row" alignItems="center" justifyContent="center" sx={{ mt: 0.9 }}>
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{
                px: 1.1, py: 0.3, borderRadius: 999, color: 'primary.main',
                bgcolor: (t) => alpha(t.palette.background.paper, 0.85), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2),
              }}
              >
                <ThreeSixtyIcon sx={{ fontSize: 15 }} />
                <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', color: 'text.primary' }}>360°</Typography>
              </Stack>
            </Stack>
          </Box>
        )}

        <model-viewer
          ref={onRef}
          src={modelUrl(twin.src)}
          alt={`3D model of truck ${truckNumber || ''}`.trim()}
          camera-controls
          disable-zoom
          touch-action="pan-y"
          interaction-prompt="none"
          {...(spinning ? { 'auto-rotate': true } : {})}
          auto-rotate-delay="0"
          rotation-per-second="14deg"
          camera-orbit={startOrbit || presets.views[0].orbit}
          camera-target={presets.views[0].target}
          field-of-view={FIELD_OF_VIEW}
          min-camera-orbit="auto 0deg 3m"
          max-camera-orbit="auto 95deg 50m"
          shadow-intensity="1"
          shadow-softness="0.9"
          exposure="1.05"
          environment-image="neutral"
          interpolation-decay="110"
          style={{
            width: '100%', height: '100%', position: 'relative', zIndex: 1, background: 'transparent',
            '--poster-color': 'transparent', '--min-hotspot-opacity': '0', cursor: hover ? 'pointer' : undefined,
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
          onClick={onClick}
        >
          {loaded && markers.map((part) => {
            const status = statusOf(componentStates, part.code);
            const selected = part.code === selectedComponent?.code;
            const colour = COLOURED.has(status) ? STATUS[status].hex : '#7c3aed';
            return (
              <Box
                key={part.code}
                component="button"
                type="button"
                slot={`hotspot-${part.code}`}
                data-position={part.anchor.map((v) => `${v}m`).join(' ')}
                data-normal={part.normal.map((v) => `${v}m`).join(' ')}
                aria-label={`${part.name}: ${STATUS[status].label}`}
                onClick={(event) => { event.stopPropagation(); onSelectComponent?.(part); }}
                sx={{
                  all: 'unset', cursor: pickable ? 'pointer' : 'default', position: 'relative', display: 'block',
                  width: selected ? 24 : 18, height: selected ? 24 : 18, borderRadius: '50%',
                  bgcolor: colour, border: '3px solid #fff', boxShadow: `0 0 0 3px ${alpha(colour, 0.35)}, 0 4px 12px rgba(0,0,0,.25)`,
                  '@keyframes markerPulse': { '0%': { boxShadow: `0 0 0 0 ${alpha(colour, 0.55)}` }, '100%': { boxShadow: `0 0 0 14px ${alpha(colour, 0)}` } },
                  animation: status === 'CRITICAL' ? 'markerPulse 1.6s ease-out infinite' : 'none',
                  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                  '& .label': {
                    position: 'absolute', left: '50%', bottom: 'calc(100% + 8px)', transform: 'translateX(-50%)',
                    whiteSpace: 'nowrap', px: 1, py: 0.4, borderRadius: '8px', fontSize: 11.5, fontWeight: 700,
                    color: '#fff', bgcolor: 'rgba(15, 23, 42, 0.92)', pointerEvents: 'none',
                    opacity: selected ? 1 : 0, transition: 'opacity .15s ease',
                  },
                  '&:hover .label, &:focus-visible .label': { opacity: 1 },
                }}
              >
                <span className="label">{part.name} · {STATUS[status].label}</span>
              </Box>
            );
          })}
        </model-viewer>

        {hover && (
          <Box sx={{
            position: 'absolute', left: hover.x + 14, top: hover.y + 14, zIndex: 4, pointerEvents: 'none',
            px: 1, py: 0.45, borderRadius: '8px', fontSize: 12, fontWeight: 700, color: '#fff', bgcolor: 'rgba(15, 23, 42, 0.9)', whiteSpace: 'nowrap',
          }}
          >
            {componentByCode(hover.code, twin)?.name}
            {componentStates && <Box component="span" sx={{ opacity: 0.75, fontWeight: 600 }}> · {STATUS[statusOf(componentStates, hover.code)].label}</Box>}
          </Box>
        )}
        {!loaded && !failed && (
          <Stack alignItems="center" justifyContent="center" spacing={1.2} sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 600 }}>Loading the 3D truck…</Typography>
            <LinearProgress variant={progress > 0 ? 'determinate' : 'indeterminate'} value={progress * 100} sx={{ width: 180, height: 6, borderRadius: 99 }} />
          </Stack>
        )}
        {failed && (
          <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0, zIndex: 2 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 600 }}>The 3D truck could not be shown.</Typography>
            {failReason && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5, maxWidth: 380, textAlign: 'center', px: 2 }}>{failReason}</Typography>}
            <Button size="small" variant="outlined" onClick={() => { setFailed(false); setFailReason(''); setLoaded(false); const el = viewer.current; if (el) { const src = el.getAttribute('src'); el.setAttribute('src', ''); el.setAttribute('src', src); } }}
              sx={{ mt: 1.25, borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>Try again</Button>
          </Stack>
        )}

        {loaded && (
          <Stack direction="row" spacing={0.6} alignItems="center" sx={{
            position: 'absolute', left: 12, bottom: 10, zIndex: 3, color: 'text.secondary', pointerEvents: 'none',
            px: 1.1, py: 0.45, borderRadius: 999, bgcolor: (t) => alpha(t.palette.background.paper, 0.72), backdropFilter: 'blur(10px)',
            border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6),
          }}
          >
            <SwipeIcon sx={{ fontSize: 16, color: 'primary.main' }} />
            <Typography sx={{ fontSize: 12, fontWeight: 650 }}>{pickable ? 'Drag to turn · click a part to inspect it' : 'Drag to turn · buttons to zoom'}</Typography>
          </Stack>
        )}
        {loaded && twin.plates && plates.length > 0 && (
          <Stack direction="row" spacing={0.75} sx={{ position: 'absolute', right: 12, bottom: 10, zIndex: 3 }}>
            {plates.map((plate) => (
              <Tooltip key={plate.key} title={plate.title}>
                <ButtonBase
                  onClick={() => goTo(plate.key)}
                  aria-pressed={view === plate.key}
                  aria-label={`Show the plate ${plate.text}`}
                  sx={{
                    px: 1.1, py: 0.35, borderRadius: '6px', fontSize: 12, fontWeight: 900, letterSpacing: '0.04em',
                    border: '2px solid #111827', color: '#111827',
                    bgcolor: plate.key === 'TRAILER_PLATE' ? '#f7c600' : '#fff',
                    boxShadow: view === plate.key ? (t) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.45)}` : 'none',
                  }}
                >
                  {plate.text}
                </ButtonBase>
              </Tooltip>
            ))}
          </Stack>
        )}
      </Box>

      {showViews && (
        <Box sx={{
          position: 'relative', zIndex: 1, display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', md: 'repeat(6, 1fr)' }, gap: 1, p: 1.25,
          borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6),
          bgcolor: (t) => alpha(t.palette.background.paper, 0.7), backdropFilter: 'blur(10px)',
        }}
        >
          {presets.views.map((preset) => {
            const active = view === preset.key;
            return (
              <ButtonBase
                key={preset.key}
                onClick={() => goTo(preset.key)}
                aria-pressed={active}
                aria-label={preset.label}
                sx={{
                  display: 'flex', flexDirection: 'column', gap: 0.4, p: 0.6, borderRadius: '12px',
                  border: '1.5px solid', borderColor: active ? 'primary.main' : (t) => alpha(t.palette.divider, 0.7),
                  bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.07) : 'background.paper',
                  boxShadow: active ? (t) => `0 8px 20px -12px ${t.palette.primary.main}` : 'none',
                  transition: 'border-color .15s ease, transform .15s ease, box-shadow .15s ease',
                  '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main' },
                }}
              >
                {preset.thumb
                  ? <Box component="img" src={preset.thumb} alt="" aria-hidden loading="lazy" sx={{ width: '100%', aspectRatio: '16 / 8', objectFit: 'contain', borderRadius: '8px', background: (t) => `linear-gradient(180deg, ${alpha(t.palette.primary.main, 0.05)}, transparent)` }} />
                  : <Box aria-hidden sx={{ width: '100%', aspectRatio: '16 / 8', borderRadius: '8px', display: 'grid', placeItems: 'center', color: 'text.disabled' }}><ThreeSixtyIcon /></Box>}
                <Typography component="span" sx={{ fontSize: 12, fontWeight: 750, color: active ? 'primary.main' : 'text.secondary' }}>{preset.label}</Typography>
              </ButtonBase>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
