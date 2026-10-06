import prisma from '../../config/prisma.js';

async function nextNumber(prefix, model, field) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-`;
  const last = await prisma[model].findFirst({ where: { [field]: { startsWith: like } }, orderBy: { [field]: 'desc' }, select: { [field]: true } });
  const n = last?.[field] ? (parseInt(last[field].split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(6, '0')}`;
}
export const nextAssessmentNumber = () => nextNumber('RA', 'riskAssessment', 'assessmentNumber');
export const nextInspectionNumber = () => nextNumber('INSP', 'inspection', 'inspectionNumber');

// Risk score = likelihood × impact (spec §17). Pure + validated.
export function riskScore(likelihood, impact) {
  const l = Number(likelihood); const i = Number(impact);
  if (!Number.isInteger(l) || !Number.isInteger(i) || l < 1 || i < 1) throw new Error('likelihood and impact must be positive integers');
  return l * i;
}

// Rating band as a fraction of the matrix maximum, so it works for 3×3 or 5×5.
// LOW ≤25%, MEDIUM ≤50%, HIGH ≤75%, EXTREME above. Do not rely on colour alone —
// callers show the numeric score alongside the label.
export function riskRating(score, matrixSize = 5) {
  const max = matrixSize * matrixSize;
  const pct = score / max;
  if (pct <= 0.25) return 'LOW';
  if (pct <= 0.5) return 'MEDIUM';
  if (pct <= 0.75) return 'HIGH';
  return 'EXTREME';
}

export function assessRisk(likelihood, impact, matrixSize = 5) {
  if (matrixSize !== 3 && matrixSize !== 5) throw new Error('matrixSize must be 3 or 5');
  if (likelihood > matrixSize || impact > matrixSize) throw new Error('likelihood/impact exceed matrix size');
  const score = riskScore(likelihood, impact);
  return { score, rating: riskRating(score, matrixSize) };
}

// Inspection outcome from item results: % pass of APPLICABLE (non-NA) items.
export function tallyInspection(findings) {
  let pass = 0, fail = 0, na = 0;
  for (const f of findings) {
    if (f.result === 'PASS') pass++;
    else if (f.result === 'FAIL') fail++;
    else na++;
  }
  const applicable = pass + fail;
  const score = applicable === 0 ? null : Math.round((pass / applicable) * 100);
  return { passCount: pass, failCount: fail, naCount: na, score };
}

const RESULTS = new Set(['PASS', 'FAIL', 'NOT_APPLICABLE']);
const SEVERITIES = new Set(['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL']);

// Checklist rows from a client → InspectionFinding create data. Unknown results
// count as NOT_APPLICABLE so they never inflate or deflate the score.
export function normaliseFindings(findings) {
  return (Array.isArray(findings) ? findings : []).map((f) => ({
    itemText: String(f?.itemText || '').trim(),
    result: RESULTS.has(f?.result) ? f.result : 'NOT_APPLICABLE',
    comment: f?.comment || null,
    severity: SEVERITIES.has(f?.severity) ? f.severity : null,
    photoKey: f?.photoKey || null,
    responsibleUserId: f?.responsibleUserId || null,
    dueDate: f?.dueDate ? new Date(f.dueDate) : null,
  }));
}

// CAPA priority for an action raised from a failed finding.
export function priorityForSeverity(severity) {
  return { CRITICAL: 'CRITICAL', SERIOUS: 'HIGH', MODERATE: 'MEDIUM', MINOR: 'LOW' }[severity] || 'MEDIUM';
}

export default { nextAssessmentNumber, nextInspectionNumber, riskScore, riskRating, assessRisk, tallyInspection, normaliseFindings, priorityForSeverity };
