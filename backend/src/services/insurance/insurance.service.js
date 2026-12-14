/*
 * Insurance: providers, policies and what they cover, quotations, premium
 * instalments, endorsements and renewals.
 *
 *   DRAFT ──activate──▶ ACTIVE ──(end date)──▶ EXPIRED
 *     ▲                   │  └──cancel──▶ CANCELLED
 *     └──── renew ────────┘  (the renewal goes live: the old one is RENEWED)
 *
 * A policy is drafted (from a quotation or by hand) with its assets, premium
 * and instalment plan. When it goes live its premium becomes prepaid insurance
 * (insurance/accounting.js) and, for motor cover, each truck and trailer gets
 * the policy on its compliance register. Each instalment, and each endorsement
 * that adds premium, is paid through a payment request: the same approval
 * chain (Insurance's own, if it has one), Finance queue and accounting as every
 * other payment request (services/payments).
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { companyUsers } from '../approvals/chain.service.js';
import { kindAliases, legacyComplianceKind } from '../fleet/compliance.service.js';
import { createPaymentRequest, describeRequests } from '../payments/paymentRequest.service.js';
import { FINANCE_RECORD_ROLES } from '../finance/constants.js';
import { prepaidSummary } from './prepaid.js';

export const POLICY_TYPES = {
  MOTOR_COMPREHENSIVE: 'Motor comprehensive',
  MOTOR_THIRD_PARTY: 'Motor third party',
  GOODS_IN_TRANSIT: 'Goods in transit (cargo)',
  ASSET: 'Assets & property',
  LIABILITY: 'Liability',
  OTHER: 'Other',
};
const MOTOR = new Set(['MOTOR_COMPREHENSIVE', 'MOTOR_THIRD_PARTY']);
export const ASSET_TYPES = ['VEHICLE', 'TRAILER', 'CARGO', 'ASSET'];
const DEAD = ['REJECTED', 'CANCELLED'];
const INSURANCE_PEOPLE = ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'];
const ALERT_DAYS = [60, 30, 14, 7, 0];
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const text = (v, max = 2000) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
const amountOf = (v, label, { allowZero = false, allowNegative = false } = {}) => {
  if (v == null || v === '') return null;
  const n = round2(v);
  if (!Number.isFinite(n) || (!allowNegative && n < 0) || (!allowZero && !allowNegative && n === 0)) throw ApiError.badRequest(`Enter a valid ${label}`);
  return n;
};
const dateOf = (v, label) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`Enter a valid ${label}`);
  return d;
};

/* ── Instalment plans (pure) ────────────────────────────────────────────── */

/** Equal instalments every `everyMonths` from `firstDue`; the last takes the rounding. */
export function instalmentPlan({ premium, count = 1, firstDue, everyMonths = 1 }) {
  const n = Math.max(1, Math.min(24, Math.trunc(Number(count) || 1)));
  const total = round2(premium);
  const each = round2(total / n);
  const first = new Date(firstDue);
  return Array.from({ length: n }, (_, i) => {
    const due = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i * Math.max(1, Number(everyMonths) || 1), first.getUTCDate(), 12));
    return { sequence: i + 1, dueDate: due, amount: i === n - 1 ? round2(total - each * (n - 1)) : each };
  });
}

/** Instalments sent by the form, or a plan to build; checked against the premium. */
function instalmentsFrom(b, premium, startDate) {
  if (Array.isArray(b.instalments) && b.instalments.length) {
    return b.instalments.map((x, i) => {
      const due = dateOf(x.dueDate, `due date of instalment ${i + 1}`);
      if (!due) throw ApiError.badRequest(`Instalment ${i + 1} needs a due date`);
      return { sequence: i + 1, dueDate: due, amount: amountOf(x.amount, `amount for instalment ${i + 1}`) };
    });
  }
  if (!(premium > 0)) return [];
  return instalmentPlan({ premium, count: b.instalmentCount || 1, firstDue: b.firstDue || startDate, everyMonths: b.everyMonths || 1 });
}

/* ── Providers ──────────────────────────────────────────────────────────── */

export async function listProviders(companyWhere) {
  return prisma.insuranceProvider.findMany({ where: { ...companyWhere }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
}

export async function saveProvider(companyId, input, user, id = null) {
  const name = text(input?.name, 200);
  if (!id && !name) throw ApiError.badRequest('Enter the insurer’s name');
  const data = {
    ...(name ? { name } : {}),
    contactName: text(input.contactName, 200), phone: text(input.phone, 60), email: text(input.email, 200),
    address: text(input.address, 500), notes: text(input.notes),
    ...(input.isActive != null ? { isActive: !!input.isActive } : {}),
  };
  try {
    if (id) {
      const row = await prisma.insuranceProvider.findUnique({ where: { id } });
      if (!row || row.companyId !== companyId) throw ApiError.notFound('Insurer not found');
      return await prisma.insuranceProvider.update({ where: { id }, data });
    }
    return await prisma.insuranceProvider.create({ data: { ...data, companyId, createdById: user.id } });
  } catch (err) {
    if (err?.code === 'P2002') throw ApiError.conflict('An insurer with this name already exists');
    throw err;
  }
}

/* ── Policies: create, change, go live, cancel, renew ───────────────────── */

async function nextReference(client, date = new Date()) {
  const stem = `INS-${new Date(date).getUTCFullYear()}-`;
  const last = await client.insurancePolicy.findFirst({ where: { reference: { startsWith: stem } }, orderBy: { reference: 'desc' }, select: { reference: true } });
  const seq = last ? Number(last.reference.slice(stem.length)) + 1 : 1;
  return `${stem}${String(Number.isFinite(seq) ? seq : 1).padStart(5, '0')}`;
}

async function loadPolicy(id, client = prisma) {
  const p = await client.insurancePolicy.findUnique({ where: { id: String(id) }, include: { assets: true, instalments: { orderBy: { sequence: 'asc' } }, endorsements: { orderBy: { recordedAt: 'asc' } }, provider: true } });
  if (!p || p.deletedAt) throw ApiError.notFound('Policy not found');
  return p;
}

/** Check the assets sent by the form: trucks and trailers must belong to the company. */
async function cleanAssets(companyId, assets = []) {
  const rows = (Array.isArray(assets) ? assets : []).map((a) => ({
    assetType: String(a.assetType || '').toUpperCase(), vehicleId: a.vehicleId || null, trailerId: a.trailerId || null,
    description: text(a.description, 500), sumInsured: amountOf(a.sumInsured, 'sum insured', { allowZero: true }),
  }));
  for (const a of rows) {
    if (!ASSET_TYPES.includes(a.assetType)) throw ApiError.badRequest(`Asset type must be one of ${ASSET_TYPES.join(', ')}`);
    if (a.assetType === 'VEHICLE' && !a.vehicleId) throw ApiError.badRequest('Choose the truck');
    if (a.assetType === 'TRAILER' && !a.trailerId) throw ApiError.badRequest('Choose the trailer');
    if (['CARGO', 'ASSET'].includes(a.assetType) && !a.description) throw ApiError.badRequest('Describe the cargo or asset covered');
    if (a.assetType !== 'VEHICLE') a.vehicleId = null;
    if (a.assetType !== 'TRAILER') a.trailerId = null;
  }
  const vIds = [...new Set(rows.map((a) => a.vehicleId).filter(Boolean))];
  const tIds = [...new Set(rows.map((a) => a.trailerId).filter(Boolean))];
  const [vs, ts] = await Promise.all([
    vIds.length ? prisma.vehicle.findMany({ where: { id: { in: vIds } }, select: { id: true, companyId: true } }) : [],
    tIds.length ? prisma.trailer.findMany({ where: { id: { in: tIds } }, select: { id: true, companyId: true } }) : [],
  ]);
  if (vs.length !== vIds.length || vs.some((v) => v.companyId !== companyId)) throw ApiError.badRequest('A truck chosen is not in this company');
  if (ts.length !== tIds.length || ts.some((t) => t.companyId !== companyId)) throw ApiError.badRequest('A trailer chosen is not in this company');
  return rows;
}

async function providerIn(companyId, providerId) {
  const p = providerId ? await prisma.insuranceProvider.findUnique({ where: { id: String(providerId) } }) : null;
  if (!p || p.companyId !== companyId) throw ApiError.badRequest('Choose the insurer');
  return p;
}

function coreFields(b, current = {}) {
  const policyType = String(b.policyType || current.policyType || '').toUpperCase();
  if (!POLICY_TYPES[policyType]) throw ApiError.badRequest(`Policy type must be one of ${Object.keys(POLICY_TYPES).join(', ')}`);
  const startDate = dateOf(b.startDate, 'start date') || current.startDate;
  const endDate = dateOf(b.endDate, 'end date') || current.endDate;
  if (!startDate || !endDate) throw ApiError.badRequest('Enter when the cover starts and ends');
  if (new Date(endDate) <= new Date(startDate)) throw ApiError.badRequest('The cover must end after it starts');
  const premium = b.premium !== undefined ? amountOf(b.premium, 'premium', { allowZero: true }) ?? 0 : Number(current.premium || 0);
  return {
    policyType, startDate, endDate, premium,
    scope: String(b.scope || current.scope || 'FLEET').toUpperCase() === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'FLEET',
    policyNumber: b.policyNumber !== undefined ? text(b.policyNumber, 100) : current.policyNumber ?? null,
    coverage: b.coverage !== undefined ? text(b.coverage, 4000) : current.coverage ?? null,
    conditions: b.conditions !== undefined ? text(b.conditions, 4000) : current.conditions ?? null,
    sumInsured: b.sumInsured !== undefined ? amountOf(b.sumInsured, 'sum insured', { allowZero: true }) : current.sumInsured ?? null,
    deductible: b.deductible !== undefined ? amountOf(b.deductible, 'excess', { allowZero: true }) : current.deductible ?? null,
    deductibleNote: b.deductibleNote !== undefined ? text(b.deductibleNote, 500) : current.deductibleNote ?? null,
    currency: String(b.currency || current.currency || 'TZS').toUpperCase().slice(0, 3),
    notes: b.notes !== undefined ? text(b.notes, 4000) : current.notes ?? null,
    ...(b.fileKey !== undefined || b.fileUrl !== undefined ? { fileKey: b.fileKey || null, fileUrl: b.fileUrl || null, fileName: text(b.fileName, 200) } : {}),
  };
}

export async function createPolicy(companyId, b, user, { renewedFromId = null } = {}) {
  if (!companyId) throw ApiError.badRequest('Choose a company');
  const provider = await providerIn(companyId, b.providerId);
  const core = coreFields(b);
  const assets = await cleanAssets(companyId, b.assets);
  const instalments = instalmentsFrom(b, core.premium, core.startDate);
  const row = await prisma.$transaction(async (tx) => {
    let created = null;
    for (let i = 0; i < 4 && !created; i += 1) {
      try {
        created = await tx.insurancePolicy.create({ data: {
          ...core, companyId, providerId: provider.id, reference: await nextReference(tx), status: 'DRAFT',
          paymentPlan: instalments.length > 1 ? 'INSTALMENTS' : 'SINGLE', renewedFromId, createdById: user.id,
        } });
      } catch (err) { if (err?.code !== 'P2002') throw err; }
    }
    if (!created) throw ApiError.conflict('Could not number the policy; try again');
    if (assets.length) await tx.insurancePolicyAsset.createMany({ data: assets.map((a) => ({ ...a, policyId: created.id })) });
    if (instalments.length) await tx.insuranceInstalment.createMany({ data: instalments.map((x) => ({ ...x, companyId, policyId: created.id })) });
    return created;
  });
  await logActivity({ userId: user.id, action: 'CREATE', entity: 'InsurancePolicy', entityId: row.id, metadata: { reference: row.reference, renewedFromId } }).catch(() => null);
  return loadPolicy(row.id);
}

/** A draft can change in full; a live policy only its number, wording, notes and file (premium and assets change by endorsement). */
export async function updatePolicy(id, b, user) {
  const p = await loadPolicy(id);
  if (p.status === 'DRAFT') {
    const provider = b.providerId ? await providerIn(p.companyId, b.providerId) : p.provider;
    const core = coreFields(b, p);
    const assets = b.assets !== undefined ? await cleanAssets(p.companyId, b.assets) : null;
    const replanned = b.instalments !== undefined || b.instalmentCount !== undefined || b.premium !== undefined;
    const instalments = replanned ? instalmentsFrom({ ...b, instalmentCount: b.instalmentCount ?? (p.instalments.length || 1) }, core.premium, core.startDate) : null;
    await prisma.$transaction(async (tx) => {
      await tx.insurancePolicy.update({ where: { id: p.id }, data: { ...core, providerId: provider.id, ...(instalments ? { paymentPlan: instalments.length > 1 ? 'INSTALMENTS' : 'SINGLE' } : {}) } });
      if (assets) {
        await tx.insurancePolicyAsset.deleteMany({ where: { policyId: p.id } });
        if (assets.length) await tx.insurancePolicyAsset.createMany({ data: assets.map((a) => ({ ...a, policyId: p.id })) });
      }
      if (instalments) {
        await tx.insuranceInstalment.deleteMany({ where: { policyId: p.id } });
        if (instalments.length) await tx.insuranceInstalment.createMany({ data: instalments.map((x) => ({ ...x, companyId: p.companyId, policyId: p.id })) });
      }
    });
  } else {
    const data = {};
    for (const k of ['policyNumber', 'coverage', 'conditions', 'notes', 'deductibleNote']) if (b[k] !== undefined) data[k] = text(b[k], k === 'policyNumber' ? 100 : 4000);
    if (b.fileKey !== undefined || b.fileUrl !== undefined) Object.assign(data, { fileKey: b.fileKey || null, fileUrl: b.fileUrl || null, fileName: text(b.fileName, 200) });
    const locked = ['premium', 'startDate', 'endDate', 'assets', 'instalments', 'providerId', 'currency'].filter((k) => b[k] !== undefined && String(b[k]) !== String(p[k] ?? ''));
    if (locked.length && !Object.keys(data).length) throw ApiError.conflict('A live policy’s premium, cover dates and assets change by endorsement');
    if (Object.keys(data).length) await prisma.insurancePolicy.update({ where: { id: p.id }, data });
  }
  await logActivity({ userId: user.id, action: 'UPDATE', entity: 'InsurancePolicy', entityId: p.id }).catch(() => null);
  return loadPolicy(p.id);
}

export async function deleteDraft(id, user) {
  const p = await loadPolicy(id);
  if (p.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be deleted; cancel a live policy instead');
  await prisma.insurancePolicy.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
  await logActivity({ userId: user.id, action: 'DELETE', entity: 'InsurancePolicy', entityId: p.id }).catch(() => null);
  return { id: p.id };
}

/** Put a live motor policy on each truck's and trailer's compliance register (replacing the current insurance record). */
async function registerCover(policy, asset, user) {
  const ownerType = asset.assetType === 'VEHICLE' ? 'VEHICLE' : 'TRAILER';
  const idField = ownerType === 'VEHICLE' ? 'vehicleId' : 'trailerId';
  const ownerId = asset[idField];
  const requirement = await prisma.fleetComplianceRequirement.findFirst({ where: { companyId: policy.companyId, ownerType, typeCode: 'INSURANCE', isActive: true } }).catch(() => null);
  // A Compliance Manager who puts the policy live has checked it; anyone else's entry waits for verification.
  const verified = ['COMPLIANCE_MANAGER', 'SUPER_ADMIN'].includes(user.role);
  const doc = await prisma.$transaction(async (tx) => {
    if (ownerType === 'VEHICLE') await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${ownerId} FOR UPDATE`;
    else await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${ownerId} FOR UPDATE`;
    await tx.complianceDocument.updateMany({ where: { companyId: policy.companyId, ownerType, [idField]: ownerId, typeCode: { in: kindAliases('INSURANCE') }, isCurrent: true }, data: { isCurrent: false } });
    return tx.complianceDocument.create({ data: {
      companyId: policy.companyId, ownerType, [idField]: ownerId, kind: legacyComplianceKind('INSURANCE'), typeCode: 'INSURANCE',
      number: policy.policyNumber || policy.reference, issueDate: policy.startDate, expiryDate: policy.endDate,
      blocksTrip: !!requirement?.blocksTrip, remarks: `${POLICY_TYPES[policy.policyType]} with ${policy.provider?.name || 'the insurer'} (${policy.reference})`,
      fileKey: policy.fileKey || null, fileUrl: policy.fileUrl || null, fileName: policy.fileName || null,
      isCurrent: true, verificationStatus: verified ? 'VERIFIED' : 'PENDING', verifiedById: verified ? user.id : null, verifiedAt: verified ? new Date() : null,
      createdById: user.id,
    } });
  });
  await prisma.insurancePolicyAsset.update({ where: { id: asset.id }, data: { complianceDocumentId: doc.id } });
  await logActivity({ userId: user.id, action: 'CREATE', entity: 'ComplianceDocument', entityId: doc.id, metadata: { ownerType, ownerId, typeCode: 'INSURANCE', insurancePolicyId: policy.id } }).catch(() => null);
  return doc;
}

async function tellPeople(companyId, roles, n, except = null) {
  const people = await companyUsers(companyId, roles.filter((r) => r !== 'SUPER_ADMIN')).catch(() => []);
  for (const u of people) if (u.id !== except) await notify({ userId: u.id, type: 'SYSTEM', ...n }).catch(() => null);
}

export async function activatePolicy(id, user) {
  const p = await loadPolicy(id);
  if (p.status !== 'DRAFT') throw ApiError.conflict('Only a draft can go live');
  if (!(Number(p.premium) > 0)) throw ApiError.badRequest('Enter the premium before the policy goes live');
  const live = p.assets.filter((a) => !a.removedAt);
  if (!live.length) throw ApiError.badRequest('Add what the policy covers (trucks, trailers, cargo or assets)');
  if (!p.instalments.length) throw ApiError.badRequest('Set how the premium is paid (one payment or instalments)');
  const planned = round2(p.instalments.reduce((s, i) => s + Number(i.amount), 0));
  if (Math.abs(planned - Number(p.premium)) > 0.01) throw ApiError.badRequest(`The instalments add up to ${money(planned, p.currency)}, not the premium of ${money(p.premium, p.currency)}`);
  const now = new Date();
  const ok = await prisma.insurancePolicy.updateMany({ where: { id: p.id, status: 'DRAFT' }, data: { status: 'ACTIVE', activatedAt: now, activatedById: user.id } });
  if (!ok.count) throw ApiError.conflict('Someone else changed this policy just now; refresh and try again');
  if (p.renewedFromId) await prisma.insurancePolicy.updateMany({ where: { id: p.renewedFromId, status: { in: ['ACTIVE', 'EXPIRED'] } }, data: { status: 'RENEWED' } });
  const registered = [];
  if (MOTOR.has(p.policyType)) {
    for (const a of live.filter((x) => ['VEHICLE', 'TRAILER'].includes(x.assetType))) {
      registered.push(await registerCover(p, a, user).catch((err) => { logger.warn({ err: err.message, policy: p.id }, 'Insurance cover not registered on compliance'); return null; }));
    }
  }
  await logActivity({ userId: user.id, action: 'ACTIVATE', entity: 'InsurancePolicy', entityId: p.id, metadata: { premium: Number(p.premium), currency: p.currency } }).catch(() => null);
  const link = `/compliance/insurance?policy=${p.id}`;
  const name = `${p.provider.name} ${p.policyNumber || p.reference}`;
  await tellPeople(p.companyId, FINANCE_RECORD_ROLES, { severity: 'INFO', title: `Insurance premium committed: ${name}`, message: `${POLICY_TYPES[p.policyType]} · ${money(p.premium, p.currency)} in ${p.instalments.length} instalment(s), cover ${day(p.startDate)} to ${day(p.endDate)}. Booked as prepaid insurance, spread monthly.`, link: '/finance/payment-requests' }, user.id);
  const pending = registered.filter((d) => d && d.verificationStatus === 'PENDING').length;
  if (pending) await tellPeople(p.companyId, ['COMPLIANCE_MANAGER'], { severity: 'ACTION_REQUIRED', title: `Verify insurance on ${pending} truck(s)/trailer(s)`, message: `${name} is live; its insurance records wait for verification.`, link }, user.id);
  return { policy: await loadPolicy(p.id), registered: registered.filter(Boolean).length, pendingVerification: pending };
}

export async function cancelPolicy(id, user, { reason, date = null } = {}) {
  const p = await loadPolicy(id);
  if (p.status !== 'ACTIVE') throw ApiError.conflict('Only a live policy can be cancelled');
  const why = text(reason, 1000);
  if (!why || why.length < 3) throw ApiError.badRequest('Give the reason for cancelling');
  const when = dateOf(date, 'cancellation date') || new Date();
  if (when > new Date(Date.now() + 864e5)) throw ApiError.badRequest('The cancellation date cannot be in the future');
  if (when < new Date(p.activatedAt)) throw ApiError.badRequest('The cancellation date cannot be before the policy went live');
  await prisma.insurancePolicy.update({ where: { id: p.id }, data: { status: 'CANCELLED', cancelledAt: when, cancelledById: user.id, cancelReason: why } });
  await logActivity({ userId: user.id, action: 'CANCEL', entity: 'InsurancePolicy', entityId: p.id, metadata: { reason: why } }).catch(() => null);
  const ids = p.instalments.map((i) => i.paymentRequestId).filter(Boolean);
  const open = ids.length ? await prisma.paymentRequest.findMany({ where: { id: { in: ids }, status: { in: ['SUBMITTED', 'RETURNED', 'APPROVED', 'READY_FOR_PAYMENT'] } }, select: { number: true } }) : [];
  await tellPeople(p.companyId, FINANCE_RECORD_ROLES, { severity: 'WARNING', title: `Insurance policy cancelled: ${p.provider.name} ${p.policyNumber || p.reference}`, message: `Cancelled from ${day(when)}: ${why}. The rest of the prepaid premium is expensed then.${open.length ? ` Open payment requests ${open.map((o) => o.number).join(', ')} may need cancelling.` : ''}`, link: '/finance/payment-requests' }, user.id);
  return { policy: await loadPolicy(p.id), openRequests: open.map((o) => o.number) };
}

/** A draft renewal: same insurer, cover and plan, starting when the current cover ends. */
export async function renewPolicy(id, user) {
  const p = await loadPolicy(id);
  if (!['ACTIVE', 'EXPIRED'].includes(p.status)) throw ApiError.conflict('Only a live or expired policy can be renewed');
  const existing = await prisma.insurancePolicy.findFirst({ where: { renewedFromId: p.id, deletedAt: null, status: { in: ['DRAFT', 'ACTIVE'] } }, select: { reference: true } });
  if (existing) throw ApiError.conflict(`${existing.reference} already renews this policy`);
  const length = new Date(p.endDate) - new Date(p.startDate);
  const start = new Date(p.endDate);
  const shift = (d) => new Date(new Date(d).getTime() + length);
  return createPolicy(p.companyId, {
    providerId: p.providerId, policyType: p.policyType, scope: p.scope, coverage: p.coverage, conditions: p.conditions,
    sumInsured: p.sumInsured, premium: Number(p.premium), deductible: p.deductible, deductibleNote: p.deductibleNote, currency: p.currency,
    startDate: start, endDate: shift(p.endDate),
    assets: p.assets.filter((a) => !a.removedAt).map((a) => ({ assetType: a.assetType, vehicleId: a.vehicleId, trailerId: a.trailerId, description: a.description, sumInsured: a.sumInsured })),
    instalments: p.instalments.map((i) => ({ dueDate: shift(i.dueDate), amount: Number(i.amount) })),
    notes: `Renewal of ${p.reference}`,
  }, user, { renewedFromId: p.id });
}

/* ── Quotations ─────────────────────────────────────────────────────────── */

export async function addQuotation(policyId, b, user) {
  const p = await loadPolicy(policyId);
  if (p.status !== 'DRAFT') throw ApiError.conflict('Quotations are compared on a draft (a new policy or a renewal)');
  const provider = await providerIn(p.companyId, b.providerId);
  return prisma.insuranceQuotation.create({ data: {
    companyId: p.companyId, policyId: p.id, providerId: provider.id, premium: amountOf(b.premium, 'premium'),
    currency: String(b.currency || p.currency || 'TZS').toUpperCase().slice(0, 3),
    deductible: amountOf(b.deductible, 'excess', { allowZero: true }), coverage: text(b.coverage, 4000), validUntil: dateOf(b.validUntil, 'valid-until date'),
    fileKey: b.fileKey || null, fileUrl: b.fileUrl || null, fileName: text(b.fileName, 200), notes: text(b.notes), status: 'RECEIVED', createdById: user.id,
  } });
}

/** Accept a quotation: the draft takes its insurer, premium, excess and cover; the others are declined. */
export async function decideQuotation(id, decision, user) {
  const q = await prisma.insuranceQuotation.findUnique({ where: { id: String(id) } });
  if (!q || !q.policyId) throw ApiError.notFound('Quotation not found');
  const p = await loadPolicy(q.policyId);
  if (p.status !== 'DRAFT') throw ApiError.conflict('The policy is no longer a draft');
  if (decision === 'DECLINED') return prisma.insuranceQuotation.update({ where: { id: q.id }, data: { status: 'DECLINED' } });
  if (decision !== 'ACCEPTED') throw ApiError.badRequest('Accept or decline the quotation');
  const premium = Number(q.premium);
  const count = p.instalments.length || 1;
  const plan = p.instalments.length
    ? instalmentPlan({ premium, count, firstDue: p.instalments[0].dueDate, everyMonths: count > 1 ? Math.max(1, Math.round((new Date(p.instalments[1].dueDate) - new Date(p.instalments[0].dueDate)) / (30.44 * 864e5))) : 1 })
    : instalmentPlan({ premium, count: 1, firstDue: p.startDate });
  await prisma.$transaction(async (tx) => {
    await tx.insuranceQuotation.updateMany({ where: { policyId: p.id, id: { not: q.id }, status: 'RECEIVED' }, data: { status: 'DECLINED' } });
    await tx.insuranceQuotation.update({ where: { id: q.id }, data: { status: 'ACCEPTED' } });
    await tx.insurancePolicy.update({ where: { id: p.id }, data: { providerId: q.providerId, premium, currency: q.currency, ...(q.deductible != null ? { deductible: q.deductible } : {}), ...(q.coverage ? { coverage: q.coverage } : {}) } });
    await tx.insuranceInstalment.deleteMany({ where: { policyId: p.id } });
    await tx.insuranceInstalment.createMany({ data: plan.map((x) => ({ ...x, companyId: p.companyId, policyId: p.id })) });
  });
  await logActivity({ userId: user.id, action: 'ACCEPT_QUOTATION', entity: 'InsurancePolicy', entityId: p.id, metadata: { quotationId: q.id, premium } }).catch(() => null);
  return loadPolicy(p.id);
}

/* ── Paying the premium: instalments and endorsements ───────────────────── */

async function liveRequest(paymentRequestId) {
  if (!paymentRequestId) return null;
  const r = await prisma.paymentRequest.findUnique({ where: { id: paymentRequestId }, select: { id: true, number: true, status: true } });
  return r && !DEAD.includes(r.status) ? r : null;
}

async function raisePremiumRequest({ p, sourceType, sourceId, previousRequestId, amount, dueDate, description, label, user, opts }) {
  return createPaymentRequest({
    companyId: p.companyId, category: 'INSURANCE_POLICY',
    source: { type: sourceType, id: sourceId, label, department: 'INSURANCE' },
    description, justification: text(opts.justification), amount, currency: p.currency, dueDate,
    payee: text(opts.payee, 200) || p.provider.name, isEmergency: opts.isEmergency === true,
    documents: Array.isArray(opts.documents) ? opts.documents : [], actor: user,
    // One live request per instalment, even if the button is pressed twice.
    idempotencyKey: `${sourceType}:${sourceId}:${previousRequestId || 'first'}`,
  }).catch((err) => {
    if (err?.code === 'P2002') throw ApiError.conflict('A payment request was just raised for this; refresh');
    throw err;
  });
}

export async function requestInstalmentPayment(instalmentId, user, opts = {}) {
  const inst = await prisma.insuranceInstalment.findUnique({ where: { id: String(instalmentId) } });
  if (!inst) throw ApiError.notFound('Instalment not found');
  const p = await loadPolicy(inst.policyId);
  if (p.status !== 'ACTIVE') throw ApiError.conflict('Instalments are requested once the policy is live');
  const live = await liveRequest(inst.paymentRequestId);
  if (live) throw ApiError.conflict(`${live.number} is already raised for this instalment`);
  const request = await raisePremiumRequest({
    p, sourceType: 'INSURANCE_INSTALMENT', sourceId: inst.id, previousRequestId: inst.paymentRequestId, amount: Number(inst.amount), dueDate: inst.dueDate,
    description: `Insurance premium · instalment ${inst.sequence} of ${p.instalments.length}`,
    label: `${p.provider.name} · ${p.policyNumber || p.reference} · ${POLICY_TYPES[p.policyType]}`, user, opts,
  });
  await prisma.insuranceInstalment.update({ where: { id: inst.id }, data: { paymentRequestId: request.id } });
  return request;
}

export async function addEndorsement(policyId, b, user) {
  const p = await loadPolicy(policyId);
  if (p.status !== 'ACTIVE') throw ApiError.conflict('Endorsements change a live policy');
  const description = text(b.description, 2000);
  if (!description) throw ApiError.badRequest('Say what the endorsement changes');
  const effectiveDate = dateOf(b.effectiveDate, 'effective date') || new Date();
  if (effectiveDate < new Date(p.startDate) || effectiveDate >= new Date(p.endDate)) throw ApiError.badRequest('The endorsement must take effect within the cover');
  const premiumChange = amountOf(b.premiumChange, 'premium change', { allowNegative: true }) || 0;
  const add = await cleanAssets(p.companyId, b.addAssets);
  const removeIds = (Array.isArray(b.removeAssetIds) ? b.removeAssetIds : []).map(String);
  const removable = new Set(p.assets.filter((a) => !a.removedAt).map((a) => a.id));
  if (removeIds.some((x) => !removable.has(x))) throw ApiError.badRequest('An asset to remove is not on this policy');
  const e = await prisma.$transaction(async (tx) => {
    const row = await tx.insuranceEndorsement.create({ data: { companyId: p.companyId, policyId: p.id, number: text(b.number, 100), effectiveDate, description, premiumChange, createdById: user.id } });
    if (add.length) await tx.insurancePolicyAsset.createMany({ data: add.map((a) => ({ ...a, policyId: p.id, addedByEndorsementId: row.id })) });
    if (removeIds.length) await tx.insurancePolicyAsset.updateMany({ where: { id: { in: removeIds } }, data: { removedAt: effectiveDate, removedByEndorsementId: row.id } });
    return row;
  });
  if (MOTOR.has(p.policyType) && add.length) {
    const fresh = await prisma.insurancePolicyAsset.findMany({ where: { addedByEndorsementId: e.id, assetType: { in: ['VEHICLE', 'TRAILER'] } } });
    for (const a of fresh) await registerCover(p, a, user).catch((err) => logger.warn({ err: err.message }, 'Endorsed cover not registered on compliance'));
  }
  await logActivity({ userId: user.id, action: 'ENDORSE', entity: 'InsurancePolicy', entityId: p.id, metadata: { endorsementId: e.id, premiumChange, added: add.length, removed: removeIds.length } }).catch(() => null);
  if (premiumChange) {
    await tellPeople(p.companyId, FINANCE_RECORD_ROLES, { severity: 'INFO', title: `Insurance endorsement: ${p.provider.name} ${p.policyNumber || p.reference}`, message: `${description} · premium ${premiumChange > 0 ? 'up' : 'down'} ${money(Math.abs(premiumChange), p.currency)} from ${day(effectiveDate)}.`, link: '/finance/payment-requests' }, user.id);
  }
  return e;
}

export async function requestEndorsementPayment(endorsementId, user, opts = {}) {
  const e = await prisma.insuranceEndorsement.findUnique({ where: { id: String(endorsementId) } });
  if (!e) throw ApiError.notFound('Endorsement not found');
  if (!(Number(e.premiumChange) > 0)) throw ApiError.badRequest('Only an endorsement that adds premium is paid');
  const p = await loadPolicy(e.policyId);
  if (p.status !== 'ACTIVE') throw ApiError.conflict('The policy is not live');
  const live = await liveRequest(e.paymentRequestId);
  if (live) throw ApiError.conflict(`${live.number} is already raised for this endorsement`);
  const request = await raisePremiumRequest({
    p, sourceType: 'INSURANCE_ENDORSEMENT', sourceId: e.id, previousRequestId: e.paymentRequestId, amount: Number(e.premiumChange), dueDate: opts.dueDate || e.effectiveDate,
    description: `Insurance endorsement premium${e.number ? ` · ${e.number}` : ''} · ${e.description}`.slice(0, 500),
    label: `${p.provider.name} · ${p.policyNumber || p.reference} · endorsement`, user, opts,
  });
  await prisma.insuranceEndorsement.update({ where: { id: e.id }, data: { paymentRequestId: request.id } });
  return request;
}

/* ── Reading ────────────────────────────────────────────────────────────── */

const daysTo = (d, now = new Date()) => Math.ceil((new Date(d) - now) / 864e5);

async function assetLabels(assets) {
  const vIds = [...new Set(assets.map((a) => a.vehicleId).filter(Boolean))];
  const tIds = [...new Set(assets.map((a) => a.trailerId).filter(Boolean))];
  const [vs, ts] = await Promise.all([
    vIds.length ? prisma.vehicle.findMany({ where: { id: { in: vIds } }, select: { id: true, registrationNumber: true } }) : [],
    tIds.length ? prisma.trailer.findMany({ where: { id: { in: tIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const reg = new Map([...vs, ...ts].map((x) => [x.id, x.registrationNumber]));
  return (a) => (a.assetType === 'VEHICLE' || a.assetType === 'TRAILER' ? reg.get(a.vehicleId || a.trailerId) || 'Unknown' : a.description);
}

/** The policies list: insurer, cover, premium paid so far, the next instalment and days to expiry. */
export async function listPolicies(companyWhere, { status = null, q = null, expiringDays = null, vehicleId = null, trailerId = null } = {}) {
  const where = { ...companyWhere, deletedAt: null };
  if (status) where.status = { in: String(status).split(',') };
  if (expiringDays) Object.assign(where, { status: 'ACTIVE', endDate: { lte: new Date(Date.now() + Number(expiringDays) * 864e5) } });
  if (vehicleId || trailerId) where.assets = { some: { removedAt: null, ...(vehicleId ? { vehicleId } : { trailerId }) } };
  if (q) where.OR = [{ reference: { contains: q, mode: 'insensitive' } }, { policyNumber: { contains: q, mode: 'insensitive' } }, { provider: { name: { contains: q, mode: 'insensitive' } } }];
  const rows = await prisma.insurancePolicy.findMany({ where, include: { assets: true, instalments: { orderBy: { sequence: 'asc' } }, provider: { select: { id: true, name: true } } }, orderBy: [{ endDate: 'asc' }], take: 500 });
  const reqIds = rows.flatMap((p) => p.instalments.map((i) => i.paymentRequestId)).filter(Boolean);
  const reqs = reqIds.length ? await prisma.paymentRequest.findMany({ where: { id: { in: reqIds } }, select: { id: true, status: true, paidAmount: true } }) : [];
  const req = new Map(reqs.map((r) => [r.id, r]));
  const label = await assetLabels(rows.flatMap((p) => p.assets));
  const now = new Date();
  return rows.map((p) => {
    const live = p.assets.filter((a) => !a.removedAt);
    const paid = round2(p.instalments.reduce((s, i) => s + Number(req.get(i.paymentRequestId)?.paidAmount || 0), 0));
    const next = p.instalments.find((i) => { const r = req.get(i.paymentRequestId); return !r || DEAD.includes(r.status) || r.status !== 'PAID'; });
    return {
      id: p.id, reference: p.reference, policyNumber: p.policyNumber, status: p.status, policyType: p.policyType, typeLabel: POLICY_TYPES[p.policyType],
      scope: p.scope, provider: p.provider, premium: Number(p.premium), currency: p.currency, paid, startDate: p.startDate, endDate: p.endDate,
      daysToExpiry: p.status === 'ACTIVE' ? daysTo(p.endDate, now) : null,
      assets: live.map((a) => ({ id: a.id, assetType: a.assetType, label: label(a) })),
      nextInstalment: next ? { id: next.id, sequence: next.sequence, dueDate: next.dueDate, amount: Number(next.amount), requested: !!(next.paymentRequestId && req.get(next.paymentRequestId) && !DEAD.includes(req.get(next.paymentRequestId).status)) } : null,
      renewedFromId: p.renewedFromId,
    };
  });
}

/** One policy with everything on it. */
export async function policyDetail(id, user) {
  const p = await loadPolicy(id);
  const quotations = await prisma.insuranceQuotation.findMany({ where: { policyId: p.id }, include: { provider: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });
  const reqIds = [...p.instalments, ...p.endorsements].map((x) => x.paymentRequestId).filter(Boolean);
  const reqRows = reqIds.length ? await prisma.paymentRequest.findMany({ where: { id: { in: reqIds } } }) : [];
  const described = new Map((await describeRequests(reqRows, user)).map((r) => [r.id, r]));
  const label = await assetLabels(p.assets);
  const docIds = p.assets.map((a) => a.complianceDocumentId).filter(Boolean);
  const docs = docIds.length ? await prisma.complianceDocument.findMany({ where: { id: { in: docIds } }, select: { id: true, verificationStatus: true, isCurrent: true } }) : [];
  const docOf = new Map(docs.map((d) => [d.id, d]));
  const [renewedFrom, renewal] = await Promise.all([
    p.renewedFromId ? prisma.insurancePolicy.findUnique({ where: { id: p.renewedFromId }, select: { id: true, reference: true, status: true } }) : null,
    prisma.insurancePolicy.findFirst({ where: { renewedFromId: p.id, deletedAt: null }, select: { id: true, reference: true, status: true } }),
  ]);
  return {
    ...p, premium: Number(p.premium), sumInsured: p.sumInsured == null ? null : Number(p.sumInsured), deductible: p.deductible == null ? null : Number(p.deductible),
    typeLabel: POLICY_TYPES[p.policyType], daysToExpiry: p.status === 'ACTIVE' ? daysTo(p.endDate) : null,
    assets: p.assets.map((a) => ({ ...a, sumInsured: a.sumInsured == null ? null : Number(a.sumInsured), label: label(a), complianceDocument: docOf.get(a.complianceDocumentId) || null })),
    instalments: p.instalments.map((i) => ({ ...i, amount: Number(i.amount), request: described.get(i.paymentRequestId) || null })),
    endorsements: p.endorsements.map((e) => ({ ...e, premiumChange: Number(e.premiumChange), request: described.get(e.paymentRequestId) || null })),
    quotations: quotations.map((q) => ({ ...q, premium: Number(q.premium), deductible: q.deductible == null ? null : Number(q.deductible) })),
    prepaid: p.activatedAt ? prepaidSummary(p) : null,
    renewedFrom, renewal,
  };
}

/** Header figures: live policies, expiring soon, premium and prepaid by currency, instalments to request. */
export async function insuranceSummary(companyWhere) {
  const now = new Date();
  const policies = await prisma.insurancePolicy.findMany({ where: { ...companyWhere, deletedAt: null, status: 'ACTIVE' }, include: { endorsements: true, instalments: true } });
  const premium = {}; const prepaid = {};
  for (const p of policies) {
    premium[p.currency] = round2((premium[p.currency] || 0) + Number(p.premium) + p.endorsements.reduce((s, e) => s + Number(e.premiumChange), 0));
    prepaid[p.currency] = round2((prepaid[p.currency] || 0) + prepaidSummary(p, now).remaining);
  }
  const soon = new Date(now.getTime() + 30 * 864e5);
  const due = policies.flatMap((p) => p.instalments).filter((i) => new Date(i.dueDate) <= soon);
  const reqs = due.length ? await prisma.paymentRequest.findMany({ where: { id: { in: due.map((i) => i.paymentRequestId).filter(Boolean) } }, select: { id: true, status: true } }) : [];
  const live = new Set(reqs.filter((r) => !DEAD.includes(r.status)).map((r) => r.id));
  return {
    active: policies.length,
    expiring60: policies.filter((p) => daysTo(p.endDate, now) <= 60).length,
    drafts: await prisma.insurancePolicy.count({ where: { ...companyWhere, deletedAt: null, status: 'DRAFT' } }),
    premium, prepaid,
    instalmentsToRequest: due.filter((i) => !live.has(i.paymentRequestId)).length,
  };
}

/** Instalments falling due (not yet paid), soonest first. */
export async function instalmentsDue(companyWhere, { days = 60, user = null } = {}) {
  const until = new Date(Date.now() + Number(days) * 864e5);
  const rows = await prisma.insuranceInstalment.findMany({
    where: { ...companyWhere, dueDate: { lte: until }, policy: { status: 'ACTIVE', deletedAt: null } },
    include: { policy: { include: { provider: { select: { name: true } }, instalments: { select: { id: true } } } } }, orderBy: { dueDate: 'asc' }, take: 300,
  });
  const reqRows = await prisma.paymentRequest.findMany({ where: { id: { in: rows.map((r) => r.paymentRequestId).filter(Boolean) } } });
  const described = new Map((await describeRequests(reqRows, user)).map((r) => [r.id, r]));
  return rows
    .map((i) => ({
      id: i.id, sequence: i.sequence, of: i.policy.instalments.length, dueDate: i.dueDate, amount: Number(i.amount), currency: i.policy.currency,
      policy: { id: i.policy.id, reference: i.policy.reference, policyNumber: i.policy.policyNumber, provider: i.policy.provider.name, typeLabel: POLICY_TYPES[i.policy.policyType] },
      overdue: new Date(i.dueDate) < new Date(), request: described.get(i.paymentRequestId) || null,
    }))
    .filter((i) => i.request?.status !== 'PAID');
}

/* ── Daily: expire, remind about expiry and instalments ────────────────── */

export async function runInsuranceSweep({ now = new Date() } = {}) {
  const out = { expired: 0, reminded: 0, instalments: 0 };
  try {
    const ended = await prisma.insurancePolicy.findMany({ where: { status: 'ACTIVE', deletedAt: null, endDate: { lt: now } }, select: { id: true } });
    for (const p of ended) {
      // Renewed once its renewal is live; expired otherwise.
      const renewal = await prisma.insurancePolicy.findFirst({ where: { renewedFromId: p.id, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
      await prisma.insurancePolicy.update({ where: { id: p.id }, data: { status: renewal ? 'RENEWED' : 'EXPIRED' } });
      out.expired += 1;
    }
    const live = await prisma.insurancePolicy.findMany({ where: { status: { in: ['ACTIVE', 'EXPIRED'] }, deletedAt: null, endDate: { lte: new Date(now.getTime() + 60 * 864e5) } }, include: { provider: { select: { name: true } } } });
    for (const p of live) {
      const left = daysTo(p.endDate, now);
      // The nearest threshold reached (12 days left: the 14-day reminder), once each.
      const threshold = [...ALERT_DAYS].reverse().find((d) => left <= d);
      if (threshold == null || (p.lastAlertDays != null && threshold >= p.lastAlertDays)) continue;
      const renewal = await prisma.insurancePolicy.findFirst({ where: { renewedFromId: p.id, deletedAt: null, status: { in: ['DRAFT', 'ACTIVE'] } }, select: { status: true } });
      if (renewal?.status === 'ACTIVE') continue;
      await prisma.insurancePolicy.update({ where: { id: p.id }, data: { lastAlertDays: threshold } });
      const title = left < 0 ? `Insurance expired: ${p.provider.name} ${p.policyNumber || p.reference}` : `Insurance expires in ${left} day(s): ${p.provider.name} ${p.policyNumber || p.reference}`;
      const message = `${POLICY_TYPES[p.policyType]} · cover ends ${day(p.endDate)}.${renewal ? ' A renewal is drafted: compare quotations and put it live.' : ' Start the renewal.'}`;
      await tellPeople(p.companyId, INSURANCE_PEOPLE, { severity: left <= 7 ? 'ACTION_REQUIRED' : 'WARNING', title, message, link: `/compliance/insurance?policy=${p.id}`, groupKey: `insurance-expiry:${p.id}` });
      out.reminded += 1;
    }
    const soon = await prisma.insuranceInstalment.findMany({ where: { dueDate: { lte: new Date(now.getTime() + 14 * 864e5) }, policy: { status: 'ACTIVE', deletedAt: null } }, include: { policy: { include: { provider: { select: { name: true } } } } }, take: 500 });
    for (const i of soon) {
      if (await liveRequest(i.paymentRequestId)) continue;
      const people = await companyUsers(i.companyId, INSURANCE_PEOPLE).catch(() => []);
      for (const u of people) {
        await notify({ userId: u.id, type: 'SYSTEM', severity: 'ACTION_REQUIRED', title: `Request insurance instalment ${i.sequence}: ${i.policy.provider.name}`, message: `${money(i.amount, i.policy.currency)} due ${day(i.dueDate)} on ${i.policy.policyNumber || i.policy.reference}. Raise its payment request so Finance can pay on time.`, link: `/compliance/insurance?policy=${i.policyId}`, groupKey: `insurance-instalment:${i.id}`, onceSince: new Date(now.getTime() - 7 * 864e5) }).catch(() => null);
      }
      out.instalments += 1;
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'Insurance sweep failed');
  }
  return out;
}
