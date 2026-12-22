/*
 * Word to PDF, on the server, with LibreOffice (installed in the Docker image).
 * SOFFICE_PATH can point at the program on other machines. Every conversion
 * uses its own temporary folder and LibreOffice profile, so several can run at
 * once, and is stopped after 90 seconds.
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { pathToFileURL } from 'url';
import ApiError from '../../utils/ApiError.js';

export const WORD_TYPES = [
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
];
const WORD_EXT = /\.(docx?|odt|rtf)$/i;
const TIMEOUT_MS = 90_000;

export const isPdf = (buffer) => buffer?.subarray(0, 5).toString('latin1') === '%PDF-';
export const isWord = (name, mimeType) => WORD_EXT.test(name || '') || WORD_TYPES.includes(mimeType);

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, TIMEOUT_MS);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('exit', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`soffice exited ${code}`)); });
  });
}

export async function wordToPdf(buffer, name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dc-convert-'));
  try {
    const ext = (path.extname(name || '').toLowerCase().match(/^\.(docx?|odt|rtf)$/) || ['.docx'])[0];
    const input = path.join(dir, `document${ext}`);
    await fs.writeFile(input, buffer);
    const profile = pathToFileURL(path.join(dir, 'profile')).href;
    try {
      await run(process.env.SOFFICE_PATH || 'soffice', [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, input]);
    } catch (e) {
      if (e.code === 'ENOENT') throw ApiError.badRequest('Word files cannot be converted on this server. Save the file as PDF and upload that.');
      if (e.code === 'ETIMEDOUT') throw ApiError.badRequest('The Word file took too long to convert. Save it as PDF and upload that.');
      throw ApiError.badRequest('The Word file could not be converted. Save it as PDF and upload that.');
    }
    const out = await fs.readFile(path.join(dir, 'document.pdf')).catch(() => null);
    if (!out || !isPdf(out)) throw ApiError.badRequest('The Word file could not be converted. Save it as PDF and upload that.');
    return out;
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const isJpeg = (b) => b?.[0] === 0xff && b?.[1] === 0xd8 && b?.[2] === 0xff;
const isPng = (b) => b?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

/** A photo (JPG or PNG, e.g. taken on the phone) as a one-page A4 PDF, fitted with a margin. */
export async function imageToPdf(buffer) {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const img = isPng(buffer) ? await doc.embedPng(buffer) : await doc.embedJpg(buffer);
  const landscape = img.width > img.height;
  const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 24;
  const scale = Math.min((W - margin * 2) / img.width, (H - margin * 2) / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  doc.addPage([W, H]).drawImage(img, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
  return Buffer.from(await doc.save());
}

/** The upload as a PDF: PDFs as they are, Word files converted, photos put on a page. */
export async function asPdf({ buffer, originalname, mimetype }) {
  if (isPdf(buffer)) return buffer;
  if (isWord(originalname, mimetype)) return wordToPdf(buffer, originalname);
  if (isJpeg(buffer) || isPng(buffer)) return imageToPdf(buffer);
  throw ApiError.badRequest('Upload a PDF, a Word document or a photo (JPG or PNG).');
}
