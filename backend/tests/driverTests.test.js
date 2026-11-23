import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
const { scoreModule, scoreTest, MODULES } = await import('../src/services/sheq/driverTest.service.js');
const { testFigures } = await import('../src/controllers/sheq/driverTestController.js');

describe('driver tests (practical: driving, reversing, parking, manoeuvring)', () => {
  it('has only the four practical modules', () => {
    expect(MODULES.map((m) => m.code)).toEqual(['DRIVING', 'REVERSING', 'PARKING', 'MANOEUVRING']);
    expect(MODULES.every((m) => m.kind === 'FAULTS')).toBe(true);
  });

  it('marks driving like a DVSA sheet: up to 15 driving faults pass, any serious fault fails', () => {
    expect(scoreModule('DRIVING', { faults: { D2: { minor: 10 }, D4: { minor: 5 } } })).toMatchObject({ score: 70, passed: true });
    expect(scoreModule('DRIVING', { faults: { D2: { minor: 16 } } }).passed).toBe(false);
    expect(scoreModule('DRIVING', { faults: { D9: { serious: 1 } } })).toMatchObject({ score: 85, passed: false });
  });

  it('allows fewer driving faults on reversing, parking and manoeuvring', () => {
    expect(scoreModule('REVERSING', { faults: { R3: { minor: 5 } } }).passed).toBe(true);
    expect(scoreModule('PARKING', { faults: { K2: { minor: 6 } } }).passed).toBe(false);
    expect(scoreModule('MANOEUVRING', { faults: { M2: { dangerous: 1 } } })).toMatchObject({ score: 60, passed: false });
  });

  it('works out the result, grade and next test', () => {
    const at = new Date('2026-11-23T08:00:00Z');
    const clean = ['DRIVING', 'REVERSING', 'PARKING', 'MANOEUVRING'].map((c) => scoreModule(c, { faults: {} }));
    const pass = scoreTest(clean, at);
    expect(pass).toMatchObject({ result: 'PASS', grade: 'A', overall: 100 });
    expect(pass.nextTestDue.toISOString().slice(0, 7)).toBe('2027-11');
    // Too many driving faults on parking only: conditional.
    const conditional = scoreTest([...clean.slice(0, 2), scoreModule('PARKING', { faults: { K2: { minor: 7 } } }), clean[3]], at);
    expect(conditional.result).toBe('CONDITIONAL');
    // Any serious fault anywhere fails, with a recommendation.
    const fail = scoreTest([...clean.slice(0, 3), scoreModule('MANOEUVRING', { faults: { M3: { serious: 1 } } })], at);
    expect(fail).toMatchObject({ result: 'FAIL', grade: 'F' });
    expect(fail.recommendations.join()).toMatch(/Manoeuvring: supervised practice/);
  });

  it('counts the figures', () => {
    const now = new Date('2026-11-23T08:00:00Z');
    const f = testFigures([
      { driverId: 'a', testDate: '2026-11-20', overallScore: 90, result: 'PASS', nextTestDue: '2027-11-20' },
      { driverId: 'b', testDate: '2026-11-21', overallScore: 50, result: 'FAIL', nextTestDue: '2026-12-21' },
    ], now);
    expect(f).toMatchObject({ tests: 2, drivers: 2, thisMonth: 2, passRate: 50, average: 70, failed: 1, dueRetest: 1 });
  });
});
