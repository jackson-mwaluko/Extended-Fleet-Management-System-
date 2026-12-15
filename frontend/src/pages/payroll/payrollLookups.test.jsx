import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../api/client.js';
import { useEmployeeOptions } from './payrollLookups.js';

vi.mock('../../api/client.js', () => ({ api: { get: vi.fn() } }));

beforeEach(() => api.get.mockReset());

it('includes employees without payroll profiles across all HR directory pages', async () => {
  const firstPage = Array.from({ length: 200 }, (_, index) => ({ id: `employee-${index}`, status: 'ACTIVE' }));
  api.get.mockResolvedValueOnce({ data: { data: firstPage, meta: { total: 202 } } });
  api.get.mockResolvedValueOnce({ data: { data: [{ id: 'new-hire', status: 'ONBOARDING' }, { id: 'former-employee', status: 'RESIGNED' }], meta: { total: 202 } } });

  const { result } = renderHook(useEmployeeOptions);

  await waitFor(() => expect(result.current).toHaveLength(201));
  expect(result.current.at(-1)).toMatchObject({ id: 'new-hire', status: 'ONBOARDING' });
  expect(api.get.mock.calls).toEqual([1, 2].map((page) => ['/hr/employees', { params: { page, limit: 200 }, _silent: true }]));
});

it('uses payroll profiles when the user cannot read the HR directory', async () => {
  api.get.mockRejectedValueOnce({ response: { status: 403 } });
  api.get.mockResolvedValueOnce({ data: { data: [{ employeeId: 'employee-1', employee: { firstName: 'Asha' } }] } });

  const { result } = renderHook(useEmployeeOptions);

  await waitFor(() => expect(result.current[0]).toMatchObject({ id: 'employee-1', firstName: 'Asha' }));
  expect(api.get).toHaveBeenLastCalledWith('/payroll/profiles', { _silent: true });
});
