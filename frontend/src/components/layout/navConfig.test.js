import { describe, it, expect } from 'vitest';
import { NAV } from './navConfig.js';

const allItems = NAV.flatMap((entry) => entry.group
  ? entry.children.flatMap((section) => section.items)
  : entry.items || []);

describe('consolidated navigation', () => {
  it('keeps ICT in one collapsible permission-driven group', () => {
    const ict = NAV.find((entry) => entry.group === 'ICT Operations');
    expect(ict).toBeTruthy();
    expect(ict.defaultOpen).toBe(false);
    expect(ict.children.flatMap((section) => section.items).length).toBeGreaterThan(8);
    for (const item of ict.children.flatMap((section) => section.items)) {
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
    expect(fleet.children.flatMap((section) => section.items).some((item) => /workshop/i.test(item.label))).toBe(false);
  });

  it('keeps self-service in My Workspace and Fleet in one collapsible group', () => {
    const workspace = NAV.find((entry) => entry.group === 'My Workspace');
    const workspaceLabels = workspace.children.flatMap((section) => section.items).map((item) => item.label);
    expect(workspaceLabels).toEqual(expect.arrayContaining(['My Dashboard', 'Report an Issue', 'My Reported Issues']));
    expect(workspaceLabels.some((label) => /attendance|leave|payslip|payroll|advance|loan/i.test(label))).toBe(false);

    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    const fleetLabels = fleet.children.flatMap((section) => section.items).map((item) => item.label);
    expect(fleet.defaultOpen).toBe(false);
    expect(fleetLabels).toEqual(expect.arrayContaining(['Fleet Dashboard', 'Drivers and Coordinators', 'Routes and Refuelling Points', 'Trips', 'Fuel']));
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
    expect(governance.children.flatMap((section) => section.items).map((item) => item.label))
      .toEqual(expect.arrayContaining(['Audit and Compliance', 'Activity Log', 'Fleet Data Quality', 'Users and Roles', 'Companies', 'Settings']));
  });

  it('organizes large departments into scannable route categories', () => {
    const sections = (group) => NAV.find((entry) => entry.group === group).children.map((section) => section.section);
    expect(sections('Fleet and Transport')).toEqual([
      'Overview', 'Loading & Offloading', 'Cargo Reports', 'Cargo Setup', 'Dispatch & Assignments',
      'Fleet Assets', 'Routes & Trip Tracking', 'Fuel & Costs', 'Operations & Safety', 'Road Patrol',
      'Intelligence & Reports',
    ]);
    expect(sections('ICT Operations')).toEqual(['Overview & Support', 'Assets & Inventory', 'Services & Knowledge', 'Reporting']);
    expect(sections('SHEQ')).toEqual(['Overview', 'Safety', 'Fleet Safety', 'Risk & Inspections', 'Assurance', 'Reports & Admin']);
  });

  it('keeps a dashboard or overview page first in large departments', () => {
    const first = (group) => NAV.find((entry) => entry.group === group).children[0].items[0].label;
    expect(first('SHEQ')).toBe('SHEQ Dashboard');
    expect(first('Fleet and Transport')).toBe('Fleet Dashboard');
  });

  it('places cargo movement navigation immediately after fleet overview', () => {
    const fleet = NAV.find((entry) => entry.group === 'Fleet and Transport');
    expect(fleet.children[1].section).toBe('Loading & Offloading');
    expect(fleet.children[1].items[0].label).toBe('Cargo Dashboard');
    expect(fleet.children[1].items[0].path).toBe('/fleet/cargo');
    expect(fleet.children[1].items.every((item) => item.fleetPerm?.startsWith('fleet.cargo.'))).toBe(true);
    expect(fleet.children[1].items.find((item) => item.path === '/fleet/cargo/loading').fleetPerm).toBe('fleet.cargo.loading.all');
    expect(fleet.children[1].items.find((item) => item.path === '/fleet/cargo/offloading').fleetPerm).toBe('fleet.cargo.offloading.all');
  });

});
