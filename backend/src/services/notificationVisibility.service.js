import prisma from '../config/prisma.js';
import { fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { getModuleVisibility } from './moduleVisibility.service.js';

const MODULE_FROM_TYPE = {
  FLEET: 'fleet',
  TREASURY: 'treasury',
  SHEQ: 'sheq',
  LEAVE: 'hr',
  ICT: 'ict',
  WORKSHOP: 'workshop',
  COMPLIANCE: 'compliance',
};

export function notificationModule(notification = {}) {
  const link = String(notification.link || '').toLowerCase();
  // My Assets (/assets with no sub-path) is every employee's own page: an asset handed to
  // someone is a personal notice, not an ICT-module one.
  if (link === '/assets' || link.startsWith('/assets?')) return null;
  // Procurement is everyone's: a department follows its own purchase requests whatever its
  // module focus, and Stores / approvals notices go only to the people chosen for them.
  if (['/procurement', '/stores', '/approvals'].some((p) => link === p || link.startsWith(`${p}/`) || link.startsWith(`${p}?`))) return null;
  if (link.startsWith('/compliance')) return 'compliance';
  if (link.startsWith('/workshop')) return 'workshop';
  if (link.startsWith('/fleet')) return 'fleet';
  if (link.startsWith('/sheq')) return 'sheq';
  if (link.startsWith('/audits') || link.startsWith('/activity')) return 'governance';
  if (['/ict', '/assets', '/assignments', '/requests', '/asset-categories', '/inventory', '/printers', '/maintenance', '/subscriptions', '/vendors', '/projects', '/knowledge', '/portal', '/reports'].some((prefix) => link === prefix || link.startsWith(`${prefix}/`))) return 'ict';
  return MODULE_FROM_TYPE[notification.type] || null;
}

function functionalFocus(user) {
  const role = user?.role;
  if (['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(role)) return null;
  if (['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(role)) return new Set(['fleet', 'workshop']);
  if (role === 'TRANSPORT_COORDINATOR' || role === 'DRIVER') return new Set(['fleet']);
  if (['SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(role)) return new Set(['sheq']);
  if (['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'].includes(role)) return new Set(['compliance']);
  if (['ICT_ADMIN', 'ICT_TECHNICIAN'].includes(role)) return new Set(['ict']);
  const text = `${user?.jobTitle || ''} ${user?.department?.name || ''}`.toLowerCase();
  if (/workshop|maintenance|mechanic/.test(text)) return new Set(['workshop']);
  if (/compliance/.test(text)) return new Set(['compliance']);
  if (/fleet|transport|fuel|road patrol/.test(text)) return new Set(['fleet']);
  if (/sheq|safety|quality|environment/.test(text)) return new Set(['sheq']);
  if (/ict|information technology|it support/.test(text)) return new Set(['ict']);
  return null;
}

export async function moduleVisibilityForUser(userOrId) {
  const user = typeof userOrId === 'string'
    ? await prisma.user.findUnique({ where: { id: userOrId }, include: { department: true } })
    : userOrId;
  if (!user || !user.isActive) return Object.fromEntries(['fleet','compliance','workshop','sheq','ict','treasury','governance'].map((k) => [k, false]));
  if (user.role === 'SUPER_ADMIN') {
    return Object.fromEntries(['fleet','compliance','workshop','sheq','ict','governance','treasury','hr'].map((k) => [k, k !== 'treasury' && k !== 'hr']));
  }

  const [fleetPermissions, enabled] = await Promise.all([
    fleetPermissionsForUser(user).catch(() => []),
    getModuleVisibility(user.companyId || null).catch(() => ({ fleet:true, compliance:true, workshop:true, sheq:true, ict:true, hr:false, treasury:false, governance:true, finance:true, fx:true })),
  ]);
  const focus = functionalFocus(user);
  const focused = (key) => !focus || focus.has(key);
  const fleetSet = new Set(fleetPermissions);
  const sheqRoles = new Set(['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'GCFO']);
  const workshopText = `${user.jobTitle || ''} ${user.department?.name || ''}`.toLowerCase();

  return {
    fleet: enabled.fleet !== false && focused('fleet') && fleetSet.size > 0,
    compliance: enabled.compliance !== false && focused('compliance') && (fleetSet.has('fleet.compliance.view') || fleetSet.has('fleet.compliance.manage') || ['TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','GCFO'].includes(user.role)),
    workshop: enabled.workshop !== false && focused('workshop') && (/workshop|maintenance|mechanic/.test(workshopText) || ['TRANSPORT_MANAGER','OPERATIONS_MANAGER','GENERAL_MANAGER','GCEO','GCFO'].includes(user.role)),
    sheq: enabled.sheq !== false && focused('sheq') && sheqRoles.has(user.role),
    ict: enabled.ict !== false && focused('ict'),
    hr: false,
    treasury: false,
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
