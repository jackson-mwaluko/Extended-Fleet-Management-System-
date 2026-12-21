/*
 * Configurable approval chains: one engine for every kind of approval.
 *
 *   expense   trip expenses (TripExpense), Setting `company.<id>.approvalChain.expense`
 *   purchase  Workshop & Stores purchase requisitions (services/procurement), Setting
 *             `company.<id>.approvalChain.purchase`, with an optional override per
 *             purchase category: `company.<id>.approvalChain.purchase.<CATEGORY>`
 *   payment   payment requests to Finance from Compliance, Insurance and other
 *             departments (PaymentRequest, services/payments), Setting
 *             `company.<id>.approvalChain.payment`, with an optional override
 *             per department: `company.<id>.approvalChain.payment.<DEPARTMENT>`
 *
 * The Super Admin sets, per company, amount bands and for each band the levels
 * an expense must pass (by role, or by named people), plus emergency approvers
 * who may act at any level. Stored in the Setting table as JSON, so no schema
 * change: `company.<companyId>.approvalChain.expense`.
 *
 * Progress is read from TripExpenseHistory: the latest submission carries a
 * snapshot of the levels that applied (so a later settings change does not
 * move an expense that is already on its way), and each APPROVE_STEP after it
 * is one level done, with who and when.
 *
 * Planned and emergency spending:
 *   - an expense over what the trip's plan left for its category goes one band
 *     up (one more level of scrutiny), and the approvers see planned vs asked;
 *   - an expense marked emergency also goes straight to the emergency approvers;
 *     one of them approving it completes the chain at once, and the levels it
 *     skipped are told so they can review it after.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { converterFor } from '../finance/ledger.service.js';

export const LEVEL_ROLES = {
  TRANSPORT_COORDINATOR: 'Transport Coordinator',
  TRANSPORT_MANAGER: 'Transport Manager',
  OPERATIONS_MANAGER: 'Operations Manager',
  FINANCE_MANAGER: 'Finance Manager',
  GENERAL_MANAGER: 'General Manager',
  GCFO: 'Group CFO',
  GCEO: 'Group CEO',
  COMPLIANCE_MANAGER: 'Compliance Manager',
  SHEQ_MANAGER: 'SHEQ Manager',
  WORKSHOP_MANAGER: 'Workshop Manager',
  DEPARTMENT_MANAGER: 'Department Manager',
  ICT_ADMIN: 'ICT Admin',
  PROCUREMENT_MANAGER: 'Procurement Manager',
  TREASURY_MANAGER: 'Treasury Manager',
  DIRECTOR: 'Director', // not a login role: a Director level names its people
};
const GROUP_ROLES = ['GCEO', 'GCFO', 'GENERAL_MANAGER'];

export const DEFAULT_CHAIN = {
  currency: null, // null = the company's reporting currency
  bands: [{
    upTo: null,
    levels: [
      { roles: ['TRANSPORT_COORDINATOR'], userIds: [] },
      { roles: ['OPERATIONS_MANAGER'], userIds: [] },
      { roles: ['FINANCE_MANAGER', 'GCFO'], userIds: [] },
    ],
  }],
  emergency: { roles: [], userIds: [] },
  escalateAfterHours: null,
};

/** Payment requests until the Super Admin sets their chain: Finance Manager, then the Group CFO. */
export const DEFAULT_PAYMENT_CHAIN = {
  currency: null,
  bands: [{ upTo: null, levels: [{ roles: ['FINANCE_MANAGER'], userIds: [] }, { roles: ['GCFO'], userIds: [] }] }],
  emergency: { roles: [], userIds: [] },
  escalateAfterHours: 24,
};

/** Purchase requisitions until the Super Admin sets their chain: Workshop (or Department) Manager, then the Finance Manager. */
export const DEFAULT_PURCHASE_CHAIN = {
  currency: null,
  bands: [{ upTo: null, levels: [{ roles: ['WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'], userIds: [] }, { roles: ['FINANCE_MANAGER'], userIds: [] }] }],
  emergency: { roles: [], userIds: [] },
  escalateAfterHours: 24,
};

/**
 * ICT purchases until the Super Admin sets their chain: ICT Admin, then the Finance Manager;
 * above 5,000,000 (company currency) the Group CFO as well.
 */
export const DEFAULT_ICT_PURCHASE_CHAIN = {
  currency: null,
  bands: [
    { upTo: 5000000, levels: [{ roles: ['ICT_ADMIN'], userIds: [] }, { roles: ['FINANCE_MANAGER'], userIds: [] }] },
    { upTo: null, levels: [{ roles: ['ICT_ADMIN'], userIds: [] }, { roles: ['FINANCE_MANAGER'], userIds: [] }, { roles: ['GCFO'], userIds: [] }] },
  ],
  emergency: { roles: [], userIds: [] },
  escalateAfterHours: 24,
};

/**
 * Treasury payment release (maker-checker) until the Super Admin sets it: the
 * Treasury Manager, then the Group CFO. The officer who prepared a payment can
 * never release it.
 */
export const DEFAULT_RELEASE_CHAIN = {
  currency: null,
  bands: [{ upTo: null, levels: [{ roles: ['TREASURY_MANAGER'], userIds: [] }, { roles: ['GCFO'], userIds: [] }] }],
  emergency: { roles: [], userIds: [] },
  escalateAfterHours: 24,
};

export const CHAIN_KINDS = ['expense', 'payment', 'purchase', 'release'];
/** Purchase categories that may have their own chain. */
export const PURCHASE_CATEGORIES = {
  PARTS: 'Spare parts', TYRES: 'Tyres', LUBRICANTS: 'Lubricants', PPE: 'PPE & safety', TOOLS: 'Tools & equipment',
  CONSUMABLES: 'Consumables', SERVICES: 'Services & outside repairs', ICT: 'ICT equipment & software', OTHER: 'Other',
};
/** Departments that may have their own payment-request chain. */
export const PAYMENT_DEPARTMENTS = { COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', ICT: 'ICT' };

const keyFor = (companyId, kind = 'expense', department = null) => `company.${companyId}.approvalChain.${kind}${department ? `.${department}` : ''}`;
const defaultFor = (kind) => (kind === 'payment' ? DEFAULT_PAYMENT_CHAIN : kind === 'purchase' ? DEFAULT_PURCHASE_CHAIN : kind === 'release' ? DEFAULT_RELEASE_CHAIN : DEFAULT_CHAIN);
const overridesOf = (kind) => (kind === 'payment' ? PAYMENT_DEPARTMENTS : kind === 'purchase' ? PURCHASE_CATEGORIES : null);
const uniq = (a) => [...new Set((a || []).filter(Boolean).map(String))];

/** Clean and check a chain sent by the settings page. */
export function normaliseChain(input) {
  const c = input || {};
  const bands = (Array.isArray(c.bands) ? c.bands : []).map((b, i) => {
    const upTo = b.upTo === null || b.upTo === '' || b.upTo === undefined ? null : Number(b.upTo);
    if (upTo !== null && (!Number.isFinite(upTo) || upTo <= 0)) throw ApiError.badRequest(`Band ${i + 1}: the upper amount must be a positive number`);
    const levels = (Array.isArray(b.levels) ? b.levels : []).map((l, j) => {
      const roles = uniq(l.roles).filter((r) => LEVEL_ROLES[r]);
      const userIds = uniq(l.userIds);
      if (!roles.length && !userIds.length) throw ApiError.badRequest(`Band ${i + 1}, level ${j + 1}: choose a role or at least one person`);
      if (roles.includes('DIRECTOR') && !userIds.length) throw ApiError.badRequest(`Band ${i + 1}, level ${j + 1}: name the Director(s) who approve`);
      return { roles, userIds, ...(l.label ? { label: String(l.label).slice(0, 60) } : {}) };
    });
    if (!levels.length) throw ApiError.badRequest(`Band ${i + 1}: add at least one approval level`);
    return { upTo, levels };
  });
  if (!bands.length) throw ApiError.badRequest('Add at least one amount band');
  bands.sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  if (bands.filter((b) => b.upTo === null).length > 1) throw ApiError.badRequest('Only one band can have no upper limit');
  if (bands[bands.length - 1].upTo !== null) bands[bands.length - 1].upTo = null; // the top band takes everything above
  const currency = c.currency ? String(c.currency).toUpperCase().slice(0, 3) : null;
  const emergency = { roles: uniq(c.emergency?.roles).filter((r) => LEVEL_ROLES[r] || r === 'SUPER_ADMIN'), userIds: uniq(c.emergency?.userIds) };
  // Hours a level may sit on an item before the escalation sweep reminds it and tells the emergency approvers.
  const hours = c.escalateAfterHours === null || c.escalateAfterHours === '' || c.escalateAfterHours === undefined ? null : Number(c.escalateAfterHours);
  if (hours !== null && (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 30)) throw ApiError.badRequest('Escalate after: enter hours between 1 and 720, or leave it empty');
  return { currency, bands, emergency, escalateAfterHours: hours };
}

async function readChain(key) {
  const row = await prisma.setting.findUnique({ where: { key } }).catch(() => null);
  if (!row) return null;
  try { return normaliseChain(JSON.parse(row.value)); } catch { return null; }
}

/**
 * The chain that applies. For a payment request: the department's own chain
 * if the Super Admin set one, else the payment-request chain, else the default.
 */
export async function getChain(companyId, { kind = 'expense', department = null } = {}) {
  return (await chainWithSource(companyId, { kind, department })).chain;
}

export async function chainWithSource(companyId, { kind = 'expense', department = null } = {}) {
  if (!companyId) return { chain: defaultFor(kind), source: 'default' };
  if (department && overridesOf(kind)?.[department]) {
    const own = await readChain(keyFor(companyId, kind, department));
    if (own) return { chain: own, source: 'department' };
    // ICT buys through ICT and Finance, not through the general (Workshop) purchase chain.
    if (kind === 'purchase' && department === 'ICT') return { chain: DEFAULT_ICT_PURCHASE_CHAIN, source: 'default' };
  }
  const chain = await readChain(keyFor(companyId, kind));
  return chain ? { chain, source: 'company' } : { chain: defaultFor(kind), source: 'default' };
}

/** Save a chain; for a department, `input: null` removes its override (it follows the payment-request chain again). */
export async function saveChain(companyId, input, actor, { kind = 'expense', department = null } = {}) {
  if (!companyId) throw ApiError.badRequest('Choose a company');
  if (!CHAIN_KINDS.includes(kind)) throw ApiError.badRequest('Unknown approval chain');
  if (department && !overridesOf(kind)?.[department]) throw ApiError.badRequest(kind === 'purchase' ? 'Unknown purchase category' : 'Unknown department');
  const key = keyFor(companyId, kind, department);
  if (department && input === null) {
    await prisma.setting.deleteMany({ where: { key } });
    await logActivity({ userId: actor.id, action: 'DELETE', entity: 'ApprovalChain', entityId: companyId, metadata: { kind, department } }).catch(() => null);
    return null;
  }
  const chain = normaliseChain(input);
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(chain) }, update: { value: JSON.stringify(chain) } });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'ApprovalChain', entityId: companyId, metadata: { kind, department, bands: chain.bands.length } }).catch(() => null);
  return chain;
}

// One dashboard load checks many expenses: keep each company's converter briefly.
const convCache = new Map();
async function converter(companyId, currency) {
  const k = `${companyId}|${currency || ''}`;
  const hit = convCache.get(k);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await converterFor(companyId, currency || undefined).catch(() => ({ convert: () => null, currency: null }));
  convCache.set(k, { value, until: Date.now() + 60_000 });
  return value;
}

/** The levels an amount must pass under a chain. With no rate, the top band applies (the strictest). */
export async function levelsFor(chain, companyId, amount, currency, date) {
  const top = chain.bands[chain.bands.length - 1];
  let value = Number(amount);
  const target = chain.currency;
  if (target && String(currency || 'TZS').toUpperCase() !== target) {
    const { convert } = await converter(companyId, target);
    value = convert(Number(amount), currency, date);
    if (value == null) return { levels: top.levels, band: top, converted: null };
  } else if (!target) {
    const { convert, currency: base } = await converter(companyId, null);
    if (base && String(currency || 'TZS').toUpperCase() !== base) {
      value = convert(Number(amount), currency, date);
      if (value == null) return { levels: top.levels, band: top, converted: null };
    }
  }
  const band = chain.bands.find((b) => b.upTo === null || value <= b.upTo) || top;
  return { levels: band.levels, band, converted: value };
}

/** Over plan: the band above the one the amount falls in (the top band stays the top). */
export function escalate(chain, band) {
  const i = chain.bands.indexOf(band);
  const next = i >= 0 && i < chain.bands.length - 1 ? chain.bands[i + 1] : band;
  return { levels: next.levels, band: next, escalated: next !== band };
}

/** Over the plan when a plan exists for its category and the amount is above what was left. */
export function overPlan(expense) {
  if (expense?.plannedAmount == null) return false;
  return Number(expense.amount) > Number(expense.plannedAmount) + 0.005;
}

/* ── People ─────────────────────────────────────────────────────────────── */
export const nameOf = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email : null);

/** Active users who belong to (or can see) a company. */
export async function companyUsers(companyId, roles = null) {
  return prisma.user.findMany({
    where: {
      isActive: true,
      ...(roles ? { role: { in: roles } } : {}),
      OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }, { role: { in: GROUP_ROLES } }, { role: 'SUPER_ADMIN' }],
    },
    select: { id: true, firstName: true, lastName: true, email: true, role: true, jobTitle: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
}

export async function peopleFor(companyId) {
  const rows = await companyUsers(companyId);
  return rows.filter((u) => u.role !== 'DRIVER').map((u) => ({ id: u.id, name: nameOf(u), role: u.role, jobTitle: u.jobTitle || null }));
}

/** Who a level is waiting for: named people, else everyone holding its roles. */
export async function levelPeople(level, companyId) {
  if (level.userIds?.length) {
    return prisma.user.findMany({ where: { id: { in: level.userIds }, isActive: true }, select: { id: true, firstName: true, lastName: true, email: true, role: true } });
  }
  const roles = (level.roles || []).filter((r) => r !== 'DIRECTOR');
  return roles.length ? companyUsers(companyId, roles) : [];
}

/** The chain's emergency approvers (named people and role holders together). */
export async function emergencyPeople(chain, companyId) {
  const named = chain.emergency.userIds.length
    ? await prisma.user.findMany({ where: { id: { in: chain.emergency.userIds }, isActive: true }, select: { id: true, firstName: true, lastName: true, email: true, role: true } })
    : [];
  const byRole = chain.emergency.roles.length ? await companyUsers(companyId, chain.emergency.roles) : [];
  const seen = new Set();
  return [...named, ...byRole].filter((u) => (seen.has(u.id) ? false : seen.add(u.id)));
}

export const levelLabel = (level) => level.label
  || (level.roles?.length ? level.roles.map((r) => LEVEL_ROLES[r] || r).join(' or ') : 'Named approver');

export function isEmergency(user, chain) {
  return chain.emergency.userIds.includes(user.id) || chain.emergency.roles.includes(user.role);
}

/* ── State of one expense ───────────────────────────────────────────────── */
const IN_CHAIN = ['SUBMITTED', 'COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'];
const OLD_APPROVALS = ['COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'];

/**
 * Where an expense stands: the levels, who approved which and when, and who it
 * waits for. `history` is its TripExpenseHistory oldest first.
 */
export async function expenseState(expense, history, chain) {
  const h = [...(history || [])].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  let s = -1;
  for (let i = h.length - 1; i >= 0; i -= 1) { if (h[i].toStatus === 'SUBMITTED') { s = i; break; } }
  // The "created" row written just after a submission is not the submission: the
  // submission row next to it carries the chain snapshot.
  if (s > 0 && h[s].action === 'CREATE' && h[s - 1].toStatus === 'SUBMITTED' && h[s - 1].changes?.chain) s -= 1;
  const after = s >= 0 ? h.slice(s + 1) : h;
  const snapshot = s >= 0 ? h[s].changes?.chain : null;
  const levels = Array.isArray(snapshot) && snapshot.length
    ? snapshot
    : (await levelsFor(chain, expense.companyId, expense.amount, expense.currency, expense.expenseDate || expense.createdAt)).levels;
  const steps = after.filter((x) => x.action === 'APPROVE_STEP' || (x.action === 'TRANSITION' && OLD_APPROVALS.includes(x.toStatus)));
  let done = steps.length;
  // Older records moved along without history: count from the status.
  if (!done && expense.status !== 'SUBMITTED' && IN_CHAIN.includes(expense.status)) {
    done = expense.status === 'FINANCE_APPROVED' ? levels.length - 1 : OLD_APPROVALS.indexOf(expense.status) + 1;
  }
  done = Math.min(done, levels.length);
  const userIds = uniq(steps.map((x) => x.byUserId));
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true, role: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const approvals = steps.map((x, i) => ({
    step: i + 1,
    level: levelLabel(levels[Math.min(i, levels.length - 1)] || {}),
    by: x.byUserId ? { id: x.byUserId, name: nameOf(byId.get(x.byUserId)) || 'Unknown user', role: byId.get(x.byUserId)?.role || null } : null,
    at: x.createdAt,
    emergency: !!x.changes?.emergency,
    note: x.note || null,
  }));
  const current = IN_CHAIN.includes(expense.status) && done < levels.length ? levels[done] : null;
  const submittedAt = s >= 0 ? h[s].createdAt : (expense.status === 'DRAFT' ? null : expense.createdAt);
  const waitingSince = current ? (approvals.length ? approvals[approvals.length - 1].at : submittedAt || expense.updatedAt) : null;
  return {
    levels: levels.map((l, i) => ({ step: i + 1, label: levelLabel(l), roles: l.roles || [], userIds: l.userIds || [], done: i < done })),
    done, total: levels.length, approvals, submittedAt,
    waitingFor: current ? { step: done + 1, label: levelLabel(current), level: current } : null,
    waitingSince,
  };
}

/** States for many expenses at once, with the names of the people each waits for. */
export async function statesFor(expenses, user = null) {
  if (!expenses.length) return new Map();
  const ids = expenses.map((e) => e.id);
  const history = await prisma.tripExpenseHistory.findMany({ where: { expenseId: { in: ids } }, orderBy: { createdAt: 'asc' } });
  const byExpense = new Map();
  for (const x of history) { if (!byExpense.has(x.expenseId)) byExpense.set(x.expenseId, []); byExpense.get(x.expenseId).push(x); }
  const chains = new Map();
  const chainOf = async (cid) => { if (!chains.has(cid)) chains.set(cid, await getChain(cid)); return chains.get(cid); };
  const peopleCache = new Map();
  const out = new Map();
  for (const e of expenses) {
    const chain = await chainOf(e.companyId);
    const st = await expenseState(e, byExpense.get(e.id) || [], chain);
    if (st.waitingFor) {
      const k = `${e.companyId}|${JSON.stringify(st.waitingFor.level)}`;
      if (!peopleCache.has(k)) peopleCache.set(k, await levelPeople(st.waitingFor.level, e.companyId));
      const people = peopleCache.get(k);
      st.waitingFor = { step: st.waitingFor.step, label: st.waitingFor.label, people: people.map((u) => ({ id: u.id, name: nameOf(u), role: u.role })) };
      if (user) {
        const already = st.approvals.some((a) => a.by?.id === user.id);
        const atLevel = people.some((u) => u.id === user.id);
        const own = e.createdById === user.id;
        const emergency = isEmergency(user, chain) || user.role === 'SUPER_ADMIN';
        st.yourTurn = atLevel && !already && !own;
        st.canAct = st.yourTurn || (emergency && (!own || user.role === 'SUPER_ADMIN'));
        st.actsAsEmergency = st.canAct && !st.yourTurn;
      }
    }
    out.set(e.id, st);
  }
  return out;
}

/* ── Actions ────────────────────────────────────────────────────────────── */
const tripNumber = async (tripId) => (tripId ? (await prisma.trip.findUnique({ where: { id: tripId }, select: { number: true } }).catch(() => null))?.number : null);
const money = (amount, currency) => `${currency || 'TZS'} ${Number(amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const describe = async (e) => {
  const trip = await tripNumber(e.tripId);
  return `${money(e.amount, e.currency)}${e.description ? ` · ${e.description}` : ''}${trip ? ` · trip ${trip}` : ''}`;
};

/** Tell the people of a level it is their turn. */
async function notifyLevel(expense, level, step, total) {
  const people = await levelPeople(level, expense.companyId);
  const what = await describe(expense);
  await Promise.all(people.filter((u) => u.id !== expense.createdById).map((u) => notify({
    userId: u.id, type: 'SYSTEM', severity: 'ACTION_REQUIRED',
    title: `Your approval: trip expense (step ${step} of ${total})`,
    message: `${what} is waiting for you as ${levelLabel(level)}.`,
    link: '/approvals', groupKey: `approval:expense:${expense.id}`,
  }).catch(() => null)));
}

/** Snapshot the chain when an expense is submitted, and alert its first level. */
export async function onSubmitted(expense, userId) {
  // Never blocks the expense itself: without a snapshot the current settings apply.
  try { await snapshotAndNotify(expense, userId); } catch { /* history/notification only */ }
}

/**
 * A planned route charge recorded at its planned amount: the route already set
 * the amount, so it needs one approval only — the final level of its band
 * (normally Finance) — before it is paid.
 */
export async function onPlannedChargeSubmitted(expense, userId) {
  try { await snapshotAndNotify(expense, userId, { finalOnly: true }); } catch { /* history/notification only */ }
}
async function snapshotAndNotify(expense, userId, { finalOnly = false } = {}) {
  const chain = await getChain(expense.companyId);
  const base = await levelsFor(chain, expense.companyId, expense.amount, expense.currency, expense.expenseDate || expense.createdAt);
  const over = !finalOnly && overPlan(expense);
  const picked = over ? escalate(chain, base.band) : { ...base, escalated: false };
  const levels = finalOnly && picked.levels.length ? picked.levels.slice(-1) : picked.levels;
  const { band, escalated } = picked;
  const emergency = !!expense.isEmergency;
  await prisma.tripExpenseHistory.create({ data: {
    expenseId: expense.id, byUserId: userId, action: 'SUBMIT', fromStatus: null, toStatus: 'SUBMITTED',
    changes: {
      chain: levels, bandUpTo: band.upTo, chainCurrency: chain.currency,
      ...(over ? { overPlan: true, plannedAmount: Number(expense.plannedAmount), escalated } : {}),
      ...(emergency ? { emergency: true } : {}),
      ...(finalOnly ? { plannedCharge: true } : {}),
    },
  } }).catch(() => null);
  await notifyLevel(expense, levels[0], 1, levels.length).catch(() => null);
  if (emergency) await notifyEmergency(expense, chain).catch(() => null);
}

/** An emergency expense: every emergency approver hears at once, whatever level it is at. */
async function notifyEmergency(expense, chain) {
  const people = [...await emergencyPeople(chain, expense.companyId), ...await companyUsers(expense.companyId, ['SUPER_ADMIN'])];
  const what = await describe(expense);
  const seen = new Set();
  await Promise.all(people.filter((u) => u.id !== expense.createdById && !seen.has(u.id) && seen.add(u.id)).map((u) => notify({
    userId: u.id, type: 'SYSTEM', severity: 'ACTION_REQUIRED',
    title: 'Emergency trip expense: your approval',
    message: `${what} is marked emergency. As an emergency approver you can approve it now; that completes its approval.`,
    link: '/approvals', groupKey: `approval:expense:${expense.id}`,
  }).catch(() => null)));
}

async function assertCompany(user, companyId) {
  if (user.role === 'SUPER_ADMIN') return;
  const ids = await accessibleCompanyIds(user);
  if (ids !== 'ALL' && !ids.includes(companyId)) {
    // Named approvers may sit outside the company; they still may act on their level.
    return 'outside';
  }
  return null;
}

async function loadForAction(id) {
  const e = await prisma.tripExpense.findUnique({ where: { id } });
  if (!e) throw ApiError.notFound('Expense not found');
  return e;
}

/** Approve the level an expense is waiting at. */
export async function approveExpense(id, user, { note = null, ip = null } = {}) {
  const e = await loadForAction(id);
  if (!IN_CHAIN.includes(e.status)) throw ApiError.conflict('This expense is not waiting for approval');
  const chain = await getChain(e.companyId);
  const states = await statesFor([e], user);
  const st = states.get(e.id);
  if (!st.waitingFor) throw ApiError.conflict('This expense has passed every approval level');
  if (e.createdById === user.id && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot approve an expense you recorded yourself');
  const outside = await assertCompany(user, e.companyId);
  const named = st.waitingFor.people.some((p) => p.id === user.id);
  if (outside && !named && !isEmergency(user, chain)) throw ApiError.forbidden('No access to this company');
  if (!st.canAct) {
    const already = st.approvals.some((a) => a.by?.id === user.id);
    throw ApiError.forbidden(already
      ? 'You have already approved an earlier level of this expense; the next level needs someone else'
      : `This expense is waiting for ${st.waitingFor.label}${st.waitingFor.people.length ? ` (${st.waitingFor.people.map((p) => p.name).join(', ')})` : ''}`);
  }
  // An emergency expense approved by an emergency approver is done; the levels it skipped review it after.
  const completesEmergency = !!e.isEmergency && !!st.actsAsEmergency;
  const last = completesEmergency || st.done + 1 >= st.total;
  const to = last ? 'APPROVED' : st.done === 0 ? 'COORDINATOR_APPROVED' : 'MANAGER_APPROVED';
  // Guard on updatedAt as well: two approvers at the same level cannot both land.
  const res = await prisma.tripExpense.updateMany({ where: { id: e.id, status: e.status, updatedAt: e.updatedAt }, data: { status: to, approvedById: user.id } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this expense just now; refresh and try again');
  await prisma.tripExpenseHistory.create({ data: {
    expenseId: e.id, byUserId: user.id, action: 'APPROVE_STEP', fromStatus: e.status, toStatus: to, note: note || null,
    changes: { step: st.done + 1, of: st.total, level: st.waitingFor.label, emergency: !!st.actsAsEmergency, ...(completesEmergency ? { completesEmergency: true } : {}) },
  } });
  await logActivity({ userId: user.id, action: 'APPROVE', entity: 'TripExpense', entityId: e.id, metadata: { step: st.done + 1, of: st.total, to, emergency: !!st.actsAsEmergency }, ipAddress: ip }).catch(() => null);
  const fresh = await prisma.tripExpense.findUnique({ where: { id: e.id } });
  if (last) {
    if (e.createdById) {
      await notify({ userId: e.createdById, type: 'SYSTEM', title: 'Trip expense approved', message: completesEmergency ? `${await describe(e)} was approved as an emergency.` : `${await describe(e)} passed every approval level.`, link: '/approvals', groupKey: `approval:expense:${e.id}` }).catch(() => null);
    }
    if (completesEmergency) await notifySkipped(fresh, st, user).catch(() => null);
  } else {
    const next = (await statesFor([fresh])).get(e.id);
    const snapLevels = next.levels;
    const lvl = snapLevels[st.done + 1];
    if (lvl) await notifyLevel(fresh, { roles: lvl.roles, userIds: lvl.userIds }, st.done + 2, st.total);
  }
  return fresh;
}

/** After an emergency approval: the levels that were skipped are told, for review. */
async function notifySkipped(expense, st, by) {
  const what = await describe(expense);
  const skipped = st.levels.slice(st.done);
  const told = new Set([by.id, expense.createdById]);
  for (const l of skipped) {
    for (const u of await levelPeople({ roles: l.roles, userIds: l.userIds }, expense.companyId)) {
      if (told.has(u.id)) continue;
      told.add(u.id);
      await notify({
        userId: u.id, type: 'SYSTEM', severity: 'INFO',
        title: 'Emergency expense approved: for your review',
        message: `${what} was approved as an emergency by ${nameOf(by) || 'an emergency approver'} before it reached ${l.label}.`,
        link: '/approvals', groupKey: `approval:expense:${expense.id}`,
      }).catch(() => null);
    }
  }
}

/** Send back (RETURNED) or refuse (REJECTED) at the current level. */
export async function returnExpense(id, user, { reject = false, reason = null, ip = null } = {}) {
  const e = await loadForAction(id);
  if (!IN_CHAIN.includes(e.status)) throw ApiError.conflict('This expense is not waiting for approval');
  const why = String(reason || '').trim() || null;
  if (reject && !why) throw ApiError.badRequest('Give a reason when rejecting an expense');
  const st = (await statesFor([e], user)).get(e.id);
  const chain = await getChain(e.companyId);
  const atLevel = st.waitingFor?.people.some((p) => p.id === user.id);
  if (!(atLevel || isEmergency(user, chain) || user.role === 'SUPER_ADMIN')) {
    throw ApiError.forbidden(st.waitingFor ? `Only ${st.waitingFor.label} can return or reject it at this step` : 'Not allowed');
  }
  const to = reject ? 'REJECTED' : 'RETURNED';
  const res = await prisma.tripExpense.updateMany({ where: { id: e.id, status: e.status, updatedAt: e.updatedAt }, data: { status: to, approvedById: user.id, rejectionReason: why } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this expense just now; refresh and try again');
  await prisma.tripExpenseHistory.create({ data: { expenseId: e.id, byUserId: user.id, action: 'TRANSITION', fromStatus: e.status, toStatus: to, note: why, changes: { step: st.done + 1, level: st.waitingFor?.label || null } } });
  await logActivity({ userId: user.id, action: 'TRANSITION', entity: 'TripExpense', entityId: e.id, metadata: { from: e.status, to, reason: why }, ipAddress: ip }).catch(() => null);
  if (e.createdById) {
    await notify({ userId: e.createdById, type: 'SYSTEM', severity: 'ACTION_REQUIRED', title: reject ? 'Trip expense rejected' : 'Trip expense returned to you', message: `${await describe(e)}${why ? `: ${why}` : ''}`, link: '/fleet/finance', groupKey: `approval:expense:${e.id}` }).catch(() => null);
  }
  return prisma.tripExpense.findUnique({ where: { id: e.id } });
}

/* ── Lists ──────────────────────────────────────────────────────────────── */
const OVERSIGHT = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'FINANCE_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];

/**
 * Expenses still in their approval chain. `mine` = waiting for this user now;
 * `others` = the rest of what they may oversee (by role).
 */
export async function approvalsInbox(user, { tripId = null, companyId = null } = {}) {
  const ids = await accessibleCompanyIds(user);
  const where = { status: { in: IN_CHAIN } };
  if (tripId) where.tripId = tripId;
  if (companyId) where.companyId = companyId;
  // Named approvers outside the company still see their own items, so no
  // company filter when they are named on a chain; filter by result instead.
  const rows = await prisma.tripExpense.findMany({ where, orderBy: { createdAt: 'asc' }, take: 500 });
  const states = await statesFor(rows, user);
  const trips = uniq(rows.map((r) => r.tripId));
  const tripRows = trips.length ? await prisma.trip.findMany({ where: { id: { in: trips } }, select: { id: true, number: true } }) : [];
  const tripNo = new Map(tripRows.map((t) => [t.id, t.number]));
  const creators = uniq(rows.map((r) => r.createdById));
  const creatorRows = creators.length ? await prisma.user.findMany({ where: { id: { in: creators } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const creatorName = new Map(creatorRows.map((u) => [u.id, nameOf(u)]));
  const inScope = (r) => ids === 'ALL' || ids.includes(r.companyId);
  const items = rows.map((r) => {
    const st = states.get(r.id);
    return {
      id: r.id, kind: 'TRIP_EXPENSE', companyId: r.companyId, tripId: r.tripId, tripNumber: tripNo.get(r.tripId) || null,
      description: r.description, category: r.categoryCode || r.category, amount: Number(r.amount), currency: r.currency,
      isEmergency: !!r.isEmergency, plannedAmount: r.plannedAmount == null ? null : Number(r.plannedAmount), overPlan: overPlan(r),
      status: r.status, createdAt: r.createdAt, createdBy: r.createdById ? { id: r.createdById, name: creatorName.get(r.createdById) || null } : null,
      ...st,
    };
  }).filter((x) => x.waitingFor);
  const mine = items.filter((x) => x.yourTurn);
  const oversees = OVERSIGHT.includes(user.role);
  const others = items.filter((x) => !x.yourTurn && (inScope(x) || x.canAct) && (oversees || x.waitingFor.people.some((p) => p.id === user.id) || x.approvals.some((a) => a.by?.id === user.id) || x.createdBy?.id === user.id));
  return { mine, others };
}
