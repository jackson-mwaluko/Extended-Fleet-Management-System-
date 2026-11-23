import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
const { missingFor, shouldSend } = await import('../src/services/fleet/missingDocuments.service.js');

describe('documents to upload', () => {
  it('lists what a truck is missing: required documents, scans and the registration card', () => {
    const truck = { ownerType: 'VEHICLE', registrationNumber: 'T101EPN', items: [
      { typeCode: 'INSURANCE', label: 'Insurance Expiry', required: true, status: 'VALID', document: { id: 'd1', fileUrl: '/f/ins.pdf' } },
      { typeCode: 'LATRA', label: 'LATRA Expiry', required: true, status: 'VALID', document: { id: 'd2', fileUrl: null } },
      { typeCode: 'C40', label: 'C40 Expiry', required: true, status: 'MISSING', document: null },
      { typeCode: 'CARBON_TAX', label: 'Carbon Tax', required: false, status: 'MISSING', document: null },
    ] };
    expect(missingFor(truck, { card: null })).toEqual(['LATRA Expiry: no scan uploaded', 'C40 Expiry: missing', 'Registration card: missing']);
    expect(missingFor(truck, { card: { fileUrl: null } })).toContain('Registration card: no scan uploaded');
    expect(missingFor({ ownerType: 'TRAILER', items: [] }, { card: { fileUrl: '/c.pdf' } })).toEqual([]);
  });

  it('asks drivers for the licence scan, and the passport scan on Transit', () => {
    const driver = { ownerType: 'DRIVER', name: 'HUSEIN KINERO', items: [] };
    expect(missingFor(driver, { licence: false, passport: false, needsPassport: true })).toEqual(['Driving licence: no scan uploaded', 'Passport: no scan uploaded']);
    expect(missingFor(driver, { licence: true, passport: false, needsPassport: false })).toEqual([]);
  });

  it('sends when the list changes, and weekly while it is still the same', () => {
    const monday = new Date('2026-11-23T08:45:00Z');
    const tuesday = new Date('2026-11-24T08:45:00Z');
    expect(shouldSend(null, 'a', tuesday)).toBe(true);
    expect(shouldSend({ hash: 'a', at: '2026-11-23T08:45:00Z' }, 'b', tuesday)).toBe(true);
    expect(shouldSend({ hash: 'a', at: '2026-11-23T08:45:00Z' }, 'a', tuesday)).toBe(false);
    expect(shouldSend({ hash: 'a', at: '2026-11-16T08:45:00Z' }, 'a', monday)).toBe(true);
  });
});
