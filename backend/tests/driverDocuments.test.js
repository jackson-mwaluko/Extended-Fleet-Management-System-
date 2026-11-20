import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { decideDocAccess } = await import('../src/services/fleet/driverDocuments.service.js');

describe('who may see and change a driver\'s licence and passport', () => {
  it('managers and Compliance see and change every driver', () => {
    for (const role of ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER']) {
      expect(decideDocAccess({ role })).toEqual({ view: true, edit: true });
    }
  });
  it('a TC sees and changes their own drivers, and those on trucks they cover', () => {
    expect(decideDocAccess({ role: 'TRANSPORT_COORDINATOR', isOwnDriver: true })).toEqual({ view: true, edit: true });
    expect(decideDocAccess({ role: 'TRANSPORT_COORDINATOR', coversTruck: true })).toEqual({ view: true, edit: true });
  });
  it('a TC only looks at reserve-pool drivers, and not at other TCs\' drivers', () => {
    expect(decideDocAccess({ role: 'TRANSPORT_COORDINATOR', inPool: true })).toEqual({ view: true, edit: false });
    expect(decideDocAccess({ role: 'TRANSPORT_COORDINATOR' })).toEqual({ view: false, edit: false });
  });
  it('a driver sees only their own', () => {
    expect(decideDocAccess({ role: 'DRIVER', isSelf: true })).toEqual({ view: true, edit: false });
    expect(decideDocAccess({ role: 'DRIVER', isSelf: false })).toEqual({ view: false, edit: false });
  });
});
