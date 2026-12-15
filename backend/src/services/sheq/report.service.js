import prisma from '../../config/prisma.js';

// Every numbered SHEQ record reserves its number from this atomic, per-prefix
// counter. The first reservation for a prefix/year seeds from the existing
// table so deployments keep counting after upgrading from max+1 numbering.
const NUMBER_SOURCES = {
  SR: ['serviceReport', 'reportNumber'], SHEQ: ['serviceReport', 'reportNumber'],
  INV: ['sheqInvestigation', 'investigationNumber'], CA: ['correctiveAction', 'actionNumber'], CAPA: ['correctiveAction', 'actionNumber'],
  AUD: ['sheqAudit', 'auditNumber'], DOC: ['controlledDocument', 'documentNumber'], TT: ['sheqToolboxTalk', 'talkNumber'],
  RA: ['riskAssessment', 'assessmentNumber'], INSP: ['inspection', 'inspectionNumber'],
  ENV: ['sheqEnvironmentalEvent', 'eventNumber'], WST: ['sheqWasteMovement', 'movementNumber'], NCR: ['sheqQualityNcr', 'ncrNumber'],
  OBS: ['sheqSafetyObservation', 'observationNumber'], JSA: ['sheqJobSafetyAnalysis', 'jsaNumber'], PTW: ['sheqPermitToWork', 'permitNumber'],
  COACH: ['sheqDriverCoaching', 'coachingNumber'], MTA: ['sheqMeetingAction', 'actionNumber'], MTG: ['sheqSafetyMeeting', 'meetingNumber'],
  CTR: ['sheqContractorProfile', 'contractorCode'], TRN: ['sheqTrainingCourse', 'courseCode'],
  PPE: ['sheqPpeStockItem', 'itemCode'], EMG: ['sheqEmergencyEquipment', 'equipmentNumber'],
  IR: ['sheqIncidentReport', 'number'],
};

export async function nextSheqNumber(prefix = 'SR') {
  if (!/^[A-Z0-9]+$/.test(prefix)) throw new Error('Invalid report number prefix');
  const source = NUMBER_SOURCES[prefix];
  if (!source) throw new Error(`Unknown SHEQ number prefix: ${prefix}`);
  const year = new Date().getFullYear();
  const numberPrefix = `${prefix}-${year}-`;
  let rows = await prisma.$queryRaw`
    UPDATE "SheqReportNumberSequence"
    SET "nextValue" = "nextValue" + 1
    WHERE "prefix" = ${prefix} AND "year" = ${year}
    RETURNING "nextValue"
  `;
  if (!rows.length) {
    const [model, field] = source;
    const existing = await prisma[model].findMany({
      where: { [field]: { startsWith: numberPrefix } },
      select: { [field]: true },
    });
    let suffix = 0;
    for (const row of existing) {
      const candidate = String(row[field]).slice(numberPrefix.length);
      if (!/^\d+$/.test(candidate)) continue;
      const value = Number(candidate);
      if (!Number.isSafeInteger(value)) throw new Error(`Invalid existing ${prefix} number`);
      suffix = Math.max(suffix, value);
    }
    rows = await prisma.$queryRaw`
    INSERT INTO "SheqReportNumberSequence" ("prefix", "year", "nextValue")
    VALUES (${prefix}, ${year}, ${BigInt(suffix + 1)})
    ON CONFLICT ("prefix", "year") DO UPDATE
      SET "nextValue" = "SheqReportNumberSequence"."nextValue" + 1
    RETURNING "nextValue"
  `;
  }
  const n = Number(rows[0]?.nextValue);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Could not reserve a ${prefix} number`);
  return `${prefix}-${year}-${String(n).padStart(6, '0')}`;
}

export const nextReportNumber = (prefix = 'SR') => nextSheqNumber(prefix);

// SLA windows (minutes) by severity → ack / resolve targets. Configurable later.
const SLA = {
  CRITICAL: { ack: 5, resolve: 24 * 60 },
  SERIOUS: { ack: 30, resolve: 48 * 60 },
  MODERATE: { ack: 120, resolve: 5 * 24 * 60 },
  MINOR: { ack: 240, resolve: 7 * 24 * 60 },
};
export function slaTargets(severity, from = new Date()) {
  const s = SLA[severity] || SLA.MINOR;
  return { slaAckBy: new Date(from.getTime() + s.ack * 60000), slaResolveBy: new Date(from.getTime() + s.resolve * 60000) };
}

// Allowed status transitions (workflow-configurable; kept minimal + safe).
const NEXT = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['ACKNOWLEDGED', 'ASSIGNED', 'REJECTED', 'TRANSFERRED', 'CANCELLED'],
  ACKNOWLEDGED: ['ASSIGNED', 'IN_PROGRESS', 'TRANSFERRED'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'UNDER_INVESTIGATION'],
  IN_PROGRESS: ['WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  WAITING_REPORTER: ['IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
  WAITING_EXTERNAL: ['IN_PROGRESS', 'RESOLVED'],
  CONTAINED: ['UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'RESOLVED'],
  UNDER_INVESTIGATION: ['CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  CORRECTIVE_ACTION_REQUIRED: ['PENDING_VERIFICATION', 'RESOLVED'],
  PENDING_VERIFICATION: ['RESOLVED', 'CORRECTIVE_ACTION_REQUIRED'],
  RESOLVED: ['CLOSED', 'REOPENED'],
  CLOSED: ['REOPENED'],
  REOPENED: ['ASSIGNED', 'IN_PROGRESS'],
  REJECTED: ['REOPENED'],
  TRANSFERRED: [],
  CANCELLED: [],
};
export function canTransition(from, to) {
  return (NEXT[from] || []).includes(to);
}

export default { nextSheqNumber, nextReportNumber, slaTargets, canTransition };
