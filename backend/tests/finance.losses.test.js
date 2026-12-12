// Losses and recoveries on the Finance dashboard, and fines / recoveries in the journal.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { summariseLosses } = await import('../src/services/finance/losses.service.js');
const { buildJournal, unbalanced } = await import('../src/services/finance/journal.service.js');

// Report in TZS: 1 USD = 2700 TZS, no ZMW rate.
const convert = (a, c) => (c === 'TZS' ? Number(a) : c === 'USD' ? Number(a) * 2700 : null);
const at = new Date('2026-12-05T08:00:00Z');

describe('losses and recoveries', () => {
  it('splits fuel lost by where each case stands and counts what came back', () => {
    const s = summariseLosses({
      cases: [
        { status: 'CONFIRMED', excessAmount: 100000, currency: 'TZS', createdAt: at },
        { status: 'RECOVERING', excessAmount: 300000, recoveryAmount: 300000, balance: 200000, currency: 'TZS', createdAt: at },
        { status: 'WAIVED', excessAmount: 50000, currency: 'TZS', createdAt: at },
        { status: 'WRITTEN_OFF', excessAmount: 40000, balance: 40000, currency: 'TZS', createdAt: at },
        { status: 'SENT_TO_WORKSHOP', excessAmount: 999999, currency: 'TZS', createdAt: at },
        { status: 'DETECTED', excessAmount: 10, currency: 'USD', createdAt: at },
      ],
      recoveries: [{ amount: 100000, source: 'PAYROLL', currency: 'TZS', createdAt: at }, { amount: 20, source: 'CASH', currency: 'USD', createdAt: at }],
      openBalances: [{ balance: 200000, currency: 'TZS' }],
      fines: [
        { id: 'f1', responsibleParty: 'COMPANY', amount: 30000, currency: 'TZS', createdAt: at },
        { id: 'f2', responsibleParty: 'DRIVER', amount: 90000, currency: 'TZS', createdAt: at },
        { id: 'f3', responsibleParty: 'DRIVER', amount: 15000, currency: 'TZS', createdAt: at },
      ],
      recoveredFineIds: ['f2'],
    }, convert);
    expect(s.fuel).toMatchObject({ cases: 5, lost: 517000, underReview: 127000, beingRecovered: 300000, waived: 50000, writtenOff: 40000, recovered: 154000, outstanding: 200000, recoveredBy: { PAYROLL: 1, CASH: 1 } });
    expect(s.fuel.recoveredPct).toBe(29.79);
    expect(s.fines).toEqual({ company: { count: 1, amount: 30000 }, driver: { count: 2, amount: 105000, beingRecovered: 1, beingRecoveredAmount: 90000 } });
  });

  it('leaves out amounts with no rate and lists them', () => {
    const s = summariseLosses({ cases: [{ status: 'CONFIRMED', excessAmount: 500, currency: 'ZMW', createdAt: at }] }, convert);
    expect(s.fuel.lost).toBe(0);
    expect(s.unconverted).toEqual({ ZMW: 500 });
  });
});

describe('journal: fines and fuel loss recoveries', () => {
  it('posts a fine as a cost owed to the authority, and cash recoveries as income in suspense', () => {
    const lines = buildJournal({
      fines: [{ id: 'f1', responsibleParty: 'COMPANY', category: 'SPEEDING', reference: 'TP-1', amount: 30000, currency: 'TZS', createdAt: at, vehicle: 'T123ABC' },
        { id: 'f2', responsibleParty: 'DRIVER', category: 'OVERLOAD', amount: 90000, currency: 'TZS', createdAt: at }],
      lossRecoveries: [{ id: 'r1', caseNumber: 'FLR-2026-0001', amount: 50000, currency: 'TZS', createdAt: at }],
    });
    expect(unbalanced(lines)).toEqual([]);
    const legs = lines.map((l) => [l.doc, l.key, l.debit, l.credit]);
    expect(legs).toContainEqual(['FINE:f1', 'COST:FINES', 30000, 0]);
    expect(legs).toContainEqual(['FINE:f1', 'FINES_PAYABLE', 0, 30000]);
    expect(lines.find((l) => l.doc === 'FINE:f2').memo).toMatch(/Driver fine paid, recovered from pay/);
    expect(legs).toContainEqual(['FUEL_LOSS_RECOVERY:r1', 'SUSPENSE', 50000, 0]);
    expect(legs).toContainEqual(['FUEL_LOSS_RECOVERY:r1', 'STAFF_RECOVERIES', 0, 50000]);
  });
});
