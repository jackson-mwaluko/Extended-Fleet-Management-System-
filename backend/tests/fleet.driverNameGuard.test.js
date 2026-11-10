import { describe, expect, it, vi, beforeEach } from 'vitest';

const findMany = vi.fn();
vi.mock('../src/config/prisma.js', () => ({ default: { driverProfile: { findMany: (...a) => findMany(...a) } } }));

const {
  findIndistinguishableDriver, describeNameNearMiss, isPlaceholderDriverName, assertDistinguishableDriver,
} = await import('../src/services/fleet/driverDuplicate.service.js');
const { buildSimilarityIndex } = await import('../src/services/fleet/plateSanity.service.js');

const profile = (over = {}) => ({
  id: 'p1', externalName: null, licenceName: null, operationalName: null,
  licenceNumber: null, passportNumber: null, externalPhone: null, hrEmployeeCode: null, ...over,
});

beforeEach(() => { findMany.mockReset(); findMany.mockResolvedValue([]); });

describe('a driver who cannot be told apart is not a second person', () => {
  // ALISTIDE EMANUELI MTAKI sat on truck T783ETR as two records, with no
  // licence, passport or phone on either. That must now be refused.
  const roster = [profile({ id: 'existing', externalName: 'ALISTIDE EMANUELI MTAKI' })];

  it('blocks the same name with nothing to separate them', () => {
    const twin = findIndistinguishableDriver({ name: 'ALISTIDE EMANUELI MTAKI' }, roster);
    expect(twin?.id).toBe('existing');
  });

  it('blocks it through a stray full stop too', () => {
    expect(findIndistinguishableDriver({ name: 'Alistide Emanueli Mtaki.' }, roster)).not.toBeNull();
  });

  it('allows it once the new driver has a licence', () => {
    // A licence makes them distinguishable, so the identifier rules take over.
    expect(findIndistinguishableDriver({ name: 'ALISTIDE EMANUELI MTAKI', licenceNumber: '4000312908' }, roster)).toBeNull();
  });

  it('allows it once the new driver has a phone', () => {
    expect(findIndistinguishableDriver({ name: 'ALISTIDE EMANUELI MTAKI', externalPhone: '+255693151591' }, roster)).toBeNull();
  });

  it('allows it when the EXISTING driver can be told apart', () => {
    const identified = [profile({ id: 'existing', externalName: 'ALISTIDE EMANUELI MTAKI', licenceNumber: '4000312908' })];
    expect(findIndistinguishableDriver({ name: 'ALISTIDE EMANUELI MTAKI' }, identified)).toBeNull();
  });

  it('ignores a placeholder "T.B.A" licence, which separates nobody', () => {
    const vague = [profile({ id: 'existing', externalName: 'ALISTIDE EMANUELI MTAKI', licenceNumber: 'T.B.A' })];
    expect(findIndistinguishableDriver({ name: 'ALISTIDE EMANUELI MTAKI', licenceNumber: 'TBA' }, vague)).not.toBeNull();
  });
});

describe('yard placeholders are allowed to repeat', () => {
  // A driver holds one truck at a time, so three trucks under accident needs
  // three records. Blocking these would break the yard.
  it.each(['SHUNTING', 'UNDER ACCIDENT.', 'Spare', 'no driver', 'WORKSHOP'])('%s is a placeholder', (name) => {
    expect(isPlaceholderDriverName(name)).toBe(true);
  });

  it('never blocks a second SHUNTING', () => {
    const roster = [profile({ id: 'existing', externalName: 'SHUNTING' })];
    expect(findIndistinguishableDriver({ name: 'SHUNTING' }, roster)).toBeNull();
  });

  it('does not mistake a real name for a placeholder', () => {
    expect(isPlaceholderDriverName('MUSSA YUSUFU HONDE')).toBe(false);
    expect(isPlaceholderDriverName('ALISTIDE EMANUELI MTAKI')).toBe(false);
  });
});

describe('a near-miss name is a question, not a refusal', () => {
  const index = buildSimilarityIndex([
    'MOHAMED OMARY WISSI', 'ONESMO WERNELY KOMBA', 'RAPHAEL DOMINIC MSHAMI', 'MUSSA YUSUFU HONDE',
  ]);

  // The real pairs that became two records each on 10 Nov 2026.
  it.each([
    ['MOHAMMED OMARY WISSI'],
    ['ONESMO WERNRLY KOMBA'],
    ['RAPHAEL DOMINICK MSHAMI'],
  ])('%s is flagged', (name) => {
    expect(describeNameNearMiss(name, index)).toMatch(/one character away/);
  });

  it('does not treat a stray full stop as a near miss — it is the same name', () => {
    // "MUSSA YUSUFU HONDE." is not ONE CHARACTER from "MUSSA YUSUFU HONDE",
    // it IS that name once punctuation is ignored. It is caught by matching,
    // not by this warning, so firing here would be a second, confusing alarm.
    expect(describeNameNearMiss('MUSSA YUSUFU HONDE.', index)).toBeNull();
    expect(describeNameNearMiss('AYUBU AMANI  MARWA.', buildSimilarityIndex(['AYUBU AMANI MARWA']))).toBeNull();
  });

  it('stays quiet for a genuinely different name', () => {
    expect(describeNameNearMiss('JOSHUA STEVEN MVURA', index)).toBeNull();
  });

  it('stays quiet for a placeholder', () => {
    expect(describeNameNearMiss('SHUNTING', index)).toBeNull();
  });
});

describe('the manual Drivers screen applies the same rule', () => {
  it('refuses a nameless-identifier twin and names the existing driver', async () => {
    findMany.mockResolvedValue([profile({ id: 'existing', externalName: 'ALISTIDE EMANUELI MTAKI' })]);
    await expect(assertDistinguishableDriver('c1', { externalName: 'ALISTIDE EMANUELI MTAKI' }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it('says how to proceed if they really are two people', async () => {
    findMany.mockResolvedValue([profile({ id: 'existing', externalName: 'ALISTIDE EMANUELI MTAKI' })]);
    await expect(assertDistinguishableDriver('c1', { externalName: 'ALISTIDE EMANUELI MTAKI' }))
      .rejects.toThrow(/add one of those if this is a different person/i);
  });

  it('does not query when the new driver already has a licence', async () => {
    await assertDistinguishableDriver('c1', { externalName: 'ANYONE', licenceNumber: '4000312908' });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('never blocks a driver from being edited against themselves', async () => {
    findMany.mockResolvedValue([]);
    await assertDistinguishableDriver('c1', { externalName: 'ALISTIDE EMANUELI MTAKI' }, 'self');
    expect(findMany.mock.calls[0][0].where.NOT).toEqual({ id: 'self' });
  });
});
