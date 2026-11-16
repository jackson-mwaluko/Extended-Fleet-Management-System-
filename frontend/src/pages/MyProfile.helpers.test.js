import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.js', () => ({ api: {} }));
const { passwordChecks, phoneLooksWrong } = await import('./MyProfile.jsx');

describe('my profile helpers', () => {
  it('flags a phone field that holds an email or too few digits', () => {
    expect(phoneLooksWrong('superadmin@fleetops.africa')).toBe(true);
    expect(phoneLooksWrong('123')).toBe(true);
    expect(phoneLooksWrong('+255 712 345 678')).toBe(false);
    expect(phoneLooksWrong('')).toBe(false);
  });

  it('ticks each password rule as it is met', () => {
    const ok = (pw, min) => Object.fromEntries(passwordChecks(pw, min).map(([k, , v]) => [k, v]));
    expect(ok('abc', 8)).toEqual({ len: false, case: false, num: false, sym: false });
    expect(ok('Abcdefg1!', 8)).toEqual({ len: true, case: true, num: true, sym: true });
    expect(ok('1234', 4).len).toBe(true);
  });
});
