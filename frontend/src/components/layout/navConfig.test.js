import { moduleForNavEntry } from '../../utils/moduleAccess.js';
import { describe, it, expect } from 'vitest';
import { NAV } from './navConfig.js';
import { flattenNavItems } from './navItems.js';

const allItems = flattenNavItems(NAV.flatMap((entry) => entry.group
  ? entry.children.flatMap((section) => section.items)
  : entry.items || []));

describe('consolidated navigation', () => {
  it('keeps ICT in one collapsible permission-driven group', () => {
    const ict = NAV.find((entry) => entry.group === 'ICT Operations');
    expect(ict).toBeTruthy();
    expect(ict.defaultOpen).toBe(false);
    expect(flattenNavItems(ict.children.flatMap((section) => section.items)).length).toBeGreaterThan(8);
    for (const item of flattenNavItems(ict.children.flatMap((section) => section.items))) {
      expect(item.permission || item.anyPermission).toBeTruthy();
      expect(item.minRole).toBeUndefined();
    }
  });

  it('has one employee reporting action and no duplicate reporting label', () => {
    expect(allItems.filter((item) => item.path === '/report')).toHaveLength(1);
    const forbidden = ['ICT Help' + 'desk', 'Service ' + 'Desk', 'Raise a Ticket'];
    expect(allItems.some((item) => forbidden.some((label) => label.toLowerCase() === item.label.toLowerCase()))).toBe(false);
    expect(allItems.some((item) => item.label === 'My Reported Issues')).toBe(true);
  });

  it('gives Stores & Procurement its own menu group, one link per page, and takes Stores out of Workshop', () => {
    const stores = NAV.find((entry) => entry.group === 'Stores & Procurement');
    const sections = Object.fromEntries(stores.children.map((sec) => [sec.section, sec.items.map((i) => i.path)]));
    expect(sections).toEqual({
      Overview: ['/stores', '/stores/analytics'],
      Inventory: ['/stores/stock', '/stores/movements', '/stores/counts', '/stores/warehouses'],
      'Requests & Issues': ['/stores/requisitions'],
      Procurement: ['/stores/requests', '/stores/purchasing', '/stores/quotations', '/stores/receipts', '/stores/suppliers'],
    });
    // Every department follows its own purchase requests from My Workspace.
    const self = NAV.find((entry) => entry.group === 'My Workspace').children.flatMap((sec) => sec.items);
    expect(self.find((i) => i.path === '/procurement/requests')).toMatchObject({ label: 'My Purchase Requests', hideForRoles: ['DRIVER'] });
    expect(stores.children.flatMap((sec) => sec.items).every((i) => i.storeKeepers === true)).toBe(true);
    const workshop = NAV.find((entry) => entry.group === 'Workshop and Maintenance');
    expect(workshop.children.flatMap((sec) => sec.items).some((i) => i.path.includes('stores'))).toBe(false);
  });

  it('does not duplicate Workshop inside Fleet', () => {
    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    const workshop = NAV.find((entry) => entry.group === 'Workshop and Maintenance');
    expect(workshop).toBeTruthy();
    expect(flattenNavItems(fleet.children.flatMap((section) => section.items)).some((item) => /workshop/i.test(item.label))).toBe(false);
  });

  it('keeps self-service in My Workspace and Fleet in one collapsible group', () => {
    const workspace = NAV.find((entry) => entry.group === 'My Workspace');
    const workspaceLabels = workspace.children.flatMap((section) => section.items).map((item) => item.label);
    expect(workspaceLabels).toEqual(expect.arrayContaining(['My Dashboard', 'Report an Issue', 'My Reported Issues', 'My Notes']));
    for (const label of ['Chats', 'Notifications', 'Settings']) expect(workspaceLabels).not.toContain(label);
    // Own payslips, advances and loans are self-service (the 'hr' module still gates them).
    expect(workspaceLabels).toEqual(expect.arrayContaining(['My Payslips', 'Salary Advances', 'Staff Loans']));
    expect(workspaceLabels.some((label) => /payroll run|salary structure/i.test(label))).toBe(false);

    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    const fleetLabels = fleet.children.flatMap((section) => section.items).map((item) => item.label);
    expect(fleet.defaultOpen).toBe(false);
    expect(fleetLabels).toEqual(expect.arrayContaining(['Fleet Dashboard', 'Drivers and Coordinators', 'Trips & Cargo', 'Trip Setup']));
    expect(fleetLabels.some((label) => /fuel/i.test(label))).toBe(false);
  });

  it('gives Fuel its own module group with its own switch', () => {
    const fuel = NAV.find((entry) => entry.group === 'Fuel');
    expect(moduleForNavEntry(fuel)).toBe('fuel');
    const items = flattenNavItems(fuel.children.flatMap((section) => section.items));
    // One entry per tab of the Fuel page.
    expect(items.map((item) => item.path)).toEqual(['/fuel', ...['prep', 'loaded', 'onroute', 'requests', 'stations', 'prices', 'routes', 'costs', 'cards', 'vouchers', 'statements', 'depots', 'efficiency', 'loss', 'settings'].map((t) => `/fuel?tab=${t}`)]);
    expect(items.every((item) => item.fleetAnyPerm || item.fleetPermOrRole)).toBe(true);
    const elsewhere = NAV.filter((entry) => entry !== fuel && entry.group).flatMap((entry) => flattenNavItems(entry.children.flatMap((section) => section.items)));
    expect(elsewhere.some((item) => (item.path || '').startsWith('/fuel'))).toBe(false);
  });

  it('gives Treasury its own opt-in module group, and puts HR pages only in the opt-in HR & Payroll group', () => {
    const treasury = NAV.find((entry) => entry.group === 'Treasury');
    expect(moduleForNavEntry(treasury)).toBe('treasury');
    expect(flattenNavItems(treasury.children.flatMap((section) => section.items)).map((item) => item.path)).toEqual(['/treasury', '/treasury/queue', '/treasury/payments', '/treasury/accounts', '/treasury/petty-cash', '/treasury/recurring', '/treasury/liquidity', '/treasury/transfers', '/treasury/financing', '/treasury/reports']);
    expect(allItems.filter((item) => item.path?.startsWith('/treasury')).every((item) => item.roles?.includes('TREASURY'))).toBe(true);
    const hr = NAV.find((entry) => entry.group === 'HR & Payroll');
    expect(moduleForNavEntry(hr)).toBe('hr');
    const hrItems = flattenNavItems(hr.children.flatMap((section) => section.items));
    expect(hrItems.map((item) => item.path)).toEqual([
      '/hr', '/hr/employees', '/hr/onboarding', '/hr/offboarding', '/hr/organization',
      '/leave/reports', '/leave/config', '/attendance/dashboard', '/attendance/team', '/attendance/config',
      '/payroll', '/payroll/runs', '/payroll/salary', '/payroll/deductions', '/payroll/loans',
      '/payroll/driver-trips', '/payroll/statutory', '/payroll/reports', '/payroll/config', '/payroll/access',
    ]);
    // Every HR page is gated by an HR permission; payroll pages by payroll grants
    // (Payroll Access, which assigns grants, by admin role).
    const payroll = hrItems.filter((item) => item.path.startsWith('/payroll'));
    expect(hrItems.filter((item) => !payroll.includes(item)).every((item) => item.hrPerm || item.hrAnyPerm)).toBe(true);
    expect(payroll.every((item) => item.payrollAnyPerm?.length || item.path === '/payroll/access')).toBe(true);
    // Self-service leave/attendance sit in My Workspace (every role reaches its own); nothing else leaks.
    const workspace = flattenNavItems(NAV.find((entry) => entry.group === 'My Workspace').children.flatMap((section) => section.items));
    const selfService = workspace.filter((item) => /^\/(leave|attendance)(\/|$)/.test(item.path || ''));
    expect(selfService.map((item) => item.path)).toEqual(['/leave/my', '/leave/approvals', '/leave/calendar', '/attendance']);
    expect(selfService.every((item) => item.hrPerm || item.hrAnyPerm)).toBe(true);
    const outside = NAV.filter((entry) => entry !== hr && entry.group && entry.group !== 'My Workspace').flatMap((entry) => flattenNavItems(entry.children.flatMap((section) => section.items)));
    expect(outside.some((item) => /^\/(hr|leave|attendance|advances|loans|payroll)(\/|$)/.test(item.path || ''))).toBe(false);
  });

  it('keeps governance tools in Settings, behind the Governance module', () => {
    expect(NAV.find((entry) => entry.group === 'Governance')).toBeUndefined();
    const settings = NAV.find((entry) => entry.group === 'Settings');
    expect(settings.defaultOpen).toBe(false);
    expect(settings.children.map((section) => section.section)).toEqual(['General', 'Users & Access', 'Oversight & Data']);
    const items = flattenNavItems(settings.children.flatMap((section) => section.items));
    expect(items.map((item) => item.label))
      .toEqual(expect.arrayContaining(['Audit and Compliance', 'Activity Log', 'Fleet Data Quality', 'Users and Roles', 'Companies', 'Approval Chains']));
    const governed = items.filter((item) => item.module === 'governance').map((item) => item.path);
    expect(governed).toEqual(['/users', '/companies', '/audits', '/activity']);
    expect(settings.children[0].items).toContainEqual(expect.objectContaining({ label: 'General & Appearance', path: '/settings' }));
  });

  it('organizes large departments into scannable route categories', () => {
    const sections = (group) => NAV.find((entry) => entry.group === group).children.map((section) => section.section);
    expect(sections('Fleet and Transport')).toEqual([
      'Overview', 'Trips & Cargo', 'Drivers & Assignments', 'Fleet Assets',
      'Costs & Fines', 'Operations & Safety', 'Road Patrol', 'Intelligence & Reports',
    ]);
    expect(NAV.find((entry) => entry.group === 'Fleet and Transport').children.flatMap((section) => section.items).length).toBeLessThan(16);
    expect(sections('ICT Operations')).toEqual(['Overview & Support', 'Assets & Inventory', 'Services & Knowledge', 'Reporting']);
    expect(sections('SHEQ')).toEqual(['Overview', 'Safety', 'Fleet Safety', 'Risk & Inspections', 'Assurance', 'Reports & Admin']);
  });

  it('keeps a dashboard or overview page first in large departments', () => {
    const first = (group) => NAV.find((entry) => entry.group === group).children[0].items[0].label;
    expect(first('SHEQ')).toBe('SHEQ Dashboard');
    expect(first('Fleet and Transport')).toBe('Fleet Dashboard');
  });

  it('runs trips and cargo from three sidebar entries, right after the fleet overview', () => {
    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    expect(fleet.children[1].section).toBe('Trips & Cargo');
    const [work, bookings, setup] = fleet.children[1].items;
    expect(fleet.children[1].items).toHaveLength(3);
    // Trucks booked for clients sit between the daily work and the setup.
    expect(bookings).toMatchObject({ label: 'Truck Bookings', path: '/fleet/bookings', fleetAnyPerm: ['fleet.booking.view', 'fleet.booking.manage'] });
    // The daily work: dashboard, trips, the Trip Control Centre, overstay, TAT, closeout, reports.
    expect(work.label).toBe('Trips & Cargo');
    // One board (Trips) for dispatch trips and cargo shipments alike.
    expect([work, ...work.inside].map((item) => item.path)).toEqual(['/fleet/cargo', '/fleet/trips', '/fleet/trip-control', '/fleet/overstay', '/fleet/turnaround', '/fleet/closeout', '/fleet/cargo/reports']);
    expect(work.inside.find((item) => item.path === '/fleet/trips').fleetAnyPerm).toEqual(expect.arrayContaining(['fleet.trip.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all']));
    // What is defined once: clients, cargo types, routes (places are their ends), rates, rules, import.
    expect(setup.label).toBe('Trip Setup');
    expect([setup, ...setup.inside].map((item) => item.tabLabel || item.label)).toEqual(['Clients', 'Cargo Types', 'Routes', 'Rates', 'Rules', 'Import']);
    // None of these pages is listed anywhere else in the sidebar.
    const elsewhere = fleet.children.filter((section) => section !== fleet.children[1]).flatMap((section) => section.items.flatMap((item) => [item, ...(item.inside || [])])).map((item) => item.path);
    for (const path of ['/fleet/trips', '/fleet/clients', '/fleet/routes', '/fleet/overstay', '/fleet/turnaround', '/fleet/closeout']) expect(elsewhere).not.toContain(path);
  });

});
