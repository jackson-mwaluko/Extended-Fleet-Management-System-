import { describe, it, expect } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import sharp from 'sharp';
import { prepare, applyMarks, sealPdf, latin } from '../src/services/docCentre/pdf.js';
import { clean, specimen, imageInput } from '../src/services/docCentre/marks.js';
import { seal, unseal, sha256 } from '../src/services/docCentre/vault.js';
import { asPdf, isWord } from '../src/services/docCentre/convert.js';

async function samplePdf({ rotate = false } = {}) {
  const d = await PDFDocument.create();
  d.addPage([595, 842]).drawText('Page one', { x: 50, y: 780 });
  const p2 = d.addPage([595, 842]);
  p2.drawText('Page two', { x: 50, y: 780 });
  if (rotate) p2.setRotation(degrees(90));
  return Buffer.from(await d.save());
}

const inkOnPaper = () => sharp({ create: { width: 400, height: 160, channels: 3, background: '#ffffff' } })
  .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160"><path d="M20 120 C80 10 140 150 200 60 S320 140 380 40" stroke="#123" stroke-width="6" fill="none"/></svg>') }])
  .png().toBuffer();

describe('document centre vault', () => {
  it('encrypts and decrypts, and refuses tampered files', () => {
    const plain = Buffer.from('confidential');
    const sealed = seal(plain);
    expect(sealed.includes(plain)).toBe(false);
    expect(unseal(sealed).toString()).toBe('confidential');
    sealed[sealed.length - 1] ^= 1;
    expect(() => unseal(sealed)).toThrow();
    expect(sha256(plain)).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('signature images', () => {
  it('removes the paper, trims to the ink and makes a specimen', async () => {
    const c = await clean({ buffer: await inkOnPaper(), mimeType: 'image/png' });
    expect(c.width).toBeLessThan(400);
    const { data } = await sharp(c.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 0) clear += 1;
    expect(clear).toBeGreaterThan(0);
    expect((await specimen(c.png)).length).toBeGreaterThan(100);
  });

  it('refuses a blank image and reads a drawing pad data URL', async () => {
    const blank = await sharp({ create: { width: 200, height: 80, channels: 3, background: '#ffffff' } }).png().toBuffer();
    await expect(clean({ buffer: blank, mimeType: 'image/png' })).rejects.toThrow(/could not find/);
    const input = imageInput({ dataUrl: `data:image/png;base64,${blank.toString('base64')}` });
    expect(input.mimeType).toBe('image/png');
    expect(() => imageInput({ dataUrl: 'data:text/html;base64,AAAA' })).toThrow();
  });
});

describe('PDF signing', () => {
  it('turns rotated pages upright and reports page sizes as viewed', async () => {
    const { pageSizes } = await prepare(await samplePdf({ rotate: true }));
    expect(pageSizes).toEqual([{ width: 595, height: 842 }, { width: 842, height: 595 }]);
    const plain = await prepare(await samplePdf());
    expect(plain.pageSizes[1]).toEqual({ width: 595, height: 842 });
  });

  it('refuses a file that is not a PDF', async () => {
    await expect(prepare(Buffer.from('%PDF-1.4 rubbish'))).rejects.toThrow(/could not be read/);
    await expect(asPdf({ buffer: Buffer.from('hello'), originalname: 'a.txt', mimetype: 'text/plain' })).rejects.toThrow(/PDF, a Word document or a photo/);
    expect(isWord('Letter.DOCX')).toBe(true);
  });

  it('draws marks and seals with a certificate page', async () => {
    const { bytes } = await prepare(await samplePdf());
    const { png } = await clean({ buffer: await inkOnPaper(), mimeType: 'image/png' });
    const marked = await applyMarks(bytes, [{ page: 1, x: 0.6, y: 0.8, width: 0.3, height: 0.1, png, lines: ['Jane Doe', 'Finance Manager', '16 Dec 2026 10:00'] }]);
    expect(marked.length).toBeGreaterThan(bytes.length);
    const sealed = await sealPdf(marked, {
      number: 'DOC-ABC-2026-000001', title: 'Supply contract – “final”', company: 'Test Co', verifyUrl: 'https://example.test/verify/ABCD2345',
      verifyCode: 'ABCD2345', completedAt: new Date('2026-12-16T07:00:00Z'), originalHash: 'a'.repeat(64),
      signers: [{ name: 'Jane Doe', designation: 'Finance Manager', action: 'SIGN_AND_STAMP', stamp: 'Finance stamp', at: new Date() }],
    });
    const doc = await PDFDocument.load(sealed);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getSubject()).toContain('ABCD2345');
  });

  it('keeps PDF text to characters the standard fonts have', () => {
    expect(latin('“Hi” – ok ✓')).toBe('"Hi" - ok ?');
  });
});
