/*
 * The 3D models a truck can be drawn with, their parts, and how a part's
 * condition is shown on the truck.
 *
 * Each twins/<key>.json is written by scripts/build-truck-model.mjs from a
 * model's own component register: the model's name and file, its size, camera
 * presets, and each part's code, name, category, section, the materials it owns
 * in the model ("CMP:<CODE>:<n>") and where its marker sits. A click is
 * resolved to a part from the material it hit, and a part is coloured through
 * those same materials. Dropping another twins/*.json in (one more build run)
 * makes another model available — nothing here changes.
 *
 * Colours (from the register's spec): red critical, orange needs attention,
 * blue in the workshop. Good and not-inspected parts keep their real paint —
 * a truck painted entirely green tells nobody anything; the panel lists them.
 */
const FILES = import.meta.glob('./twins/*.json', { eager: true, import: 'default' });

function prepare(raw) {
  const components = raw.components || [];
  return { ...raw, components, byCode: new Map(components.map((c) => [c.code, c])) };
}

export const TWINS = Object.values(FILES).map(prepare).sort((a, b) => (a.key === 'fleet-truck' ? -1 : b.key === 'fleet-truck' ? 1 : a.label.localeCompare(b.label)));
export const DEFAULT_TWIN = TWINS.find((t) => t.key === 'fleet-truck') || TWINS[0];
/** The model a truck is drawn with: its own choice if that model exists, else the default. */
export const twinByKey = (key) => TWINS.find((t) => t.key === key) || DEFAULT_TWIN;

export const TRUCK_COMPONENTS = DEFAULT_TWIN.components;
export const componentByCode = (code, twin = DEFAULT_TWIN) => twin.byCode.get(code) || null;

/** "CMP:STEER_TYRE_LEFT:0" → "STEER_TYRE_LEFT". Anything else is not a part. */
export function codeFromMaterialName(name, twin = DEFAULT_TWIN) {
  const match = /^CMP:([A-Z0-9_]+):\d+$/.exec(String(name || ''));
  return match && twin.byCode.has(match[1]) ? match[1] : null;
}

/*
 * Cameras for a model nobody has tuned by eye: worked out from its size, with
 * the same angles as the tuned default. Distances are from the middle of the
 * model, so the ends (front, rear) need more room than the sides.
 */
export function camerasFor(twin = DEFAULT_TWIN) {
  if (twin.cameras) return twin.cameras;
  const { min = [-1.3, 0, -9], max = [1.3, 4.2, 9] } = twin.bounds || {};
  const length = Math.max(1, max[2] - min[2]);
  const height = Math.max(1, max[1] - min[1]);
  const m = (v) => `${Math.round(v * 10) / 10}m`;
  return {
    views: {
      '3D': { orbit: `32deg 76deg ${m(length * 1.25)}`, target: `0m ${m(height * 0.42)} ${m(max[2] * 0.15)}` },
      FRONT: { orbit: `0deg 84deg ${m(length * 0.95)}` },
      LEFT: { orbit: `-90deg 84deg ${m(length * 1.12)}` },
      RIGHT: { orbit: `90deg 84deg ${m(length * 1.12)}` },
      REAR: { orbit: `180deg 84deg ${m(length * 0.95)}` },
      TOP: { orbit: `90deg 5deg ${m(length * 1.3)}` },
    },
    closeUps: {},
  };
}

export const STATUS = {
  CRITICAL: { label: 'Critical', tone: 'error', hex: '#d92d20' },
  WARNING: { label: 'Needs attention', tone: 'warning', hex: '#ff8c1a' },
  UNDER_REPAIR: { label: 'In the workshop', tone: 'info', hex: '#1570ef' },
  GOOD: { label: 'Good', tone: 'success', hex: '#12b76a' },
  NOT_INSPECTED: { label: 'Not inspected', tone: 'default', hex: '#98a2b3' },
};
export const COLOURED = new Set(['CRITICAL', 'WARNING', 'UNDER_REPAIR']);
const SELECTED_HEX = '#7c3aed';

/* glTF colour factors are linear; the hex values above are what people see. */
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function hexToLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
}

export const statusOf = (states, code) => states?.[code]?.status || 'NOT_INSPECTED';

/**
 * Colours the parts on a loaded <model-viewer>. Each material's own paint is
 * remembered the first time it is touched, so a part whose defect is closed
 * goes back to exactly how it was.
 *
 * Parts with no visible mesh (engine, brakes…) are invisible boxes in the
 * model; coloured, they show as a translucent glow where the part sits.
 */
export function applyComponentColours(viewer, states = {}, selectedCode = null, twin = DEFAULT_TWIN) {
  const materials = viewer?.model?.materials;
  if (!materials) return 0;
  if (!viewer.__paint) viewer.__paint = new Map();
  const memory = viewer.__paint;
  let coloured = 0;
  for (const material of materials) {
    const code = codeFromMaterialName(material.name, twin);
    if (!code) continue;
    const pbr = material.pbrMetallicRoughness;
    if (!memory.has(material)) {
      memory.set(material, {
        base: [...pbr.baseColorFactor], emissive: [...material.emissiveFactor], alphaMode: material.getAlphaMode(),
      });
    }
    const original = memory.get(material);
    const hidden = original.alphaMode === 'MASK' && original.base[3] === 0;
    const status = statusOf(states, code);
    const hex = COLOURED.has(status) ? STATUS[status].hex : code === selectedCode ? SELECTED_HEX : null;
    if (!hex) {
      pbr.setBaseColorFactor(original.base);
      material.setEmissiveFactor(original.emissive);
      material.setAlphaMode(original.alphaMode);
      continue;
    }
    const colour = hexToLinear(hex);
    const selectedOnly = !COLOURED.has(status);
    if (hidden) {
      material.setAlphaMode('BLEND');
      pbr.setBaseColorFactor([...colour, selectedOnly ? 0.3 : 0.42]);
    } else if (!selectedOnly) {
      pbr.setBaseColorFactor([...colour, original.base[3]]);
    }
    // A selected part with nothing wrong keeps its paint and only glows.
    material.setEmissiveFactor(colour.map((c) => c * (selectedOnly ? 0.35 : 0.18)));
    coloured += 1;
  }
  return coloured;
}

/** How many parts are in each condition, for the health summary. */
export function healthSummary(states = {}, twin = DEFAULT_TWIN) {
  const order = ['CRITICAL', 'WARNING', 'UNDER_REPAIR'];
  const counts = { CRITICAL: 0, WARNING: 0, UNDER_REPAIR: 0, GOOD: 0, NOT_INSPECTED: 0 };
  for (const part of twin.components) counts[statusOf(states, part.code)] += 1;
  const attention = twin.components
    .filter((part) => COLOURED.has(statusOf(states, part.code)))
    .sort((a, b) => order.indexOf(statusOf(states, a.code)) - order.indexOf(statusOf(states, b.code)));
  return { counts, attention };
}
