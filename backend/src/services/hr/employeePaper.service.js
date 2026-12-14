/*
 * Saving a paper that has a fixed shape (national ID, contract, driving licence,
 * passport…) onto an employee's file.
 *
 * Used by the onboarding steps and by the employee page, so a licence or
 * passport uploaded from either place is checked and stored the same way. When
 * the employee is also a fleet driver, a licence or passport goes to their
 * fleet profile and the Compliance register as well.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { MAX_DOCUMENT_BYTES, documentFileType } from './onboardingDocs.service.js';
import { storeFile, storePrivateFile, deleteFile } from '../storage.service.js';
import { saveDriverDocument } from '../fleet/driverDocuments.service.js';
import { assertNoDuplicateDriver } from '../fleet/driverDuplicate.service.js';

/** Checks an uploaded file: present, small enough, and really a PDF or a photo. */
export function checkUpload(file, what = 'document') {
  if (!file?.buffer?.length) throw ApiError.badRequest(`Attach the ${what}`);
  if (file.size > MAX_DOCUMENT_BYTES) throw ApiError.badRequest('The file is larger than 10 MB');
  const kind = documentFileType(file.buffer);
  if (!kind) throw ApiError.badRequest('Upload a PDF or a photo (JPG, PNG or WEBP)');
  return kind;
}

/**
 * Stores the paper `need` (an entry of TASK_DOCUMENTS) for `employee`.
 * body may carry number and expiryDate. Returns { doc, fleetSynced }.
 */
export async function saveEmployeePaper({ employee, need, file, body = {}, userId }) {
  const label = need.title.toLowerCase();
  const kind = checkUpload(file, label);

  const number = String(body.number ?? '').trim().slice(0, 60) || null;
  if (need.numberRequired && !number) throw ApiError.badRequest(`Type the ${label} number`);
  const expiresAt = body.expiryDate ? new Date(body.expiryDate) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) throw ApiError.badRequest('The expiry date is not a date');
  if (need.expiryRequired && !expiresAt) throw ApiError.badRequest(`Pick the ${label} expiry date`);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (expiresAt && expiresAt < today) throw ApiError.badRequest(`This ${label} has expired`);

  const driver = need.driverDoc ? await prisma.driverProfile.findUnique({ where: { employeeId: employee.id } }) : null;
  const usable = driver && !driver.deletedAt ? driver : null;
  // Refuse a licence or passport already on another driver before anything is stored.
  if (usable && number) {
    const field = need.driverDoc === 'DRIVING_LICENCE' ? 'licenceNumber' : 'passportNumber';
    if (number !== usable[field]) await assertNoDuplicateDriver(usable.companyId, { [field]: number }, usable.id);
  }

  const originalName = `${need.title.replace(/\s+/g, '-').toLowerCase()}.${kind.ext}`;
  // A driver's licence and passport live where Fleet keeps them; everything else in the private HR bucket.
  const toFleet = Boolean(usable);
  const stored = toFleet
    ? await storeFile({ mediaType: 'fleet-document', buffer: file.buffer, originalName, mimeType: kind.mime })
    : await storePrivateFile({ bucket: 'hr-document', buffer: file.buffer, originalName, mimeType: kind.mime });

  let doc;
  try {
    if (usable) await saveDriverDocument(usable, need.driverDoc, { number, expiryDate: expiresAt, fileUrl: stored.url, fileKey: stored.key }, userId);
    doc = await prisma.employeeDocument.create({
      data: {
        employeeId: employee.id, type: need.type, title: need.title,
        description: number ? `No. ${number}` : null,
        fileName: file.originalname || originalName,
        fileUrl: toFleet ? stored.url : '', storageKey: toFleet ? null : stored.key,
        mimeType: kind.mime, sizeBytes: file.size, expiresAt,
        isConfidential: true, createdById: userId, updatedById: userId,
      },
    });
  } catch (e) {
    await deleteFile(stored.key);
    throw e;
  }
  return { doc, fleetSynced: toFleet };
}
