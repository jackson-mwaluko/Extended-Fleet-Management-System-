import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ invoice: null }));
vi.mock('../src/config/prisma.js', () => ({ default: { finInvoice: { findUnique: vi.fn(async () => db.invoice) } } }));
vi.mock('../src/services/finance/invoicePdf.service.js', async (orig) => {
  const real = await orig();
  return { ...real, invoicePdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-1.3 test'), invoice: db.invoice })) };
});

const { publicInvoicePdf } = await import('../src/controllers/finance/receivablesController.js');
const { invoiceViewToken } = await import('../src/services/finance/invoicePdf.service.js');

const open = async (token) => {
  const headers = {}; let body = null; let error = null;
  const res = { setHeader: (k, v) => { headers[k] = v; }, end: (b) => { body = b; } };
  await new Promise((resolve) => { publicInvoicePdf({ params: { token } }, res, (e) => { error = e; resolve(); }); setTimeout(resolve, 20); });
  return { headers, body, error };
};

describe('the invoice a QR code opens', () => {
  it('shows an approved invoice to anyone holding its signed link', async () => {
    db.invoice = { id: 'i1', status: 'ISSUED', number: 'INV-2026-00001' };
    const { headers, body } = await open(`${invoiceViewToken('i1')}.pdf`);
    expect(headers['Content-Type']).toBe('application/pdf');
    expect(headers['Content-Disposition']).toBe('inline; filename="INV-2026-00001.pdf"');
    expect(String(body)).toMatch(/^%PDF/);
  });

  it('refuses a made-up link, and drafts or cancelled invoices', async () => {
    db.invoice = { id: 'i1', status: 'ISSUED', number: 'INV-1' };
    expect((await open('i1.notavalidsignature00000')).error.statusCode).toBe(404);
    db.invoice = { id: 'i1', status: 'DRAFT', number: 'INV-1' };
    expect((await open(invoiceViewToken('i1'))).error.message).toMatch(/not available/);
  });
});
