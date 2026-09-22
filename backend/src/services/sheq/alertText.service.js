import prisma from '../../config/prisma.js';

function categoryLabel(report) {
  return String(report?.categoryLabel || report?.categoryCode || 'Safety issue')
    .replace(/^Fleet emergency:\s*/i, '')
    .trim();
}

export async function fleetRigForReport(report) {
  if (!report?.relatedVehicleId) return { truck: null, trailer: null };
  const [truck, link] = await Promise.all([
    prisma.vehicle.findUnique({ where: { id: report.relatedVehicleId }, select: { registrationNumber: true } }).catch(() => null),
    prisma.vehicleTrailerAssignment.findFirst({
      where: { vehicleId: report.relatedVehicleId, unassignedAt: null },
      orderBy: { assignedAt: 'desc' },
      select: { trailerId: true },
    }).catch(() => null),
  ]);
  const trailer = link?.trailerId
    ? await prisma.trailer.findUnique({ where: { id: link.trailerId }, select: { registrationNumber: true } }).catch(() => null)
    : null;
  return { truck, trailer };
}

/** Title + message for SHEQ desk / push notifications on fleet-linked cases. */
export async function buildSheqFleetAlertText(report) {
  const { truck, trailer } = await fleetRigForReport(report);
  const category = categoryLabel(report);
  const rigParts = [truck?.registrationNumber, trailer?.registrationNumber].filter(Boolean);
  const rig = rigParts.length ? rigParts.join(' + ') : '';
  const critical = report?.severity === 'CRITICAL';
  const title = [
    critical ? 'Critical' : null,
    rig || null,
    category,
  ].filter(Boolean).join(' · ');
  const message = String(report?.description || category).replace(/\s+/g, ' ').trim().slice(0, 180);
  return { title: title || `SHEQ ${report?.reportNumber || 'alert'}`, message: message || category };
}

export default { buildSheqFleetAlertText, fleetRigForReport, categoryLabel };
