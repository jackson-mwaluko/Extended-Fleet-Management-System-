/*
 * Number plates for the 3D truck.
 *
 * The model carries six blank surfaces (see TRUCK_PLATES); this paints the
 * truck's and the trailer's registrations onto them as textures, so the
 * numbers are part of the truck — they turn with it and hide behind it like
 * real paint, instead of floating labels laid over the picture.
 *
 * Plain canvas drawing, no React, so the viewer and its tests can share it.
 */

/** "T101EPN" → "T 101 EPN"; anything else is just tidied and upper-cased. */
export function formatPlate(value) {
  const text = String(value || '').toUpperCase().replace(/\s+/g, ' ').trim();
  const tz = text.replace(/\s/g, '').match(/^([A-Z])(\d{3})([A-Z]{3})$/);
  return tz ? `${tz[1]} ${tz[2]} ${tz[3]}` : text;
}

/*
 * Which surface shows what. `kind` picks the drawing: a road plate (front
 * white, rear yellow, as on Tanzanian trucks), a small door label, or the big
 * board along each side of the trailer.
 */
export const TRUCK_PLATES = [
  { material: 'Plate_Truck_Front', show: 'truck', kind: 'plate', color: '#ffffff' },
  { material: 'Plate_Trailer_Rear', show: 'trailer', kind: 'plate', color: '#f7c600' },
  { material: 'Door_Truck_Left', show: 'truck', kind: 'door' },
  { material: 'Door_Truck_Right', show: 'truck', kind: 'door' },
  { material: 'Board_Trailer_Left', show: 'trailer', kind: 'board' },
  { material: 'Board_Trailer_Right', show: 'trailer', kind: 'board' },
];

const FONT = '"Inter", "Segoe UI", Arial, sans-serif';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The largest bold size (up to `max`) at which `text` fits in `width`. */
function fitText(ctx, text, width, max, weight = 800) {
  let size = max;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (size > 10 && ctx.measureText(text).width > width) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${FONT}`;
  }
  return size;
}

/**
 * Draws one surface onto a fresh canvas and returns it. `doc` is injectable
 * so tests can pass a fake.
 */
export function drawPlate({ kind, color }, text, doc = document) {
  const canvas = doc.createElement('canvas');
  const label = text || '—';
  if (kind === 'board') {
    // 3600 × 800 mm on the trailer.
    canvas.width = 2048; canvas.height = 456;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 0, 0, 2048, 456, 36); ctx.fill();
    ctx.fillStyle = '#1e3a8a';
    roundRect(ctx, 0, 0, 2048, 70, 0); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 40px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('TRAILER', 1024, 36);
    ctx.fillStyle = '#0f172a';
    fitText(ctx, label, 1840, 270, 900);
    ctx.fillText(label, 1024, 270);
    ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 14;
    roundRect(ctx, 7, 7, 2034, 442, 32); ctx.stroke();
    return canvas;
  }
  if (kind === 'door') {
    // 400 × 110 mm on each cab door.
    canvas.width = 1024; canvas.height = 282;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    roundRect(ctx, 0, 0, 1024, 282, 40); ctx.fill();
    ctx.fillStyle = '#0f172a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, label, 900, 190, 900);
    ctx.fillText(label, 512, 150);
    return canvas;
  }
  // Road plate, 560 × 140 mm.
  canvas.width = 1024; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color || '#ffffff';
  roundRect(ctx, 0, 0, 1024, 256, 26); ctx.fill();
  ctx.strokeStyle = '#111827'; ctx.lineWidth = 14;
  roundRect(ctx, 10, 10, 1004, 236, 20); ctx.stroke();
  ctx.fillStyle = '#111827'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  fitText(ctx, label, 900, 190, 900);
  ctx.fillText(label, 512, 136);
  return canvas;
}

/**
 * Paints the registrations onto a loaded <model-viewer>. Surfaces the model
 * does not have are skipped, so an older model without plates still loads.
 * Returns the number of surfaces painted.
 */
export async function paintTruckPlates(viewer, { truck, trailer } = {}, doc = document) {
  const model = viewer?.model;
  if (!model || typeof viewer.createTexture !== 'function') return 0;
  // A trailer not known yet is left blank ("—"); only a known "none" says so.
  const values = {
    truck: formatPlate(truck),
    trailer: trailer === undefined ? '' : trailer ? formatPlate(trailer) : 'NO TRAILER',
  };
  let painted = 0;
  for (const plate of TRUCK_PLATES) {
    const material = model.getMaterialByName?.(plate.material);
    const slot = material?.pbrMetallicRoughness?.baseColorTexture;
    if (!slot) continue;
    const texture = await viewer.createTexture(drawPlate(plate, values[plate.show], doc).toDataURL('image/png'));
    slot.setTexture(texture);
    painted += 1;
  }
  return painted;
}
