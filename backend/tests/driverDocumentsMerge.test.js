import { describe, expect, it, vi } from 'vitest';

const own = [{ id: 'o1', type: 'DRIVING_LICENCE', number: 'L-OLD', expiryDate: null, fileUrl: '/old.pdf', createdAt: new Date('2026-11-01'), verified: false }];
const register = [
  { id: 'c1', typeCode: 'DRIVING_LICENCE', number: 'L-NEW', expiryDate: new Date('2028-01-01'), fileUrl: '/new.pdf', createdAt: new Date('2026-11-20'), verificationStatus: 'VERIFIED', isCurrent: true },
  { id: 'c0', typeCode: 'PASSPORT', number: 'P-1', fileUrl: '/p.pdf', createdAt: new Date('2026-11-10'), verificationStatus: 'PENDING', isCurrent: false },
];
const prisma = { driverDocument: { findMany: vi.fn(async () => own) }, complianceDocument: { findMany: vi.fn(async () => register) } };
vi.mock('../src/config/prisma.js', () => ({ default: prisma, prisma }));
const { driverDocuments } = await import('../src/services/fleet/driverDocuments.service.js');

describe('licence and passport from the driver page and from Compliance', () => {
  it('shows the newest of the two, with Compliance check status', async () => {
    const [licence, passport] = await driverDocuments({ id: 'd1', companyId: 'c', licenceNumber: 'L-OLD' });
    expect(licence).toMatchObject({ number: 'L-NEW', fileUrl: '/new.pdf', verificationStatus: 'VERIFIED' });
    expect(licence.history.map((h) => h.number)).toEqual(['L-OLD']);
    // A replaced (not current) register entry does not count as the current passport.
    expect(passport.fileUrl).toBeNull();
  });
});
