/*
 * What each account can pay (Treasury phase 3):
 *
 *   balance     the book balance (opening + every movement)
 *   minimum     the balance Treasury keeps in it (FinAccount.minimumBalance)
 *   restricted  held back: active restrictions (lien, escrow, court order,
 *               deposit...) and the cash margin of active bank guarantees
 *   committed   promised: lines of payments awaiting release, released or at
 *               the bank, and transfers out awaiting release or released
 *   available   balance - minimum - restricted - committed
 *
 * Used by the payment funds check, the liquidity position and the alerts.
 */
import prisma from '../../config/prisma.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const COMMITTED_BATCH = ['PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const OPEN_LINE = ['PENDING', 'PROCESSING'];
export const COMMITTED_TRANSFER = ['PENDING_APPROVAL', 'APPROVED'];

const add = (map, key, n) => map.set(key, round2((map.get(key) || 0) + Number(n || 0)));

/** Book balance of each account: Map id → { account, balance }. */
export async function balances(accountIds) {
  if (!accountIds.length) return new Map();
  const [accounts, sums] = await Promise.all([
    prisma.finAccount.findMany({ where: { id: { in: accountIds } } }),
    prisma.finCashTransaction.groupBy({ by: ['accountId', 'direction'], where: { accountId: { in: accountIds } }, _sum: { amount: true } }),
  ]);
  const out = new Map(accounts.map((a) => [a.id, { account: a, balance: Number(a.openingBalance) }]));
  for (const s of sums) {
    const x = out.get(s.accountId);
    if (x) x.balance = round2(x.balance + (s.direction === 'IN' ? 1 : -1) * Number(s._sum.amount || 0));
  }
  return out;
}

/** What is promised from each account (Map id → amount); leave out one payment or transfer being checked. */
export async function committed(accountIds, { exceptBatchId = null, exceptTransferId = null } = {}) {
  if (!accountIds.length) return new Map();
  const [items, transfers] = await Promise.all([
    prisma.paymentBatchItem.findMany({
      where: { status: { in: OPEN_LINE }, batch: { bankAccountId: { in: accountIds }, status: { in: COMMITTED_BATCH }, ...(exceptBatchId ? { id: { not: exceptBatchId } } : {}) } },
      select: { amount: true, batch: { select: { bankAccountId: true } } },
    }),
    (async () => prisma.treasuryTransfer.findMany({
      where: { fromAccountId: { in: accountIds }, status: { in: COMMITTED_TRANSFER }, ...(exceptTransferId ? { id: { not: exceptTransferId } } : {}) },
      select: { fromAccountId: true, amount: true },
    }))().catch(() => []),
  ]);
  const out = new Map();
  for (const i of items) add(out, i.batch.bankAccountId, i.amount);
  for (const t of transfers) add(out, t.fromAccountId, t.amount);
  return out;
}

const live = (r, now) => !r.releasedAt && new Date(r.startDate) <= now && (!r.endDate || new Date(r.endDate) > now);

/** Cash held back in each account (Map id → { amount, items: [{ kind, label, amount, id }] }). */
export async function restricted(accountIds, now = new Date()) {
  const out = new Map();
  if (!accountIds.length) return out;
  const [holds, guarantees] = await Promise.all([
    (async () => prisma.treasuryRestriction.findMany({ where: { accountId: { in: accountIds }, releasedAt: null } }))().catch(() => []),
    (async () => prisma.treasuryGuarantee.findMany({ where: { marginAccountId: { in: accountIds }, status: 'ACTIVE', marginAmount: { gt: 0 } } }))().catch(() => []),
  ]);
  const push = (id, item) => {
    const row = out.get(id) || { amount: 0, items: [] };
    row.amount = round2(row.amount + item.amount);
    row.items.push(item);
    out.set(id, row);
  };
  for (const r of holds.filter((x) => live(x, now))) push(r.accountId, { id: r.id, type: 'RESTRICTION', kind: r.kind, label: r.reason, amount: Number(r.amount), endDate: r.endDate });
  for (const g of guarantees) push(g.marginAccountId, { id: g.id, type: 'GUARANTEE_MARGIN', kind: g.kind, label: `Guarantee margin ${g.reference} · ${g.beneficiary}`, amount: Number(g.marginAmount), endDate: g.expiryDate });
  return out;
}

/** The position of each account: [{ id, balance, minimum, restricted, committed, available, holds }]. */
export async function positions(accountIds, opts = {}) {
  const [bal, com, res] = await Promise.all([balances(accountIds), committed(accountIds, opts), restricted(accountIds, opts.now)]);
  return new Map(accountIds.map((id) => {
    const b = bal.get(id);
    const balance = b?.balance ?? 0;
    const minimum = Number(b?.account?.minimumBalance || 0);
    const held = res.get(id)?.amount || 0;
    const promised = com.get(id) || 0;
    return [id, { id, balance, minimum, restricted: held, committed: promised, available: round2(balance - minimum - held - promised), holds: res.get(id)?.items || [] }];
  }));
}
