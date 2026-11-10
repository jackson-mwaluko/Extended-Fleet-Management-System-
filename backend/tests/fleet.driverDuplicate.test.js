import { describe, expect, it, vi, beforeEach } from 'vitest';

const findMany = vi.fn();
vi.mock('../src/config/prisma.js', () => ({ default: { driverProfile: { findMany: (...a) => findMany(...a) } } }));

const {
  findDuplicateDriver, assertNoDuplicateDriver, describeDriverImportError,
  normalizeIdentifier, normalizeDriverName, realIdentifier,
} = await import('../src/services/fleet/driverDuplicate.service.js');

const driver = (over = {}) => ({
  id: 'existing', externalName: 'SEIF SAID NCHIMBWA', licenceName: null, operationalName: null,
  licenceNumber: '4000312908', passportNumber: null, externalPhone: '+255693151591', ...over,
});

beforeEach(() => { findMany.mockReset(); findMany.mockResolvedValue([]); });

describe('what counts as the same identifier', () => {
  it('ignores punctuation and case, so a mistyped licence still collides', () => {
    expect(normalizeIdentifier("4006844'682")).toBe('4006844682');
    expect(normalizeIdentifier('400018 508')).toBe('400018508');
    expect(normalizeIdentifier('dl-4455 667')).toBe('DL4455667');
  });

  it('ignores a trailing full stop in a name, which the OPS sheet is full of', () => {
    expect(normalizeDriverName('MUSSA YUSUFU HONDE.')).toBe(normalizeDriverName('Mussa Yusufu Honde'));
    expect(normalizeDriverName('AYUBU AMANI  MARWA.')).toBe(normalizeDriverName('Ayubu Amani Marwa'));
  });

  it('treats "to be announced" as no licence at all', () => {
    // Otherwise every driver awaiting a licence becomes a duplicate of the rest.
    for (const value of ['T.B.A', 'TBA', 'N/A', 'none', '0', '  ']) expect(realIdentifier(value)).toBe('');
    expect(realIdentifier('4000312908')).toBe('4000312908');
  });
});

describe('refusing a second profile for somebody already on the fleet', () => {
  it('blocks a repeat licence number and names the owner', async () => {
    findMany.mockResolvedValue([driver()]);
    const hit = await findDuplicateDriver('c1', { licenceNumber: '4000312908', name: 'Someone Else' });
    expect(hit?.reason).toMatch(/SEIF SAID NCHIMBWA/);
    await expect(assertNoDuplicateDriver('c1', { licenceNumber: '4000312908' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('blocks the same licence typed with stray punctuation', async () => {
    findMany.mockResolvedValue([driver({ licenceNumber: '4000312908' })]);
    expect(await findDuplicateDriver('c1', { licenceNumber: "4000-312'908" })).not.toBeNull();
  });

  it('blocks a repeat passport number', async () => {
    findMany.mockResolvedValue([driver({ licenceNumber: null, passportNumber: 'AB123456' })]);
    expect(await findDuplicateDriver('c1', { passportNumber: 'ab123456' })).not.toBeNull();
  });

  // The fleet really does run two drivers on one number, so a phone alone
  // must never merge them — ABUBAKAR JUMA ALLY and ALEX MSAMBWA share one.
  it('allows two different people on one phone number', async () => {
    findMany.mockResolvedValue([driver({ licenceNumber: null, externalName: 'ABUBAKAR JUMA ALLY' })]);
    expect(await findDuplicateDriver('c1', { externalPhone: '+255693151591', name: 'ALEX MSAMBWA' })).toBeNull();
  });

  it('blocks the same name on the same phone', async () => {
    findMany.mockResolvedValue([driver({ licenceNumber: null, externalName: 'MUSSA YUSUFU HONDE.' })]);
    const hit = await findDuplicateDriver('c1', { externalPhone: '+255693151591', name: 'MUSSA YUSUFU HONDE' });
    expect(hit).not.toBeNull();
  });

  it('never reports a profile as its own duplicate when editing', async () => {
    findMany.mockResolvedValue([]);
    await findDuplicateDriver('c1', { licenceNumber: '4000312908' }, 'existing');
    expect(findMany.mock.calls[0][0].where.NOT).toEqual({ id: 'existing' });
  });

  it('does not query at all when there is nothing to match on', async () => {
    expect(await findDuplicateDriver('c1', { name: 'SHUNTING' })).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('only ever looks at live profiles in the one company', async () => {
    await findDuplicateDriver('c1', { licenceNumber: '4000312908' });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'c1', deletedAt: null });
  });
});

describe('explaining the database constraint to an operator', () => {
  it('turns the licence violation into something actionable', () => {
    const error = { code: 'P2002', meta: { target: ['companyId', 'licenceNumber'] } };
    expect(describeDriverImportError(error)).toMatch(/already on another driver/i);
  });

  it('leaves unrelated errors alone', () => {
    expect(describeDriverImportError({ code: 'P2002', meta: { target: ['registrationNumber'] } })).toBeNull();
    expect(describeDriverImportError(new Error('connection lost'))).toBeNull();
  });
});
