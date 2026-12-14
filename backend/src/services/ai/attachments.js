/*
 * Files sent with an AI question: photos and screenshots, PDFs, and plain
 * text or CSV. They travel as base64 in the question's JSON body (the route
 * allows a larger body, see app.js) and go to Claude as image or document
 * blocks with that one question. Nothing is stored; the audit log keeps only
 * each file's name, type and size.
 */
import ApiError from '../../utils/ApiError.js';

export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;
/** The request body limit for the ask route: base64 is a third larger than the files, plus the question and history. */
export const ASK_BODY_LIMIT = '12mb';

export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const TEXT_TYPES = new Set(['text/plain', 'text/csv']);
export const PDF_TYPE = 'application/pdf';
export const ACCEPTED_TYPES = [...IMAGE_TYPES, PDF_TYPE, ...TEXT_TYPES];

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const kb = (n) => `${Math.ceil(n / 1024).toLocaleString('en-US')} KB`;

/**
 * Checks the files and turns them into Claude content blocks (pure).
 * Returns { blocks, summary } where summary is [{ name, type, size }] for the audit log.
 */
export function attachmentBlocks(list) {
  if (list == null) return { blocks: [], summary: [] };
  if (!Array.isArray(list)) throw ApiError.badRequest('Attachments must be a list');
  if (list.length > MAX_FILES) throw ApiError.badRequest(`Attach at most ${MAX_FILES} files to one question`);
  let total = 0;
  const blocks = [];
  const summary = [];
  for (const raw of list) {
    const name = String(raw?.name || 'file').slice(0, 120);
    const type = String(raw?.type || '').toLowerCase();
    const data = String(raw?.data || '').replace(/^data:[^,]*,/, '');
    if (!ACCEPTED_TYPES.includes(type)) throw ApiError.badRequest(`${name}: attach a photo (PNG, JPG, WebP, GIF), a PDF, or a text or CSV file`);
    if (!data || !BASE64.test(data)) throw ApiError.badRequest(`${name}: the file could not be read`);
    const size = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (size > MAX_FILE_BYTES) throw ApiError.badRequest(`${name} is ${kb(size)}: keep each file under ${kb(MAX_FILE_BYTES)}`);
    total += size;
    if (total > MAX_TOTAL_BYTES) throw ApiError.badRequest(`Keep the files under ${kb(MAX_TOTAL_BYTES)} together`);
    if (IMAGE_TYPES.has(type)) {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: type, data } });
    } else if (type === PDF_TYPE) {
      blocks.push({ type: 'document', source: { type: 'base64', media_type: PDF_TYPE, data }, title: name });
    } else {
      const text = Buffer.from(data, 'base64').toString('utf8');
      if (text.length > MAX_TEXT_CHARS) throw ApiError.badRequest(`${name} is too long: keep text files under ${MAX_TEXT_CHARS.toLocaleString('en-US')} characters`);
      blocks.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: text }, title: name });
    }
    summary.push({ name, type, size });
  }
  return { blocks, summary };
}
