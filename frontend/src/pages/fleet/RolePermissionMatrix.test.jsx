import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RolePermissionMatrix from './RolePermissionMatrix.jsx';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { error: vi.fn(), success: vi.fn() } }) }));

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue({ data: { data: {
    roles: ['GCEO', 'GCFO', 'GENERAL_MANAGER', 'DRIVER'],
    permissions: [
      { key: 'fleet.fuel.view', category: 'Fuel', description: 'View fuel costs' },
      { key: 'fleet.fine.approve', category: 'Fines', description: 'Approve fines' },
      { key: 'workshop.view', category: 'Executive', description: 'View workshop oversight', roles: ['GCEO', 'GCFO', 'GENERAL_MANAGER'] },
    ], matrix: { GENERAL_MANAGER: ['fleet.fuel.view', 'workshop.view'], GCEO: ['fleet.fuel.view'], GCFO: ['fleet.fuel.view', 'workshop.view'], DRIVER: [] },
  } } });
});

describe('executive matrix', () => {
  it('starts with executive columns and filters viewing separately from approvals', async () => {
    render(<RolePermissionMatrix />);
    expect(await screen.findByRole('checkbox', { name: 'GCEO: View fuel costs' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'GM: View workshop oversight' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'GM: Approve fines' })).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Driver: View fuel costs' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search permissions'), { target: { value: 'approve' } });
    expect(screen.getByRole('checkbox', { name: 'GCFO: Approve fines' })).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'GCEO: View fuel costs' })).not.toBeInTheDocument();
  });

  it('rolls back a rejected permission grant', async () => {
    api.put.mockRejectedValue(new Error('Not saved'));
    render(<RolePermissionMatrix />);
    const cell = await screen.findByRole('checkbox', { name: 'GCEO: Approve fines' });
    fireEvent.click(cell);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/fleet/permissions/role-matrix', { role: 'GCEO', permission: 'fleet.fine.approve', enabled: true }));
    await waitFor(() => expect(cell).not.toBeChecked());
    expect(cell).not.toBeDisabled();
  });

  it('shows the actual removed permissions returned by sync-preview', async () => {
    render(<RolePermissionMatrix />);
    await screen.findByRole('checkbox', { name: 'GCEO: View fuel costs' });
    api.get.mockResolvedValue({ data: { data: { toRevoke: ['fleet.fine.approve'], toGrant: ['fleet.fuel.view'], affectedUsers: [{ id: 'u', email: 'executive@example.test' }] } } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Sync' })[0]);
    expect(await screen.findByText('Will be removed:')).toBeInTheDocument();
    expect(screen.getByText('executive@example.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();
  });
});
