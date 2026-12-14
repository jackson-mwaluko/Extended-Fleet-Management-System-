import prisma from '../config/prisma.js';
import { STORE_CATEGORIES } from './stores/stock.service.js';
import { mergeTargets, tripTargetsByTrip } from './fleet/tripPlan.service.js';
import { notify } from './notification.service.js';
import { moduleEnabledResolver } from './moduleVisibility.service.js';
import { dueStatus, isDue } from './workshop/maintenance.service.js';
import { raisePlanJobOnce } from './workshop/intake.service.js';
import { tyreNeedsReplacement } from './workshop/registers.service.js';
import { buildComplianceAssetRows, buildComplianceDriverRows, ensureDefaultRequirements, parseAlertDays } from './fleet/compliance.service.js';
import { runOperationalExceptionSweep } from './operationalFlow.service.js';
import { computeTripOverstay, OVERSTAY_ACTIVE_STATUSES } from './fleet/overstay.service.js';
import { buildTripTimeline, describeStageDelay } from './fleet/tripStages.service.js';

const DAY = 24 * 60 * 60 * 1000;
const daysBetween = (a, b) => Math.round((a - b) / DAY);

// Who should receive operational alerts (ICT admins + technicians).
async function ictRecipients() {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN'] } },
    select: { id: true },
  });
}

// Avoid spamming: only notify once per (user, type, link) per day.
// The check and the insert run under one lock inside notify(), so the
// overlapping 07:00 scheduler runs can't both send.
async function notifyOnce({ userId, type, title, message, link, email, severity = 'INFO', requiresAcknowledgement = false }) {
  return notify({ userId, type, title, message, link, email, severity, requiresAcknowledgement, onceSince: new Date(Date.now() - DAY) });
}

// ── Toner: recompute remaining %, depletion date, and raise low-toner alerts ──
export async function runTonerCheck() {
  const toners = await prisma.toner.findMany({
    where: { replacedAt: null },
    include: { printer: { include: { asset: true } } },
  });

  const recipients = await ictRecipients();

  for (const t of toners) {
    const used = Math.max(0, t.currentPageCount - t.installedAtPageCount);
    const remaining = Math.max(0, t.expectedYield - used);
    const remainingPct = t.expectedYield > 0 ? Math.round((remaining / t.expectedYield) * 100) : 0;

    let estimatedDepletionDate = null;
    if (t.avgDailyPages && t.avgDailyPages > 0 && remaining > 0) {
      estimatedDepletionDate = new Date(Date.now() + (remaining / t.avgDailyPages) * DAY);
    }
    const isDepleted = remaining <= 0;

    await prisma.toner.update({
      where: { id: t.id },
      data: { estimatedDepletionDate, isDepleted },
    });

    if (remainingPct <= t.lowThresholdPct || isDepleted) {
      const printerName = t.printer?.asset?.name || t.printer?.modelName || 'printer';
      for (const r of recipients) {
        await notifyOnce({
          userId: r.id, type: 'LOW_TONER',
          title: `Low toner: ${printerName}`,
          message: `${t.color} toner (${t.partNumber}) is at ~${remainingPct}%${estimatedDepletionDate ? `, est. depletion ${estimatedDepletionDate.toLocaleDateString()}` : ''}.`,
          link: `/printers`, email: true,
        });
      }
    }
  }
  return { checked: toners.length };
}

// ── Inventory: raise low-stock alerts when quantity <= reorder level ──
export async function runStockCheck() {
  // Workshop & Stores items have their own reorder alert (services/stores/stores.service.js).
  const items = await prisma.inventoryItem.findMany({ where: { category: { notIn: STORE_CATEGORIES } } });
  const low = items.filter((i) => i.quantity <= i.reorderLevel);
  const recipients = await ictRecipients();

  for (const item of low) {
    for (const r of recipients) {
      await notifyOnce({
        userId: r.id, type: 'LOW_STOCK',
        title: `Low stock: ${item.name}`,
        message: `${item.name} (${item.sku}) is at ${item.quantity} ${item.unit} — reorder level is ${item.reorderLevel}.`,
        link: `/inventory`, email: true,
      });
    }
  }
  return { lowCount: low.length };
}

// ── Subscriptions: update status from dates + send renewal reminders ──
export async function runSubscriptionCheck() {
  const subs = await prisma.subscription.findMany({ where: { status: { not: 'CANCELLED' } } });
  const recipients = await ictRecipients();
  const now = new Date();

  for (const s of subs) {
    const target = s.expiryDate || s.renewalDate;
    if (!target) continue;
    const daysLeft = daysBetween(new Date(target), now);

    let status = 'ACTIVE';
    if (daysLeft < 0) status = 'EXPIRED';
    else if (daysLeft <= s.reminderDaysBefore) status = 'EXPIRING_SOON';

    if (status !== s.status) {
      // Only from the status read: don't overwrite one cancelled meanwhile.
      const moved = await prisma.subscription.updateMany({ where: { id: s.id, status: s.status }, data: { status } });
      if (moved.count !== 1) continue;
    }

    if (status === 'EXPIRING_SOON' || status === 'EXPIRED') {
      for (const r of recipients) {
        await notifyOnce({
          userId: r.id, type: 'SUBSCRIPTION_RENEWAL',
          title: status === 'EXPIRED' ? `Expired: ${s.name}` : `Renewal due: ${s.name}`,
          message: `${s.name} (${s.provider || s.type}) ${daysLeft < 0 ? `expired ${-daysLeft} day(s) ago` : `renews in ${daysLeft} day(s)`}. ${s.autoRenew ? 'Its renewal payment request is raised automatically.' : 'Request the renewal payment from ICT Renewals & Spend.'}`,
          link: '/ict/renewals', email: true,
        });
      }
    }
  }
  return { checked: subs.length };
}

// ── Maintenance: flag overdue tasks and send upcoming reminders ──
export async function runMaintenanceCheck() {
  const now = new Date();
  const recipients = await ictRecipients();

  // Mark scheduled-but-past tasks as overdue.
  const overdue = await prisma.maintenance.findMany({
    where: { status: { in: ['SCHEDULED', 'IN_PROGRESS'] }, scheduledDate: { lt: now } },
    include: { assignee: true },
  });
  for (const m of overdue) {
    // Conditional: a task completed since the list was read stays completed.
    const flagged = await prisma.maintenance.updateMany({ where: { id: m.id, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } }, data: { status: 'OVERDUE' } });
    if (flagged.count !== 1) continue;
    const targets = m.assigneeId ? [{ id: m.assigneeId }] : recipients;
    for (const r of targets) {
      await notifyOnce({
        userId: r.id, type: 'MAINTENANCE',
        title: `Overdue maintenance: ${m.title}`,
        message: `Scheduled for ${new Date(m.scheduledDate).toLocaleDateString()} and not yet completed.`,
        link: `/maintenance`, email: true,
      });
    }
  }

  // Remind about tasks due within 3 days.
  const soon = await prisma.maintenance.findMany({
    where: { status: 'SCHEDULED', scheduledDate: { gte: now, lte: new Date(now.getTime() + 3 * DAY) } },
  });
  for (const m of soon) {
    const targets = m.assigneeId ? [{ id: m.assigneeId }] : recipients;
    for (const r of targets) {
      await notifyOnce({
        userId: r.id, type: 'MAINTENANCE',
        title: `Upcoming maintenance: ${m.title}`,
        message: `Due ${new Date(m.scheduledDate).toLocaleDateString()}.`,
        link: `/maintenance`, email: false,
      });
    }
  }
  return { overdue: overdue.length, upcoming: soon.length };
}

// ── Asset warranties: warn before they lapse, and flag ones that just did ──
// Catching a warranty before it expires is real money: a covered repair costs
// nothing, the same repair a week later comes out of budget.
export async function runWarrantyCheck() {
  const now = new Date();
  const recipients = await ictRecipients();

  // Expiring within the next 30 days (one nudge per asset per day).
  const expiring = await prisma.asset.findMany({
    where: {
      warrantyEnd: { gte: now, lte: new Date(now.getTime() + 30 * DAY) },
      status: { notIn: ['RETIRED', 'DISPOSED', 'LOST'] },
    },
    include: { company: { select: { name: true } }, category: { select: { name: true } } },
  });
  for (const a of expiring) {
    const days = daysBetween(new Date(a.warrantyEnd), now);
    for (const r of recipients) {
      await notifyOnce({
        userId: r.id, type: 'ASSET',
        title: `Warranty ending in ${days} day${days === 1 ? '' : 's'}: ${a.name}`,
        message: `${a.serialNumber}${a.company ? ` · ${a.company.name}` : ''} — warranty ends ${new Date(a.warrantyEnd).toLocaleDateString()}. Raise any covered repairs before it lapses.`,
        link: '/assets', email: days <= 7, // email only when it's genuinely urgent
      });
    }
  }

  // Lapsed in the last 7 days — so nobody assumes cover that no longer exists.
  const justExpired = await prisma.asset.findMany({
    where: {
      warrantyEnd: { lt: now, gte: new Date(now.getTime() - 7 * DAY) },
      status: { notIn: ['RETIRED', 'DISPOSED', 'LOST'] },
    },
    include: { company: { select: { name: true } } },
  });
  for (const a of justExpired) {
    for (const r of recipients) {
      await notifyOnce({
        userId: r.id, type: 'ASSET',
        title: `Warranty expired: ${a.name}`,
        message: `${a.serialNumber}${a.company ? ` · ${a.company.name}` : ''} — cover ended ${new Date(a.warrantyEnd).toLocaleDateString()}. Repairs are now chargeable.`,
        link: '/assets', email: false,
      });
    }
  }

  return { expiringSoon: expiring.length, justExpired: justExpired.length };
}

// Run every check once (used by the scheduler and the manual trigger endpoint).
// ── Personal notes: fire a reminder notification at the scheduled time ──
export async function runNoteReminders() {
  const now = new Date();
  const due = await prisma.note.findMany({
    where: { reminderAt: { lte: now }, reminderSent: false, isDone: false },
  });

  let reminded = 0;
  for (const n of due) {
    // Claim the reminder before sending, so two runs can't both email it.
    const claimed = await prisma.note.updateMany({ where: { id: n.id, reminderSent: false }, data: { reminderSent: true } });
    if (claimed.count !== 1) continue;
    try {
      await notify({
        userId: n.userId, type: 'REMINDER',
        title: n.type === 'TODO' ? `To-do reminder: ${n.title}` : `Note reminder: ${n.title}`,
        message: n.body ? n.body.slice(0, 140) : 'You set a reminder for this.',
        link: '/notes', email: true,
      });
      reminded += 1;
    } catch (err) {
      // Give it back so the next run retries.
      await prisma.note.updateMany({ where: { id: n.id }, data: { reminderSent: false } }).catch(() => {});
      throw err;
    }
  }
  return { reminded };
}

// ── ICT issues: detect SLA breaches, flag, escalate priority, and notify ──
const ESCALATE = { LOW: 'MEDIUM', MEDIUM: 'HIGH', HIGH: 'CRITICAL', CRITICAL: 'CRITICAL' };

export async function runSlaCheck() {
  const now = new Date();
  const recipients = await ictRecipients();

  const breached = await prisma.ticket.findMany({
    where: {
      status: { notIn: ['RESOLVED', 'CLOSED'] },
      slaBreached: false,
      resolutionDueAt: { lt: now },
    },
    include: { assignee: true },
  });

  for (const t of breached) {
    const escalated = ESCALATE[t.priority] || t.priority;
    // Claim the breach once; an overlapping run skips it.
    const flagged = await prisma.ticket.updateMany({
      where: { id: t.id, slaBreached: false },
      data: { slaBreached: true, priority: escalated },
    });
    if (flagged.count !== 1) continue;

    const targets = t.assigneeId ? [{ id: t.assigneeId }, ...recipients] : recipients;
    const seen = new Set();
    for (const r of targets) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      await notifyOnce({
        userId: r.id, type: 'SLA_BREACH',
        title: `ICT SLA breached: ${t.ticketNo || t.subject}`,
        message: `ICT issue "${t.subject}" passed its resolution deadline${escalated !== t.priority ? ` — escalated to ${escalated}` : ''}.`,
        link: `/tickets/${t.id}`, email: true,
      });
    }
  }
  return { breached: breached.length };
}

// Recipients for HR/payroll reminders.
async function hrRecipients() {
  return prisma.user.findMany({ where: { isActive: true, role: { in: ['SUPER_ADMIN', 'HR_MANAGER'] } }, select: { id: true } });
}

async function fleetFinanceRecipients() {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GCFO', 'GENERAL_MANAGER'] } },
    select: { id: true },
  });
}

// ── Payroll cutoff: remind HR as the month-end approaches ────────────────────
// Fires in the last few days of the month so HR prepares/submits payroll in time
// for the FM→GM→GCFO/GCEO chain to clear before pay day.
export async function runPayrollCutoffReminder(now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth();
  const lastDay = new Date(y, m + 1, 0).getDate();
  const daysToMonthEnd = lastDay - now.getDate();
  if (daysToMonthEnd > 5) return { skipped: true, daysToMonthEnd };
  // Only once some company actually runs payroll here (the 'hr' module is opt-in).
  if (!(await moduleEnabledResolver('hr')).any) return { skipped: true, reason: 'HR module is off' };

  const recipients = await hrRecipients();
  const monthName = now.toLocaleString('default', { month: 'long' });
  let sent = 0;
  for (const u of recipients) {
    const r = await notifyOnce({
      userId: u.id, type: 'REMINDER',
      title: 'Payroll cutoff approaching',
      message: `${daysToMonthEnd === 0 ? 'Today is the last day of' : `${daysToMonthEnd} day(s) left in`} ${monthName}. Prepare and submit payroll so approvals clear before pay day.`,
      link: '/payroll', email: true,
    });
    if (r) sent++;
  }
  return { recipients: recipients.length, sent, daysToMonthEnd };
}

// ── HR: employee documents (contracts, IDs, permits) expiring or expired ─────
// One digest per HR recipient per day, only for companies with HR switched on.
export const EMPLOYEE_DOC_WARNING_DAYS = 30;
export async function runEmployeeDocumentExpiryReminder(now = new Date()) {
  const hr = await moduleEnabledResolver('hr');
  if (!hr.any) return { skipped: true, reason: 'HR module is off' };
  const horizon = new Date(now.getTime() + EMPLOYEE_DOC_WARNING_DAYS * DAY);
  const docs = await prisma.employeeDocument.findMany({
    where: { deletedAt: null, expiresAt: { not: null, lte: horizon }, employee: { deletedAt: null, isActive: true } },
    select: { id: true, expiresAt: true, employee: { select: { companyId: true } } },
  });
  const relevant = docs.filter((d) => hr.isEnabled(d.employee?.companyId));
  if (!relevant.length) return { skipped: true, expired: 0, expiring: 0 };
  const expired = relevant.filter((d) => d.expiresAt < now).length;
  const expiring = relevant.length - expired;

  const recipients = await hrRecipients();
  const parts = [expired && `${expired} expired`, expiring && `${expiring} expiring within ${EMPLOYEE_DOC_WARNING_DAYS} days`].filter(Boolean);
  let sent = 0;
  for (const u of recipients) {
    const r = await notifyOnce({
      userId: u.id, type: 'REMINDER',
      title: 'Employee documents need renewal',
      message: `Employee documents: ${parts.join(', ')}. Renew them and upload the new copies.`,
      link: '/hr', email: false,
      severity: expired ? 'WARNING' : 'INFO',
    });
    if (r) sent++;
  }
  return { recipients: recipients.length, sent, expired, expiring };
}

// ── Treasury: removed — salaries are paid through Finance (see docs/hr-module-plan.md).
export async function runTreasuryPaymentReminder() {
  return { skipped: true, reason: 'Treasury module removed' };
}

// Compliance's daily summary. Operations and HR get their own itemised list of
// the documents blocking dispatch (fleet/documentAlerts.service.js), not this.
async function fleetComplianceRecipients(companyId = null) {
  const now = new Date();
  const [supers, managers, grantees] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, role: 'SUPER_ADMIN' }, select: { id: true } }),
    prisma.user.findMany({ where: {
      isActive: true,
      role: { in: ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'] },
      ...(companyId ? { OR: [{ companyId }, { employee: { is: { companyId } } }] } : {}),
    }, select: { id: true } }).catch(() => []),
    prisma.fleetAccessGrant.findMany({
      where: {
        isActive: true,
        permission: { in: ['fleet.compliance.view', 'fleet.compliance.manage'] },
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
        ...(companyId ? { AND: [{ OR: [{ companyId }, { companyId: null }] }] } : {}),
      },
      select: { userId: true }, distinct: ['userId'],
    }).catch(() => []),
  ]);
  const ids = new Set([...supers, ...managers].map((u) => u.id));
  for (const g of grantees) if (g.userId) ids.add(g.userId);
  return [...ids].map((id) => ({ id }));
}

export async function fleetAssetAwarenessRecipients(companyId, ownerType, assetId) {
  let vehicle = null;
  const employeeIds = new Set();
  if (ownerType === 'VEHICLE') {
    vehicle = await prisma.vehicle.findFirst({ where: { id: assetId, companyId, deletedAt: null }, select: { id: true, assignedCoordinatorId: true, assignedDriverId: true } });
  } else if (ownerType === 'TRAILER') {
    const trailer = await prisma.trailer.findFirst({ where: { id: assetId, companyId, deletedAt: null }, select: { assignedVehicleId: true } });
    if (trailer?.assignedVehicleId) vehicle = await prisma.vehicle.findFirst({ where: { id: trailer.assignedVehicleId, companyId, deletedAt: null }, select: { id: true, assignedCoordinatorId: true, assignedDriverId: true } });
  } else if (ownerType === 'DRIVER') {
    const driver = await prisma.driverProfile.findFirst({
      where: { id: assetId, companyId, deletedAt: null },
      select: { employeeId: true, assignedCoordinatorId: true, assignedVehicleId: true },
    }).catch(() => null);
    if (driver?.employeeId) employeeIds.add(driver.employeeId);
    if (driver?.assignedCoordinatorId) employeeIds.add(driver.assignedCoordinatorId);
    if (driver?.assignedVehicleId) {
      vehicle = await prisma.vehicle.findFirst({ where: { id: driver.assignedVehicleId, companyId, deletedAt: null }, select: { id: true, assignedCoordinatorId: true, assignedDriverId: true } }).catch(() => null);
    }
  }
  if (vehicle?.assignedCoordinatorId) employeeIds.add(vehicle.assignedCoordinatorId);
  if (vehicle) {
    const temp = await prisma.fleetHandoverVehicle.findFirst({
      where: { vehicleId: vehicle.id, status: 'TEMPORARILY_ASSIGNED', invite: { status: 'ACCEPTED', handover: { companyId, status: { in: ['INVITED', 'PARTIALLY_ACCEPTED', 'ACTIVE'] }, startDate: { lte: new Date() }, endDate: { gte: new Date() } } } },
      select: { temporaryCoordinatorId: true }, orderBy: { assignedAt: 'desc' },
    }).catch(() => null);
    if (temp?.temporaryCoordinatorId) employeeIds.add(temp.temporaryCoordinatorId);
  }
  if (vehicle?.assignedDriverId) {
    const dp = await prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId }, select: { employeeId: true } }).catch(() => null);
    if (dp?.employeeId) employeeIds.add(dp.employeeId);
  }
  if (!employeeIds.size) return [];
  const employees = await prisma.employee.findMany({
    where: { id: { in: [...employeeIds] }, companyId, deletedAt: null, isActive: true, userId: { not: null } },
    select: { userId: true, user: { select: { role: true } } },
  }).catch(() => []);
  const seen = new Set();
  return employees
    .filter((e) => e.userId && !seen.has(e.userId) && seen.add(e.userId))
    .map((e) => ({ id: e.userId, role: e.user?.role || null }));
}

// ── Fleet: compliance reminders follow each company's configured thresholds ─
// Each current document records the last threshold already notified so a 90-day
// alert is not sent every day. Missing required records remain in the daily
// company summary until they are corrected.
export async function runFleetComplianceCheck(withinDays = null) {
  const [vehicleCompanies, trailerCompanies, driverCompanies] = await Promise.all([
    prisma.vehicle.findMany({ where: { deletedAt: null }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []),
    prisma.trailer.findMany({ where: { deletedAt: null }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []),
    prisma.driverProfile.findMany({ where: { deletedAt: null, isActive: true }, select: { companyId: true }, distinct: ['companyId'] }).catch(() => []),
  ]);
  const companyIds = [...new Set([...vehicleCompanies, ...trailerCompanies, ...driverCompanies].map((x) => x.companyId).filter(Boolean))];
  const totals = { companies: companyIds.length, documents: 0, expired: 0, missingRequired: 0, unverified: 0, rejected: 0, blockedAssets: 0, recipients: 0, sent: 0 };
  const cap = withinDays == null ? null : Math.max(0, Number(withinDays) || 0);

  for (const companyId of companyIds) {
    const [trucks, trailers, drivers, requirements, setting] = await Promise.all([
      buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }).catch(() => []),
      buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }).catch(() => []),
      buildComplianceDriverRows({ companyId }).catch(() => []),
      ensureDefaultRequirements(companyId).catch(() => []),
      prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    ]);
    const assets = [...trucks, ...trailers, ...drivers];
    const reqMap = new Map(requirements.map((r) => [`${r.ownerType}:${r.kind}`, r]));
    const dueDocs = [];
    const verificationIssues = [];
    let missingRequired = 0;
    let unverified = 0;
    let rejected = 0;

    for (const asset of assets) {
      for (const item of asset.items || []) {
        if (item.required && item.status === 'MISSING') missingRequired += 1;
        if (item.status === 'UNVERIFIED') { unverified += 1; if (item.document?.id) verificationIssues.push({ id: item.document.id, ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name || 'Driver', label: item.label, status: 'UNVERIFIED' }); }
        if (item.status === 'REJECTED') { rejected += 1; if (item.document?.id) verificationIssues.push({ id: item.document.id, ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber || asset.name || 'Driver', label: item.label, status: 'REJECTED' }); }
        if (!item.document?.id || item.daysLeft == null) continue;
        const req = reqMap.get(`${asset.ownerType}:${item.kind}`);
        const thresholds = [...new Set([30, ...parseAlertDays(req?.alertDays || setting?.complianceAlertDays)])].sort((a, b) => b - a);
        const maxThreshold = thresholds.length ? Math.max(...thresholds) : 30;
        if (item.daysLeft >= 0 && (item.daysLeft > maxThreshold || (cap != null && item.daysLeft > cap))) continue;
        const threshold = item.daysLeft < 0
          ? -1
          : Math.min(...thresholds.filter((n) => item.daysLeft <= n));
        if (!Number.isFinite(threshold)) continue;
        if (item.document.lastAlertDays === threshold) continue;
        dueDocs.push({ id: item.document.id, threshold, status: item.daysLeft < 0 ? 'EXPIRED' : 'EXPIRING', daysLeft: item.daysLeft, ownerType: asset.ownerType, assetId: asset.id, registrationNumber: asset.registrationNumber, label: item.label });
      }
    }

    const blockedAssets = assets.filter((a) => (a.blockingCount || 0) > 0).length;
    if (!dueDocs.length && !missingRequired && !unverified && !rejected) continue;
    const recipients = await fleetComplianceRecipients(companyId);
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }).catch(() => null);
    const expired = dueDocs.filter((d) => d.status === 'EXPIRED').length;
    const parts = [];
    if (dueDocs.length) parts.push(`${dueDocs.length} compliance document(s) reached a configured reminder threshold${expired ? ` (${expired} expired)` : ''}`);
    if (missingRequired) parts.push(`${missingRequired} required compliance item(s) are missing`);
    if (unverified) parts.push(`${unverified} compliance document(s) are awaiting verification`);
    if (rejected) parts.push(`${rejected} compliance document(s) were rejected and need replacement`);
    if (blockedAssets) parts.push(`${blockedAssets} truck/trailer/driver record(s) have trip-blocking compliance gaps`);

    let companySent = 0;
    for (const u of recipients) {
      const r = await notifyOnce({
        userId: u.id, type: 'FLEET',
        title: `Fleet compliance attention${company?.name ? ` — ${company.name}` : ''}`,
        message: `${parts.join('; ')}.`,
        link: `/compliance?companyId=${encodeURIComponent(companyId)}`, email: false,
      });
      if (r) companySent += 1;
    }
    // Asset-specific awareness goes only to the responsible permanent TC,
    // accepted temporary TC and current driver. They never receive company-wide
    // compliance information through this path.
    let awarenessSent = 0;
    for (const d of dueDocs.filter((x) => x.daysLeft <= 30 || x.status === 'EXPIRED')) {
      const users = await fleetAssetAwarenessRecipients(companyId, d.ownerType, d.assetId);
      for (const u of users) {
        const r = await notifyOnce({
          userId: u.id, type: 'FLEET',
          title: `${d.registrationNumber}: ${d.label} ${d.status === 'EXPIRED' ? 'expired' : 'dispatch hold soon'}`,
          message: d.status === 'EXPIRED'
            ? `${d.label} has expired. This Fleet record cannot pass an applicable compliance gate until renewed.`
            : `${d.label} has ${d.daysLeft} day(s) remaining. FleetOps requires more than 30 days validity before a new trip can be assigned/departed.`,
          link: `${u.role === 'DRIVER' ? '/fleet/driver' : '/fleet/my-fleet'}?compliance=${encodeURIComponent(`${d.ownerType}-${d.assetId}-${d.id}`)}`, email: false,
        });
        if (r) awarenessSent += 1;
      }
    }

    for (const d of verificationIssues.filter((x) => x.status === 'REJECTED')) {
      const users = await fleetAssetAwarenessRecipients(companyId, d.ownerType, d.assetId);
      for (const u of users) {
        const r = await notifyOnce({
          userId: u.id, type: 'FLEET', severity: 'WARNING',
          title: `${d.registrationNumber}: ${d.label} rejected by Compliance`,
          message: `${d.label} evidence was rejected. A clear/current replacement must be supplied before any policy that requires verified documents can pass.`,
          link: `${u.role === 'DRIVER' ? '/fleet/driver' : '/fleet/my-fleet'}?compliance=${encodeURIComponent(`${d.ownerType}-${d.assetId}-${d.id}`)}`, email: false,
        });
        if (r) awarenessSent += 1;
      }
    }

    if ((companySent || awarenessSent) && dueDocs.length) {
      for (const d of dueDocs) {
        await prisma.complianceDocument.update({ where: { id: d.id }, data: { lastAlertDays: d.threshold } }).catch(() => {});
      }
    }

    totals.documents += dueDocs.length;
    totals.expired += expired;
    totals.missingRequired += missingRequired;
    totals.unverified += unverified;
    totals.rejected += rejected;
    totals.blockedAssets += blockedAssets;
    totals.recipients += recipients.length;
    totals.sent += companySent + awarenessSent;
  }
  return totals.documents || totals.missingRequired ? totals : { skipped: true, ...totals };
}

// Preventive maintenance: auto-raise a job card for each due plan without an
// open one (idempotent), and notify fleet managers with a summary.
export async function runMaintenanceDueScan() {
  const plans = await prisma.maintenancePlan.findMany({ where: { isActive: true }, take: 5000 }).catch(() => []);
  if (!plans.length) return { skipped: true };
  const vehicleIds = [...new Set(plans.map((p) => p.vehicleId))];
  const vehicles = await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, currentOdometer: true } }).catch(() => []);
  const odo = Object.fromEntries(vehicles.map((v) => [v.id, v.currentOdometer != null ? Number(v.currentOdometer) : null]));
  const due = plans.filter((p) => isDue(dueStatus(p, { odometer: odo[p.vehicleId] ?? null }).status));
  let raised = 0;
  for (const p of due) {
    const job = await raisePlanJobOnce(p, `Scheduled maintenance: ${p.taskName}`).catch(() => null);
    if (job) raised++;
  }
  if (due.length) {
    const recipients = await fleetComplianceRecipients();
    for (const u of recipients) await notifyOnce({ userId: u.id, type: 'MAINTENANCE', title: 'Preventive maintenance due', message: `${due.length} vehicle service task(s) due/overdue; ${raised} job card(s) raised.`, link: '/workshop-maintenance', email: false });
  }
  return { due: due.length, raised };
}

// Tool calibration reminders (§23).
export async function runToolCalibrationCheck(withinDays = 30) {
  const soon = new Date(Date.now() + withinDays * DAY);
  const tools = await prisma.workshopTool.findMany({ where: { calibrationDue: { not: null, lte: soon }, status: { notIn: ['RETIRED', 'LOST'] } }, select: { id: true, name: true, calibrationDue: true } }).catch(() => []);
  if (!tools.length) return { skipped: true };
  const overdue = tools.filter((t) => new Date(t.calibrationDue) < new Date());
  const recipients = await fleetComplianceRecipients();
  let sent = 0;
  for (const u of recipients) {
    const r = await notifyOnce({ userId: u.id, type: 'MAINTENANCE', title: 'Tool calibration due', message: `${tools.length} workshop tool(s) need calibration${overdue.length ? `, ${overdue.length} already overdue` : ''}.`, link: '/workshop-assets', email: false });
    if (r) sent++;
  }
  return { tools: tools.length, overdue: overdue.length, sent };
}

// Tyre safety: tyres still IN_USE at/below the legal minimum tread (§30).
export async function runTyreTreadCheck() {
  const tyres = await prisma.tyre.findMany({ where: { status: 'IN_USE', treadDepthMm: { not: null } }, select: { id: true, treadDepthMm: true } }).catch(() => []);
  const unsafe = tyres.filter((t) => tyreNeedsReplacement(t.treadDepthMm));
  if (!unsafe.length) return { skipped: true };
  const recipients = await fleetComplianceRecipients();
  let sent = 0;
  for (const u of recipients) {
    const r = await notifyOnce({ userId: u.id, type: 'FLEET', title: 'Tyres below legal tread', message: `${unsafe.length} fitted tyre(s) are at or below the ${1.6} mm legal minimum and need replacement.`, link: '/workshop-assets', email: false });
    if (r) sent++;
  }
  return { unsafe: unsafe.length, sent };
}



// ── V22: actionable critical-notification acknowledgement + escalation ──────
// Critical operational alerts can require acknowledgement. If the recipient
// has not acknowledged within the company Fleet setting (default 15 minutes),
// escalate once to management. This is deliberately idempotent via escalatedAt.
export async function runCriticalNotificationEscalation() {
  const candidates = await prisma.notification.findMany({
    where: {
      requiresAcknowledgement: true,
      acknowledgedAt: null,
      escalatedAt: null,
      severity: 'CRITICAL',
    },
    include: { user: { select: { id: true, firstName: true, lastName: true, companyId: true } } },
    orderBy: { createdAt: 'asc' },
    take: 500,
  }).catch(() => []);

  let escalated = 0;
  let sent = 0;
  const now = Date.now();

  for (const n of candidates) {
    const companyId = n.user?.companyId || null;
    const setting = companyId
      ? await prisma.fleetSetting.findUnique({ where: { companyId }, select: { criticalNotificationAckMinutes: true } }).catch(() => null)
      : null;
    const minutes = Math.max(5, Number(setting?.criticalNotificationAckMinutes || 15));
    if (now - new Date(n.createdAt).getTime() < minutes * 60 * 1000) continue;
    // Claim the escalation before alerting managers: two runs can't both escalate.
    const claimed = await prisma.notification.updateMany({ where: { id: n.id, escalatedAt: null, acknowledgedAt: null }, data: { escalatedAt: new Date() } }).catch(() => ({ count: 0 }));
    if (claimed.count !== 1) continue;

    const managers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO'] },
        ...(companyId ? { OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] } : {}),
        id: { not: n.userId },
      },
      select: { id: true },
    }).catch(() => []);

    for (const manager of managers) {
      const created = await notifyOnce({
        userId: manager.id,
        type: n.type,
        title: `Unacknowledged critical alert — ${n.title}`,
        message: `${n.user?.firstName || 'Assigned user'} ${n.user?.lastName || ''} has not acknowledged this critical alert within ${minutes} minutes. ${n.message}`.trim(),
        link: n.link || '/notifications',
        email: false,
        severity: 'CRITICAL',
        requiresAcknowledgement: false,
      });
      if (created) sent += 1;
    }

    escalated += 1;
  }
  return { checked: candidates.length, escalated, sent };
}

// V34 — fleet managers (TM/OM) + super admins for a company, for overstay alerts.
export async function fleetManagerRecipients(companyId = null) {
  const [supers, managers] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, role: 'SUPER_ADMIN' }, select: { id: true } }),
    prisma.user.findMany({ where: {
      isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] },
      ...(companyId ? { OR: [{ companyId }, { employee: { is: { companyId } } }] } : {}),
    }, select: { id: true } }).catch(() => []),
  ]);
  const ids = new Set([...supers, ...managers].map((u) => u.id));
  return [...ids].map((id) => ({ id }));
}

export async function tripPeople(trip) {
  const out = { driverUserId: null, coordinatorUserId: null };
  if (trip.driverId) {
    const dp = await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { employee: { select: { userId: true } } } }).catch(() => null);
    out.driverUserId = dp?.employee?.userId || null;
  }
  if (trip.coordinatorId) {
    const emp = await prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { userId: true } }).catch(() => null);
    out.coordinatorUserId = emp?.userId || null;
  }
  return out;
}

/*
 * Per-leg delay sweep.
 *
 * runOverstaySweep (below) asks whether the whole journey is late. This asks
 * the more useful question: which LEG is late right now? A truck five days at
 * the border and a truck five days at the offloading site look identical to
 * the trip-level engine, and need completely different phone calls.
 *
 * Who hears about it:
 *   APPROACHING — the driver and their TC, who can still do something.
 *   BREACHED    — those two plus TM / OM, who are being asked to watch it.
 *
 * notifyOnce dedupes on (user, type, link) within a day, and the link carries
 * the stage, so a border delay and a later offloading delay on the same trip
 * are two alerts rather than one swallowing the other.
 *
 * Known limitation, deliberately not hidden: tripPeople resolves a driver
 * through DriverProfile -> Employee -> User. A driver imported as an external
 * profile has no employee link and therefore no account, so nothing reaches
 * them. `unreachable` in the result counts exactly that, so the gap shows up
 * in the job log instead of being discovered during a real delay.
 */
export async function runStageDelaySweep() {
  const trips = await prisma.trip.findMany({
    where: { deletedAt: null, status: { in: OVERSTAY_ACTIVE_STATUSES }, routeId: { not: null } },
    take: 1000,
  });
  if (!trips.length) return { checked: 0, alerts: 0, breaches: 0, unreachable: 0 };

  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const [routes, targets, vehicles] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: routeIds } } }),
    // Fail soft: this job shares an hourly Promise.all with the toner,
    // subscription, handover and overstay checks. Before the stage-target
    // migration is applied the table does not exist, and letting that reject
    // would take the whole batch down with it every hour.
    prisma.routeStageTarget.findMany({ where: { routeId: { in: routeIds } } }).catch(() => null),
    vehicleIds.length
      ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } })
      : [],
  ]);
  if (targets === null) return { checked: 0, alerts: 0, breaches: 0, unreachable: 0, skipped: 'stage targets unavailable' };
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const targetsByRoute = new Map();
  // Each trip's own stage days (Trip Plan) over its route's.
  const ownTargets = await tripTargetsByTrip(trips.map((t) => t.id));
  for (const target of targets) {
    targetsByRoute.set(target.routeId, [...(targetsByRoute.get(target.routeId) || []), target]);
  }

  let alerts = 0; let breaches = 0; let unreachable = 0;
  const managersByCompany = new Map();

  for (const trip of trips) {
    const routeTargets = mergeTargets(targetsByRoute.get(trip.routeId), ownTargets.get(trip.id));
    if (!routeTargets?.length) continue; // nobody configured this route's legs

    const timeline = buildTripTimeline(trip, routeById.get(trip.routeId), routeTargets);
    const stage = timeline.activeBreach || timeline.activeWarning;
    if (!stage) continue;

    const isBreach = stage.status === 'BREACHED';
    if (isBreach) breaches++;

    const truck = (trip.vehicleId && vehicleById.get(trip.vehicleId)?.registrationNumber) || 'Truck';
    const people = await tripPeople(trip);
    if (!people.driverUserId) unreachable++;

    const recipients = [people.driverUserId, people.coordinatorUserId];
    if (isBreach) {
      if (!managersByCompany.has(trip.companyId)) {
        managersByCompany.set(trip.companyId, (await fleetManagerRecipients(trip.companyId)).map((u) => u.id));
      }
      recipients.push(...managersByCompany.get(trip.companyId));
    }

    const title = isBreach
      ? `${stage.label} delay — ${trip.number}`
      : `${stage.label} approaching its limit — ${trip.number}`;
    const message = describeStageDelay(stage, { truck, tripNumber: trip.number });
    const link = `/fleet/trips/${trip.id}/timeline?stage=${stage.stage}`;

    const seen = new Set();
    for (const userId of recipients) {
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      const sent = await notifyOnce({
        userId,
        type: 'FLEET',
        severity: isBreach ? 'ACTION_REQUIRED' : 'INFO',
        title,
        message,
        link,
        email: false,
      });
      if (sent) alerts++;
    }
  }
  return { checked: trips.length, alerts, breaches, unreachable };
}

// V34 — exception-based overstay sweep. Detects active trips crossing into
// WARNING/OVERSTAY and notifies the driver, their TC, and (for overstay) the
// fleet managers. notifyOnce keeps it to one alert per person per situation/day.
export async function runOverstaySweep() {
  const trips = await prisma.trip.findMany({
    where: { deletedAt: null, status: { in: OVERSTAY_ACTIVE_STATUSES }, routeId: { not: null } },
    take: 1000,
  });
  if (!trips.length) return { checked: 0, alerts: 0 };

  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const [routes, vehicles] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

  let alerts = 0;
  for (const t of trips) {
    const os = computeTripOverstay(t, routeMap.get(t.routeId));
    if (!os.configured || (os.status !== 'OVERSTAY' && os.status !== 'WARNING')) continue;

    const people = await tripPeople(t);
    const isOver = os.status === 'OVERSTAY';
    const truck = (t.vehicleId && vehicleMap.get(t.vehicleId)?.registrationNumber) || 'Truck';
    const title = isOver ? `Trip overstay — ${t.number}` : `Trip approaching deadline — ${t.number}`;
    const body = isOver
      ? `${truck} on trip ${t.number} is ${os.daysOverstay} day(s) over the ${os.overstayDays}-day route limit.${os.explanation ? '' : ' A delay explanation is required.'}`
      : `${truck} on trip ${t.number} is approaching its ${os.overstayDays}-day route limit (${os.daysRemaining} day(s) left).`;

    const targets = [];
    if (people.driverUserId) targets.push(people.driverUserId);
    if (people.coordinatorUserId) targets.push(people.coordinatorUserId);
    let managerTargets = [];
    if (isOver) managerTargets = (await fleetManagerRecipients(t.companyId)).map((u) => u.id);
    const seen = new Set();
    for (const uid of [...targets, ...managerTargets]) {
      if (!uid || seen.has(uid)) continue; seen.add(uid);
      const r = await notifyOnce({
        userId: uid, type: 'FLEET', severity: isOver ? 'ACTION_REQUIRED' : 'INFO',
        title, message: body, link: '/fleet/overstay', email: false,
      });
      if (r) alerts++;
    }
  }
  return { checked: trips.length, alerts };
}

// V34 — remind approvers/treasury about fines that are stuck in the pipeline.
export async function runFinePaymentReminder() {
  const [awaitingGm, awaitingTreasury] = await Promise.all([
    prisma.fine.count({ where: { approvalStatus: 'MANAGER_APPROVED' } }),
    prisma.fine.count({ where: { approvalStatus: 'SENT_TO_TREASURY' } }),
  ]);
  if (!awaitingGm && !awaitingTreasury) return { skipped: true };

  let sent = 0;
  if (awaitingGm) {
    const gms = await prisma.user.findMany({ where: { isActive: true, role: { in: ['GENERAL_MANAGER', 'GCEO', 'GCFO', 'SUPER_ADMIN'] } }, select: { id: true } });
    for (const u of gms) {
      const r = await notifyOnce({ userId: u.id, type: 'FLEET', severity: 'ACTION_REQUIRED',
        title: 'Fines awaiting your approval', message: `${awaitingGm} traffic fine(s) are waiting for final approval.`, link: '/fleet/fines', email: false });
      if (r) sent++;
    }
  }
  if (awaitingTreasury) {
    const finance = await fleetFinanceRecipients();
    for (const u of finance) {
      const r = await notifyOnce({ userId: u.id, type: 'FLEET', severity: 'INFO',
        title: 'Approved fines awaiting payment', message: `${awaitingTreasury} approved traffic fine(s) are ready for payment in Fleet Finance.`, link: '/fleet/finance', email: false });
      if (r) sent++;
    }
  }
  return { awaitingGm, awaitingTreasury, sent };
}

export async function runAllChecks() {
  const [toner, stock, subs, maint, sla, warranty, payroll, treasury, fleetCompliance, maintDue, toolCal, tyreTread, criticalAcks, operationalExceptions, overstay, finePayments, stageDelays, employeeDocs] = await Promise.all([
    runTonerCheck(), runStockCheck(), runSubscriptionCheck(), runMaintenanceCheck(), runSlaCheck(), runWarrantyCheck(),
    runPayrollCutoffReminder(), runTreasuryPaymentReminder(), runFleetComplianceCheck(),
    runMaintenanceDueScan(), runToolCalibrationCheck(), runTyreTreadCheck(), runCriticalNotificationEscalation(), runOperationalExceptionSweep(),
    runOverstaySweep(), runFinePaymentReminder(), runStageDelaySweep(), runEmployeeDocumentExpiryReminder(),
  ]);
  return { toner, stock, subs, maint, sla, warranty, payroll, treasury, fleetCompliance, maintDue, toolCal, tyreTread, criticalAcks, operationalExceptions, overstay, finePayments, stageDelays, employeeDocs, ranAt: new Date().toISOString() };
}
