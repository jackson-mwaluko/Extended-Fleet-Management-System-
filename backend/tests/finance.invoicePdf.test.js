import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/utils/companyBrand.js', () => ({ loadBrand: vi.fn(), fetchLogo: vi.fn(async () => null) }));
vi.mock('../src/services/finance/ledger.service.js', () => ({ getFinanceSettings: vi.fn(async () => ({})) }));

const { renderInvoicePdf, invoiceViewToken, invoiceIdFromToken, invoiceViewUrl } = await import('../src/services/finance/invoicePdf.service.js');
const QRCode = (await import('qrcode')).default;

// The text of an uncompressed PDFKit file: each run is a TJ array of hex
// strings with kerning numbers between them.
const textOf = (buf) => {
  const raw = buf.toString('latin1');
  const out = [];
  const re = /\[([^\]]*)\]\s*TJ/g;
  let m;
  while ((m = re.exec(raw))) {
    out.push(m[1].replace(/<([0-9a-fA-F]*)>|\s*-?\d+(?:\.\d+)?\s*/g, (_, h) => (h !== undefined ? Buffer.from(h, 'hex').toString('latin1') : '')));
  }
  return out.join('\n');
};

const base = (over = {}) => ({
  inv: {
    id: 'i1', number: 'INV-2026-00001', status: 'APPROVED', customerName: 'TEST', currency: 'TZS', issueDate: new Date('2026-11-29'), dueDate: new Date('2026-12-29'),
    paymentTermsDays: 30, subtotal: 23987800, discountAmount: 0, taxAmount: 0, total: 23987800, amountPaid: 0, approvedAt: new Date('2026-11-29'),
    lines: [{ tripId: 't1', quantity: 29.2, unitPrice: 821500, amount: 23987800, discount: 0 }],
    ...over,
  },
  brand: { company: { name: 'MWB Logistics', telephone: '+255 22 123 4567', email: 'finance@mwb.example', website: 'www.mwb.example', city: 'Dar es Salaam', country: 'Tanzania' } },
  settings: { invoiceBankName: 'NMB Bank PLC', invoiceAccountNumber: '1234567890', invoiceTin: '123-456-789' },
  client: { name: 'TEST', address: 'P.O. Box 12345, Dar es Salaam', tin: '987-654-321' },
  trips: new Map([['t1', { id: 't1', shipmentNumber: '22343', vehicleId: 'v1', rate: 310, currency: 'USD', offloadedTonnes: 29.2, loadedTonnes: 30, loadingPoint: 'AAA', offloadingPoint: 'ZZZ' }]]),
  regs: new Map([['v1', 'T146EQH']]),
  approver: { firstName: 'Asha', lastName: 'Mussa' },
  logo: null,
});

describe('the customer invoice PDF', () => {
  it("prints on the company's own letterhead, with the customer, each truck and the totals", async () => {
    const buf = await renderInvoicePdf(base(), { compress: false });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    const t = textOf(buf);
    for (const s of ['MWB Logistics', 'finance@mwb.example', 'TIN: 123-456-789', 'INV-2026-00001', 'TEST', 'TIN: 987-654-321', 'T146EQH', 'Shipment 22343', 'AAA - ZZZ', 'Loaded 30 t', '29.2', 'USD 310.00', 'USD 9,052.00', '23,987,800.00', 'NMB Bank PLC', '1234567890', 'Authorized by', 'Finance Department', 'This invoice is for 29.2 tonnes of offloaded cargo.']) {
      expect(t).toContain(s);
    }
    expect(t).not.toContain('Six Continental');
  });

  it('marks a draft and shows the discount', async () => {
    const t = textOf(await renderInvoicePdf(base({ status: 'DRAFT', approvedAt: null, discountType: 'PERCENT', discountValue: 5, discountAmount: 1199390, total: 22788410, discountReason: 'Volume discount' }), { compress: false }));
    const flat = t;
    expect(flat).toContain('DRAFT');
    expect(flat).toContain('Discount (5%)');
    expect(flat).toContain('Discount: Volume discount.');
  });

  it('prints the QR code, the signature and the stamp on an approved invoice', async () => {
    const png = await QRCode.toBuffer('x', { type: 'png' });
    const buf = await renderInvoicePdf({ ...base(), qr: png, signature: png, stamp: png }, { compress: false });
    const t = textOf(buf);
    expect(t).toContain('Pay or view invoice');
    expect(t).toContain('Scan to view this invoice');
    expect(t).toContain('or make a payment.');
    expect((buf.toString('latin1').match(/\/Subtype \/Image/g) || []).length).toBeGreaterThanOrEqual(4); // truck, QR, signature, stamp
  });

  it('links the QR code to that one invoice with a code nobody can guess or alter', () => {
    const token = invoiceViewToken('inv123');
    expect(invoiceIdFromToken(token)).toBe('inv123');
    expect(invoiceIdFromToken(`${token}.pdf`)).toBe('inv123');
    expect(invoiceIdFromToken(token.replace('inv123', 'inv124'))).toBeNull(); // another invoice, same signature
    expect(invoiceIdFromToken('inv123.AAAAAAAAAAAAAAAAAAAAAAAA')).toBeNull();
    expect(invoiceIdFromToken('garbage')).toBeNull();
    expect(invoiceViewUrl('inv123')).toMatch(/\/api\/public\/invoices\/inv123\.[\w-]{24}\.pdf$/);
  });

  it('leaves the signature and stamp off a draft', async () => {
    const png = await QRCode.toBuffer('x', { type: 'png' });
    const buf = await renderInvoicePdf({ ...base({ status: 'DRAFT', approvedAt: null }), qr: png, signature: png, stamp: png }, { compress: false });
    const images = (b) => (b.toString('latin1').match(/\/Subtype \/Image/g) || []).length;
    const plainDraft = await renderInvoicePdf({ ...base({ status: 'DRAFT', approvedAt: null }), qr: png }, { compress: false });
    expect(images(buf)).toBe(images(plainDraft)); // the signature and stamp were left out
    const approved = await renderInvoicePdf({ ...base(), qr: png, signature: png, stamp: png }, { compress: false });
    expect(images(approved)).toBeGreaterThan(images(plainDraft)); // signed and stamped once approved
    expect(textOf(buf)).toContain('Awaiting approval');
  });

  it('draws a round stamp from the company name on an approved invoice when none is uploaded', async () => {
    const arc = (t) => t.split(String.fromCharCode(10)).filter((l) => l.length === 1).join('');
    const approved = textOf(await renderInvoicePdf(base(), { compress: false }));
    expect(arc(approved)).toContain('MWB LOGISTICSTANZANIA'); // name round the top, country round the bottom
    expect(approved).not.toContain('APPROVED');
    const draft = textOf(await renderInvoicePdf(base({ status: 'DRAFT', approvedAt: null }), { compress: false }));
    expect(arc(draft)).not.toContain('TANZANIA');
    expect(draft).toContain('Awaiting approval');
    const off = textOf(await renderInvoicePdf({ ...base(), settings: { invoiceAutoStamp: false } }, { compress: false }));
    expect(arc(off)).not.toContain('TANZANIA');
    const named = textOf(await renderInvoicePdf({ ...base(), settings: { invoiceSignatoryName: 'Asha Mussa', invoiceSignatoryTitle: 'Finance Manager' } }, { compress: false }));
    expect(named).toContain('Asha Mussa, Finance Manager');
  });
});
