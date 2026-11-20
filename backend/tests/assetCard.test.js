import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { decideCardAccess } = await import('../src/services/fleet/assetCard.service.js');

describe('who may see and upload a truck or trailer card', () => {
  it('the person who added it, the Fleet Register duty, managers and Compliance upload', () => {
    expect(decideCardAccess({ role: 'TRANSPORT_COORDINATOR', isCreator: true })).toEqual({ view: true, edit: true });
    expect(decideCardAccess({ role: 'TRANSPORT_COORDINATOR', wholeRegister: true })).toEqual({ view: true, edit: true });
    expect(decideCardAccess({ role: 'COMPLIANCE_OFFICER' })).toEqual({ view: true, edit: true });
  });
  it('a TC uploads for their own trucks, sees trucks they cover, and nothing else', () => {
    expect(decideCardAccess({ role: 'TRANSPORT_COORDINATOR', ownsTruck: true })).toEqual({ view: true, edit: true });
    expect(decideCardAccess({ role: 'TRANSPORT_COORDINATOR', seesTruck: true })).toEqual({ view: true, edit: false });
    expect(decideCardAccess({ role: 'TRANSPORT_COORDINATOR' })).toEqual({ view: false, edit: false });
  });
});
