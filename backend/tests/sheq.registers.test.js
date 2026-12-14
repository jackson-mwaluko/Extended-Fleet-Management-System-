import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {
  sheqAudit: { findFirst: vi.fn(), findMany: vi.fn() },
  controlledDocument: { findFirst: vi.fn(), findMany: vi.fn() },
} }));
import { sequenceRaw, thisYear } from './helpers/sheqSequence.js';

import prisma from '../src/config/prisma.js';
import { expiryStatus, isNonconformity, nextAuditNumber, nextDocumentNumber } from '../src/services/sheq/registers.service.js';

beforeEach(() => vi.clearAllMocks());

describe('expiry status (§26/§27/§28)', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  it('classifies valid / expiring / expired / none', () => {
    expect(expiryStatus(null, now)).toBe('NONE');
    expect(expiryStatus('2026-05-01', now)).toBe('EXPIRED');
    expect(expiryStatus('2026-06-20', now)).toBe('EXPIRING'); // within 30 days
    expect(expiryStatus('2026-12-01', now)).toBe('VALID');
  });
  it('respects a custom warning window', () => {
    expect(expiryStatus('2026-06-20', now, 7)).toBe('VALID');   // >7 days out
    expect(expiryStatus('2026-06-05', now, 7)).toBe('EXPIRING'); // within 7 days
  });
});

describe('audit finding classification (§20)', () => {
  it('only major/minor count as nonconformities', () => {
    expect(isNonconformity('MAJOR_NONCONFORMITY')).toBe(true);
    expect(isNonconformity('MINOR_NONCONFORMITY')).toBe(true);
    expect(isNonconformity('OBSERVATION')).toBe(false);
    expect(isNonconformity('OPPORTUNITY')).toBe(false);
    expect(isNonconformity('POSITIVE_PRACTICE')).toBe(false);
  });
});

describe('numbering', () => {
  it('audit number starts at 000001', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.sheqAudit.findMany.mockResolvedValue([]);
    expect(await nextAuditNumber()).toBe(`AUD-${thisYear()}-000001`);
  });
  it('document number increments', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.controlledDocument.findMany.mockResolvedValue([{ documentNumber: `DOC-${thisYear()}-000009` }]);
    expect(await nextDocumentNumber()).toBe(`DOC-${thisYear()}-000010`);
  });
});
