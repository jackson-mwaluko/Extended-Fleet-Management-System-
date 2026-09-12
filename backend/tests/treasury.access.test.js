import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: { treasuryAccessGrant: { findMany: vi.fn() } },
}));

import prisma from '../src/config/prisma.js';
import {
  hasTreasuryPermission, accessibleTreasuryCompanyIds, treasuryScopeWhere, canAccessTreasuryCompany,
  maskAccountNumber, maskMobile, maskBankAccount, maskBeneficiaryAccount,
} from '../src/utils/treasuryAccess.js';

const superAdmin = { id: 'u_su', role: 'SUPER_ADMIN' };
const ictAdmin = { id: 'u_ict', role: 'ICT_ADMIN' };
const officer = { id: 'u_off', role: 'TREASURY' };

beforeEach(() => prisma.treasuryAccessGrant.findMany.mockReset());

describe('Treasury access is grant-based, never role-based', () => {
  it('SUPER_ADMIN sees everything without a grant (owner bypass)', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([]);
    expect(await hasTreasuryPermission(superAdmin, 'treasury.bankaccount.view', 'c1')).toBe(true);
    expect(await accessibleTreasuryCompanyIds(superAdmin)).toBe('ALL');
  });

  it('an ICT/system admin gets NOTHING without a grant', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([]);
    expect(await hasTreasuryPermission(ictAdmin, 'treasury.bankaccount.view', 'c1')).toBe(false);
    expect(await hasTreasuryPermission(ictAdmin, 'treasury.payment.execute', 'c1')).toBe(false);
  });

  it('a user WITH a company grant is allowed for that company only', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await hasTreasuryPermission(officer, 'treasury.payment.prepare', 'c1')).toBe(true);
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await hasTreasuryPermission(officer, 'treasury.payment.prepare', 'c2')).toBe(false);
  });

  it('a group-level grant satisfies any company', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await hasTreasuryPermission(officer, 'treasury.payment.prepare', 'c9')).toBe(true);
  });

  it('unknown permission keys are rejected', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: null }]);
    expect(await hasTreasuryPermission(officer, 'not.a.treasury.permission', 'c1')).toBe(false);
  });

  it('scope narrows to accessible companies; acting company cannot widen', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }, { companyId: 'c2' }]);
    expect(await treasuryScopeWhere(officer, null)).toEqual({ companyId: { in: ['c1', 'c2'] } });
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }, { companyId: 'c2' }]);
    // acting c3 (not granted) is ignored — still limited to granted set
    expect(await treasuryScopeWhere(officer, 'c3')).toEqual({ companyId: { in: ['c1', 'c2'] } });
  });

  it('canAccessTreasuryCompany respects the grant set', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await canAccessTreasuryCompany(officer, 'c1')).toBe(true);
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([{ companyId: 'c1' }]);
    expect(await canAccessTreasuryCompany(officer, 'c2')).toBe(false);
  });
});

describe('Field-level masking', () => {
  it('masks account numbers and mobile numbers per spec examples', () => {
    expect(maskAccountNumber('0150312346789')).toBe('****6789');
    expect(maskMobile('0658123697')).toBe('06****697');
  });

  it('bank account is masked without manage permission, full with it', async () => {
    const acct = { accountNumber: '0150312346789', accountName: 'Ops' };
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([]); // no manage grant
    const masked = await maskBankAccount(acct, officer, 'c1');
    expect(masked.accountNumber).toBe('****6789');
    expect(masked.masked).toBe(true);

    const full = await maskBankAccount(acct, superAdmin, 'c1'); // super admin sees all
    expect(full.accountNumber).toBe('0150312346789');
  });

  it('beneficiary account masks both bank + mobile without manage', async () => {
    prisma.treasuryAccessGrant.findMany.mockResolvedValue([]);
    const masked = await maskBeneficiaryAccount({ accountNumber: '0150999888777', mobileNumber: '0712345678' }, officer, 'c1');
    expect(masked.accountNumber).toBe('****8777');
    expect(masked.mobileNumber).toBe('07****678');
  });
});
