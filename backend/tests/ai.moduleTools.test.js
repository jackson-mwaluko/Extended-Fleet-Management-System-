import { beforeEach, describe, expect, it, vi } from 'vitest';

// Assistant reports for Compliance, SHEQ, Workshop, ICT and HR & Payroll (2026-12-15).
const db = vi.hoisted(() => ({ serviceReport: { findUnique: vi.fn(async () => null) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const access = vi.hoisted(() => ({ modules: new Set(['compliance', 'sheq', 'workshop', 'ict', 'hr']), perms: new Set(), payroll: new Set() }));
const deny = () => Object.assign(new Error('denied'), { statusCode: 403 });
vi.mock('../src/middleware/moduleSubscription.js', () => ({ requireSubscribedModule: (m) => (_req, _res, next) => (access.modules.has(m) ? next() : next(deny())) }));
vi.mock('../src/services/access/permissions.service.js', () => ({
  resolveUserPermissions: async () => access.perms,
  permHas: (set, code) => set.has(code),
  resolveCompanyAccess: async () => ({ group: true }),
}));
vi.mock('../src/middleware/fleetPermission.js', () => ({ requireFleetPermission: (k) => (req, _res, next) => (req.user.perms?.includes(k) ? next() : next(deny())) }));
vi.mock('../src/middleware/permission.js', () => ({
  requirePermission: (...ks) => (req, _res, next) => (ks.every((k) => req.user.perms?.includes(k)) ? next() : next(deny())),
  requireAnyPermission: (...ks) => (req, _res, next) => (ks.some((k) => req.user.perms?.includes(k)) ? next() : next(deny())),
}));
const payrollSeen = vi.hoisted(() => []);
vi.mock('../src/middleware/payrollPermission.js', () => ({
  requireAnyPayrollPermission: (...ks) => async (req, _res, next) => { payrollSeen.push({ method: req.method, path: req.path }); return ks.some((k) => access.payroll.has(k)) ? next() : next(deny()); },
}));

const seen = vi.hoisted(() => ({ queries: {} }));
const handler = (name, data) => async (req, res) => { seen.queries[name] = req.query; res.json({ success: true, data: typeof data === 'function' ? data(req) : data }); };

vi.mock('../src/controllers/fleet/complianceController.js', () => ({
  dashboard: handler('compliance', {
    policy: { minimumValidityDays: 30, requireVerifiedDocuments: true, alertDays: [30], secret: 'x' },
    summary: { blockedTrips: 2 }, operationReadiness: [], topRiskKinds: [{ label: 'Insurance', count: 3 }],
    upcoming: [
      { ownerType: 'DRIVER', assetId: 'd1', registrationNumber: 'Juma Hamisi', label: 'Driving licence', licenceNumber: 'DL-123', expiryDate: '2026-12-20T00:00:00Z', daysLeft: 5, status: 'EXPIRING' },
      { ownerType: 'VEHICLE', assetId: 'v1', registrationNumber: 'T 100 AAA', label: 'Insurance', expiryDate: '2026-12-25T00:00:00Z', daysLeft: 10, status: 'EXPIRING' },
      { ownerType: 'DRIVER', assetId: 'd1', registrationNumber: 'Juma Hamisi', label: 'Passport', daysLeft: 9, status: 'EXPIRING' },
    ],
    missing: [], unverified: [], rejected: [],
  }),
  renewalDesk: handler('desk', [
    { priority: 'HIGH', status: 'OPEN', dueAt: '2026-12-18', asset: { id: 'd9', ownerType: 'DRIVER', label: 'Asha Mussa' }, document: { label: 'Medical', expiryDate: '2026-12-19' }, booking: { number: 'BK-1', clientName: 'Acme', eta: '2026-12-21', status: 'CONFIRMED' } },
  ]),
}));
vi.mock('../src/controllers/sheq/dashboardController.js', () => ({ dashboard: handler('sheqDash', { kpis: { open: 4 }, safety: {}, byArea: [], bySeverity: [], trend: [], topCategories: [], rates: { available: false, note: 'No hours worked recorded' } }) }));
vi.mock('../src/controllers/sheq/deepOperationsController.js', () => ({ managementSummary: handler('sheqMgmt', { month: '2026-12', incidentsMonth: 2, lostTimeMonth: 0, people: ['x'] }) }));
vi.mock('../src/controllers/sheq/deskController.js', () => ({
  desk: handler('sheqDesk', { counts: { critical: 1 }, critical: [{ reportNumber: 'SR-1', severity: 'CRITICAL', status: 'OPEN', description: 'Spill at yard', reporter: { firstName: 'Neema' }, reporterPhone: '0712', createdAt: '2026-12-01', slaResolveBy: '2026-12-02', assignedToId: null }], overdue: [], ackOverdue: [], unassigned: [] }),
}));
vi.mock('../src/controllers/sheq/operationsController.js', () => ({
  listActions: handler('sheqActions', [
    { actionNumber: 'CA-1', status: 'IN_PROGRESS', dueDate: '2026-01-01', description: 'Fix rail', responsibleName: 'Peter' },
    { actionNumber: 'CA-2', status: 'CLOSED', dueDate: '2026-01-01' },
    { actionNumber: 'CA-3', status: 'ASSIGNED', dueDate: '2099-01-01' },
  ]),
}));
vi.mock('../src/controllers/workshop/analyticsController.js', () => ({ analytics: handler('wsAnalytics', { kpis: { jobs: 3 }, topVehiclesByCost: [] }) }));
vi.mock('../src/controllers/workshop/bridgeController.js', () => ({ queue: handler('wsQueue', { jobs: [{ jobNumber: 'WJ-1', status: 'OPEN', vehicle: { registrationNumber: 'T 1' }, assignedTo: { firstName: 'Mech' }, assignedToId: 'm1', totalCost: '1200.5', description: 'Brakes' }], pending: [] }) }));
vi.mock('../src/controllers/workshop/maintenanceController.js', () => ({
  listDue: handler('wsDue', [
    { taskName: 'Oil', vehicle: { registrationNumber: 'T 2' }, due: { status: 'DUE', dueInKm: 500 } },
    { taskName: 'Service', vehicle: { registrationNumber: 'T 3' }, due: { status: 'OVERDUE', dueInKm: -200 } },
  ]),
}));
vi.mock('../src/controllers/workshop/integrationsController.js', () => ({ reports: handler('wsReports', { currency: 'TZS', otherCurrencies: { USD: 120.4 }, summary: { total: 9 }, costPerVehicle: [], downtime: [], partsUsed: { byItem: [] }, stock: {} }) }));
vi.mock('../src/controllers/dashboardController.js', () => ({
  ictDashboard: handler('ictDash', { cards: { openIssues: 3, slaBreached: 1 }, trend: [], byCategory: [], assetStatus: [], recent: [{ number: 'IT-1', subject: 'Printer', priority: 'HIGH', status: 'OPEN', createdAt: '2026-12-14T10:00:00Z', requestedBy: 'Halima Said' }] }),
}));
vi.mock('../src/controllers/assetController.js', () => ({
  listAssets: async (req, res) => { seen.queries.assets = req.query; res.json({ success: true, data: [{ name: 'Laptop', assetCode: 'LT-1', status: 'IN_STOCK', vendor: { name: 'V' } }], meta: { total: 1 } }); },
}));
vi.mock('../src/controllers/ictFinanceController.js', () => ({
  renewals: handler('ictRenewals', { rows: [{ name: 'M365', cost: 10, daysLeft: -2, renewalDate: '2026-12-13', request: null }, { name: 'Domain', cost: 5, daysLeft: 20, renewalDate: '2027-01-04', request: { number: 'PR-1', status: 'APPROVED', totalAmount: '5', paidAmount: '0' } }] }),
  spend: handler('ictSpend', { period: { from: '2026-01-01', to: '2026-12-15' }, currency: 'TZS', summary: { spent: 100 }, byAccount: [], upcomingRenewals: [], budget: { setting: null } }),
}));
vi.mock('../src/controllers/hrOrgController.js', () => ({
  hrDashboard: handler('hrDash', { headcount: { total: 50 }, today: { present: 40 }, events: [{ title: 'Leave: Juma Hamisi' }], payroll: { awaiting: 1, reviewRunId: 'r1', summary: { net: 1000 }, discrepancies: 0 } }),
}));
vi.mock('../src/controllers/leaveReportController.js', () => ({
  currentlyOnLeaveReport: handler('away', [
    { number: 'LV-1', employee: 'Juma Hamisi', department: 'Ops', leaveType: 'Annual', start: '2026-12-10', end: '2026-12-20', days: 8 },
    { number: 'LV-2', employee: 'Asha Mussa', department: 'Ops', leaveType: 'Sick', start: '2026-12-14', end: '2026-12-16', days: 3 },
    { number: 'LV-3', employee: 'Juma Hamisi', department: 'Ops', leaveType: 'Annual', start: '2026-12-15', end: '2026-12-15', days: 1 },
  ]),
  liabilityReport: handler('owed', [{ leaveType: 'Annual', employees: 40, outstandingDays: 300 }]),
}));
vi.mock('../src/controllers/attendance/attendanceController.js', () => ({ reports: { summary: handler('att', { byStatus: [{ status: 'PRESENT', count: 40 }], openExceptions: 2, overtimeHours: 6 }) } }));
vi.mock('../src/controllers/payroll/runController.js', () => ({
  listRuns: handler('runs', [{ reference: 'PR-2026-12', status: 'APPROVED', currency: 'TZS', employeeCount: 50, totalGross: { toString: () => '1000.456' }, totalNet: '800', createdByName: 'Finance Person', period: { name: 'December 2026', payDate: '2026-12-28' }, createdAt: '2026-12-20' }]),
}));
vi.mock('../src/controllers/advance/advanceController.js', () => ({ summary: handler('adv', { advances: { outstanding: 500 }, loans: { overdue: 1 } }) }));

const { COMPLIANCE_TOOLS: C } = await import('../src/services/ai/complianceTools.js');
const { SHEQ_TOOLS: S } = await import('../src/services/ai/sheqTools.js');
const { WORKSHOP_TOOLS: W } = await import('../src/services/ai/workshopTools.js');
const { ICT_TOOLS: I } = await import('../src/services/ai/ictTools.js');
const { HR_TOOLS: H } = await import('../src/services/ai/hrTools.js');
const { passesGuards, asGet } = await import('../src/services/ai/toolKit.js');

// The assistant's own request is a POST to /ask; the tools must not care.
const req = (role = 'SUPER_ADMIN', perms = []) => ({ method: 'POST', path: '/ask', baseUrl: '/api/ai/assistant', query: {}, body: { question: 'q' }, user: { id: 'u1', role, perms }, actingCompanyId: 'c1' });

beforeEach(() => {
  access.modules = new Set(['compliance', 'sheq', 'workshop', 'ict', 'hr']);
  access.perms = new Set(); access.payroll = new Set(); payrollSeen.length = 0;
});

describe('asGet', () => {
  it('shows a guard the GET page route instead of the assistant POST', async () => {
    const got = [];
    const g = asGet((r, _res, next) => { got.push([r.method, r.path, r.baseUrl, r.query, r.user.id]); next(); }, { path: '/desk', baseUrl: '/api/sheq' });
    expect(await passesGuards([g], req())).toBe(true);
    expect(got).toEqual([['GET', '/desk', '/api/sheq', {}, 'u1']]);
  });
});

describe('every new tool', () => {
  const all = { ...C, ...S, ...W, ...I, ...H };
  it('has a strict-ready schema: every property required, no number limits', () => {
    for (const [name, t] of Object.entries(all)) {
      expect(t.schema.additionalProperties, name).toBe(false);
      expect([...(t.schema.required || [])].sort(), name).toEqual(Object.keys(t.schema.properties).sort());
      expect(JSON.stringify(t.schema), name).not.toMatch(/minimum|maximum/);
      expect(t.link, name).toMatch(/^\//);
    }
  });
  it('is closed when its module is switched off', async () => {
    access.modules = new Set();
    for (const [name, t] of Object.entries(all)) expect(await passesGuards(t.guards, req()), name).toBe(false);
  });
});

describe('executives', () => {
  it('read a module only with its permission, although the assistant asks by POST', async () => {
    const gceo = req('GCEO');
    expect(await passesGuards(W.workshop_overview.guards, gceo)).toBe(false);
    access.perms = new Set(['workshop.view']);
    expect(await passesGuards(W.workshop_overview.guards, gceo)).toBe(true);
    access.perms = new Set(['ict.dashboard.view']);
    expect(await passesGuards(I.ict_overview.guards, gceo)).toBe(true);
    expect(await passesGuards(I.ict_assets.guards, gceo)).toBe(false); // assets need ict.asset.view
    access.perms = new Set(['sheq.case.view']);
    expect(await passesGuards(S.sheq_actions.guards, gceo)).toBe(true);
    expect(await passesGuards(S.sheq_overview.guards, gceo)).toBe(false); // the dashboard needs sheq.dashboard.view
  });
  it('SHEQ is limited to the SHEQ operations roles', async () => {
    expect(await passesGuards(S.sheq_open_cases.guards, req('SHEQ_OFFICER'))).toBe(true);
    expect(await passesGuards(S.sheq_open_cases.guards, req('DRIVER'))).toBe(false);
  });
});

describe('compliance', () => {
  it('needs fleet.compliance.view and stands drivers in as "Driver n" without licence numbers', async () => {
    expect(await passesGuards(C.compliance_overview.guards, req('FLEET_OFFICER'))).toBe(false);
    expect(await passesGuards(C.compliance_overview.guards, req('FLEET_OFFICER', ['fleet.compliance.view']))).toBe(true);
    const o = await C.compliance_overview.run(req());
    expect(o.data.dueNext.map((d) => d.owner)).toEqual(['Driver 1', 'T 100 AAA', 'Driver 1']);
    expect(o.data.policy).not.toHaveProperty('secret');
    const r = await C.compliance_renewals.run(req());
    expect(r.data.tasks[0]).toMatchObject({ owner: 'Driver 1', document: 'Medical', booking: { number: 'BK-1', client: 'Acme' } });
    expect(JSON.stringify([o, r])).not.toMatch(/Juma|Asha|DL-123/);
  });
});

describe('SHEQ', () => {
  it('lists cases and open actions without people', async () => {
    const c = await S.sheq_open_cases.run(req());
    expect(c.data.critical[0]).toMatchObject({ reportNumber: 'SR-1', overdue: true, assigned: false });
    const a = await S.sheq_actions.run(req(), { mine: true });
    expect(seen.queries.sheqActions).toEqual({ scope: 'mine' });
    expect(a.data.actions.map((x) => x.actionNumber)).toEqual(['CA-1', 'CA-3']);
    expect(a.data.overdue).toBe(1);
    const o = await S.sheq_overview.run(req());
    expect(o.caveats).toEqual(['No hours worked recorded']);
    expect(JSON.stringify([c, a, o])).not.toMatch(/Neema|0712|Peter|people/);
  });
});

describe('workshop', () => {
  it('puts overdue services first and notes costs in other currencies', async () => {
    const d = await W.workshop_services_due.run(req());
    expect(d.data.services.map((s) => s.truck)).toEqual(['T 3', 'T 2']);
    expect(d.data).toMatchObject({ overdue: 1, due: 1 });
    const c = await W.workshop_costs.run(req(), { from: '2026-01-01', to: '2026-12-15' });
    expect(seen.queries.wsReports).toEqual({ from: '2026-01-01', to: '2026-12-15' });
    expect(c.caveats[0]).toMatch(/USD 120 are not in the TZS totals/);
    const j = await W.workshop_open_jobs.run(req());
    expect(j.data.jobs[0]).toMatchObject({ jobNumber: 'WJ-1', truck: 'T 1', assigned: true, totalCost: 1200.5 });
    expect(JSON.stringify(j)).not.toMatch(/Mech/);
  });
});

describe('ICT', () => {
  it('drops who raised an issue and who holds an asset', async () => {
    const o = await I.ict_overview.run(req(), { days: 7 });
    expect(seen.queries.ictDash).toEqual({ days: '7' });
    expect(o.data.recentIssues[0]).toEqual({ number: 'IT-1', subject: 'Printer', priority: 'HIGH', status: 'OPEN', raised: '2026-12-14' });
    expect(JSON.stringify(o)).not.toMatch(/Halima/);

    const a = await I.ict_assets.run(req(), { type: 'LAPTOP', status: '', search: '' });
    expect(seen.queries.assets).toEqual({ page: '1', limit: '100', type: 'LAPTOP' });
    expect(a.caveats).toContain('Only free (in stock) assets are visible to this user');
    expect(a.data.assets[0]).toMatchObject({ name: 'Laptop', assetCode: 'LT-1', assigned: false });
  });
  it('counts renewals overdue and without a payment request, and leaves an unset budget out', async () => {
    const r = await I.ict_renewals.run(req(), { days: 30 });
    expect(seen.queries.ictRenewals).toEqual({ days: '30' });
    expect(r.data).toMatchObject({ count: 2, overdue: 1, withoutRequest: 1 });
    expect(r.data.subscriptions[1].request).toMatchObject({ number: 'PR-1', amount: 5, paid: 0 });
    const s = await I.ict_spend.run(req(), { from: '', to: '' });
    expect(seen.queries.ictSpend).toEqual({});
    expect(s.data.budget).toBeNull();
    expect(s.caveats).toContain('No ICT budget is set for this company');
  });
});

describe('HR & Payroll', () => {
  it('shows payroll totals on the HR overview only to payroll users, and never names people', async () => {
    expect(await passesGuards(H.hr_overview.guards, req('HR_OFFICER'))).toBe(false);
    const hr = req('HR_OFFICER', ['hr.employee.view']);
    expect(await passesGuards(H.hr_overview.guards, hr)).toBe(true);
    const without = await H.hr_overview.run(hr);
    expect(without.data.payroll).toBeNull();
    expect(without.caveats[0]).toMatch(/no payroll access/);
    expect(JSON.stringify(without)).not.toMatch(/Juma/);
    access.payroll = new Set(['payroll.run.review']);
    const withPay = await H.hr_overview.run(hr);
    expect(withPay.data.payroll).toEqual({ awaiting: 1, summary: { net: 1000 }, discrepancies: 0 });
    expect(payrollSeen.at(-1)).toEqual({ method: 'GET', path: '/runs' });
  });
  it('counts leave by department and type with people as "Employee n"', async () => {
    const l = await H.leave_overview.run(req(), { year: 0 });
    expect(seen.queries.owed).toEqual({});
    expect(l.data.onLeaveToday).toBe(3);
    expect(l.data.byDepartment).toEqual([{ department: 'Ops', people: 3, days: 12 }]);
    expect(l.data.absences.map((x) => x.person)).toEqual(['Employee 1', 'Employee 2', 'Employee 1']);
    expect(JSON.stringify(l)).not.toMatch(/Juma|Asha|LV-/);
    await H.leave_overview.run(req(), { year: 2025 });
    expect(seen.queries.owed).toEqual({ year: '2025' });
  });
  it('gives attendance for a day and payroll runs as totals, without who ran them', async () => {
    await H.attendance_day.run(req(), { date: '2026-12-01' });
    expect(seen.queries.att).toEqual({ date: '2026-12-01' });
    await H.attendance_day.run(req(), { date: 'nonsense' });
    expect(seen.queries.att.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await passesGuards(H.payroll_runs.guards, req())).toBe(false);
    access.payroll = new Set(['payroll.run.create']);
    expect(await passesGuards(H.payroll_runs.guards, req())).toBe(true);
    const p = await H.payroll_runs.run(req());
    expect(p.data.runs[0]).toMatchObject({ reference: 'PR-2026-12', period: 'December 2026', payDate: '2026-12-28', totalGross: 1000.46, totalNet: 800, totalPaye: null });
    expect(JSON.stringify(p)).not.toMatch(/Finance Person/);
    expect(await passesGuards(H.advances_loans.guards, req('HR_OFFICER', ['loan.report.view']))).toBe(true);
    expect((await H.advances_loans.run(req())).data).toEqual({ advances: { outstanding: 500 }, loans: { overdue: 1 } });
  });
});
