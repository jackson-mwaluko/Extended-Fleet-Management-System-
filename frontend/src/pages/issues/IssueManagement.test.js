import { describe, expect, it, vi } from 'vitest';

vi.mock('@google/model-viewer', () => ({}));
const { isSheqCase } = await import('./IssueManagement.jsx');

describe('which reports open straight on the SHEQ case page', () => {
  it('takes SHEQ areas, and other areas linked to SHEQ such as a fleet road accident', () => {
    expect(isSheqCase({ serviceArea: 'SAFETY' })).toBe(true);
    expect(isSheqCase({ serviceArea: 'FLEET', sheqLinked: true })).toBe(true);
  });
  it('leaves ordinary fleet, workshop and ICT issues, and old ICT tickets, on the issue view', () => {
    expect(isSheqCase({ serviceArea: 'FLEET', sheqLinked: false })).toBe(false);
    expect(isSheqCase({ serviceArea: 'ICT' })).toBe(false);
    expect(isSheqCase({ serviceArea: 'SAFETY', _legacyTicket: true })).toBe(false);
    expect(isSheqCase(null)).toBe(false);
  });
});
