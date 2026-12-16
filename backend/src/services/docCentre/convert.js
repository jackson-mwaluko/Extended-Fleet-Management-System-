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

/** The upload as a PDF: PDFs as they are, Word files converted. */
export async function asPdf({ buffer, originalname, mimetype }) {
  if (isPdf(buffer)) return buffer;
  if (isWord(originalname, mimetype)) return wordToPdf(buffer, originalname);
  throw ApiError.badRequest('Upload a PDF or a Word document.');
}
