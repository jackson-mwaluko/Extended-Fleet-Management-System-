/*
 * Insurance policies in the books (read by finance/journal.service).
 *
 *   Policy goes live      Dr prepaid insurance    Cr insurance payable   (the whole premium)
 *   Endorsement recorded  the same for its change (reversed when it lowers the premium)
 *   Each month            Dr insurance expense    Cr prepaid insurance   (its share of the cover)
 *   Policy cancelled      the rest of the prepaid is expensed, and the premium of
 *                         instalments never requested is taken off the payable
 *                         (Dr insurance payable  Cr insurance expense)
 * Instalment payment requests then move their part from the insurance payable
 * to the payables on approval, and to the bank when paid (payment requests).
 * Accounts: the INSURANCE_POLICY category of the payment posting map.
 */
import prisma from '../../config/prisma.js';
import { postingMap } from '../payments/categories.js';
import { policyLayers, recognitionEntries } from './prepaid.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const DEAD = ['REJECTED', 'CANCELLED'];

/** Premium of the instalments a cancelled policy will never pay (no live payment request). */
export function unrequestedPremium(instalments = [], requestStatus = new Map()) {
  return round2(instalments
    .filter((i) => !i.paymentRequestId || DEAD.includes(requestStatus.get(i.paymentRequestId)))
    .reduce((s, i) => s + Number(i.amount), 0));
}

export async function loadInsuranceDocs(companyWhere, range = {}, now = new Date(), db = prisma) {
  const policies = await db.insurancePolicy.findMany({
    where: { ...companyWhere, deletedAt: null, activatedAt: { not: null, ...(range.lte ? { lte: range.lte } : {}) }, status: { in: ['ACTIVE', 'EXPIRED', 'CANCELLED', 'RENEWED'] } },
    include: { endorsements: true, instalments: true, provider: { select: { name: true } } },
  });
  if (!policies.length) return { insuranceAccruals: [], insuranceRecognitions: [], insuranceCancellations: [] };
  const maps = new Map(await Promise.all([...new Set(policies.map((p) => p.companyId))].map(async (c) => [c, await postingMap(c)])));
  const reqIds = policies.flatMap((p) => p.instalments.map((i) => i.paymentRequestId)).filter(Boolean);
  const reqs = reqIds.length ? await db.paymentRequest.findMany({ where: { id: { in: reqIds } }, select: { id: true, status: true } }) : [];
  const status = new Map(reqs.map((r) => [r.id, r.status]));
  const lo = range.gte ? new Date(range.gte).getTime() : -Infinity;
  const hiDate = range.lte && new Date(range.lte) < now ? new Date(range.lte) : now;
  const inRange = (d) => d && new Date(d).getTime() >= lo && new Date(d).getTime() <= hiDate.getTime();
  const out = { insuranceAccruals: [], insuranceRecognitions: [], insuranceCancellations: [] };
  for (const p of policies) {
    const acc = maps.get(p.companyId)?.INSURANCE_POLICY || {};
    const accounts = { prepaid: acc.prepaid || 'PREPAID_INSURANCE', payable: acc.debit || 'INSURANCE_PAYABLE', expense: acc.expense || 'INSURANCE_EXPENSE' };
    const name = `${p.provider?.name || 'Insurer'} ${p.policyNumber || p.reference}`;
    const stopAt = p.status === 'CANCELLED' ? p.cancelledAt : null;
    for (const l of policyLayers(p)) {
      const doc = l.kind === 'POLICY' ? `INSPOLICY:${p.id}` : `INSENDORSE:${l.endorsementId}`;
      if (inRange(l.postedAt)) out.insuranceAccruals.push({ doc, date: l.postedAt, memo: `${l.kind === 'POLICY' ? 'Insurance premium' : 'Endorsement'} · ${name}`, currency: p.currency, amount: l.amount, ...accounts });
      for (const e of recognitionEntries({ ...l, stopAt, until: hiDate })) {
        if (!inRange(e.date)) continue;
        out.insuranceRecognitions.push({ doc: `INSRECOG:${l.id}:${e.key}`, date: e.date, memo: `Insurance ${e.key === 'CANCEL' ? 'cancelled: rest of prepaid' : e.key === 'CATCHUP' ? 'cover to date' : e.key} · ${name}`, currency: p.currency, amount: e.amount, ...accounts });
      }
    }
    if (stopAt && inRange(stopAt)) {
      const amount = unrequestedPremium(p.instalments, status);
      if (amount) out.insuranceCancellations.push({ doc: `INSCANCEL:${p.id}`, date: stopAt, memo: `Cancelled · premium not to be paid · ${name}`, currency: p.currency, amount, ...accounts });
    }
  }
  return out;
}

/* ── Claims ─────────────────────────────────────────────────────────────────
 *
 *   Repairer's bill for an insured repair (Payables)
 *        Dr insurance excess (up to the claim's excess)
 *        Dr accident repairs (the rest)               Cr payables
 *   Insurer approves compensation payable to us (settlement mode COMPANY)
 *        Dr claims receivable                         Cr insurance recoveries
 *   Insurer pays (a settlement)        Dr bank        Cr claims receivable
 *   Settlement reversed                the mirror
 *   Claim closed with money still owed (or over-paid)
 *        Dr insurance recoveries                      Cr claims receivable  (the shortfall)
 *
 * When the insurer pays the repairer itself (settlement mode REPAIRER) the
 * company is billed only for its own share, so there is nothing to recover:
 * no receivable, no recovery, and settlements are recorded for tracking only.
 * Accounts: the INSURANCE_CLAIM entry of the payment posting map.
 */
export const CLAIM_LIVE_INSURER = ['APPROVED', 'PARTIALLY_SETTLED', 'SETTLED', 'CLOSED'];
export const CLAIM_NOT_PAID = ['REJECTED', 'WITHDRAWN'];
const claimAccounts = (map) => {
  const a = map?.INSURANCE_CLAIM || {};
  return { repair: a.repair || 'ACCIDENT_REPAIR_EXPENSE', excess: a.excess || 'INSURANCE_EXCESS_EXPENSE', receivable: a.receivable || 'CLAIMS_RECEIVABLE', recovery: a.recovery || 'INSURANCE_RECOVERIES' };
};

/**
 * The money of a claim (pure): repair cost (the job card's, else as entered),
 * excess, what the insurer pays, what the company bears, settled, outstanding.
 */
export function claimFigures(claim, { jobCost = null, settlements = [] } = {}) {
  const repairCost = round2(Number(jobCost) > 0 ? jobCost : (claim.repairCost ?? claim.estimatedLoss ?? 0));
  const excess = round2(claim.excess ?? 0);
  const notPaid = CLAIM_NOT_PAID.includes(claim.status);
  const insurer = notPaid ? 0 : (CLAIM_LIVE_INSURER.includes(claim.status) && claim.approvedAmount != null ? round2(claim.approvedAmount) : null);
  const settled = round2(settlements.filter((s) => s.status !== 'REVERSED').reduce((t, s) => t + Number(s.amount), 0));
  const toUs = claim.settlementMode !== 'REPAIRER';
  const writtenOff = claim.status === 'CLOSED' ? round2(claim.writeOffAmount ?? 0) : 0;
  return {
    repairCost,
    excess,
    insurerContribution: insurer,
    companyContribution: insurer == null ? null : round2(Math.max(0, repairCost - insurer)),
    settled,
    outstanding: toUs && insurer != null && claim.status !== 'CLOSED' && !notPaid ? round2(insurer - settled) : 0,
    writtenOff,
    // What the repairer bills the company: all of it when the insurer pays us
    // (or pays nothing), only the company's share when it pays the repairer.
    companyBill: toUs || notPaid ? repairCost : (insurer == null ? null : round2(Math.max(0, repairCost - insurer))),
  };
}

/** Debit lines of a job's bills (oldest first): the excess first, then accident repairs (pure). */
export function claimBillLegs(bills, claim, accounts) {
  let left = CLAIM_NOT_PAID.includes(claim.status) ? 0 : round2(claim.excess ?? 0);
  const out = new Map();
  for (const b of [...bills].sort((x, y) => new Date(x.billDate) - new Date(y.billDate) || String(x.id).localeCompare(String(y.id)))) {
    const amount = round2(b.amount);
    const e = round2(Math.max(0, Math.min(left, amount)));
    left = round2(left - e);
    out.set(b.id, [{ key: accounts.excess, amount: e }, { key: accounts.repair, amount: round2(amount - e) }]);
  }
  return out;
}

/** Bills of job cards that have an insurance claim get their claim debit lines (claimLegs). */
export async function applyClaimAccounts(bills, db = prisma) {
  const jobIds = [...new Set(bills.filter((b) => b.workshopJobId && !b.isInventory).map((b) => b.workshopJobId))];
  if (!jobIds.length) return bills;
  const claims = await db.insuranceClaim.findMany({ where: { workshopJobId: { in: jobIds }, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  if (!claims.length) return bills;
  const claimByJob = new Map(claims.map((c) => [c.workshopJobId, c])); // the latest claim on the job
  // Every bill of those jobs, not only those in the window: the excess is taken by the earliest.
  const all = await db.finSupplierBill.findMany({ where: { workshopJobId: { in: [...claimByJob.keys()] }, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] } }, select: { id: true, workshopJobId: true, amount: true, billDate: true } });
  const maps = new Map(await Promise.all([...new Set(claims.map((c) => c.companyId))].map(async (c) => [c, await postingMap(c)])));
  const legs = new Map();
  for (const [jobId, claim] of claimByJob) {
    for (const [id, l] of claimBillLegs(all.filter((b) => b.workshopJobId === jobId), claim, claimAccounts(maps.get(claim.companyId)))) legs.set(id, l);
  }
  return bills.map((b) => (legs.has(b.id) ? { ...b, claimLegs: legs.get(b.id) } : b));
}

export async function loadClaimDocs(companyWhere, range = {}, db = prisma) {
  const [claims, settlements] = await Promise.all([
    db.insuranceClaim.findMany({ where: { ...companyWhere, deletedAt: null, settlementMode: 'COMPANY', OR: [{ approvedAt: range }, { closedAt: range }] } }),
    db.insuranceClaimSettlement.findMany({ where: { ...companyWhere, mode: 'COMPANY', OR: [{ receivedAt: range }, { reversedAt: range }] }, include: { claim: { select: { number: true, currency: true, insurerClaimRef: true, deletedAt: true } } } }),
  ]);
  const out = { claimApprovals: [], claimSettlements: [], claimWriteOffs: [] };
  if (!claims.length && !settlements.length) return out;
  const maps = new Map(await Promise.all([...new Set([...claims, ...settlements].map((c) => c.companyId))].map(async (c) => [c, await postingMap(c)])));
  const lo = range.gte ? new Date(range.gte).getTime() : -Infinity;
  const hi = range.lte ? new Date(range.lte).getTime() : Infinity;
  const inRange = (d) => d && new Date(d).getTime() >= lo && new Date(d).getTime() <= hi;
  for (const c of claims) {
    const acc = claimAccounts(maps.get(c.companyId));
    const name = `Claim ${c.number}${c.insurerClaimRef ? ` (${c.insurerClaimRef})` : ''}`;
    if (inRange(c.approvedAt) && CLAIM_LIVE_INSURER.includes(c.status) && Number(c.approvedAmount) > 0) {
      out.claimApprovals.push({ doc: `CLAIM:${c.id}`, date: c.approvedAt, memo: `${name} · approved by insurer`, currency: c.currency, amount: round2(c.approvedAmount), ...acc });
    }
    if (c.status === 'CLOSED' && inRange(c.closedAt) && Number(c.writeOffAmount)) {
      out.claimWriteOffs.push({ doc: `CLAIMCLOSE:${c.id}`, date: c.closedAt, memo: `${name} · closed, ${Number(c.writeOffAmount) > 0 ? 'not paid by insurer' : 'paid above approval'}`, currency: c.currency, amount: round2(c.writeOffAmount), ...acc });
    }
  }
  for (const st of settlements) {
    if (st.claim?.deletedAt) continue;
    const acc = claimAccounts(maps.get(st.companyId));
    const base = { currency: st.claim?.currency || 'TZS', amount: round2(st.amount), cash: st.accountId ? `CASH:${st.accountId}` : 'SUSPENSE', ...acc };
    const name = `Claim ${st.claim?.number || ''} settlement${st.reference ? ` · ${st.reference}` : ''}`;
    if (inRange(st.receivedAt)) out.claimSettlements.push({ ...base, doc: `CLAIMSETTLE:${st.id}`, date: st.receivedAt, memo: name });
    if (st.status === 'REVERSED' && inRange(st.reversedAt)) out.claimSettlements.push({ ...base, doc: `CLAIMSETTLE_REV:${st.id}`, date: st.reversedAt, memo: `Reversal · ${name}`, reversal: true });
  }
  return out;
}
