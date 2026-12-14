import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ASK_BODY_LIMIT, MAX_FILE_BYTES, attachmentBlocks } from '../src/services/ai/attachments.js';

// Files sent with an AI question: checked, then sent to Claude as image or
// document blocks with that question only.
const b64 = (text) => Buffer.from(text).toString('base64');

describe('files with a question', () => {
  it('turns photos, PDFs and text into Claude blocks, and keeps only name, type and size for the log', () => {
    const out = attachmentBlocks([
      { name: 'receipt.jpg', type: 'image/jpeg', data: `data:image/jpeg;base64,${b64('jpgbytes')}` },
      { name: 'invoice.pdf', type: 'application/pdf', data: b64('%PDF-1.7') },
      { name: 'trips.csv', type: 'text/csv', data: b64('truck,km\nT1,420') },
    ]);
    expect(out.blocks).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64('jpgbytes') } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64('%PDF-1.7') }, title: 'invoice.pdf' },
      { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'truck,km\nT1,420' }, title: 'trips.csv' },
    ]);
    expect(out.summary).toEqual([
      { name: 'receipt.jpg', type: 'image/jpeg', size: 8 },
      { name: 'invoice.pdf', type: 'application/pdf', size: 8 },
      { name: 'trips.csv', type: 'text/csv', size: 15 },
    ]);
    expect(attachmentBlocks(undefined)).toEqual({ blocks: [], summary: [] });
  });

  it('refuses other types, too many, too large and unreadable files', () => {
    expect(() => attachmentBlocks([{ name: 'a.xlsx', type: 'application/vnd.ms-excel', data: b64('x') }])).toThrow(/a PDF, or a text or CSV file/);
    expect(() => attachmentBlocks(Array.from({ length: 4 }, () => ({ name: 'a.png', type: 'image/png', data: b64('x') })))).toThrow(/at most 3 files/);
    const big = Buffer.alloc(MAX_FILE_BYTES + 10).toString('base64');
    expect(() => attachmentBlocks([{ name: 'big.png', type: 'image/png', data: big }])).toThrow(/big.png is .* keep each file under/);
    expect(() => attachmentBlocks([{ name: 'odd.png', type: 'image/png', data: 'not base64!' }])).toThrow(/could not be read/);
  });

  it('lets the ask route take a larger body than the rest of the API', async () => {
    const app = express();
    app.use('/api/ai/assistant/ask', express.json({ limit: ASK_BODY_LIMIT }));
    app.use(express.json({ limit: '2mb' }));
    app.post('/api/ai/assistant/ask', (req, res) => res.json({ size: req.body.data.length }));
    app.post('/api/other', (req, res) => res.json({ size: req.body.data.length }));
    const body = { data: 'x'.repeat(4 * 1024 * 1024) };
    expect((await request(app).post('/api/ai/assistant/ask').send(body)).body.size).toBe(body.data.length);
    expect((await request(app).post('/api/other').send(body)).status).toBe(413);
  });
});
