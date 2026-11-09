import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

/** Load mandatory driver courses and their latest assignment records in batches. */
export async function loadDriverTrainingContext(companyId, driverIds = []) {
  const ids = [...new Set(driverIds.filter(Boolean))];
  if (!ids.length) return { courses: [], recordsByDriver: new Map() };
  const courses = await prisma.sheqTrainingCourse.findMany({
    where: { isActive: true, mandatoryForDrivers: true, OR: [{ companyId }, { companyId: null }] },
    select: { id: true, name: true, companyId: true },
  });
  if (!courses.length) return { courses, recordsByDriver: new Map() };
  const courseIds = courses.map((course) => course.id);
  const rows = await prisma.sheqTrainingRequirement.findMany({
    where: { companyId, driverId: { in: ids }, courseId: { in: courseIds } },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    select: { driverId: true, courseId: true, status: true, completedAt: true, expiryDate: true },
  });
  const recordsByDriver = new Map();
  for (const row of rows) {
    if (!recordsByDriver.has(row.driverId)) recordsByDriver.set(row.driverId, new Map());
    const byCourse = recordsByDriver.get(row.driverId);
    if (!byCourse.has(row.courseId)) byCourse.set(row.courseId, row);
  }
  return { courses, recordsByDriver };
}

export function driverTrainingGaps(driverId, context, now = new Date()) {
  const records = context?.recordsByDriver?.get(driverId) || new Map();
  return (context?.courses || []).flatMap((course) => {
    const record = records.get(course.id);
    if (!record) return [{ courseId: course.id, courseName: course.name, reason: 'NO_RECORD' }];
    if (record.status !== 'COMPLETED' || !record.completedAt) return [{ courseId: course.id, courseName: course.name, reason: 'NOT_PASSED' }];
    if (record.expiryDate && new Date(record.expiryDate) < now) return [{ courseId: course.id, courseName: course.name, reason: 'EXPIRED', expiryDate: record.expiryDate }];
    return [];
  });
}

export async function assertMandatoryDriverTraining(driverId, companyId) {
  const context = await loadDriverTrainingContext(companyId, [driverId]);
  const gaps = driverTrainingGaps(driverId, context);
  if (!gaps.length) return;
  const details = gaps.map((gap) => `${gap.courseName}: ${gap.reason === 'NO_RECORD' ? 'no record' : gap.reason === 'NOT_PASSED' ? 'not passed' : 'expired'}`).join('; ');
  throw ApiError.badRequest(`Driver has mandatory SHEQ training gaps: ${details}`);
}

export default { loadDriverTrainingContext, driverTrainingGaps, assertMandatoryDriverTraining };
