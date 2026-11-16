/*
 * Builds the web copy of the 3D truck and its component map.
 *
 *   npm run build:truck-model
 *   node scripts/build-truck-model.mjs [in.glb] [components.json] [ratio] [error] [--key=…] [--label=…]
 *
 * Inputs (defaults):
 *   public/3D Model/Truck 3D Model.glb                                  — the model
 *   public/3D Model/FleetOps_Truck_Digital_Twin_new_cab_components.json — its component register
 * Outputs, for model key K (default "fleet-truck"):
 *   public/models/K.glb                       — what the page loads
 *   src/components/fleet/twins/K.json         — what the page knows about the model and each part
 *
 * Every twins/*.json is picked up by the app as a model a truck can be drawn
 * with. A second model (a rigid truck, a tanker…) is one more run with its own
 * --key and --label. Its register may carry "plates" (surfaces to paint the
 * registrations on, in its own units) and "cameras" (view presets); without
 * them it gets no plates and cameras worked out from its size.
 *
 * What it does:
 *  - keeps the invisible click-boxes (*_HitTarget, *_Invisible) for parts that
 *    have no visible mesh of their own (engine, brakes, gearbox…), but makes
 *    them MASK with alpha 0: still hit by a click, never drawn, never writing
 *    depth over glass behind them
 *  - gives every component its own copies of its materials, named
 *    "CMP:<CODE>:<n>". A click is resolved to a component from the material it
 *    hit, and a component is coloured (green / orange / red) through them —
 *    without one tyre's colour leaking onto another that shared a material
 *  - drops texture coordinates nothing uses, welds and lightly simplifies
 *  - adds six blank plate surfaces the page paints registrations onto
 *    (positions measured by ray-casting this model, in its millimetres)
 *  - millimetres → metres, meshopt-compressed (decoder served from public/models)
 *  - writes each component's name, category, section, materials and a marker
 *    position (its anchor node if the register names one, else the outer face
 *    of its bounding box) in metres.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { NodeIO, PropertyType, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, meshopt } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.join('=')];
}));
const [
  input = 'public/3D Model/Truck 3D Model.glb',
  registerPath = 'public/3D Model/FleetOps_Truck_Digital_Twin_new_cab_components.json',
  ratioArg, errorArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const KEY = (flags.key || 'fleet-truck').toLowerCase();
if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(KEY)) throw new Error(`--key must be lower-case letters, digits and dashes: ${KEY}`);
const IS_DEFAULT = KEY === 'fleet-truck';
const LABEL = flags.label || (IS_DEFAULT ? 'Tractor head + 40 ft container trailer' : KEY);
const OUTPUT = `public/models/${KEY}.glb`;
const MANIFEST = `src/components/fleet/twins/${KEY}.json`;
const RATIO = Number(ratioArg || 0.3);
const ERROR = Number(errorArg || 0.0004);

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();
const scene = root.getDefaultScene() || root.listScenes()[0];
const buffer = root.listBuffers()[0];
const register = JSON.parse(await readFile(registerPath, 'utf8'));
const byCode = new Map(register.components.map((c) => [c.component_code, c]));

// 1. Merge duplicate data, but never meshes or materials: two tyres sharing one
//    material (or one mesh) could not then be coloured separately.
await doc.transform(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }));

const isHitTarget = (material) => material && /HitTarget|Invisible/.test(material.getName());

// 2. Which component each mesh node belongs to: its own tag, or its nearest tagged parent.
const codeOf = (node) => {
  for (let n = node; n; n = n.getParentNode()) {
    const extras = n.getExtras() || {};
    if (extras.fleetOpsComponentCode && extras.fleetOpsSelectable !== false) return extras.fleetOpsComponentCode;
  }
  return null;
};
const nodesByCode = new Map();
const meshOwner = new Map();
for (const node of root.listNodes()) {
  const code = codeOf(node);
  if (!code || !byCode.has(code)) continue;
  if (!nodesByCode.has(code)) nodesByCode.set(code, []);
  nodesByCode.get(code).push(node);
  let mesh = node.getMesh();
  if (!mesh) continue;
  // A mesh shared with another component is copied, so each can be coloured alone.
  if (meshOwner.has(mesh) && meshOwner.get(mesh) !== code) { mesh = mesh.clone(); node.setMesh(mesh); }
  meshOwner.set(mesh, code);
}

// 3. Each component's own materials.
const materialsByCode = new Map();
const hiddenCodes = new Set();
for (const [mesh, code] of meshOwner) {
  const own = materialsByCode.get(code) || new Map();
  for (const prim of mesh.listPrimitives()) {
    const original = prim.getMaterial();
    if (!original) continue;
    if (!own.has(original)) {
      const copy = original.clone().setName(`CMP:${code}:${own.size}`);
      if (isHitTarget(original)) {
        // Invisible but clickable: discarded per fragment, so no depth write.
        const [r, g, b] = copy.getBaseColorFactor();
        copy.setAlphaMode('MASK').setAlphaCutoff(0.5).setBaseColorFactor([r, g, b, 0]).setDoubleSided(true);
      }
      own.set(original, copy);
    }
    prim.setMaterial(own.get(original));
  }
  materialsByCode.set(code, own);
}
for (const [code, own] of materialsByCode) {
  if ([...own.keys()].every(isHitTarget)) hiddenCodes.add(code);
}
// Hit targets no component claims are dropped; they would block clicks for nothing.
for (const node of root.listNodes()) {
  const mesh = node.getMesh();
  if (mesh && !meshOwner.has(mesh) && mesh.listPrimitives().every((p) => isHitTarget(p.getMaterial()))) node.dispose();
}

// 4. Texture coordinates are dead weight (no textures); then weld + simplify.
for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) prim.setAttribute('TEXCOORD_0', null);
await doc.transform(prune({ keepExtras: true }), weld());
await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: ERROR }));

// 5. Marker positions, in the model's millimetres, before anything is scaled.
const round = (v) => Math.round(v * 1000) / 1000;
const manifest = [];
for (const c of register.components) {
  const nodes = nodesByCode.get(c.component_code) || [];
  if (!nodes.length) { console.warn(`! ${c.component_code}: no nodes in the model`); continue; }
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const node of nodes) {
    if (!node.getMesh()) continue;
    const b = getBounds(node);
    for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], b.min[k]); box.max[k] = Math.max(box.max[k], b.max[k]); }
  }
  const centre = box.min.map((v, k) => (v + box.max[k]) / 2);
  // Which way the part faces: its side, the front, the back, or up.
  const normal = Math.abs(centre[0]) > 400 ? [Math.sign(centre[0]), 0, 0]
    : centre[2] > 8600 ? [0, 0, 1] : centre[2] < -8000 ? [0, 0, -1] : [0, 1, 0];
  let anchor = c.marker_anchor_position_mm;
  if (!anchor) {
    // The outer face of the box in the direction the part faces.
    const axis = normal.findIndex((v) => v !== 0);
    anchor = [...centre];
    anchor[axis] = normal[axis] > 0 ? box.max[axis] : box.min[axis];
  }
  manifest.push({
    code: c.component_code,
    name: c.component_name,
    category: c.component_category,
    section: c.vehicle_section,
    inspectable: c.is_inspectable !== false,
    hidden: hiddenCodes.has(c.component_code),
    materials: [...(materialsByCode.get(c.component_code)?.values() || [])].map((m) => m.getName()),
    anchor: anchor.map((v) => round(v / 1000)),
    normal,
  });
}

// 6. Plates. `right` is the reader's right standing in front of the plate.
//    Measured for the default model; another model brings its own in its register.
const MEASURED_PLATES = [
  { name: 'Plate_Truck_Front', c: [0, 700, 9052], right: [1, 0, 0], n: [0, 0, 1], w: 560, h: 140 },
  { name: 'Plate_Trailer_Rear', c: [0, 985, -8680], right: [-1, 0, 0], n: [0, 0, -1], w: 560, h: 140 },
  { name: 'Door_Truck_Left', c: [1256, 1520, 7300], right: [0, 0, -1], n: [1, 0, 0], w: 460, h: 126 },
  { name: 'Door_Truck_Right', c: [-1256, 1520, 7300], right: [0, 0, 1], n: [-1, 0, 0], w: 460, h: 126 },
  { name: 'Board_Trailer_Left', c: [1234, 2650, -1250], right: [0, 0, -1], n: [1, 0, 0], w: 3600, h: 800 },
  { name: 'Board_Trailer_Right', c: [-1234, 2650, -1250], right: [0, 0, 1], n: [-1, 0, 0], w: 3600, h: 800 },
];
const PLATES = register.plates || (IS_DEFAULT ? MEASURED_PLATES : []);
const WHITE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAD0lEQVR4nGP4jwYYSBcAAHg8P8FY7imoAAAAAElFTkSuQmCC', 'base64');
const plateGroup = doc.createNode('Number_Plates');
for (const p of PLATES) {
  const up = [0, 1, 0];
  const at = (sx, sy) => p.c.map((v, i) => v + p.right[i] * sx * p.w / 2 + up[i] * sy * p.h / 2);
  const acc = (type, arr, T) => doc.createAccessor().setType(type).setArray(new T(arr)).setBuffer(buffer);
  const texture = doc.createTexture(`${p.name}_Paint`).setImage(new Uint8Array(WHITE_PNG)).setMimeType('image/png');
  const material = doc.createMaterial(p.name).setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(0.55).setBaseColorTexture(texture);
  const prim = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', acc('VEC3', [...at(-1, -1), ...at(1, -1), ...at(1, 1), ...at(-1, 1)], Float32Array))
    .setAttribute('NORMAL', acc('VEC3', [...p.n, ...p.n, ...p.n, ...p.n], Float32Array))
    .setAttribute('TEXCOORD_0', acc('VEC2', [0, 1, 1, 1, 1, 0, 0, 0], Float32Array))
    .setIndices(acc('SCALAR', [0, 1, 2, 0, 2, 3], Uint16Array));
  plateGroup.addChild(doc.createNode(p.name).setMesh(doc.createMesh(p.name).addPrimitive(prim)));
}

// 7. One root, in metres.
const truck = doc.createNode('Truck').setScale([0.001, 0.001, 0.001]);
for (const child of scene.listChildren()) { scene.removeChild(child); truck.addChild(child); }
truck.addChild(plateGroup);
scene.addChild(truck);

// 8. The whole model's extent in metres, for cameras worked out from its size.
const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
for (const node of truck.listChildren()) {
  const b = getBounds(node);
  for (let k = 0; k < 3; k++) { bounds.min[k] = Math.min(bounds.min[k], b.min[k]); bounds.max[k] = Math.max(bounds.max[k], b.max[k]); }
}
// getBounds includes the Truck node's scale, so these are metres already.
const boundsM = { min: bounds.min.map(round), max: bounds.max.map(round) };

/*
 * Camera presets for the default model, tuned by eye against renders of it.
 * theta 0 is the front (+Z); the register's RIGHT parts are on +X (90deg).
 */
const MEASURED_CAMERAS = {
  views: {
    '3D': { orbit: '32deg 76deg 22m', target: '0m 1.8m 2.5m' },
    FRONT: { orbit: '0deg 84deg 17m' },
    LEFT: { orbit: '-90deg 84deg 20m' },
    RIGHT: { orbit: '90deg 84deg 20m' },
    REAR: { orbit: '180deg 84deg 17m' },
    TOP: { orbit: '90deg 5deg 23m' },
  },
  closeUps: {
    INTERIOR: { orbit: '70deg 82deg 4.6m', target: '0.6m 2.3m 7.7m' },
    TRUCK_PLATE: { orbit: '10deg 84deg 4.5m', target: '0m 0.9m 9m' },
    TRAILER_PLATE: { orbit: '190deg 84deg 4.5m', target: '0m 1.1m -8.7m' },
  },
};

await doc.transform(prune({ keepExtras: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(OUTPUT, doc);
await writeFile(MANIFEST, `${JSON.stringify({
  key: KEY,
  label: LABEL,
  source: input.split('/').pop(),
  units: 'metres',
  src: `models/${KEY}.glb`,
  // Pictures for the view buttons: rendered by hand for the default model.
  thumbs: IS_DEFAULT ? 'images/truck-views' : null,
  plates: PLATES.length > 0,
  bounds: boundsM,
  cameras: register.cameras || (IS_DEFAULT ? MEASURED_CAMERAS : null),
  components: manifest,
}, null, 1)}\n`);

let verts = 0;
for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) verts += prim.getAttribute('POSITION').getCount();
console.log(JSON.stringify({ key: KEY, components: manifest.length, hidden: [...hiddenCodes], materials: root.listMaterials().length, verts, bounds: boundsM }));
