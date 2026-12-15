import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executiveModuleAccess } from '../src/middleware/executiveAccess.js';
import { resolveCompanyAccess, resolveUserPermissions } from '../src/services/access/permissions.service.js';

vi.mock('../src/services/access/permissions.service.js', async (importOriginal) => ({
  ...await importOriginal(),
  resolveCompanyAccess: vi.fn(),
  resolveUserPermissions: vi.fn(),
}));

async function auditAccess(role, method = 'GET') {
  const next = vi.fn();
  await executiveModuleAccess('governance')({ user: { id: 'auditor', role }, actingCompanyId: 'cA', method }, {}, next);
  expect(next).toHaveBeenCalledTimes(1);
  return next.mock.calls[0][0];
}

describe('group audit access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveUserPermissions.mockResolvedValue(new Set(['system.audit.view']));
    resolveCompanyAccess.mockResolvedValue({ group: true });
  });

  it('checks audit permission in the active company', async () => {
    resolveUserPermissions.mockResolvedValue(new Set());

    expect(await auditAccess('EMPLOYEE')).toMatchObject({ statusCode: 403 });
    expect(resolveUserPermissions).toHaveBeenCalledWith('auditor', 'cA');
  });

  it('requires group company access for the global register', async () => {
    resolveCompanyAccess.mockResolvedValue({ group: false });

    expect(await auditAccess('GCFO')).toMatchObject({ statusCode: 403 });
  });

  it('allows assigned group readers and keeps executive access read-only', async () => {
    expect(await auditAccess('EMPLOYEE')).toBeUndefined();
    expect(await auditAccess('GCFO')).toBeUndefined();
    expect(await auditAccess('GCFO', 'POST')).toMatchObject({ statusCode: 403 });
    expect(await auditAccess('SUPER_ADMIN', 'POST')).toBeUndefined();
  });
});
