/*
 * Insurance claims: a loss claimed on a policy, usually an accident that SHEQ
 * recorded (ServiceReport) and Compliance sent to insurance, repaired on a
 * Workshop job card.
 *
 *   DRAFT ─submit─▶ SUBMITTED ─assess─▶ UNDER_ASSESSMENT
 *                       │                     │
 *                       ├──────approve────────┤──▶ APPROVED ─settle─▶ PARTIALLY_SETTLED ─▶ SETTLED ─close─▶ CLOSED
 *                       └──reject / withdraw──┘──▶ REJECTED | WITHDRAWN                (close any time after approval:
 *                                                                                         what is unpaid is written off)
 *
 * The money is kept apart: the repair cost (the job card's), the excess, the
 * insurer's approved compensation, the company's share (repair cost less what
 * the insurer pays), settlements and what is still owed. In the books
 * (insurance/accounting.js) the repairer's bill goes to accident repairs and
 * insurance excess, the approved compensation to claims receivable / recoveries,
 * and settlements clear the receivable into the bank. Each posting is keyed to
 * its claim, bill or settlement, so nothing posts twice.
 *
 * A rejected or withdrawn claim hands the repair back to the company: the job
 * card's cost responsibility becomes COMPANY and it is billed and costed as
 * any other repair.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { companyUsers } from '../approvals/chain.service.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { assertPeriodOpen } from '../finance/guards.js';
import { FINANCE_RECORD_ROLES } from '../finance/constants.js';
import { CLAIM_NOT_PAID, claimFigures } from './accounting.js';

export const CLAIM_TYPES = {
  ACCIDENT_DAMAGE: 'Accident damage',
  THEFT: 'Theft',
  CARGO_LOSS: 'Cargo loss or damage',
  THIRD_PARTY: 'Third-party claim',
  FIRE: 'Fire',
  OTHER: 'Other',
};
export const CLAIM_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_ASSESSMENT', 'APPROVED', 'PARTIALLY_SETTLED', 'SETTLED', 'REJECTED', 'WITHDRAWN', 'CLOSED'];
export const CLAIM_DOC_TYPES = ['PHOTO', 'POLICE_REPORT', 'ASSESSOR_REPORT', 'QUOTATION', 'INVOICE', 'CLAIM_FORM', 'OTHER'];
const OPEN = ['DRAFT', 'SUBMITTED', 'UNDER_ASSESSMENT'];
const AWAITING_MONEY = ['APPROVED', 'PARTIALLY_SETTLED'];
const LIVE = ['DRAFT', 'SUBMITTED', 'UNDER_ASSESSMENT', 'APPROVED', 'PARTIALLY_SETTLED', 'SETTLED'];
const INSURANCE_PEOPLE = ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'];
const FOLLOW_UP_DAYS = 14;

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const text = (v, max = 2000) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
const amountOf = (v, label, { allowZero = false } = {}) => {
  if (v == null || v === '') return null;
  const n = round2(v);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw ApiError.badRequest(`Enter a valid ${label}`);
  return n;
};
const dateOf = (v, label) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`Enter a valid ${label}`);
  return d;
};
const isFinanceUser = (u) => FINANCE_RECORD_ROLES.includes(u?.role);

async function nextNumber(date = new Date()) {
  const stem = `CLM-${new Date(date).getUTCFullYear()}-`;
  const last = await prisma.insuranceClaim.findFirst({ where: { number: { startsWith: stem } }, orderBy: { number: 'desc' }, select: { number: true } });
  const seq = last ? Number(last.number.slice(stem.length)) + 1 : 1;
  return `${stem}${String(Number.isFinite(seq) ? seq : 1).padStart(5, '0')}`;
}

async function loadClaim(id) {
  const c = await prisma.insuranceClaim.findUnique({ where: { id: String(id) }, include: { settlements: { orderBy: { receivedAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } }, documents: { orderBy: { createdAt: 'asc' } } } });
  if (!c || c.deletedAt) throw ApiError.notFound('Claim not found');
  return c;
}

async function addEvent(client, claim, action, { from = null, to = null, user = null, comment = null } = {}) {
  return client.insuranceClaimEvent.create({ data: { claimId: claim.id, action, fromStatus: from, toStatus: to, userId: user?.id || null, comment: comment ? String(comment).slice(0, 2000) : null } });
}

async function tellPeople(companyId, roles, n, except = null) {
  const people = await companyUsers(companyId, roles.filter((r) => r !== 'SUPER_ADMIN')).catch(() => []);
  for (const u of people) if (u.id !== except) await notify({ userId: u.id, type: 'SYSTEM', ...n }).catch(() => null);
}

/** Move a claim from one of `from` to `to` only if nobody moved it first. */
async function move(client, claim, from, to, data = {}) {
  const ok = await client.insuranceClaim.updateMany({ where: { id: claim.id, status: { in: from }, deletedAt: null }, data: { status: to, ...data } });
  if (!ok.count) throw ApiError.conflict('Someone else changed this claim just now; refresh and try again');
}

/**
 * The policy a claim is made on: the one named (by id, policy number or our
 * reference), else the policy that covered the truck or trailer on the day.
 */
export async function findPolicyFor(companyId, { policyId = null, policyRef = null, vehicleId = null, trailerId = null, date = new Date() } = {}) {
  if (policyId) {
    const p = await prisma.insurancePolicy.findFirst({ where: { id: String(policyId), companyId, deletedAt: null } });
    if (!p) throw ApiError.badRequest('Policy not found in this company');
    return p;
  }
  const ref = text(policyRef, 120);
  if (ref) {
    const p = await prisma.insurancePolicy.findFirst({ where: { companyId, deletedAt: null, OR: [{ policyNumber: ref }, { reference: ref }] } });
    if (p) return p;
  }
  if (!vehicleId && !trailerId) return null;
  const on = new Date(date || Date.now());
  const assets = await prisma.insurancePolicyAsset.findMany({
    where: { ...(vehicleId ? { vehicleId } : { trailerId }), OR: [{ removedAt: null }, { removedAt: { gt: on } }], policy: { companyId, deletedAt: null, status: { in: ['ACTIVE', 'EXPIRED', 'RENEWED', 'CANCELLED'] }, startDate: { lte: on }, endDate: { gte: on } } },
    include: { policy: true },
  });
  const covering = assets.map((a) => a.policy).filter((p) => !(p.status === 'CANCELLED' && p.cancelledAt && new Date(p.cancelledAt) <= on));
  return covering.sort((a, b) => Number(b.policyType === 'MOTOR_COMPREHENSIVE') - Number(a.policyType === 'MOTOR_COMPREHENSIVE'))[0] || null;
}

/** A live claim on this incident or job card, if any. */
async function liveClaimOn({ serviceReportId = null, workshopJobId = null }, except = null) {
  const or = [...(serviceReportId ? [{ serviceReportId }] : []), ...(workshopJobId ? [{ workshopJobId }] : [])];
  if (!or.length) return null;
  return prisma.insuranceClaim.findFirst({ where: { OR: or, deletedAt: null, status: { in: LIVE }, ...(except ? { id: { not: except } } : {}) } });
}

/** A job card on an insurance claim is the insurer's repair (until the claim fails). */
async function markJobInsured(job, claim) {
  if (!job) return;
  const data = {};
  if (job.costResponsibility !== 'INSURANCE') data.costResponsibility = 'INSURANCE';
  if (!job.insuranceClaimRef) data.insuranceClaimRef = claim.insurerClaimRef || claim.number;
  if (Object.keys(data).length) await prisma.workshopJob.update({ where: { id: job.id }, data }).catch((err) => logger.warn({ err: err.message, job: job.id }, 'Job card not marked as insured'));
}

/** The claim failed: the company pays for the repair after all. */
async function handJobBack(claim, user, why) {
  if (!claim.workshopJobId) return;
  const ok = await prisma.workshopJob.updateMany({ where: { id: claim.workshopJobId, costResponsibility: 'INSURANCE' }, data: { costResponsibility: 'COMPANY' } }).catch(() => ({ count: 0 }));
  if (ok.count) await addEvent(prisma, claim, 'JOB_TO_COMPANY', { user, comment: `Job card cost moved to the company: ${why}` }).catch(() => null);
}

/* ── Create and edit ───────────────────────────────────────────────────── */

export async function createClaim(companyId, b, user, { quiet = false } = {}) {
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const claimType = String(b.claimType || 'ACCIDENT_DAMAGE').toUpperCase();
  if (!CLAIM_TYPES[claimType]) throw ApiError.badRequest(`Claim type must be one of ${Object.keys(CLAIM_TYPES).join(', ')}`);
  const report = b.serviceReportId ? await prisma.serviceReport.findFirst({ where: { id: String(b.serviceReportId), companyId } }) : null;
  if (b.serviceReportId && !report) throw ApiError.badRequest('SHEQ case not found in this company');
  let job = b.workshopJobId ? await prisma.workshopJob.findFirst({ where: { id: String(b.workshopJobId), companyId } }) : null;
  if (b.workshopJobId && !job) throw ApiError.badRequest('Job card not found in this company');
  if (!job && report) job = await prisma.workshopJob.findFirst({ where: { sourceReportId: report.id, companyId }, orderBy: { createdAt: 'desc' } });
  const existing = await liveClaimOn({ serviceReportId: report?.id, workshopJobId: job?.id });
  if (existing) throw ApiError.conflict(`Claim ${existing.number} is already open for this ${existing.workshopJobId === job?.id && job ? 'job card' : 'case'}`);

  const vehicleId = b.vehicleId || job?.vehicleId || report?.relatedVehicleId || null;
  if (vehicleId && !(await prisma.vehicle.findFirst({ where: { id: vehicleId, companyId }, select: { id: true } }))) throw ApiError.badRequest('Truck not found in this company');
  const trailerId = b.trailerId || null;
  if (trailerId && !(await prisma.trailer.findFirst({ where: { id: trailerId, companyId }, select: { id: true } }))) throw ApiError.badRequest('Trailer not found in this company');
  const incidentDate = dateOf(b.incidentDate, 'incident date') || report?.createdAt || new Date();
  const policy = await findPolicyFor(companyId, { policyId: b.policyId, policyRef: b.policyRef || report?.insurancePolicyRef, vehicleId, trailerId, date: incidentDate });
  const description = text(b.description) || report?.description || job?.description;
  if (!description) throw ApiError.badRequest('Describe what happened');
  const mode = String(b.settlementMode || 'COMPANY').toUpperCase();
  if (!['COMPANY', 'REPAIRER'].includes(mode)) throw ApiError.badRequest('Settlement mode must be COMPANY (insurer pays us) or REPAIRER (insurer pays the repairer)');

  const number = await nextNumber();
  const claim = await prisma.insuranceClaim.create({
    data: {
      companyId,
      number,
      policyId: policy?.id || null,
      policyRef: policy ? null : text(b.policyRef || report?.insurancePolicyRef, 120),
      serviceReportId: report?.id || null,
      workshopJobId: job?.id || null,
      vehicleId,
      trailerId,
      tripId: b.tripId || report?.relatedTripId || job?.sourceTripId || null,
      claimType,
      incidentDate,
      location: text(b.location, 300) || report?.location || null,
      description,
      status: 'DRAFT',
      settlementMode: mode,
      currency: String(b.currency || policy?.currency || job?.currency || 'TZS').toUpperCase(),
      estimatedLoss: amountOf(b.estimatedLoss, 'estimated loss'),
      repairCost: job ? null : amountOf(b.repairCost, 'repair cost', { allowZero: true }),
      excess: b.excess != null && b.excess !== '' ? amountOf(b.excess, 'excess', { allowZero: true }) : (policy?.deductible != null ? round2(policy.deductible) : null),
      insurerClaimRef: text(b.insurerClaimRef || report?.insuranceClaimRef, 120),
      notes: text(b.notes),
      createdById: user?.id || null,
    },
  });
  await addEvent(prisma, claim, 'CREATED', { to: 'DRAFT', user, comment: report ? `From SHEQ case ${report.reportNumber}` : null });
  await markJobInsured(job, claim);
  await logActivity({ userId: user?.id, action: 'CREATE', entity: 'InsuranceClaim', entityId: claim.id, metadata: { number, serviceReportId: report?.id, workshopJobId: job?.id } }).catch(() => null);
  if (!quiet && !policy) logger.info({ claim: claim.id }, 'Claim drafted without a policy on the system');
  return claimDetail(claim.id);
}

/**
 * Compliance sent a SHEQ case's repair to insurance (sheq compliance decision):
 * draft its claim, linked to the case and the job card just raised. Never
 * fails the decision; returns null when no claim could be drafted.
 */
export async function claimFromSheqDecision(report, job, user, { policyRef = null, claimRef = null, notes = null } = {}) {
  try {
    const open = await liveClaimOn({ serviceReportId: report.id, workshopJobId: job?.id });
    if (open) return open;
    return await createClaim(report.companyId, {
      serviceReportId: report.id, workshopJobId: job?.id || null, policyRef, insurerClaimRef: claimRef, notes,
      claimType: 'ACCIDENT_DAMAGE', incidentDate: report.createdAt,
    }, user, { quiet: true });
  } catch (err) {
    logger.warn({ err: err.message, report: report.id }, 'Insurance claim not drafted from the SHEQ decision');
    return null;
  }
}

export async function updateClaim(id, b, user) {
  const c = await loadClaim(id);
  if (!OPEN.includes(c.status) && c.status !== 'APPROVED') throw ApiError.conflict('This claim can no longer be edited');
  const data = {};
  if (b.description !== undefined) { data.description = text(b.description); if (!data.description) throw ApiError.badRequest('Describe what happened'); }
  if (b.location !== undefined) data.location = text(b.location, 300);
  if (b.notes !== undefined) data.notes = text(b.notes);
  if (b.insurerClaimRef !== undefined) data.insurerClaimRef = text(b.insurerClaimRef, 120);
  if (OPEN.includes(c.status)) {
    if (b.claimType !== undefined) {
      const t = String(b.claimType).toUpperCase();
      if (!CLAIM_TYPES[t]) throw ApiError.badRequest('Unknown claim type');
      data.claimType = t;
    }
    if (b.incidentDate !== undefined) data.incidentDate = dateOf(b.incidentDate, 'incident date') || c.incidentDate;
    if (b.estimatedLoss !== undefined) data.estimatedLoss = amountOf(b.estimatedLoss, 'estimated loss');
    if (b.repairCost !== undefined && !c.workshopJobId) data.repairCost = amountOf(b.repairCost, 'repair cost', { allowZero: true });
    if (b.excess !== undefined) data.excess = amountOf(b.excess, 'excess', { allowZero: true });
    if (b.settlementMode !== undefined) {
      const m = String(b.settlementMode).toUpperCase();
      if (!['COMPANY', 'REPAIRER'].includes(m)) throw ApiError.badRequest('Settlement mode must be COMPANY or REPAIRER');
      data.settlementMode = m;
    }
    if (b.policyId !== undefined || b.policyRef !== undefined) {
      const p = b.policyId ? await findPolicyFor(c.companyId, { policyId: b.policyId }) : null;
      data.policyId = p?.id || null;
      data.policyRef = p ? null : text(b.policyRef, 120);
      if (p && data.excess === undefined && c.excess == null && p.deductible != null) data.excess = round2(p.deductible);
      if (p) data.currency = p.currency;
    }
  }
  if (!Object.keys(data).length) return claimDetail(c.id);
  await prisma.insuranceClaim.update({ where: { id: c.id }, data });
  await addEvent(prisma, c, 'UPDATED', { user, comment: `Changed: ${Object.keys(data).join(', ')}` });
  return claimDetail(c.id);
}

/* ── The insurer's process ─────────────────────────────────────────────── */

export async function submitClaim(id, user, b = {}) {
  const c = await loadClaim(id);
  if (c.status !== 'DRAFT') throw ApiError.conflict('Only a draft claim can be submitted');
  if (!c.policyId && !c.policyRef) throw ApiError.badRequest('Choose the policy the claim is made on (or give its number)');
  const submittedAt = dateOf(b.submittedAt, 'submission date') || new Date();
  const ref = text(b.insurerClaimRef, 120);
  await move(prisma, c, ['DRAFT'], 'SUBMITTED', { submittedAt, ...(ref ? { insurerClaimRef: ref } : {}) });
  await addEvent(prisma, c, 'SUBMITTED', { from: 'DRAFT', to: 'SUBMITTED', user, comment: ref ? `Insurer's claim reference ${ref}` : text(b.comment) });
  return claimDetail(c.id);
}

export async function recordAssessment(id, b, user) {
  const c = await loadClaim(id);
  if (!['SUBMITTED', 'UNDER_ASSESSMENT'].includes(c.status)) throw ApiError.conflict('Record the assessment once the claim is with the insurer');
  const data = {
    assessorName: text(b.assessorName, 200) ?? c.assessorName,
    assessmentDate: dateOf(b.assessmentDate, 'assessment date') || c.assessmentDate || new Date(),
    assessedAmount: b.assessedAmount !== undefined ? amountOf(b.assessedAmount, 'assessed amount', { allowZero: true }) : c.assessedAmount,
    assessmentNotes: b.assessmentNotes !== undefined ? text(b.assessmentNotes) : c.assessmentNotes,
  };
  await move(prisma, c, ['SUBMITTED', 'UNDER_ASSESSMENT'], 'UNDER_ASSESSMENT', data);
  await addEvent(prisma, c, 'ASSESSED', { from: c.status, to: 'UNDER_ASSESSMENT', user, comment: [data.assessorName && `Assessor ${data.assessorName}`, data.assessedAmount != null && `assessed at ${money(data.assessedAmount, c.currency)}`, data.assessmentNotes].filter(Boolean).join(' · ') || null });
  return claimDetail(c.id);
}

/**
 * The insurer approved compensation. Can be revised while nothing has been
 * received; it is then owed to the company (settlement mode COMPANY).
 */
export async function approveClaim(id, b, user) {
  const c = await loadClaim(id);
  const revising = c.status === 'APPROVED';
  if (['PARTIALLY_SETTLED', 'SETTLED'].includes(c.status)) throw ApiError.conflict('Money has been received on this claim; its approved amount can no longer change');
  if (!['SUBMITTED', 'UNDER_ASSESSMENT', 'APPROVED'].includes(c.status)) throw ApiError.conflict('Only a claim with the insurer can be approved');
  if (revising && c.settlements.some((s) => s.status === 'RECORDED')) throw ApiError.conflict('Money has been received on this claim; its approved amount can no longer change');
  const approvedAmount = amountOf(b.approvedAmount, 'approved compensation');
  if (approvedAmount == null) throw ApiError.badRequest('Enter the compensation the insurer approved');
  const approvedAt = dateOf(b.approvedAt, 'approval date') || (revising ? c.approvedAt : new Date());
  if (approvedAt > new Date()) throw ApiError.badRequest('The approval date cannot be in the future');
  if (c.settlementMode === 'COMPANY') {
    await assertPeriodOpen(c.companyId, approvedAt);
    if (revising && c.approvedAt) await assertPeriodOpen(c.companyId, c.approvedAt);
  }
  const excess = b.excess !== undefined && b.excess !== '' ? amountOf(b.excess, 'excess', { allowZero: true }) : c.excess;
  await move(prisma, c, ['SUBMITTED', 'UNDER_ASSESSMENT', 'APPROVED'], 'APPROVED', { approvedAmount, approvedAt, approvedById: user.id, excess, ...(text(b.insurerClaimRef, 120) ? { insurerClaimRef: text(b.insurerClaimRef, 120) } : {}) });
  await addEvent(prisma, c, revising ? 'APPROVAL_REVISED' : 'APPROVED', { from: c.status, to: 'APPROVED', user, comment: `${money(approvedAmount, c.currency)} approved${excess != null ? `, excess ${money(excess, c.currency)}` : ''}${text(b.comment) ? ` · ${text(b.comment)}` : ''}` });
  await logActivity({ userId: user.id, action: 'APPROVE', entity: 'InsuranceClaim', entityId: c.id, metadata: { approvedAmount, revising } }).catch(() => null);
  const name = `${c.number}${c.insurerClaimRef ? ` (${c.insurerClaimRef})` : ''}`;
  await tellPeople(c.companyId, FINANCE_RECORD_ROLES, {
    severity: 'INFO',
    title: `Insurance claim approved: ${name}`,
    message: c.settlementMode === 'COMPANY'
      ? `The insurer approved ${money(approvedAmount, c.currency)}, owed to the company. Record the settlement when it arrives.`
      : `The insurer approved ${money(approvedAmount, c.currency)} and pays the repairer directly. Bill only the company's share of the repair.`,
    link: `/compliance/insurance?claim=${c.id}`,
  }, user.id);
  return claimDetail(c.id);
}

export async function rejectClaim(id, user, { reason } = {}) {
  const why = text(reason, 1000);
  if (!why || why.length < 3) throw ApiError.badRequest('Give the insurer\'s reason for rejecting the claim');
  const c = await loadClaim(id);
  if (!['SUBMITTED', 'UNDER_ASSESSMENT'].includes(c.status)) throw ApiError.conflict('Only a claim with the insurer can be rejected');
  await move(prisma, c, ['SUBMITTED', 'UNDER_ASSESSMENT'], 'REJECTED', { rejectedAt: new Date(), rejectionReason: why });
  await addEvent(prisma, c, 'REJECTED', { from: c.status, to: 'REJECTED', user, comment: why });
  await handJobBack(c, user, `claim ${c.number} rejected`);
  await tellPeople(c.companyId, [...INSURANCE_PEOPLE, ...FINANCE_RECORD_ROLES], { severity: 'WARNING', title: `Insurance claim rejected: ${c.number}`, message: `${why}. The repair is now the company's cost.`, link: `/compliance/insurance?claim=${c.id}` }, user.id);
  return claimDetail(c.id);
}

export async function withdrawClaim(id, user, { reason } = {}) {
  const why = text(reason, 1000);
  if (!why || why.length < 3) throw ApiError.badRequest('Give the reason for withdrawing the claim');
  const c = await loadClaim(id);
  if (!OPEN.includes(c.status)) throw ApiError.conflict('Only a claim the insurer has not decided can be withdrawn');
  await move(prisma, c, OPEN, 'WITHDRAWN', { closedAt: new Date(), closedById: user.id });
  await addEvent(prisma, c, 'WITHDRAWN', { from: c.status, to: 'WITHDRAWN', user, comment: why });
  await handJobBack(c, user, `claim ${c.number} withdrawn`);
  return claimDetail(c.id);
}

/* ── Money received ────────────────────────────────────────────────────── */

function statusAfter(claim, settled) {
  return settled + 0.005 >= Number(claim.approvedAmount) ? 'SETTLED' : settled > 0 ? 'PARTIALLY_SETTLED' : 'APPROVED';
}

/**
 * The insurer paid. Paid to the company (mode COMPANY) it goes into a bank or
 * cash account (Finance records it); paid to the repairer it is a record only.
 */
export async function recordSettlement(id, b, user) {
  const c = await loadClaim(id);
  if (!AWAITING_MONEY.includes(c.status)) throw ApiError.conflict('Settlements are recorded once the insurer has approved the claim');
  const amount = amountOf(b.amount, 'amount received');
  if (amount == null) throw ApiError.badRequest('Enter the amount received');
  const settled = round2(c.settlements.filter((s) => s.status === 'RECORDED').reduce((t, s) => t + Number(s.amount), 0));
  const left = round2(Number(c.approvedAmount) - settled);
  if (amount > left + 0.01) throw ApiError.badRequest(`Only ${money(left, c.currency)} of the approved ${money(c.approvedAmount, c.currency)} is still to come`);
  const receivedAt = dateOf(b.receivedAt, 'date received') || new Date();
  if (receivedAt > new Date()) throw ApiError.badRequest('The date received cannot be in the future');
  const toUs = c.settlementMode === 'COMPANY';
  if (toUs) {
    if (!isFinanceUser(user)) throw ApiError.forbidden('Finance records money received from the insurer');
    if (!b.accountId) throw ApiError.badRequest('Choose the bank or cash account the money went into');
    await assertPeriodOpen(c.companyId, receivedAt);
  }
  const reference = text(b.reference, 120);
  const total = round2(settled + amount);
  const to = statusAfter(c, total);
  const row = await prisma.$transaction(async (tx) => {
    const s = await tx.insuranceClaimSettlement.create({ data: { companyId: c.companyId, claimId: c.id, amount, receivedAt, mode: c.settlementMode, accountId: toUs ? String(b.accountId) : null, reference, recordedById: user.id } });
    if (toUs) await recordCashMovement(tx, { companyId: c.companyId, accountId: String(b.accountId), direction: 'IN', amount, currency: c.currency, txnDate: receivedAt, description: `Insurance claim ${c.number}${c.insurerClaimRef ? ` (${c.insurerClaimRef})` : ''} settlement`.slice(0, 250), reference, sourceType: 'INSURANCE_CLAIM', sourceId: s.id, userId: user.id });
    await move(tx, c, AWAITING_MONEY, to);
    await addEvent(tx, c, 'SETTLEMENT', { from: c.status, to, user, comment: `${money(amount, c.currency)} ${toUs ? 'received' : 'paid to the repairer'}${reference ? ` · ${reference}` : ''}` });
    return s;
  });
  await logActivity({ userId: user.id, action: 'SETTLEMENT', entity: 'InsuranceClaim', entityId: c.id, metadata: { settlementId: row.id, amount } }).catch(() => null);
  await tellPeople(c.companyId, INSURANCE_PEOPLE, { severity: 'SUCCESS', title: `Claim ${c.number}: ${money(amount, c.currency)} ${toUs ? 'received' : 'paid to the repairer'}`, message: to === 'SETTLED' ? 'The claim is fully settled; close it when the file is complete.' : `${money(round2(Number(c.approvedAmount) - total), c.currency)} still to come.`, link: `/compliance/insurance?claim=${c.id}` }, user.id);
  return claimDetail(c.id);
}

export async function reverseSettlement(settlementId, user, { reason } = {}) {
  const why = text(reason, 1000);
  if (!why || why.length < 3) throw ApiError.badRequest('Give the reason for reversing the settlement');
  const s = await prisma.insuranceClaimSettlement.findUnique({ where: { id: String(settlementId) } });
  if (!s) throw ApiError.notFound('Settlement not found');
  if (s.status !== 'RECORDED') throw ApiError.conflict('This settlement is already reversed');
  const c = await loadClaim(s.claimId);
  if (!['PARTIALLY_SETTLED', 'SETTLED'].includes(c.status)) throw ApiError.conflict('This claim is closed; its settlements can no longer be reversed');
  const toUs = s.mode === 'COMPANY';
  if (toUs && !isFinanceUser(user)) throw ApiError.forbidden('Finance reverses money received from the insurer');
  const now = new Date();
  if (toUs) await assertPeriodOpen(c.companyId, now);
  const left = round2(c.settlements.filter((x) => x.status === 'RECORDED' && x.id !== s.id).reduce((t, x) => t + Number(x.amount), 0));
  const to = statusAfter(c, left);
  await prisma.$transaction(async (tx) => {
    const ok = await tx.insuranceClaimSettlement.updateMany({ where: { id: s.id, status: 'RECORDED' }, data: { status: 'REVERSED', reversedAt: now, reversalReason: why } });
    if (!ok.count) throw ApiError.conflict('This settlement is already reversed');
    if (toUs) {
      const cash = await tx.finCashTransaction.findMany({ where: { sourceType: 'INSURANCE_CLAIM', sourceId: s.id } });
      for (const m of cash) await recordCashMovement(tx, { companyId: c.companyId, accountId: m.accountId, direction: 'OUT', amount: m.amount, currency: m.currency, txnDate: now, description: `Reversal · ${m.description}`.slice(0, 250), reference: m.reference, sourceType: 'REVERSAL', sourceId: m.id, userId: user.id });
    }
    await move(tx, c, ['PARTIALLY_SETTLED', 'SETTLED'], to);
    await addEvent(tx, c, 'SETTLEMENT_REVERSED', { from: c.status, to, user, comment: `${money(s.amount, c.currency)} reversed: ${why}` });
  });
  return claimDetail(c.id);
}

/**
 * Close the file. Anything the insurer approved but never paid is written off
 * (Finance does that); a claim paid in full closes with nothing to write off.
 */
export async function closeClaim(id, user, { reason } = {}) {
  const c = await loadClaim(id);
  if (!['APPROVED', 'PARTIALLY_SETTLED', 'SETTLED'].includes(c.status)) throw ApiError.conflict('Only an approved claim can be closed (withdraw a claim the insurer has not decided)');
  const settled = round2(c.settlements.filter((s) => s.status === 'RECORDED').reduce((t, s) => t + Number(s.amount), 0));
  const writeOff = c.settlementMode === 'COMPANY' ? round2(Number(c.approvedAmount) - settled) : 0;
  const why = text(reason, 1000);
  const now = new Date();
  if (Math.abs(writeOff) > 0.005) {
    if (!isFinanceUser(user)) throw ApiError.forbidden(`${money(writeOff, c.currency)} approved by the insurer is still unpaid; Finance closes a claim with money outstanding`);
    if (!why || why.length < 3) throw ApiError.badRequest(`Give the reason the remaining ${money(writeOff, c.currency)} will not be received`);
    await assertPeriodOpen(c.companyId, now);
  }
  await move(prisma, c, ['APPROVED', 'PARTIALLY_SETTLED', 'SETTLED'], 'CLOSED', { closedAt: now, closedById: user.id, writeOffAmount: Math.abs(writeOff) > 0.005 ? writeOff : null });
  await addEvent(prisma, c, 'CLOSED', { from: c.status, to: 'CLOSED', user, comment: [Math.abs(writeOff) > 0.005 && `${money(writeOff, c.currency)} written off`, why].filter(Boolean).join(' · ') || null });
  await logActivity({ userId: user.id, action: 'CLOSE', entity: 'InsuranceClaim', entityId: c.id, metadata: { writeOff } }).catch(() => null);
  return claimDetail(c.id);
}

export async function addClaimDocument(id, b, user) {
  const c = await loadClaim(id);
  const docType = String(b.docType || 'OTHER').toUpperCase();
  if (!CLAIM_DOC_TYPES.includes(docType)) throw ApiError.badRequest(`Document type must be one of ${CLAIM_DOC_TYPES.join(', ')}`);
  if (!b.fileKey && !b.fileUrl) throw ApiError.badRequest('Upload the file first');
  await prisma.insuranceClaimDocument.create({ data: { claimId: c.id, docType, fileKey: text(b.fileKey, 500), fileUrl: text(b.fileUrl, 1000), fileName: text(b.fileName, 300) || 'Document', uploadedById: user.id } });
  await addEvent(prisma, c, 'DOCUMENT', { user, comment: `${docType.replace('_', ' ').toLowerCase()}: ${text(b.fileName, 300) || 'Document'}` });
  return claimDetail(c.id);
}

/* ── Reads ─────────────────────────────────────────────────────────────── */

async function context(claims) {
  const ids = (k) => [...new Set(claims.map((c) => c[k]).filter(Boolean))];
  const [policies, vehicles, trailers, reports, jobs] = await Promise.all([
    ids('policyId').length ? prisma.insurancePolicy.findMany({ where: { id: { in: ids('policyId') } }, select: { id: true, reference: true, policyNumber: true, policyType: true, deductible: true, status: true, provider: { select: { name: true } } } }) : [],
    ids('vehicleId').length ? prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true } }) : [],
    ids('trailerId').length ? prisma.trailer.findMany({ where: { id: { in: ids('trailerId') } }, select: { id: true, registrationNumber: true } }) : [],
    ids('serviceReportId').length ? prisma.serviceReport.findMany({ where: { id: { in: ids('serviceReportId') } }, select: { id: true, reportNumber: true, status: true, severity: true, description: true, createdAt: true } }) : [],
    ids('workshopJobId').length ? prisma.workshopJob.findMany({ where: { id: { in: ids('workshopJobId') } }, select: { id: true, jobNumber: true, status: true, totalCost: true, labourCost: true, partsCost: true, currency: true, vendorId: true, costResponsibility: true, releasedAt: true, estimate: true } }) : [],
  ]);
  const by = (rows) => new Map(rows.map((r) => [r.id, r]));
  return { policy: by(policies), vehicle: by(vehicles), trailer: by(trailers), report: by(reports), job: by(jobs) };
}

function shape(c, ctx, settlements = c.settlements || []) {
  const job = ctx.job.get(c.workshopJobId) || null;
  const p = ctx.policy.get(c.policyId) || null;
  return {
    ...c,
    typeLabel: CLAIM_TYPES[c.claimType] || c.claimType,
    policy: p ? { id: p.id, reference: p.reference, policyNumber: p.policyNumber, policyType: p.policyType, provider: p.provider?.name, deductible: p.deductible, status: p.status } : null,
    vehicle: ctx.vehicle.get(c.vehicleId)?.registrationNumber || null,
    trailer: ctx.trailer.get(c.trailerId)?.registrationNumber || null,
    report: ctx.report.get(c.serviceReportId) || null,
    job,
    figures: claimFigures(c, { jobCost: job?.totalCost, settlements }),
  };
}

export async function listClaims(companyWhere, { status = null, q = null, vehicleId = null, outstanding = false } = {}) {
  const where = { ...companyWhere, deletedAt: null };
  if (status) where.status = { in: String(status).split(',').map((s) => s.trim().toUpperCase()) };
  if (vehicleId) where.vehicleId = vehicleId;
  if (outstanding) where.status = { in: AWAITING_MONEY };
  if (q) where.OR = [{ number: { contains: q, mode: 'insensitive' } }, { insurerClaimRef: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }];
  const claims = await prisma.insuranceClaim.findMany({ where, include: { settlements: true }, orderBy: { createdAt: 'desc' }, take: 300 });
  const ctx = await context(claims);
  return claims.map((c) => shape(c, ctx));
}

export async function claimDetail(id) {
  const c = await loadClaim(id);
  const ctx = await context([c]);
  const out = shape(c, ctx);
  const userIds = [...new Set([...c.events.map((e) => e.userId), ...c.settlements.map((s) => s.recordedById), c.createdById].filter(Boolean))];
  const [users, accounts, bills, vendor] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    c.settlements.some((s) => s.accountId) ? prisma.finAccount.findMany({ where: { id: { in: c.settlements.map((s) => s.accountId).filter(Boolean) } }, select: { id: true, name: true } }) : [],
    c.workshopJobId ? prisma.finSupplierBill.findMany({ where: { workshopJobId: c.workshopJobId, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { id: true, number: true, supplierName: true, amount: true, status: true, billDate: true } }) : [],
    out.job?.vendorId ? prisma.vendor.findUnique({ where: { id: out.job.vendorId }, select: { name: true } }) : null,
  ]);
  const who = new Map(users.map((u) => [u.id, `${u.firstName || ''} ${u.lastName || ''}`.trim()]));
  const acct = new Map(accounts.map((a) => [a.id, a.name]));
  return {
    ...out,
    job: out.job ? { ...out.job, vendor: vendor?.name || null, bills } : null,
    events: c.events.map((e) => ({ ...e, user: who.get(e.userId) || null })),
    settlements: c.settlements.map((s) => ({ ...s, account: acct.get(s.accountId) || null, recordedBy: who.get(s.recordedById) || null })),
    createdBy: who.get(c.createdById) || null,
  };
}

export async function claimsSummary(companyWhere) {
  const claims = await prisma.insuranceClaim.findMany({ where: { ...companyWhere, deletedAt: null, status: { notIn: ['WITHDRAWN'] } }, include: { settlements: true } });
  const ctx = await context(claims.filter((c) => c.workshopJobId));
  const sum = {};
  const add = (cur, k, v) => { if (!v) return; sum[cur] = sum[cur] || {}; sum[cur][k] = round2((sum[cur][k] || 0) + Number(v)); };
  for (const c of claims) {
    const f = claimFigures(c, { jobCost: ctx.job.get(c.workshopJobId)?.totalCost, settlements: c.settlements });
    add(c.currency, 'outstanding', f.outstanding);
    if (!CLAIM_NOT_PAID.includes(c.status)) add(c.currency, 'repairCost', f.repairCost);
    add(c.currency, 'insurer', f.insurerContribution);
    add(c.currency, 'settled', f.settled);
  }
  return {
    open: claims.filter((c) => OPEN.includes(c.status)).length,
    awaitingMoney: claims.filter((c) => AWAITING_MONEY.includes(c.status)).length,
    byCurrency: sum,
  };
}

/** SHEQ cases sent to insurance and insured job cards that have no claim yet. */
export async function claimCandidates(companyWhere) {
  const [reports, jobs, claims] = await Promise.all([
    prisma.serviceReport.findMany({ where: { ...companyWhere, complianceDecision: 'INSURANCE' }, select: { id: true, reportNumber: true, description: true, relatedVehicleId: true, insurancePolicyRef: true, insuranceClaimRef: true, complianceDecidedAt: true, createdAt: true }, orderBy: { complianceDecidedAt: 'desc' }, take: 200 }),
    prisma.workshopJob.findMany({ where: { ...companyWhere, costResponsibility: 'INSURANCE' }, select: { id: true, jobNumber: true, description: true, vehicleId: true, sourceReportId: true, totalCost: true, currency: true, status: true }, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.insuranceClaim.findMany({ where: { ...companyWhere, deletedAt: null, status: { in: LIVE } }, select: { serviceReportId: true, workshopJobId: true } }),
  ]);
  const claimedReports = new Set(claims.map((c) => c.serviceReportId).filter(Boolean));
  const claimedJobs = new Set(claims.map((c) => c.workshopJobId).filter(Boolean));
  const openReports = reports.filter((r) => !claimedReports.has(r.id));
  const reportIds = new Set(openReports.map((r) => r.id));
  return {
    reports: openReports,
    jobs: jobs.filter((j) => !claimedJobs.has(j.id) && !(j.sourceReportId && (claimedReports.has(j.sourceReportId) || reportIds.has(j.sourceReportId)))),
  };
}

/**
 * Daily: claims sitting with the insurer, or approved money not received, for
 * FOLLOW_UP_DAYS since anything happened get a reminder to chase (then again
 * every FOLLOW_UP_DAYS while nothing moves).
 */
export async function runClaimsSweep({ now = new Date() } = {}) {
  const stale = new Date(now.getTime() - FOLLOW_UP_DAYS * 864e5);
  const week = new Date(now.getTime() - 7 * 864e5);
  const claims = await prisma.insuranceClaim.findMany({
    where: { deletedAt: null, status: { in: ['SUBMITTED', 'UNDER_ASSESSMENT', ...AWAITING_MONEY] }, updatedAt: { lte: stale }, OR: [{ lastReminderAt: null }, { lastReminderAt: { lte: week } }] },
    include: { settlements: true },
    take: 500,
  });
  let reminded = 0;
  for (const c of claims) {
    const f = claimFigures(c, { settlements: c.settlements });
    const waitingMoney = AWAITING_MONEY.includes(c.status);
    const roles = waitingMoney && c.settlementMode === 'COMPANY' ? [...INSURANCE_PEOPLE, ...FINANCE_RECORD_ROLES] : INSURANCE_PEOPLE;
    await tellPeople(c.companyId, roles, {
      severity: 'WARNING',
      title: `Chase insurance claim ${c.number}${c.insurerClaimRef ? ` (${c.insurerClaimRef})` : ''}`,
      message: waitingMoney ? `${money(f.outstanding || c.approvedAmount, c.currency)} approved by the insurer is still to come.` : `With the insurer since ${day(c.submittedAt)} with no decision.`,
      link: `/compliance/insurance?claim=${c.id}`,
    });
    await prisma.insuranceClaim.updateMany({ where: { id: c.id }, data: { lastReminderAt: now } }).catch(() => null);
    reminded += 1;
  }
  return { reminded };
}
