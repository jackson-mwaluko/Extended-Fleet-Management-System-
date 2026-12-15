import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { count: vi.fn(), findUnique: vi.fn() },
    department: { count: vi.fn(), findUnique: vi.fn() },
    leavePolicy: { count: vi.fn() },
    leaveDelegation: { count: vi.fn() },
    leaveApproval: { count: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import {
  isLeaveApprover, withLeaveApproval, managerStepApprover, canDecideAdvanceStage, withAdvanceReview, teamWhere,
} from '../src/services/leaveApprover.service.js';

const none = () => {
  for (const m of [prisma.employee, prisma.department, prisma.leavePolicy, prisma.leaveDelegation, prisma.leaveApproval]) m.count.mockResolvedValue(0);
};

beforeEach(() => { vi.clearAllMocks(); none(); });

describe('who approves leave', () => {
  it('a line manager of any role approves their team, and sees it in their permissions', async () => {
    const tm = { id: 'u-tm', role: 'TRANSPORT_MANAGER' };
    expect(await isLeaveApprover(tm)).toBe(false);
    expect(await withLeaveApproval(tm, ['leave.self.view'])).toEqual(['leave.self.view']);

    prisma.employee.count.mockResolvedValue(3); // three people report to them
    expect(await isLeaveApprover(tm)).toBe(true);
    expect(await withLeaveApproval(tm, ['leave.self.view'])).toEqual(['leave.self.view', 'leave.team.approve']);
  });

  it('so does a department head, a final approver, a stand-in, or anyone with a step waiting for them', async () => {
    const u = { id: 'u1', role: 'FINANCE_MANAGER' };
    for (const model of [prisma.department, prisma.leavePolicy, prisma.leaveDelegation, prisma.leaveApproval]) {
      none();
      model.count.mockResolvedValue(1);
      expect(await isLeaveApprover(u)).toBe(true);
    }
  });

  it('the roles that approve leave need no lookup', async () => {
    expect(await isLeaveApprover({ id: 'h', role: 'HR_MANAGER' })).toBe(true);
    expect(await isLeaveApprover({ id: 'd', role: 'DEPARTMENT_MANAGER' })).toBe(true);
    expect(prisma.employee.count).not.toHaveBeenCalled();
  });

  it('the manager step goes to the line manager, else the department head, never the requester', async () => {
    prisma.employee.findUnique.mockResolvedValue({ userId: 'u-boss' });
    expect(await managerStepApprover({ managerId: 'e-boss', userId: 'u-me' })).toBe('u-boss');

    prisma.department.findUnique.mockResolvedValue({ managerId: 'u-head' });
    expect(await managerStepApprover({ managerId: null, departmentId: 'd1', userId: 'u-me' })).toBe('u-head');

    // Heads their own department and has no line manager: nobody to send it to (HR takes it).
    prisma.department.findUnique.mockResolvedValue({ managerId: 'u-me' });
    expect(await managerStepApprover({ managerId: null, departmentId: 'd1', userId: 'u-me' })).toBeNull();
  });
});

describe('who approves each step of a salary advance', () => {
  it('each step only by its own approvers', async () => {
    const hr = { id: 'h', role: 'HR_MANAGER' };
    expect(await canDecideAdvanceStage(hr, 'HR', { id: 'e1' })).toBe(true);
    expect(await canDecideAdvanceStage(hr, 'FINAL', { id: 'e1' })).toBe(false);
    expect(await canDecideAdvanceStage({ id: 'c', role: 'GCFO' }, 'FINAL', { id: 'e1' })).toBe(true);
  });

  it("the Manager step by the employee's own manager, whatever their role", async () => {
    const tm = { id: 'u-tm', role: 'TRANSPORT_MANAGER' };
    prisma.employee.count.mockResolvedValue(1);
    expect(await canDecideAdvanceStage(tm, 'MANAGER', { id: 'e1' })).toBe(true);
    expect(prisma.employee.count).toHaveBeenCalledWith({ where: { id: 'e1', ...teamWhere('u-tm') } });
    prisma.employee.count.mockResolvedValue(0);
    expect(await canDecideAdvanceStage(tm, 'MANAGER', { id: 'e2' })).toBe(false);
    expect(await canDecideAdvanceStage(tm, 'FINANCE', { id: 'e1' })).toBe(false);
  });

  it('line managers get the Manager step in their permissions', async () => {
    const tm = { id: 'u-tm', role: 'TRANSPORT_MANAGER' };
    expect(await withAdvanceReview(tm, [])).toEqual([]);
    prisma.department.count.mockResolvedValue(1);
    expect(await withAdvanceReview(tm, [])).toEqual(['advance.team.review']);
  });
});
