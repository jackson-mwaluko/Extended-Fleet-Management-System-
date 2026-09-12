import prisma from '../config/prisma.js';
import { notify } from './notification.service.js';
import { roleHasPermission } from '../config/permissions.js';

// Roles that can action an HR-stage approval (approverId left null on that stage).
const HR_ROLES = ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN'].filter((r) => roleHasPermission(r, 'leave.hr.manage'));

/** Notify whoever should act on the request's current pending approval. */
export async function notifyPendingApprover({ request, employee, excludeUserId }) {
  const approval = await prisma.leaveApproval.findFirst({
    where: { leaveRequestId: request.id, status: 'PENDING' },
    orderBy: { sequence: 'asc' },
  });
  if (!approval) return;
  const empName = employee ? `${employee.firstName} ${employee.lastName}` : 'An employee';
  const title = 'Leave approval required';
  const message = `${empName} has a leave request awaiting your ${approval.stage.replace('_', ' ').toLowerCase()} approval.`;
  const link = '/leave/approvals';

  if (approval.approverId) {
    if (approval.approverId !== excludeUserId) await notify({ userId: approval.approverId, type: 'LEAVE', title, message, link });
    return;
  }
  // HR (or other unassigned) stage → notify all HR-permission holders in the company.
  const recipients = await prisma.user.findMany({
    where: { role: { in: HR_ROLES }, isActive: true, OR: [{ companyId: request.companyId }, { companies: { some: { id: request.companyId } } }] },
    select: { id: true },
  });
  await Promise.all(recipients.filter((u) => u.id !== excludeUserId).map((u) => notify({ userId: u.id, type: 'LEAVE', title, message, link })));
}

export default { notifyPendingApprover };

const LOW_BALANCE_THRESHOLD = 3;

/** Warn an employee when their available balance falls to/below the threshold. */
export async function notifyLowBalanceIfNeeded(balance, employee) {
  if (!employee?.userId || balance == null) return;
  const available = Number(balance.available);
  if (available > LOW_BALANCE_THRESHOLD || available < 0) return;
  await notify({
    userId: employee.userId, type: 'LEAVE', title: 'Low leave balance',
    message: `Your leave balance is running low: ${available} day(s) remaining.`, link: '/leave/my-balances',
  });
}
