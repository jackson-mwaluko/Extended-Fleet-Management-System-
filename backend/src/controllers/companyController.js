import multer from 'multer';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { accessibleCompanyIds, activeCompanyWhere, canAccessCompany, invalidateCompanyCache } from '../utils/companyScope.js';
import { logActivity } from '../utils/activity.js';
import { cached, TTL } from '../utils/ttlCache.js';
import { storeFile, deleteFile, keyFromUrl } from '../services/storage.service.js';
import {
  archiveAsCompanyRow,
  companySnapshot,
  detachCompanyReferences,
  relinkPreservedRecords,
} from '../services/companyArchive.service.js';

const OPTIONAL_PROFILE_FIELDS = [
  'tin', 'vrn',
  'legalEntityType', 'registrationNumber', 'businessType', 'currency', 'description',
  'brandPrimary', 'brandSecondary', 'brandAccent',
  'addressLine1', 'addressLine2', 'street', 'city', 'country',
  'poBox', 'telephone', 'email', 'website',
  'facebookUrl', 'instagramUrl', 'linkedinUrl',
];

const archiveInclude = {
  deletedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
};

const companyInclude = {
  _count: { select: { users: true, assets: true } },
  deletedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
};
const switcherSelect = {
  id: true, name: true, shortName: true, logoUrl: true,
  brandPrimary: true, brandSecondary: true, brandAccent: true,
};

export const uploadLogo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(png|jpe?g|gif|webp|svg)$/i.test(file.originalname)) cb(null, true);
    else cb(new ApiError(400, 'Logo must be PNG, JPG, GIF, WEBP, or SVG'));
  },
});

export const setCompanyLogo = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No logo uploaded');
  const existing = await prisma.company.findFirst({
    where: { id: req.params.id, ...activeCompanyWhere },
    select: { logoUrl: true, logoKey: true },
  });
  if (!existing) throw ApiError.notFound('Company not found');

  const { url, key } = await storeFile({
    mediaType: 'company-logo', buffer: req.file.buffer,
    originalName: req.file.originalname, mimeType: req.file.mimetype,
  });
  const company = await prisma.company.update({ where: { id: req.params.id }, data: { logoUrl: url, logoKey: key } });
  if (existing.logoUrl) await deleteFile(existing.logoKey || keyFromUrl(existing.logoUrl));
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Company', entityId: company.id, metadata: { logo: true } });
  res.status(201).json({ success: true, data: company });
});

// GET /api/companies — active list for dropdowns, scoped to the companies the
// caller can actually access; ?archived=1 for delete history (ICT_ADMIN+ only).
export const listCompanies = asyncHandler(async (req, res) => {
  const archived = req.query.archived === '1' || req.query.archived === 'true';
  const inactive = !archived && (req.query.inactive === '1' || req.query.inactive === 'true');
  if ((archived || inactive) && !['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user?.role)) {
    throw ApiError.forbidden('Only company administrators can view inactive or deleted companies');
  }

  if (archived) {
    const rows = await prisma.companyArchive.findMany({
      where: { restoredAt: null },
      orderBy: { deletedAt: 'desc' },
      include: archiveInclude,
    });
    return res.json({ success: true, data: rows.map(archiveAsCompanyRow) });
  }

  // Group-wide roles (SUPER_ADMIN, or anyone flagged allCompanies) see every
  // active company; everyone else only sees the companies they're actually
  // assigned to — otherwise this dropdown leaked the whole group's company
  // list to any role, including ones with no cross-company business at all.
  //
  // Every page that shows a company picker asks for this, so the whole active
  // list (with its user/asset counts) is read once and shared; each caller gets
  // its own slice. Writes to Company, User or Asset clear it (cacheWatch.js).
  const ids = await accessibleCompanyIds(req.user);
  const switcher = !inactive && req.query.view === 'switcher';
  const key = inactive ? 'companies:list:inactive' : switcher ? 'companies:switcher' : 'companies:list:full';
  const all = await cached(key, TTL.COMPANY_LIST, () => prisma.company.findMany({
    where: inactive ? { deletedAt: null, isActive: false } : activeCompanyWhere,
    orderBy: { name: 'asc' },
    ...(switcher ? { select: switcherSelect } : { include: companyInclude }),
  }));
  const allowed = ids === 'ALL' ? null : new Set(ids);
  const companies = allowed ? all.filter((c) => allowed.has(c.id)) : all;
  res.json({ success: true, data: companies });
});

export const createCompany = asyncHandler(async (req, res) => {
  const { name, shortName, code } = req.body;
  const optional = {};
  for (const f of OPTIONAL_PROFILE_FIELDS) {
    if (req.body[f] !== undefined) optional[f] = String(req.body[f] || '').trim() || null;
  }
  const exists = await prisma.company.findUnique({ where: { name: name.trim() } });
  if (exists) throw ApiError.conflict('A company with that name already exists');

  const company = await prisma.company.create({
    data: { name: name.trim(), shortName: shortName?.trim() || null, code: code?.trim() || null, ...optional },
  });
  invalidateCompanyCache();
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Company', entityId: company.id, metadata: { name: company.name } });
  res.status(201).json({ success: true, data: company });
});

export const updateCompany = asyncHandler(async (req, res) => {
  const company = await prisma.company.findFirst({ where: { id: req.params.id, ...activeCompanyWhere } });
  if (!company) throw ApiError.notFound('Company not found');

  const data = {};
  if (req.body.name !== undefined) {
    const clash = await prisma.company.findFirst({
      where: { name: req.body.name.trim(), NOT: { id: company.id } },
    });
    if (clash) throw ApiError.conflict('Another company already uses that name');
    data.name = req.body.name.trim();
  }
  if (req.body.shortName !== undefined) data.shortName = req.body.shortName?.trim() || null;
  for (const f of OPTIONAL_PROFILE_FIELDS) {
    if (req.body[f] !== undefined) data[f] = String(req.body[f] || '').trim() || null;
  }
  if (req.body.code !== undefined) data.code = req.body.code?.trim() || null;

  const updated = await prisma.company.update({ where: { id: company.id }, data });
  invalidateCompanyCache();
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Company', entityId: company.id });
  res.json({ success: true, data: updated });
});

export const setCompanyStatus = asyncHandler(async (req, res) => {
  const { isActive } = req.body || {};
  if (typeof isActive !== 'boolean') throw ApiError.badRequest('Provide a company status');
  const id = req.params.id;
  if (!(await canAccessCompany(req.user, id))) throw ApiError.notFound('Company not found');

  const { company, changed } = await prisma.$transaction(async (tx) => {
    const updated = await tx.company.updateMany({ where: { id, deletedAt: null, isActive: !isActive }, data: { isActive } });
    const company = await tx.company.findFirst({ where: { id, deletedAt: null }, include: companyInclude });
    if (!company) throw ApiError.notFound('Company not found');
    return { company, changed: updated.count === 1 };
  });
  if (changed) {
    invalidateCompanyCache();
    await logActivity({
      userId: req.user.id, action: isActive ? 'REACTIVATE' : 'DEACTIVATE', entity: 'Company', entityId: id,
      metadata: { name: company.name }, ipAddress: req.ip,
    });
  }
  res.json({ success: true, data: company });
});

// DELETE /api/companies/:id — snapshot to history, remove from active table, allow restore.
export const deleteCompany = asyncHandler(async (req, res) => {
  const company = await prisma.company.findFirst({
    where: { id: req.params.id, ...activeCompanyWhere },
    include: { _count: { select: { users: true, assets: true } } },
  });
  if (!company) throw ApiError.notFound('Company not found');

  const [users, assets] = await Promise.all([
    prisma.user.findMany({ where: { companyId: company.id }, select: { id: true } }),
    prisma.asset.findMany({ where: { companyId: company.id }, select: { id: true } }),
  ]);
  const preservedUserIds = users.map((u) => u.id);
  const preservedAssetIds = assets.map((a) => a.id);
  const snapshot = companySnapshot(company);

  const archive = await prisma.$transaction(async (tx) => {
    const row = await tx.companyArchive.upsert({
      where: { companyId: company.id },
      create: {
        companyId: company.id,
        ...snapshot,
        userCount: company._count.users,
        assetCount: company._count.assets,
        preservedUserIds,
        preservedAssetIds,
        deletedById: req.user.id,
        restoredAt: null,
        restoredById: null,
      },
      update: {
        ...snapshot,
        userCount: company._count.users,
        assetCount: company._count.assets,
        preservedUserIds,
        preservedAssetIds,
        deletedAt: new Date(),
        deletedById: req.user.id,
        restoredAt: null,
        restoredById: null,
      },
      include: archiveInclude,
    });

    await detachCompanyReferences(tx, company.id);

    try {
      await tx.company.delete({ where: { id: company.id } });
    } catch (e) {
      // Linked HR/Fleet/payroll records may block a hard delete — mark inactive instead.
      if (e.code !== 'P2003') throw e;
      await tx.company.update({
        where: { id: company.id },
        data: { deletedAt: new Date(), deletedById: req.user.id, isActive: false },
      });
    }

    return row;
  });

  invalidateCompanyCache();

  await logActivity({
    userId: req.user.id,
    action: 'DELETE',
    entity: 'Company',
    entityId: company.id,
    metadata: {
      name: company.name,
      userCount: company._count.users,
      assetCount: company._count.assets,
      historyId: archive.id,
    },
    ipAddress: req.ip,
  });
  res.json({ success: true, message: 'Company deleted', data: archiveAsCompanyRow(archive) });
});

// POST /api/companies/:id/restore — recreate from history and relink preserved users/assets.
export const restoreCompany = asyncHandler(async (req, res) => {
  const archive = await prisma.companyArchive.findFirst({
    where: { companyId: req.params.id, restoredAt: null },
    include: archiveInclude,
  });
  if (!archive) throw ApiError.notFound('Deleted company not found in history');

  const clash = await prisma.company.findFirst({
    where: { name: archive.name, NOT: { id: archive.companyId } },
  });
  if (clash) throw ApiError.conflict('Another company already uses that name. Rename it before restoring.');

  const snapshot = companySnapshot(archive);

  const restored = await prisma.$transaction(async (tx) => {
    // Claim the archive first so a double restore can't run twice.
    const claimed = await tx.companyArchive.updateMany({
      where: { id: archive.id, restoredAt: null },
      data: { restoredAt: new Date(), restoredById: req.user.id },
    });
    if (claimed.count !== 1) throw ApiError.conflict('This company has already been restored');
    const existing = await tx.company.findUnique({ where: { id: archive.companyId } });
    let company;
    if (existing) {
      company = await tx.company.update({
        where: { id: archive.companyId },
        data: { ...snapshot, deletedAt: null, deletedById: null, isActive: true },
        include: companyInclude,
      });
    } else {
      company = await tx.company.create({
        data: { id: archive.companyId, ...snapshot, isActive: true },
        include: companyInclude,
      });
    }

    await relinkPreservedRecords(archive.companyId, archive.preservedUserIds, archive.preservedAssetIds, tx);

    return company;
  });

  invalidateCompanyCache();

  await logActivity({
    userId: req.user.id,
    action: 'RESTORE',
    entity: 'Company',
    entityId: archive.companyId,
    metadata: { name: archive.name, historyId: archive.id },
    ipAddress: req.ip,
  });
  res.json({ success: true, message: 'Company restored', data: restored });
});
