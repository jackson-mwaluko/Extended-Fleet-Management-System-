import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../../theme/theme.js';
import { PersonAccessCard, RevokeDialog, RolePicker, peopleWithAccess, roleBlocked, roleLabel } from './RoleAccess.jsx';

const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);
const held = [{ id: 'a1', bundle: 'DRIVER_POOL_OFFICER', companyId: 'c1', companyName: 'SSN (T) Limited' }, { id: 'a2', bundle: 'LOADING_OFFICER', companyId: null }];

describe('one role, once', () => {
  it('blocks a role the person holds for that scope, or for every company', () => {
    expect(roleBlocked(held, 'DRIVER_POOL_OFFICER', 'c1')).toBe('Has it · SSN (T) Limited');
    expect(roleBlocked(held, 'DRIVER_POOL_OFFICER', 'c2')).toBeNull();
    expect(roleBlocked(held, 'DRIVER_POOL_OFFICER', null)).toBe('Has it · SSN (T) Limited');
    expect(roleBlocked(held, 'LOADING_OFFICER', 'c1')).toBe('Has it · All companies');
    expect(roleBlocked(held, 'FLEET_ASSET_OFFICER', null)).toBeNull();
    expect(roleLabel('DRIVER_POOL_OFFICER')).toBe('Driver Pool Officer');
  });

  it('greys out held roles in the picker so they cannot be picked', () => {
    const onChange = vi.fn();
    wrap(<RolePicker bundleNames={['LOADING_OFFICER', 'FLEET_ASSET_OFFICER']} bundles={{}} value="" onChange={onChange} held={held} companyId={null} />);
    expect(screen.getByRole('button', { name: /Loading Officer/ })).toBeDisabled();
    expect(screen.getByText('Has it · All companies')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Fleet Asset Officer/ }));
    expect(onChange).toHaveBeenCalledWith('FLEET_ASSET_OFFICER');
  });
});

describe('who has access', () => {
  const bundles = { DRIVER_POOL_OFFICER: ['fleet.driver.pool.manage', 'fleet.driver.view'] };
  const grants = [
    { id: 'g1', userId: 'u1', permission: 'fleet.driver.pool.manage', companyId: 'c1', isActive: true, user: { firstName: 'Scotty', lastName: 'Kyobe' } },
    { id: 'g2', userId: 'u1', permission: 'fleet.driver.view', companyId: 'c1', isActive: true },
    { id: 'g3', userId: 'u1', permission: 'fleet.cargo.view', companyId: null, isActive: true },
    { id: 'g4', userId: 'u2', permission: 'fleet.cargo.view', companyId: null, isActive: false },
  ];
  const assignments = [{ id: 'a1', userId: 'u1', bundle: 'DRIVER_POOL_OFFICER', companyId: 'c1', companyName: 'SSN', permissionCount: 2, activeCount: 2, assignedBy: 'Super Admin' }];

  it('shows roles, and only the permissions no role explains as single ones', () => {
    const people = peopleWithAccess(grants, assignments, bundles, [{ key: 'fleet.cargo.view', description: 'View cargo' }]);
    expect(people).toHaveLength(1);
    expect(people[0].roles.map((a) => a.bundle)).toEqual(['DRIVER_POOL_OFFICER']);
    expect(people[0].extras.map((g) => g.id)).toEqual(['g3']);
    expect(people[0].permissionCount).toBe(3);
  });

  it('revokes a whole role after asking why', async () => {
    const [person] = peopleWithAccess(grants, assignments, bundles);
    const onRevokeRole = vi.fn();
    wrap(<PersonAccessCard person={person} onRevokeRole={onRevokeRole} onRevokePermission={vi.fn()} onRevokeAll={vi.fn()} />);
    expect(screen.getByText('Driver Pool Officer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Driver Pool Officer from Scotty Kyobe' }));
    expect(onRevokeRole).toHaveBeenCalledWith(person, assignments[0]);

    const onConfirm = vi.fn(async () => {});
    wrap(<RevokeDialog target={{ kind: 'role', person, assignment: assignments[0] }} onClose={vi.fn()} onConfirm={onConfirm} />);
    const go = screen.getByRole('button', { name: 'Revoke' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why? *'), { target: { value: 'Moved to workshop' } });
    fireEvent.click(go);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Moved to workshop'));
  });
});
