/*
 * Signature and stamp images.
 *
 * clean(): what we keep. A drawn signature or an uploaded scan/photo is turned
 * into a tidy transparent PNG: paper-white background removed, trimmed to the
 * ink, at most 1200 px. A photo of a signature on white paper works.
 *
 * specimen(): what people may see. A small copy with "SPECIMEN" written across
 * it, so the real image is never sent to a browser or phone.
 */
import sharp from 'sharp';
import ApiError from '../../utils/ApiError.js';

export const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** A data URL (from a drawing pad) or an uploaded file, as { buffer, mimeType }. */
export function imageInput({ file, dataUrl }) {
  if (file?.buffer) return { buffer: file.buffer, mimeType: file.mimetype };
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (m) return { buffer: Buffer.from(m[2], 'base64'), mimeType: m[1] };
  throw ApiError.badRequest('Draw your signature or choose an image (PNG, JPG or WEBP).');
}

export async function clean({ buffer, mimeType }, { kind = 'signature' } = {}) {
  if (!buffer?.length) throw ApiError.badRequest('The image is empty.');
  if (buffer.length > MAX_BYTES) throw ApiError.badRequest('The image is too large (4 MB at most).');
  if (mimeType && !TYPES.includes(mimeType)) throw ApiError.badRequest('Use a PNG, JPG or WEBP image.');
  let img;
  try {
    img = sharp(buffer).rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).ensureAlpha();
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    // Paper white becomes transparent; light grey fades out so scans look clean.
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum >= 235) data[i + 3] = 0;
      else if (lum >= 200) data[i + 3] = Math.min(data[i + 3], Math.round(((235 - lum) / 35) * 255));
    }
    const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .trim({ threshold: 1 })
      .png()
      .toBuffer({ resolveWithObject: true });
    const visible = await countInk(out.data);
    if (visible < (kind === 'stamp' ? 200 : 60)) throw ApiError.badRequest(`We could not find a ${kind} in that image. Use a clear image on a plain background.`);
    return { png: out.data, width: out.info.width, height: out.info.height };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw ApiError.badRequest('That image could not be read. Use a PNG, JPG or WEBP image.');
  }
}

async function countInk(png) {
  const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 40) n += 1;
  return n;
}

/** A small preview with SPECIMEN across it: safe to show. */
export async function specimen(png, { width = 360 } = {}) {
  const base = sharp(png).resize({ width, height: Math.round(width * 0.6), fit: 'inside' }).png();
  const { data, info } = await base.toBuffer({ resolveWithObject: true });
  const size = Math.max(14, Math.round(info.width / 7));
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif"
      font-size="${size}" font-weight="700" fill="#d32f2f" fill-opacity="0.55" letter-spacing="3"
      transform="rotate(-18 ${info.width / 2} ${info.height / 2})">SPECIMEN</text></svg>`);
  return sharp(data).composite([{ input: svg }]).png().toBuffer();
}
