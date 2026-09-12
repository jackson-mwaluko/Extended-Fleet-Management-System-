import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { nextReportNumber, slaTargets } from '../services/sheq/report.service.js';

// Shapes an asset into a PUBLIC-SAFE payload. This endpoint has no auth, so it
// deliberately omits sensitive figures (purchase cost, vendor). Contact details
// of the custodian are included but the FRONTEND only reveals them to signed-in
// viewers — anonymous scanners see name + role only.
function publicShape(asset) {
  const current = asset.assignments && asset.assignments[0];
  const emp = current?.employee;
  return {
    id: asset.id,
    code: asset.assetCode,
    serialNumber: asset.serialNumber,
    name: asset.name,
    type: asset.type,
    status: asset.status,
    model: asset.model,
    manufacturer: asset.manufacturer,
    location: asset.location,
    imageUrl: asset.imageUrl || null,
    condition: current?.conditionOut || null,
    inServiceSince: asset.purchaseDate || asset.warrantyStart || null,
    warrantyStart: asset.warrantyStart,
    warrantyEnd: asset.warrantyEnd,
    company: asset.company ? {
      name: asset.company.name,
      shortName: asset.company.shortName || asset.company.name,
      logoUrl: asset.company.logoUrl || null,
      brandPrimary: asset.company.brandPrimary || null,
      brandSecondary: asset.company.brandSecondary || null,
      brandAccent: asset.company.brandAccent || null,
    } : null,
    category: asset.category ? { name: asset.category.name, icon: asset.category.icon } : null,
    assignedTo: emp
      ? {
          name: `${emp.firstName} ${emp.lastName}`.trim(),
          role: emp.jobTitle || null,
          department: emp.department?.name || null,
          email: emp.email || null,
          phone: emp.phone || null,
          avatarUrl: emp.avatarUrl || null,
          since: current.assignedAt,
          handoverNo: current.handover?.documentNo || null,
        }
      : null,
    history: (asset.history || []).map((h) => ({ action: h.action, details: h.details, at: h.createdAt })),
  };
}

const lookupInclude = {
  company: { select: { name: true, shortName: true, logoUrl: true, brandPrimary: true, brandSecondary: true, brandAccent: true } },
  category: { select: { name: true, icon: true } },
  history: { orderBy: { createdAt: 'desc' }, take: 8 },
  assignments: {
    where: { returnedAt: null },
    include: {
      employee: { select: { firstName: true, lastName: true, jobTitle: true, email: true, phone: true, avatarUrl: true, department: { select: { name: true } } } },
      handover: { select: { documentNo: true } },
    },
    orderBy: { assignedAt: 'desc' },
    take: 1,
  },
};

// Resolve an asset by its code (serialNumber) OR its id — tolerant of case and
// surrounding whitespace so any asset's QR/link resolves, whatever its serial
// format. This is why the public page now works for every asset, not just seeds.
async function resolveAsset(raw) {
  const key = String(raw || '').trim();
  if (!key) return null;

  // 1) exact asset-code match (the code is the primary public identifier)
  let asset = await prisma.asset.findUnique({ where: { assetCode: key }, include: lookupInclude });
  if (asset) return asset;

  // 2) treat it as an id
  asset = await prisma.asset.findUnique({ where: { id: key }, include: lookupInclude });
  if (asset) return asset;

  // 3) case-insensitive match on code, then serial (last resort, tolerant)
  asset = await prisma.asset.findFirst({
    where: { OR: [
      { assetCode: { equals: key, mode: 'insensitive' } },
      { serialNumber: { equals: key, mode: 'insensitive' } },
    ] },
    include: lookupInclude,
  });
  return asset;
}

// GET /api/public/assets/:code — no auth. Works for ANY asset.
export const getPublicAsset = asyncHandler(async (req, res) => {
  const asset = await resolveAsset(req.params.code);
  if (!asset) throw ApiError.notFound('No asset found for that code');
  res.json({ success: true, data: publicShape(asset) });
});

// POST /api/public/assets/:code/report — no auth. Creates a consolidated ICT issue.
export const reportPublicIssue = asyncHandler(async (req, res) => {
  const { description, reporterName, reporterContact, priority } = req.body;

  const found = await resolveAsset(req.params.code);
  if (!found) throw ApiError.notFound('No asset found for that code');
  const asset = { id: found.id, name: found.name, serialNumber: found.serialNumber, companyId: found.companyId };
  if (!asset.companyId) throw ApiError.badRequest('This asset is not linked to a company');

  const who = reporterName ? `${reporterName}${reporterContact ? ` (${reporterContact})` : ''}` : 'an anonymous QR scan';
  const owner = await prisma.user.findFirst({
    where: {
      isActive: true,
      role: { in: ['ICT_ADMIN', 'SUPER_ADMIN'] },
      OR: [{ allCompanies: true }, { role: 'SUPER_ADMIN' }, { companyId: asset.companyId }, { companies: { some: { id: asset.companyId } } }],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!owner) throw ApiError.badRequest('No ICT administrator is available to receive this report');

  const normalizedPriority = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(priority) ? priority : 'MEDIUM';
  const severity = { LOW: 'MINOR', MEDIUM: 'MODERATE', HIGH: 'SERIOUS', CRITICAL: 'CRITICAL' }[normalizedPriority];
  const { slaAckBy, slaResolveBy } = slaTargets(severity);
  const reportNumber = await nextReportNumber();
  const report = await prisma.serviceReport.create({
    data: {
      reportNumber,
      companyId: asset.companyId,
      serviceArea: 'ICT',
      categoryCode: 'COMPUTER',
      categoryLabel: `[QR report] ${asset.name} (${asset.serialNumber})`,
      reporterId: null,
      isAnonymous: true,
      responsibleArea: 'ICT',
      severity,
      urgency: normalizedPriority,
      status: 'SUBMITTED',
      description: `Reported via public QR scan by ${who}:\n\n${(description || '').trim() || 'No description provided.'}`,
      relatedAssetId: asset.id,
      slaAckBy,
      slaResolveBy,
      createdById: owner.id,
    },
  });
  await prisma.serviceReportStatusHistory.create({
    data: { reportId: report.id, toStatus: 'SUBMITTED', byUserId: owner.id, reason: 'Public asset QR report' },
  });
  await logActivity({
    userId: owner.id,
    action: 'CREATE',
    entity: 'ServiceReport',
    entityId: report.id,
    metadata: { source: 'public-qr', asset: asset.serialNumber, serviceArea: 'ICT' },
  });

  const staff = await prisma.user.findMany({
    where: {
      role: { in: ['ICT_TECHNICIAN', 'ICT_ADMIN', 'SUPER_ADMIN'] },
      isActive: true,
      OR: [{ allCompanies: true }, { role: 'SUPER_ADMIN' }, { companyId: asset.companyId }, { companies: { some: { id: asset.companyId } } }],
    },
    select: { id: true },
  });
  await Promise.all(staff.map((member) => notify({
    userId: member.id,
    type: 'SHEQ',
    title: 'Public QR issue report',
    message: `${asset.name} (${asset.serialNumber}) was reported via a public QR scan.`,
    link: `/issues/${report.id}`,
    email: false,
  })));

  res.status(201).json({
    success: true,
    data: { reportNumber: report.reportNumber, issueNumber: report.reportNumber },
    message: 'Your report has been sent to ICT.',
  });
});
