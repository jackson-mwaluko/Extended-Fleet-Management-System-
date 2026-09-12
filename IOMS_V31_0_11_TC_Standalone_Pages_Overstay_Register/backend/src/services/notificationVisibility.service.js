import prisma from '../config/prisma.js';
import { fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { treasuryPermissionsForUser } from '../utils/treasuryAccess.js';
import { getModuleVisibility } from './moduleVisibility.service.js';

const MODULE_FROM_TYPE = {
  FLEET: 'fleet',
  TREASURY: 'treasury',
  SHEQ: 'sheq',
  LEAVE: 'peoplePayroll',
  ICT: 'ict',
  WORKSHOP: 'workshop',
  COMPLIANCE: 'compliance',
};

export function notificationModule(notification = {}) {
  const link = String(notification.link || '').toLowerCase();
  if (link.startsWith('/compliance')) return 'compliance';
  if (link.startsWith('/workshop')) return 'workshop';
  if (link.startsWith('/fleet')) return 'fleet';
  if (link.startsWith('/treasury')) return 'treasury';
  if (link.startsWith('/sheq')) return 'sheq';
  if (['/hr', '/leave', '/payroll', '/advances', '/loans', '/attendance', '/management/dashboard'].some((prefix) => link === prefix || link.startsWith(`${prefix}/`))) return 'peoplePayroll';
  if (link.startsWith('/audits') || link.startsWith('/activity')) return 'governance';
  if (['/ict', '/assets', '/assignments', '/requests', '/asset-categories', '/inventory', '/printers', '/maintenance', '/subscriptions', '/vendors', '/projects', '/knowledge', '/portal', '/reports'].some((prefix) => link === prefix || link.startsWith(`${prefix}/`))) return 'ict';
  return MODULE_FROM_TYPE[notification.type] || null;
}

function functionalFocus(user) {
  const role = user?.role;
  if (['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(role)) return null;
  if (['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(role)) return new Set(['fleet', 'compliance', 'workshop', 'sheq']);
  if (role === 'TRANSPORT_COORDINATOR' || role === 'DRIVER') return new Set(['fleet']);
  if (['SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(role)) return new Set(['sheq']);
  if (['ICT_ADMIN', 'ICT_TECHNICIAN'].includes(role)) return new Set(['ict']);
  if (role === 'HR_MANAGER') return new Set(['peoplePayroll']);
  if (['FINANCE_MANAGER', 'FINANCE_ASSISTANT'].includes(role)) return new Set(['treasury', 'peoplePayroll']);
  if (role === 'TREASURY') return new Set(['treasury']);
  const text = `${user?.jobTitle || ''} ${user?.department?.name || ''}`.toLowerCase();
  if (/workshop|maintenance|mechanic/.test(text)) return new Set(['workshop']);
  if (/compliance/.test(text)) return new Set(['compliance']);
  if (/fleet|transport|fuel|road patrol/.test(text)) return new Set(['fleet']);
  if (/sheq|safety|quality|environment/.test(text)) return new Set(['sheq']);
  if (/ict|information technology|it support/.test(text)) return new Set(['ict']);
  if (/human resource|\bhr\b|payroll/.test(text)) return new Set(['peoplePayroll']);
  if (/finance|treasury|account/.test(text)) return new Set(['treasury', 'peoplePayroll']);
  return null;
}

export async function moduleVisibilityForUser(userOrId) {
  const user = typeof userOrId === 'string'
    ? await prisma.user.findUnique({ where: { id: userOrId }, include: { department: true } })
    : userOrId;
  if (!user || !user.isActive) return Object.fromEntries(['fleet','compliance','workshop','sheq','ict','peoplePayroll','treasury','governance'].map((k) => [k, false]));
  if (user.role === 'SUPER_ADMIN') return Object.fromEntries(['fleet','compliance','workshop','sheq','ict','peoplePayroll','treasury','governance'].map((k) => [k, true]));

  const [fleetPermissions, treasuryPermissions, enabled] = await Promise.all([
    fleetPermissionsForUser(user).catch(() => []),
    treasuryPermissionsForUser(user).catch(() => []),
    getModuleVisibility(user.companyId || null).catch(() => ({ fleet:true, compliance:true, workshop:true, sheq:true, ict:true, peoplePayroll:true, treasury:true, governance:true })),
  ]);
  const focus = functionalFocus(user);
  const focused = (key) => !focus || focus.has(key);
  const fleetSet = new Set(fleetPermissions);
  const treasurySet = new Set(treasuryPermissions);
  const sheqRoles = new Set(['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'GCFO']);
  const workshopText = `${user.jobTitle || ''} ${user.department?.name || ''}`.toLowerCase();

  return {
    fleet: enabled.fleet !== false && focused('fleet') && fleetSet.size > 0,
    compliance: enabled.compliance !== false && focused('compliance') && (fleetSet.has('fleet.compliance.view') || fleetSet.has('fleet.compliance.manage') || ['TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','GCFO'].includes(user.role)),
    workshop: enabled.workshop !== false && focused('workshop') && (/workshop|maintenance|mechanic/.test(workshopText) || ['TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','GCFO'].includes(user.role)),
    sheq: enabled.sheq !== false && focused('sheq') && sheqRoles.has(user.role),
    ict: enabled.ict !== false && focused('ict'),
    peoplePayroll: enabled.peoplePayroll !== false && focused('peoplePayroll'),
    treasury: enabled.treasury !== false && focused('treasury') && treasurySet.size > 0,
    governance: enabled.governance !== false && focused('governance'),
  };
}

export async function canReceiveNotification({ userId, type, link }) {
  const module = notificationModule({ type, link });
  if (!module) return true;
  const visibility = await moduleVisibilityForUser(userId);
  return !!visibility[module];
}

export function isNotificationVisible(notification, visibility) {
  const module = notificationModule(notification);
  return !module || !!visibility[module];
}

export async function listVisibleNotifications(user, { limit = 100 } = {}) {
  const visibility = await moduleVisibilityForUser(user);
  const candidates = await prisma.notification.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: Math.max(Number(limit) * 5, 250),
  });

  const hidden = candidates.filter((n) => !isNotificationVisible(n, visibility));
  if (hidden.length) await prisma.notification.deleteMany({ where: { id: { in: hidden.map((n) => n.id) }, userId: user.id } });
  return candidates.filter((n) => isNotificationVisible(n, visibility)).slice(0, Number(limit));
}

export default { notificationModule, moduleVisibilityForUser, canReceiveNotification, isNotificationVisible, listVisibleNotifications };
