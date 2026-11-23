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

  it('does not duplicate Workshop inside Fleet', () => {
    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    const workshop = NAV.find((entry) => entry.group === 'Workshop and Maintenance');
    expect(workshop).toBeTruthy();
    expect(flattenNavItems(fleet.children.flatMap((section) => section.items)).some((item) => /workshop/i.test(item.label))).toBe(false);
  });

  it('keeps self-service in My Workspace and Fleet in one collapsible group', () => {
    const workspace = NAV.find((entry) => entry.group === 'My Workspace');
    const workspaceLabels = workspace.children.flatMap((section) => section.items).map((item) => item.label);
    expect(workspaceLabels).toEqual(expect.arrayContaining(['My Dashboard', 'Report an Issue', 'My Reported Issues']));
    expect(workspaceLabels.some((label) => /attendance|leave|payslip|payroll|advance|loan/i.test(label))).toBe(false);

    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    const fleetLabels = fleet.children.flatMap((section) => section.items).map((item) => item.label);
    expect(fleet.defaultOpen).toBe(false);
    expect(fleetLabels).toEqual(expect.arrayContaining(['Fleet Dashboard', 'Drivers and Coordinators', 'Trips & Cargo', 'Trip Setup', 'Fuel']));
  });

  it('does not expose People & Payroll or Treasury navigation groups', () => {
    expect(NAV.some((entry) => entry.group === 'People and Payroll')).toBe(false);
    expect(NAV.some((entry) => entry.group === 'Treasury')).toBe(false);
    expect(allItems.some((item) => item.path?.startsWith('/hr/') || item.path?.startsWith('/leave/') || item.path?.startsWith('/attendance') || item.path?.startsWith('/advances') || item.path?.startsWith('/loans') || item.path?.startsWith('/payroll/') || item.path?.startsWith('/treasury/'))).toBe(false);
  });

  it('keeps governance tools inside one collapsible department group', () => {
    const governance = NAV.find((entry) => entry.group === 'Governance');
    expect(governance).toBeTruthy();
    expect(governance.defaultOpen).toBe(false);
    expect(flattenNavItems(governance.children.flatMap((section) => section.items)).map((item) => item.label))
      .toEqual(expect.arrayContaining(['Audit and Compliance', 'Activity Log', 'Fleet Data Quality', 'Users and Roles', 'Companies']));
    // Settings is everyone's (text size, appearance), so it lives in My Workspace.
    const workspace = NAV.find((entry) => entry.group === 'My Workspace');
    expect(flattenNavItems(workspace.children.flatMap((section) => section.items)).map((item) => item.label)).toContain('Settings');
  });

  it('organizes large departments into scannable route categories', () => {
    const sections = (group) => NAV.find((entry) => entry.group === group).children.map((section) => section.section);
    expect(sections('Fleet and Transport')).toEqual([
      'Overview', 'Trips & Cargo', 'Drivers & Assignments', 'Fleet Assets',
      'Fuel & Costs', 'Operations & Safety', 'Road Patrol', 'Intelligence & Reports',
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
    // The daily work: dashboard, trips, overstay, TAT, closeout, reports.
    expect(work.label).toBe('Trips & Cargo');
    // One board (Trips) for dispatch trips and cargo shipments alike.
    expect([work, ...work.inside].map((item) => item.path)).toEqual(['/fleet/cargo', '/fleet/trips', '/fleet/overstay', '/fleet/turnaround', '/fleet/closeout', '/fleet/cargo/reports']);
    expect(work.inside.find((item) => item.path === '/fleet/trips').fleetAnyPerm).toEqual(expect.arrayContaining(['fleet.trip.view', 'fleet.cargo.loading.all', 'fleet.cargo.offloading.all']));
    // What is defined once: clients, cargo types, routes (places are their ends), rates, rules, import.
    expect(setup.label).toBe('Trip Setup');
    expect([setup, ...setup.inside].map((item) => item.tabLabel || item.label)).toEqual(['Clients', 'Cargo Types', 'Routes', 'Rates', 'Rules', 'Import']);
    // None of these pages is listed anywhere else in the sidebar.
    const elsewhere = fleet.children.filter((section) => section !== fleet.children[1]).flatMap((section) => section.items.flatMap((item) => [item, ...(item.inside || [])])).map((item) => item.path);
    for (const path of ['/fleet/trips', '/fleet/clients', '/fleet/routes', '/fleet/overstay', '/fleet/turnaround', '/fleet/closeout']) expect(elsewhere).not.toContain(path);
  });

});
