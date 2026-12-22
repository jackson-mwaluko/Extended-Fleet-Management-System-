import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigationExperience } from './navigationExperience.js';
import { pathBlockedByModulePolicy } from './moduleAccess.js';

const user = { role: 'DRIVER', permissions: [], fleetPermissions: [] };
const modules = {};
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { ...user }, moduleVisibility: { ...modules } }) }));
const officeSwitches = vi.hoisted(() => ({ value: null }));
vi.mock('./officeFeatures.js', () => ({ useOfficeFeatures: () => officeSwitches.value }));
vi.mock('./fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (key) => user.fleetPermissions.includes(key), loading: false }) }));

beforeEach(() => { user.role = 'DRIVER'; user.permissions = []; user.fleetPermissions = []; for (const k of Object.keys(modules)) delete modules[k]; });

const pages = (items) => items.flatMap((item) => [item, ...(item.inside || [])]);
const paths = (nav) => nav.flatMap((entry) => pages(entry.group ? entry.children.flatMap((section) => section.items) : entry.items).map((item) => item.path));

describe('cargo duty', () => {
  it.each([['fleet.cargo.loading.all'], ['fleet.cargo.offloading.all']])('a coordinator with %s gets the one Trips board, nothing else from trips and cargo', (perm) => {
    user.role = 'TRANSPORT_COORDINATOR';
    user.fleetPermissions = [perm, 'fleet.myfleet.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const visible = paths(result.current.filteredNav).filter((p) => /^\/fleet\/(cargo|trips|setup|clients|routes|overstay|turnaround|closeout)/.test(p));
    expect(visible).toEqual(['/fleet/trips']);
  });
});

describe('special duty dashboards', () => {
  const top = (nav) => nav.flatMap((entry) => (entry.group ? entry.children.flatMap((section) => section.items) : entry.items)).map((item) => item.path);
  it('a coordinator holding both duties gets Fleet Register and Driver Pool as their own sidebar entries', () => {
    user.role = 'TRANSPORT_COORDINATOR';
    user.fleetPermissions = ['fleet.myfleet.view', 'fleet.register.view', 'fleet.driver.pool.manage'];
    const { result } = renderHook(() => useNavigationExperience());
    expect(top(result.current.filteredNav)).toEqual(expect.arrayContaining(['/fleet/register', '/fleet/driver-pool']));
  });
  it('nobody else sees them', () => {
    user.role = 'TRANSPORT_COORDINATOR';
    user.fleetPermissions = ['fleet.myfleet.view', 'fleet.report.view'];
    const { result } = renderHook(() => useNavigationExperience());
    expect(paths(result.current.filteredNav)).not.toContain('/fleet/register');
    expect(paths(result.current.filteredNav)).not.toContain('/fleet/driver-pool');
  });
});

describe('explicit executive navigation', () => {
  it.each(['GCEO', 'GCFO', 'GENERAL_MANAGER'])('%s cannot see ungranted operational or administrative links', (role) => {
    user.role = role;
    user.permissions = ['ict.dashboard.view'];
    user.fleetPermissions = ['fleet.dashboard.view', 'fleet.fuel.view', 'fleet.finance.view', 'fleet.fine.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const visible = paths(result.current.filteredNav);
    expect(visible).toEqual(expect.arrayContaining(['/fleet', '/fuel', '/fleet/finance', '/fleet/fines', '/ict']));
    for (const path of ['/fleet/cargo/allocate', '/fleet/cargo/settings', '/fleet/import', '/users', '/companies', '/inventory', '/sheq/settings']) expect(visible).not.toContain(path);
  });

  it('fails closed while permission data is missing', () => {
    user.role = 'GCEO';
    delete user.permissions;
    const { result } = renderHook(() => useNavigationExperience());
    const visible = paths(result.current.filteredNav);
    expect(visible).not.toContain('/fleet');
    expect(visible).not.toContain('/ict');
    expect(visible).not.toContain('/workshop');
    expect(result.current.filteredNav.some((entry) => entry.group === 'Fleet and Transport')).toBe(false);
  });

  it.each(['GCFO', 'GENERAL_MANAGER'])('removes links after permissions are revoked for %s', (role) => {
    user.role = role;
    user.permissions = ['workshop.view', 'system.audit.view'];
    user.fleetPermissions = ['fleet.fuel.view'];
    const { result, rerender } = renderHook(() => useNavigationExperience());
    expect(paths(result.current.filteredNav)).toContain('/fuel');
    expect(paths(result.current.filteredNav)).toContain('/workshop');
    user.fleetPermissions = [];
    user.permissions = [];
    rerender();
    expect(paths(result.current.filteredNav)).not.toContain('/fuel');
    expect(paths(result.current.filteredNav)).not.toContain('/workshop');
  });
});

describe('manager truck history navigation', () => {
  it.each(['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'])('shows Truck History for %s and permits its route', (role) => {
    user.role = role;
    user.fleetPermissions = ['fleet.myfleet.view', 'fleet.report.view', 'fleet.vehicle.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const fleet = result.current.filteredNav.find((entry) => entry.group === 'Fleet and Transport');
    expect(pages(fleet.children.flatMap((section) => section.items)).some((item) => item.path === '/fleet/truck-history')).toBe(true);
    expect(pathBlockedByModulePolicy({ path: '/fleet/truck-history', user, moduleVisibility: {} })).toBe(false);
  });
});

describe('driver workspace role matrix', () => {
  it('includes self-service pages and the server-granted driver trip history', () => {
    user.fleetPermissions = ['fleet.trip.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const workspace = result.current.filteredNav.find((entry) => entry.group === 'My Workspace');
    const paths = workspace.children.flatMap((section) => section.items.map((item) => item.path));
    expect(paths).toEqual(['/', '/my-desk', '/doc-centre/tasks', '/fleet/driver/trip-history', '/report', '/issues/my', '/assets', '/requests', '/notes']);
    for (const path of [...paths, '/chat', '/notifications', '/settings']) {
      expect(pathBlockedByModulePolicy({ path, user, moduleVisibility: {} })).toBe(false);
    }
  });
});

describe('switches that hide pages', () => {
  it('hides Insurance Review while the Compliance review stage is off, and shows it when on', async () => {
    const { refreshFleetFeatures } = await import('./fleetFeatures.js');
    user.role = 'COMPLIANCE_MANAGER';
    user.fleetPermissions = ['fleet.compliance.view', 'fleet.compliance.insurance.review'];
    refreshFleetFeatures({ complianceReviewEnabled: false });
    const off = renderHook(() => useNavigationExperience());
    expect(paths(off.result.current.filteredNav)).not.toContain('/compliance/insurance-review');
    refreshFleetFeatures({ complianceReviewEnabled: true });
    const on = renderHook(() => useNavigationExperience());
    expect(paths(on.result.current.filteredNav)).toContain('/compliance/insurance-review');
  });
});

describe('settings for everyone', () => {
  it.each(['TRANSPORT_COORDINATOR', 'DRIVER', 'COMPLIANCE_OFFICER', 'EMPLOYEE'])('gives %s Settings as the last section, with only its own tab', (role) => {
    user.role = role;
    user.fleetPermissions = ['fleet.myfleet.view', 'fleet.trip.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const groups = result.current.filteredNav.filter((entry) => entry.group);
    const last = groups[groups.length - 1];
    expect(last.group).toBe('Settings');
    const inSettings = last.children.flatMap((section) => section.items.map((item) => item.path));
    expect(inSettings).toEqual(['/settings']);
  });
});

describe('a department manager has one dashboard', () => {
  it('does not list the compliance dashboard under Compliance for the compliance manager, whose home it already is', () => {
    user.role = 'COMPLIANCE_MANAGER';
    user.fleetPermissions = ['fleet.compliance.view', 'fleet.compliance.manage'];
    const { result } = renderHook(() => useNavigationExperience());
    const visible = paths(result.current.filteredNav);
    expect(visible).toContain('/'); // My Dashboard, in My Workspace
    expect(visible).not.toContain('/compliance');
    // The rest of the module is still there.
    expect(visible).toContain('/compliance/actions');
  });

  it.each(['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'])('gives %s Fleet and Workshop, but not Compliance or SHEQ', (role) => {
    user.role = role;
    user.fleetPermissions = ['fleet.dashboard.view', 'fleet.compliance.view', 'fleet.controltower.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const visible = paths(result.current.filteredNav);
    // Compliance and SHEQ are other teams' modules, even with a compliance permission.
    expect(visible.some((p) => p.startsWith('/compliance'))).toBe(false);
    expect(visible.some((p) => p.startsWith('/sheq'))).toBe(false);
    expect(visible).not.toContain('/fleet'); // their own dashboard lives in My Workspace
    expect(visible).toContain('/fleet/control-centre'); // pages nested under it are kept
  });
});

describe('purchase requests', () => {
  it('are open to every department while Stores & Procurement is on, and closed with it', () => {
    const user = { role: 'HR_MANAGER' };
    expect(pathBlockedByModulePolicy({ path: '/procurement/requests', user, moduleVisibility: {} })).toBe(false);
    expect(pathBlockedByModulePolicy({ path: '/procurement/requests', user, moduleVisibility: { stores: false } })).toBe(true);
  });
});

describe('the procurement team', () => {
  it('works Stores & Procurement, not other modules', () => {
    for (const role of ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE']) {
      const user = { role };
      expect(pathBlockedByModulePolicy({ path: '/stores/requests', user, moduleVisibility: {} })).toBe(false);
      expect(pathBlockedByModulePolicy({ path: '/stores/quotations', user, moduleVisibility: {} })).toBe(false);
      expect(pathBlockedByModulePolicy({ path: '/procurement/requests', user, moduleVisibility: {} })).toBe(false);
      expect(pathBlockedByModulePolicy({ path: '/fleet/trips', user, moduleVisibility: {} })).toBe(true);
      expect(pathBlockedByModulePolicy({ path: '/compliance', user, moduleVisibility: {} })).toBe(true);
    }
  });
});

describe('governance pages under Settings', () => {
  const settingsPaths = (nav) => paths(nav.filter((entry) => entry.group === 'Settings'));
  it('shows users, companies and audits in Settings to a Super Admin', () => {
    user.role = 'SUPER_ADMIN';
    const { result } = renderHook(() => useNavigationExperience());
    expect(result.current.filteredNav.some((entry) => entry.group === 'Governance')).toBe(false);
    expect(settingsPaths(result.current.filteredNav)).toEqual(expect.arrayContaining(['/settings', '/users', '/companies', '/audits', '/settings/approval-chains']));
  });
  it('hides them when the Governance module is off', () => {
    user.role = 'SUPER_ADMIN';
    modules.governance = false;
    const { result } = renderHook(() => useNavigationExperience());
    const visible = settingsPaths(result.current.filteredNav);
    for (const path of ['/users', '/companies', '/audits', '/activity']) expect(visible).not.toContain(path);
  });
});

describe('E-Office module', () => {
  const group = (nav) => nav.find((entry) => entry.group === 'E-Office');
  const groupPaths = (nav) => group(nav).children.flatMap((section) => section.items.map((item) => item.path));
  const allPaths = (nav) => group(nav).children.flatMap((section) => section.items.flatMap((item) => [item.path, ...(item.inside || []).map((child) => child.path)]));

  it('is its own group for every role (everyone may be asked to sign); admin pages only for Super Admin and HR Manager', () => {
    for (const role of ['DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_MANAGER', 'FINANCE_OFFICER']) {
      user.role = role;
      const { result } = renderHook(() => useNavigationExperience());
      expect(groupPaths(result.current.filteredNav), role).toEqual([...(role === 'WORKSHOP_MANAGER' ? ['/doc-centre/executive'] : []), '/doc-centre/action-centre', '/doc-centre', '/doc-centre/compose', '/doc-centre/team-tasks', '/doc-centre/appointments', '/doc-centre/meetings', '/doc-centre/notices', '/doc-centre/service-requests', ...(role === 'FINANCE_OFFICER' ? ['/doc-centre/service-desk'] : []), '/doc-centre/resources', '/doc-centre/knowledge', '/doc-centre/visitors', '/doc-centre/out-of-office', '/doc-centre/correspondence', '/doc-centre/archive', '/doc-centre/search']);
      // Related pages sit inside their row.
      expect(allPaths(result.current.filteredNav), role).toEqual(expect.arrayContaining(['/doc-centre/signature', '/doc-centre/templates', '/doc-centre/team-tasks', '/doc-centre/calendar', '/doc-centre/notices/manage', '/doc-centre/reservations', '/doc-centre/knowledge?category=POLICY', '/doc-centre/correspondence?direction=INCOMING']));
      expect(allPaths(result.current.filteredNav).includes('/doc-centre/knowledge/manage'), role).toBe(role === 'WORKSHOP_MANAGER');
    }
    user.role = 'HR_MANAGER';
    const { result } = renderHook(() => useNavigationExperience());
    expect(allPaths(result.current.filteredNav)).toEqual(expect.arrayContaining(['/doc-centre/stamps', '/doc-centre/letterheads', '/doc-centre/resource-settings', '/doc-centre/knowledge/manage', '/doc-centre/executive', '/doc-centre/settings', '/doc-centre/settings?tab=escalation', '/doc-centre/audit']));
  });

  it('has one My Work and one My To-Do, both under My Workspace', () => {
    user.role = 'FINANCE_OFFICER';
    const { result } = renderHook(() => useNavigationExperience());
    const mine = result.current.filteredNav.find((entry) => entry.group === 'My Workspace').children.flatMap((section) => section.items.map((item) => item.label));
    const office = allPaths(result.current.filteredNav);
    expect(mine.filter((l) => l === 'My Work')).toHaveLength(1);
    expect(mine.filter((l) => l === 'My To-Do')).toHaveLength(1);
    expect(office).not.toContain('/doc-centre/tasks');
    expect(office).not.toContain('/doc-centre/workspace');
  });

  it('leaves out parts the company switched off in E-Office Settings', () => {
    user.role = 'HR_MANAGER';
    officeSwitches.value = { visitors: false, tasks: false, resources: false };
    const { result } = renderHook(() => useNavigationExperience());
    const paths = allPaths(result.current.filteredNav);
    officeSwitches.value = null;
    expect(paths).not.toEqual(expect.arrayContaining(['/doc-centre/visitors']));
    for (const p of ['/doc-centre/visitors', '/doc-centre/tasks', '/doc-centre/team-tasks', '/doc-centre/reservations', '/doc-centre/resource-settings']) expect(paths).not.toContain(p);
    expect(paths).toEqual(expect.arrayContaining(['/doc-centre/action-centre', '/doc-centre/knowledge', '/doc-centre/out-of-office']));
  });

  it('disappears, and its pages are closed, when the module is switched off', () => {
    modules.documents = false;
    const { result } = renderHook(() => useNavigationExperience());
    expect(group(result.current.filteredNav)).toBeUndefined();
    expect(pathBlockedByModulePolicy({ path: '/doc-centre/compose', user, moduleVisibility: { documents: false } })).toBe(true);
    expect(pathBlockedByModulePolicy({ path: '/doc-centre/compose', user, moduleVisibility: {} })).toBe(false);
  });
});
