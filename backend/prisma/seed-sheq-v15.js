/**
 * IOMS V15 SHEQ operational demo data.
 * Run after migrations and the normal Fleet demo seed:
 *   npm run seed:sheq-v15
 */
import prisma from '../src/config/prisma.js';
import { nextReportNumber } from '../src/services/sheq/report.service.js';

const now = new Date();
const hours = (n) => new Date(now.getTime() + n * 3_600_000);
const days = (n) => new Date(now.getTime() + n * 86_400_000);

async function main() {
  const company = await prisma.company.findFirst({ where: { OR: [{ code: 'SCG' }, { name: 'Six Continental Group' }] } });
  if (!company) throw new Error('Run the base seed first; Six Continental Group (SCG) was not found.');
  const manager = await prisma.user.findFirst({ where: { companyId: company.id, email: 'sheq.manager@ioms.local' } });
  if (!manager) throw new Error('SHEQ demo manager not found. Run the Fleet demo seed first.');

  await prisma.sheqFleetEscalationRule.upsert({
    where: { companyId: company.id },
    update: { autoRoadPatrol: true, autoEmergencyReports: true, autoHighRiskTrip: true, safetyScoreThreshold: 60, violationCountThreshold: 5, noGoZoneAlwaysEscalate: true, notifyManagementCritical: true, isActive: true },
    create: { companyId: company.id, autoRoadPatrol: true, autoEmergencyReports: true, autoHighRiskTrip: true, safetyScoreThreshold: 60, violationCountThreshold: 5, noGoZoneAlwaysEscalate: true, notifyManagementCritical: true },
  });

  const vehicle = await prisma.vehicle.findFirst({ where: { companyId: company.id, isActive: true }, orderBy: { registrationNumber: 'asc' } });
  const trip = vehicle ? await prisma.trip.findFirst({ where: { companyId: company.id, vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' } }) : null;
  const driver = trip?.driverId ? await prisma.driverProfile.findUnique({ where: { id: trip.driverId } }) : null;

  let report = await prisma.serviceReport.findFirst({ where: { companyId: company.id, relatedIncidentType: 'V15_DEMO', relatedIncidentId: 'SHEQ-DESK-001' } });
  if (!report) {
    report = await prisma.serviceReport.create({ data: {
      reportNumber: await nextReportNumber(), companyId: company.id, serviceArea: 'SAFETY', responsibleArea: 'SAFETY',
      categoryCode: 'UNSAFE_CONDITION', categoryLabel: 'Unsafe condition', severity: 'SERIOUS', urgency: 'HIGH', status: 'IN_PROGRESS',
      description: 'Demo SHEQ case: tyre sidewall damage identified during pre-trip inspection. Vehicle held pending Workshop verification.',
      immediateAction: 'Vehicle isolated and dispatch stopped until tyre replacement is verified.', immediateRiskControlled: true,
      location: 'Tabata Fleet Yard', eventAt: hours(-6), acknowledgedAt: hours(-5.5), lastResponseAt: hours(-4),
      reporterId: manager.id, assignedToId: manager.id, managerId: manager.id, createdById: manager.id,
      relatedVehicleId: vehicle?.id || null, relatedDriverId: driver?.id || null, relatedTripId: trip?.id || null,
      relatedIncidentType: 'V15_DEMO', relatedIncidentId: 'SHEQ-DESK-001', vehicleInvolved: !!vehicle,
      sheqLinked: true, sheqLinkedAt: hours(-6), sheqLinkReason: 'V15 demo operational case',
      slaAckBy: hours(-5), slaResolveBy: hours(18),
    } });
    await prisma.serviceReportStatusHistory.createMany({ data: [
      { reportId: report.id, toStatus: 'SUBMITTED', byUserId: manager.id, reason: 'V15 demo case submitted', createdAt: hours(-6) },
      { reportId: report.id, fromStatus: 'SUBMITTED', toStatus: 'IN_PROGRESS', byUserId: manager.id, reason: 'Taken on SHEQ desk', createdAt: hours(-5.5) },
    ] });
  }

  const responseExists = await prisma.sheqCaseResponse.findFirst({ where: { reportId: report.id, type: 'IMMEDIATE_ACTION' } });
  if (!responseExists) await prisma.sheqCaseResponse.create({ data: { reportId: report.id, type: 'IMMEDIATE_ACTION', audience: 'REPORTER', body: 'Vehicle has been isolated. Workshop is checking the tyre and wheel assembly before release.', actionTaken: 'Dispatch hold applied.', authorId: manager.id, statusAfter: report.status, createdAt: hours(-4) } });

  await prisma.sheqInvestigation.upsert({
    where: { investigationNumber: 'INV-V15-DEMO-001' },
    update: { reportId: report.id, companyId: company.id, leadInvestigatorId: manager.id },
    create: { investigationNumber: 'INV-V15-DEMO-001', companyId: company.id, reportId: report.id, leadInvestigatorId: manager.id, method: 'FIVE_WHYS', scope: 'Confirm how the tyre defect escaped earlier checks and prevent recurrence.', status: 'IN_PROGRESS', createdById: manager.id },
  });

  await prisma.correctiveAction.upsert({
    where: { actionNumber: 'CAPA-V15-DEMO-001' },
    update: { reportId: report.id, companyId: company.id, responsibleUserId: manager.id },
    create: { actionNumber: 'CAPA-V15-DEMO-001', companyId: company.id, reportId: report.id, type: 'CORRECTIVE', description: 'Replace damaged tyre and review pre-trip tyre inspection evidence for the previous three trips.', responsibleUserId: manager.id, responsibleDept: 'Fleet / Workshop', dueDate: days(2), priority: 'HIGH', status: 'ASSIGNED', completionPct: 20, requiredEvidence: 'Tyre replacement photo and Workshop release', verificationRequired: true, createdById: manager.id },
  });

  await prisma.sheqInspectionSchedule.deleteMany({ where: { companyId: company.id, name: 'Weekly Tabata Workshop Safety Inspection' } });
  await prisma.sheqInspectionSchedule.create({ data: { companyId: company.id, name: 'Weekly Tabata Workshop Safety Inspection', inspectionType: 'WORKSHOP_SAFETY', location: 'Tabata Workshop', responsibleId: manager.id, frequency: 'WEEKLY', nextDueAt: days(1), notes: 'V15 recurring demo schedule.', createdById: manager.id } });

  const talk = await prisma.sheqToolboxTalk.upsert({
    where: { talkNumber: 'TT-V15-DEMO-001' },
    update: { companyId: company.id, topic: 'Defensive Driving and Pre-Trip Tyre Checks', conductedById: manager.id },
    create: { talkNumber: 'TT-V15-DEMO-001', companyId: company.id, topic: 'Defensive Driving and Pre-Trip Tyre Checks', category: 'SAFETY', location: 'Tabata Fleet Yard', scheduledFor: days(1), conductedById: manager.id, status: 'PLANNED', summary: 'Driver safety briefing linked to recurring Fleet observations.', createdById: manager.id },
  });
  if (driver) {
    const attendance = await prisma.sheqToolboxAttendance.findFirst({ where: { toolboxTalkId: talk.id, driverId: driver.id } });
    if (!attendance) await prisma.sheqToolboxAttendance.create({ data: { toolboxTalkId: talk.id, driverId: driver.id, attendeeName: 'Demo driver (pre-registered)' } });
  }

  console.log('V15 SHEQ demo seeded successfully.');
  console.log(`Company: ${company.name}`);
  console.log(`Case: ${report.reportNumber}`);
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
