import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

const S = await import('../src/services/finance/fuelStatement.service.js');
const Dp = await import('../src/services/finance/fuelDepot.service.js');
const G = await import('../src/services/finance/gpsDistance.service.js');
const J = await import('../src/services/finance/journal.service.js');

describe('provider statement reading', () => {
  it('reads quoted CSV with commas inside values', () => {
    expect(S.parseCsv('a,b,c\r\n"1,5","x ""y""",z\n')).toEqual([['a', 'b', 'c'], ['1,5', 'x "y"', 'z']]);
  });

  it('finds columns from typical provider headings', () => {
    expect(S.detectColumns(['Transaction Date', 'Card Number', 'Vehicle Reg', 'Site', 'Litres', 'Amount (TZS)', 'Receipt No', 'Company']))
      .toEqual({ txnDate: 0, cardLast4: 1, vehicleReg: 2, station: 3, litres: 4, amount: 5, reference: 6 });
  });

  it('parses East African dates and both number styles', () => {
    expect(S.parseDate('25/11/2026 14:30').toISOString()).toBe('2026-11-25T11:30:00.000Z');
    expect(S.parseDate(46351).toISOString().slice(0, 10)).toBe('2026-11-25');
    expect(S.parseNumber('1,234,567.50')).toBe(1234567.5);
    expect(S.parseNumber('1.234,5')).toBe(1234.5);
    expect(S.parseNumber('TZS 3,200')).toBe(3200);
  });

  it('skips a title block and reports unreadable rows', () => {
    const rows = S.parseCsv([
      'PUMA ENERGY TANZANIA,,,,', 'Statement for November,,,,',
      'Date,Card,Reg No,Qty,Net Amount', '20/11/2026,7001234567891234,T 123 ABC,200,640000', '21/11/2026,7001234567891234,T123ABC,,1000', 'Total,,,,640000',
    ].join('\n'));
    const { lines, errors } = S.normalizeRows(rows);
    expect(lines).toEqual([expect.objectContaining({ cardLast4: '1234', vehicleReg: 'T123ABC', litres: 200, amount: 640000 })]);
    expect(errors.map((e) => e.reason)).toEqual(['no litres', 'unreadable date']);
  });

  it('refuses a statement without date, litres and amount columns', () => {
    expect(() => S.normalizeRows([['Name', 'Value'], ['x', '1']])).toThrow(/date, litres and amount/);
  });
});

describe('statement matching', () => {
  const txns = [
    { id: 'v', voucherNumber: 'VCH-77', litres: 100, totalAmount: 320000, currency: 'TZS', filledAt: '2026-11-20T08:00:00Z' },
    { id: 'c', cardLast4: '1234', litres: 200, totalAmount: 640000, currency: 'TZS', filledAt: '2026-11-20T09:00:00Z' },
    { id: 'r', vehicleReg: 'T555XYZ', litres: 300, totalAmount: 960000, currency: 'TZS', filledAt: '2026-11-21T22:00:00Z' },
  ];
  const line = (o) => ({ txnDate: new Date('2026-11-20T10:00:00Z'), litres: 100, amount: 320000, currency: 'TZS', ...o });

  it('matches by voucher, then card, then truck and day', () => {
    expect(S.matchLine(line({ voucherNumber: 'vch-77' }), txns)).toMatchObject({ status: 'MATCHED', matchedBy: 'VOUCHER', fuelTransactionId: 'v' });
    expect(S.matchLine(line({ cardLast4: '1234', litres: 201, amount: 640000 }), txns)).toMatchObject({ status: 'MISMATCH', matchedBy: 'CARD', fuelTransactionId: 'c', litresDiff: 1 });
    expect(S.matchLine(line({ vehicleReg: 'T555XYZ', litres: 300, amount: 960000, txnDate: new Date('2026-11-22T06:00:00Z') }), txns)).toMatchObject({ status: 'MATCHED', matchedBy: 'VEHICLE' });
  });

  it('flags a price difference and never reuses a transaction', () => {
    expect(S.matchLine(line({ voucherNumber: 'VCH-77', amount: 340000 }), txns)).toMatchObject({ status: 'MISMATCH', amountDiff: 20000 });
    expect(S.matchLine(line({ voucherNumber: 'VCH-77' }), txns, new Set(['v'])).status).toBe('UNMATCHED');
  });

  it('fingerprints a line so it cannot be imported twice', () => {
    const l = { txnDate: new Date('2026-11-20T10:00:00Z'), cardLast4: '1234', litres: 200, amount: 640000 };
    expect(S.fingerprint('puma', l)).toBe(S.fingerprint('PUMA', { ...l }));
    expect(S.fingerprint('puma', l)).not.toBe(S.fingerprint('puma', { ...l, amount: 640001 }));
  });
});

describe('fuel depot', () => {
  it('keeps a weighted average cost on deliveries', () => {
    expect(Dp.receiveInto({ balanceL: 0, avgCost: 0 }, 10000, 3000)).toEqual({ balanceL: 10000, avgCost: 3000 });
    expect(Dp.receiveInto({ balanceL: 10000, avgCost: 3000 }, 5000, 3300)).toEqual({ balanceL: 15000, avgCost: 3100 });
  });
  it('issues at average cost and refuses more than is in stock', () => {
    expect(Dp.issueFrom({ balanceL: 15000, avgCost: 3100 }, 400)).toEqual({ balanceL: 14600, avgCost: 3100, cost: 1240000 });
    expect(() => Dp.issueFrom({ balanceL: 100, avgCost: 3100 }, 400)).toThrow(/Only 100 L/);
  });
  it('measures dip variance against the book balance', () => {
    expect(Dp.dipVariance(14600, 14450)).toBe(-150);
    expect(Dp.dipVariance(14600, 14600)).toBe(0);
  });
});

describe('GPS distance', () => {
  it('measures great-circle distance', () => {
    // Dar es Salaam → Morogoro is about 165 km in a straight line.
    expect(Math.round(G.haversineKm({ lat: -6.7924, lng: 39.2083 }, { lat: -6.8278, lng: 37.6591 }))).toBe(171);
  });
  it('sums a track and leaves out impossible jumps', () => {
    const t0 = new Date('2026-11-20T06:00:00Z').getTime();
    const pts = [
      { gpsLat: -6.80, gpsLng: 39.20, createdAt: new Date(t0) },
      { gpsLat: -6.80, gpsLng: 39.10, createdAt: new Date(t0 + 15 * 6e4) }, // ~11 km in 15 min
      { gpsLat: -1.00, gpsLng: 30.00, createdAt: new Date(t0 + 16 * 6e4) }, // glitch: 1,200 km in a minute
      { gpsLat: -6.80, gpsLng: 39.00, createdAt: new Date(t0 + 30 * 6e4) },
      { gpsLat: 0, gpsLng: 0, createdAt: new Date(t0 + 31 * 6e4) }, // null island
    ];
    const r = G.trackDistance(pts);
    expect(r.skipped).toBe(1);
    expect(r.points).toBe(4);
    expect(r.km).toBeGreaterThan(21.5);
    expect(r.km).toBeLessThan(22.5);
  });
});

describe('accounting journal', () => {
  it('posts workshop fuel to maintenance, out of depot stock when it came from the depot', () => {
    const lines = J.buildJournal({ fuel: [{ id: 'w1', litres: 20, filledAt: '2026-11-14', currency: 'TZS', totalAmount: 62000, paymentMethod: 'DEPOT', purpose: 'WORKSHOP' }] }, { from: '2026-11-01', to: '2026-11-30T23:59:59Z' });
    expect(J.unbalanced(lines)).toEqual([]);
    expect(lines.map((l) => [l.key, l.debit, l.credit])).toEqual([['COST:WORKSHOP', 62000, 0], ['FUEL_INVENTORY', 0, 62000]]);
  });


  const docs = {
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'A', issueDate: '2026-11-05', currency: 'USD', total: 1180, subtotal: 1000, taxAmount: 180 }],
    receipts: [{ id: 'r1', number: 'RCT-1', receivedAt: '2026-11-10', currency: 'USD', amount: 500, accountId: 'bank1', reversedAt: '2026-12-02' }],
    bills: [{ id: 'b1', number: 'BILL-1', supplierName: 'Puma', billDate: '2026-11-03', currency: 'TZS', amount: 30000000, category: 'FUEL', isInventory: true }],
    fuel: [{ id: 'f1', litres: 400, filledAt: '2026-11-12', currency: 'TZS', totalAmount: 1240000, paymentMethod: 'DEPOT' }, { id: 'f2', litres: 100, filledAt: '2026-11-13', currency: 'TZS', totalAmount: 330000, paymentMethod: 'FUEL_CARD' }],
    depotAdjustments: [{ id: 'd1', movedAt: '2026-11-30', currency: 'TZS', litres: -150, totalCost: -465000 }],
    depotReceipts: [{ id: 'dr1', movedAt: '2026-11-03', currency: 'TZS', litres: 10000, totalCost: 30000000, supplierBillId: 'b1' }],
  };

  it('posts balanced double entries with the right accounts', () => {
    const lines = J.buildJournal(docs, { from: '2026-11-01', to: '2026-11-30T23:59:59Z' });
    expect(J.unbalanced(lines)).toEqual([]);
    const inv = lines.filter((l) => l.doc === 'INVOICE:i1');
    expect(inv.map((l) => [l.key, l.debit, l.credit])).toEqual([['AR', 1180, 0], ['REVENUE', 0, 1000], ['TAX_OUTPUT', 0, 180]]);
    expect(lines.find((l) => l.doc === 'BILL:b1' && l.debit).key).toBe('FUEL_INVENTORY');
    expect(lines.find((l) => l.doc === 'FUEL:f1' && l.credit).key).toBe('FUEL_INVENTORY');
    expect(lines.find((l) => l.doc === 'FUEL:f2' && l.credit).key).toBe('FUEL_PAYABLE');
    expect(lines.find((l) => l.doc === 'FUEL:f1' && l.debit).key).toBe('COST:FUEL');
    expect(lines.find((l) => l.doc === 'DEPOT_DIP:d1' && l.debit)).toMatchObject({ key: 'COST:DEPOT_LOSS', debit: 465000 });
    // A billed delivery is posted with the bill, not again from the depot.
    expect(lines.some((l) => l.doc === 'DEPOT_RECEIPT:dr1')).toBe(false);
    // The December reversal is outside the window.
    expect(lines.some((l) => l.doc === 'RECEIPT_REVERSAL:r1')).toBe(false);
    expect(lines.find((l) => l.doc === 'RECEIPT:r1' && l.debit).key).toBe('CASH:bank1');
  });

  it('applies GL codes and lists what is not mapped', () => {
    const lines = J.buildJournal({ invoices: docs.invoices });
    const gl = new Map([['AR', { glCode: '1200', glName: 'Debtors' }], ['REVENUE', { glCode: '4000' }]]);
    const { lines: coded, missing } = J.applyGl(lines, gl);
    expect(coded.map((l) => l.glCode)).toEqual(['1200', '4000', 'UNMAPPED:TAX_OUTPUT']);
    expect(missing).toEqual(['TAX_OUTPUT']);
  });

  it('spots an unbalanced document', () => {
    expect(J.unbalanced([{ doc: 'X', currency: 'TZS', debit: 10, credit: 0 }, { doc: 'X', currency: 'TZS', debit: 0, credit: 9 }])).toEqual(['X']);
  });
});
