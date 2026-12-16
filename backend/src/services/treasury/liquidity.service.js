/*
 * Treasury phase 3: cash and liquidity.
 *
 *   Position   every account's balance, minimum, restricted, committed and
 *              available (cashPosition.js), totals by currency, facility
 *              headroom (financing.service) and total liquidity = available
 *              + what can still be drawn.
 *   Restricted cash held back from paying: restrictions Treasury records
 *              (released by hand or past their end date) and guarantee
 *              margins; plus each account's minimum balance.
 *   Forecast   Finance's 13-week cash forecast (finance/cashForecast.service)
 *              for the Treasury companies, with what only Treasury knows:
 *              other departments' approved payments in its queue, loan
 *              instalments and recurring payments not yet raised. The
 *              "floor" is the cash that must stay (minimums + restricted):
 *              falling below it is a shortfall even while the bank is positive.
 *   Alerts     live on the page, and daily to Treasury and the GCFO:
 *              accounts below their minimum, overdrawn or over-committed,
 *              overdraft past its limit, instalments due or overdue,
 *              facilities near their limit or maturity, guarantees expiring
 *              or expired, restrictions ending, a forecast shortfall.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { cashForecast, weekStartOf, WEEKS } from '../finance/cashForecast.service.js';
import { converterFor } from '../finance/ledger.service.js';
import { canOperate, canViewTreasury } from './access.js';
import { positions } from './cashPosition.js';
import { SOURCES } from './sources.js';
import { treasuryCompanies } from './treasury.service.js';
import { advance } from './recurring.service.js';
import { loadFacilities, facilityState, dueInstalments, listFacilities, listGuarantees } from './financing.service.js';

export const RESTRICTION_KINDS = ['LIEN', 'ESCROW', 'COURT_ORDER', 'DEPOSIT', 'OTHER'];
// Other departments' payables the Finance forecast does not already count.
const QUEUE_ONLY = ['SALARY_ADVANCE', 'STAFF_LOAN', 'TRIP_EXPENSE', 'DRIVER_EARNING', 'FINANCE_EXPENSE', 'PETTY_CASH_TOPUP'];
const ALERT_ROLES = ['TREASURY_MANAGER', 'TREASURY', 'GCFO'];
const SHORTFALL_WEEKS = 4;
const DAY = 864e5;

const bad = (m) => ApiError.badRequest(m);
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const byCurrency = (rows, valueOf, currencyOf = (r) => r.currency) => {
  const out = {};
  for (const r of rows) { const c = currencyOf(r) || 'TZS'; out[c] = round2((out[c] || 0) + Number(valueOf(r) || 0)); }
  return out;
};

/** Active accounts of the companies, with their position. */
async function accountsOf(companies) {
  const name = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const rows = await prisma.finAccount.findMany({ where: { companyId: { in: companies.map((c) => c.id) }, isActive: true }, orderBy: [{ companyId: 'asc' }, { name: 'asc' }] });
  const pos = await positions(rows.map((a) => a.id));
  return rows.map((a) => ({ id: a.id, companyId: a.companyId, company: name[a.companyId], name: a.name, kind: a.kind, bankName: a.bankName, accountNumber: a.accountNumber, currency: a.currency, ...pos.get(a.id) }));
}

/* ── Position ─────────────────────────────────────────────────────────── */

export async function position(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  const ids = companies.map((c) => c.id);
  if (!ids.length) return { companies: [], accounts: [], totals: {}, facilities: [], guarantees: [], restrictions: [] };
  const [accounts, facilities, guarantees, restrictions] = await Promise.all([
    accountsOf(companies),
    listFacilities(user, ids),
    listGuarantees(user, ids),
    prisma.treasuryRestriction.findMany({ where: { companyId: { in: ids }, releasedAt: null }, orderBy: { createdAt: 'desc' } }),
  ]);
  const live = facilities.filter((f) => f.status === 'ACTIVE');
  const sums = {
    balance: byCurrency(accounts, (a) => a.balance), minimum: byCurrency(accounts, (a) => a.minimum), restricted: byCurrency(accounts, (a) => a.restricted),
    committed: byCurrency(accounts, (a) => a.committed), available: byCurrency(accounts, (a) => a.available),
    headroom: byCurrency(live, (f) => f.headroom), drawn: byCurrency(live, (f) => f.drawn),
    guarantees: byCurrency(guarantees.filter((g) => g.status === 'ACTIVE'), (g) => g.amount),
  };
  const currencies = [...new Set(Object.values(sums).flatMap((m) => Object.keys(m)))].sort();
  const totals = Object.fromEntries(currencies.map((c) => {
    const row = Object.fromEntries(Object.entries(sums).map(([k, m]) => [k, m[c] || 0]));
    return [c, { ...row, liquidity: round2(row.available + row.headroom) }];
  }));
  const accName = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const now = new Date();
  return {
    companies, accounts, totals, facilities: live, guarantees: guarantees.filter((g) => g.status === 'ACTIVE'),
    restrictions: restrictions.map((r) => ({ ...r, amount: Number(r.amount), account: accName[r.accountId] || null, active: new Date(r.startDate) <= now && (!r.endDate || new Date(r.endDate) > now) })),
    canOperate: canOperate(user),
  };
}

/* ── Restrictions and minimum balances ────────────────────────────────── */

async function operableAccount(user, accountId) {
  if (!canOperate(user)) throw ApiError.forbidden('Only a Treasury officer can do that.');
  const a = accountId ? await prisma.finAccount.findUnique({ where: { id: accountId } }) : null;
  if (!a || !(await canAccessCompany(user, a.companyId))) throw ApiError.notFound('Account not found');
  return a;
}

export async function setMinimum(req, accountId, { minimumBalance } = {}) {
  const a = await operableAccount(req.user, accountId);
  const n = round2(minimumBalance);
  if (!(n >= 0)) throw bad('The minimum balance is zero or more.');
  await prisma.finAccount.update({ where: { id: a.id }, data: { minimumBalance: n } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_MINIMUM_BALANCE', entity: 'FinAccount', entityId: a.id, metadata: { from: Number(a.minimumBalance || 0), to: n } }).catch(() => null);
  return { id: a.id, minimumBalance: n };
}

export async function createRestriction(req, body = {}) {
  const a = await operableAccount(req.user, body.accountId);
  const amount = round2(body.amount);
  if (!(amount > 0)) throw bad('Enter the amount held back.');
  const kind = String(body.kind || 'OTHER').toUpperCase();
  if (!RESTRICTION_KINDS.includes(kind)) throw bad('Choose why the cash is held back.');
  const reason = text(body.reason, 300);
  if (reason.length < 3) throw bad('Describe the restriction.');
  const startDate = body.startDate ? new Date(body.startDate) : new Date();
  const endDate = body.endDate ? new Date(body.endDate) : null;
  if (Number.isNaN(startDate.getTime()) || (endDate && (Number.isNaN(endDate.getTime()) || endDate <= startDate))) throw bad('The end date must come after the start.');
  const r = await prisma.treasuryRestriction.create({ data: { companyId: a.companyId, accountId: a.id, amount, currency: a.currency, kind, reason, startDate, endDate, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_RESTRICTION_CREATE', entity: 'TreasuryRestriction', entityId: r.id, metadata: { accountId: a.id, amount, kind } }).catch(() => null);
  return { ...r, amount: Number(r.amount) };
}

export async function releaseRestriction(req, id, { note } = {}) {
  if (!canOperate(req.user)) throw ApiError.forbidden('Only a Treasury officer can do that.');
  const r = await prisma.treasuryRestriction.findUnique({ where: { id } });
  if (!r || !(await canAccessCompany(req.user, r.companyId))) throw ApiError.notFound('Restriction not found');
  const res = await prisma.treasuryRestriction.updateMany({ where: { id, releasedAt: null }, data: { releasedAt: new Date(), releasedById: req.user.id, releaseNote: text(note, 500) || null } });
  if (!res.count) throw ApiError.conflict('Already released.');
  await logActivity({ userId: req.user.id, action: 'TREASURY_RESTRICTION_RELEASE', entity: 'TreasuryRestriction', entityId: id, metadata: { amount: Number(r.amount) } }).catch(() => null);
  return { id, released: true };
}

/* ── Forecast ─────────────────────────────────────────────────────────── */

/** Occurrences of recurring templates in [from, until) not yet raised as payment requests (pure). */
export function recurringOccurrences(templates, from, until) {
  const out = [];
  for (const t of templates) {
    if (!t.isActive) continue;
    let d = new Date(t.nextDueDate);
    for (let i = 0; i < 60 && d < until; i += 1) {
      if (t.endDate && d > new Date(t.endDate)) break;
      const raised = t.lastRaisedFor && new Date(t.lastRaisedFor).getTime() === d.getTime();
      if (d >= from && !raised) out.push({ template: t, date: new Date(d) });
      d = advance(d, t.frequency);
    }
  }
  return out;
}

/** Lines only Treasury knows, shaped like the Finance forecast's own. */
async function treasuryLines(ids, now) {
  const from = weekStartOf(now);
  const until = new Date(from.getTime() + WEEKS * 7 * DAY);
  const lines = [];
  for (const type of QUEUE_ONLY) {
    const rows = await SOURCES[type].list(ids).catch(() => []);
    for (const o of rows.filter((x) => x.outstanding > 0.005)) {
      lines.push({ id: `tq:${type}:${o.sourceId}`, source: 'TREASURY_QUEUE', category: type, direction: 'OUT', ref: o.number, label: o.beneficiary || o.description, date: o.dueDate || null, amount: round2(o.outstanding), currency: o.currency, certainty: 'CONFIRMED', note: 'In the Treasury queue', link: '/treasury/queue' });
    }
  }
  for (const i of await dueInstalments(ids, { until })) {
    lines.push({ id: `loan:${i.id}`, source: 'FACILITY', category: 'LOAN_REPAYMENTS', direction: 'OUT', ref: `${i.facility.reference || i.facility.name} #${i.sequence}`, label: `${i.facility.lender} · instalment ${i.sequence}`, date: i.dueDate, amount: i.amount, currency: i.currency, certainty: 'CONFIRMED', link: '/treasury/financing' });
  }
  const templates = await prisma.treasuryRecurringPayment.findMany({ where: { companyId: { in: ids }, isActive: true } }).catch(() => []);
  for (const { template: t, date } of recurringOccurrences(templates, from, until)) {
    lines.push({ id: `rec:${t.id}:${ymd(date)}`, source: 'RECURRING', category: 'RECURRING', direction: 'OUT', ref: t.name, label: t.payee || t.name, date, amount: round2(t.amount), currency: t.currency, certainty: 'EXPECTED', note: 'Recurring, not yet raised', link: '/treasury/recurring' });
  }
  return lines;
}

/** The cash that must stay (minimums + restricted), in the forecast currency; null when a rate is missing. */
function floorOf(accounts, convert) {
  let total = 0;
  for (const a of accounts) {
    const held = Number(a.minimum || 0) + Number(a.restricted || 0);
    if (!held) continue;
    const v = convert(held, a.currency);
    if (v == null) return null;
    total += Number(v);
  }
  return round2(total);
}

/** First week a scenario closes below the floor (pure). */
export function belowFloor(weeks, floor, key = 'closingExpected') {
  const w = weeks.find((x) => x[key] < floor - 0.005);
  return w ? { week: w.week, from: w.from, closing: w[key], gap: round2(floor - w[key]) } : null;
}

async function forecastFor(companies, { reportingCompanyId = null, currency = null, now = new Date() } = {}) {
  const ids = companies.map((c) => c.id);
  const [extra, accounts] = await Promise.all([treasuryLines(ids, now), accountsOf(companies)]);
  const data = await cashForecast({ companyId: { in: ids } }, { reportingCompanyId, currency, now, extraLines: extra });
  const { convert } = await converterFor(reportingCompanyId, data.currency);
  const floor = floorOf(accounts, convert);
  const headroom = companies.length ? (await loadFacilities({ companyId: { in: ids }, status: 'ACTIVE' })).reduce((s, x) => {
    const v = convert(facilityState(x.f, x).headroom, x.f.currency);
    return v == null ? s : s + Number(v);
  }, 0) : 0;
  return {
    ...data, floor, headroom: round2(headroom),
    belowFloor: floor == null ? null : { expected: belowFloor(data.weeks, floor, 'closingExpected'), downside: belowFloor(data.weeks, floor, 'closingDownside') },
    treasuryLines: extra.length,
  };
}

export async function forecast(user, { actingCompanyId = null, currency = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  const companies = await treasuryCompanies(user, actingCompanyId);
  if (!companies.length) return null;
  return forecastFor(companies, { reportingCompanyId: actingCompanyId || user.companyId || companies[0].id, currency });
}

/* ── Alerts ───────────────────────────────────────────────────────────── */

/** The liquidity alerts for these companies (no forecast: that one is costly and added by the caller). */
export async function computeAlerts(companies, now = new Date()) {
  const ids = companies.map((c) => c.id);
  if (!ids.length) return [];
  const name = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  const [accounts, facilities, guarantees, restrictions] = await Promise.all([
    accountsOf(companies),
    loadFacilities({ companyId: { in: ids }, status: 'ACTIVE' }),
    prisma.treasuryGuarantee.findMany({ where: { companyId: { in: ids }, status: 'ACTIVE' } }),
    prisma.treasuryRestriction.findMany({ where: { companyId: { in: ids }, releasedAt: null, endDate: { not: null } } }),
  ]);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const days = (d) => Math.ceil((new Date(d) - today) / DAY);
  const overdraftOn = new Map(facilities.filter((x) => x.f.kind === 'OVERDRAFT' && x.f.accountId).map((x) => [x.f.accountId, x]));
  const out = [];
  const push = (a) => out.push({ ...a, company: name[a.companyId] || null });
  for (const a of accounts) {
    const od = overdraftOn.get(a.id);
    if (a.balance < -0.005 && !od) push({ id: `overdrawn:${a.id}`, code: 'OVERDRAWN', severity: 'CRITICAL', companyId: a.companyId, title: `Overdrawn: ${a.name}`, message: `${money(a.balance, a.currency)} with no overdraft facility recorded.`, link: '/treasury/liquidity' });
    else if (a.minimum > 0 && a.balance < a.minimum - 0.005) push({ id: `minimum:${a.id}`, code: 'BELOW_MINIMUM', severity: 'WARNING', companyId: a.companyId, title: `Below minimum: ${a.name}`, message: `${money(a.balance, a.currency)}, under the ${money(a.minimum, a.currency)} kept in it.`, link: '/treasury/liquidity' });
    if (a.available < -0.005 && a.committed > 0) push({ id: `overcommitted:${a.id}`, code: 'OVER_COMMITTED', severity: 'CRITICAL', companyId: a.companyId, title: `More committed than available: ${a.name}`, message: `${money(a.committed, a.currency)} is promised from it; ${money(a.available, a.currency)} available. Fund it or move payments to another account.`, link: '/treasury/liquidity' });
  }
  for (const x of facilities) {
    const f = x.f;
    const st = facilityState(f, x);
    if (f.kind === 'OVERDRAFT' && st.drawn > st.limit + 0.005) push({ id: `overlimit:${f.id}`, code: 'OVER_LIMIT', severity: 'CRITICAL', companyId: f.companyId, title: `Overdraft over its limit: ${f.name}`, message: `${money(st.drawn, f.currency)} drawn on a ${money(st.limit, f.currency)} limit.`, link: '/treasury/financing' });
    else if (st.limit > 0 && st.utilisation >= 90) push({ id: `utilisation:${f.id}`, code: 'NEAR_LIMIT', severity: 'WARNING', companyId: f.companyId, title: `Facility ${st.utilisation}% used: ${f.name}`, message: `${money(st.headroom, f.currency)} of headroom left with ${f.lender}.`, link: '/treasury/financing' });
    if (st.overdue.count) push({ id: `overdue:${f.id}`, code: 'INSTALMENT_OVERDUE', severity: 'CRITICAL', companyId: f.companyId, title: `Repayment overdue: ${f.name}`, message: `${st.overdue.count} instalment${st.overdue.count === 1 ? '' : 's'} (${money(st.overdue.amount, f.currency)}) past due to ${f.lender}.`, link: '/treasury/financing' });
    else if (st.next && days(st.next.dueDate) <= 7) push({ id: `due:${st.next.id}`, code: 'INSTALMENT_DUE', severity: 'WARNING', companyId: f.companyId, title: `Repayment due ${ymd(st.next.dueDate)}: ${f.name}`, message: `${money(st.next.amount, f.currency)} to ${f.lender}. It is in the Treasury queue.`, link: '/treasury/queue' });
    if (f.maturityDate && days(f.maturityDate) <= 60) push({ id: `maturity:${f.id}`, code: 'MATURING', severity: days(f.maturityDate) <= 14 ? 'WARNING' : 'INFO', companyId: f.companyId, title: `Facility ${days(f.maturityDate) < 0 ? 'past maturity' : 'matures'} ${ymd(f.maturityDate)}: ${f.name}`, message: `${money(st.drawn, f.currency)} drawn with ${f.lender}. Plan to repay or renew.`, link: '/treasury/financing' });
  }
  for (const g of guarantees) {
    const d = days(g.expiryDate);
    if (d < 0) push({ id: `gexpired:${g.id}`, code: 'GUARANTEE_EXPIRED', severity: 'WARNING', companyId: g.companyId, title: `Guarantee expired: ${g.reference}`, message: `${g.beneficiary} · ${money(g.amount, g.currency)} expired ${ymd(g.expiryDate)}. Confirm it is released (and its margin freed) or extended.`, link: '/treasury/financing?tab=guarantees' });
    else if (d <= 30) push({ id: `gexpiry:${g.id}`, code: 'GUARANTEE_EXPIRING', severity: d <= 7 ? 'WARNING' : 'INFO', companyId: g.companyId, title: `Guarantee expires in ${d} day${d === 1 ? '' : 's'}: ${g.reference}`, message: `${g.beneficiary} · ${money(g.amount, g.currency)} with ${g.issuingBank}. Extend it if the contract still needs it.`, link: '/treasury/financing?tab=guarantees' });
  }
  for (const r of restrictions) {
    const d = days(r.endDate);
    if (d >= 0 && d <= 7) push({ id: `restriction:${r.id}`, code: 'RESTRICTION_ENDING', severity: 'INFO', companyId: r.companyId, title: `Restriction ends ${ymd(r.endDate)}`, message: `${money(r.amount, r.currency)} · ${r.reason} becomes available.`, link: '/treasury/liquidity' });
  }
  const rank = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export async function alerts(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  return computeAlerts(await treasuryCompanies(user, actingCompanyId));
}

/** Daily: each Treasury company's warnings and critical alerts, and a forecast shortfall, to Treasury and the GCFO (once a day each). */
export async function runLiquidityAlerts(now = new Date()) {
  const { isEnabled, any } = await moduleEnabledResolver('treasury');
  if (!any) return { companies: 0, sent: 0 };
  const companies = (await prisma.company.findMany({ where: { deletedAt: null }, select: { id: true, name: true } })).filter((c) => isEnabled(c.id));
  const since = new Date(now.getTime() - 20 * 3600000);
  let sent = 0;
  for (const c of companies) {
    const list = (await computeAlerts([c], now).catch(() => [])).filter((a) => a.severity !== 'INFO');
    const f = await forecastFor([c], { reportingCompanyId: c.id, now }).catch(() => null);
    const short = f?.belowFloor?.expected;
    if (short && short.week <= SHORTFALL_WEEKS) {
      list.push({ id: `shortfall:${c.id}`, code: 'FORECAST_SHORTFALL', severity: 'CRITICAL', companyId: c.id, title: `Cash shortfall forecast in week ${short.week}`, message: `${c.name}: cash is forecast at ${money(short.closing, f.currency)} in the week of ${short.from}, ${money(short.gap, f.currency)} below what must stay in the accounts. Arrange funding or move payments.`, link: '/treasury/liquidity?tab=forecast' });
    }
    if (!list.length) continue;
    const people = await companyUsers(c.id, ALERT_ROLES).catch(() => []);
    for (const a of list) {
      for (const u of people) {
        const n = await notify({ userId: u.id, type: 'SYSTEM', severity: a.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING', link: `${a.link}${a.link.includes('?') ? '&' : '?'}alert=${encodeURIComponent(a.id)}`, onceSince: since, title: a.title, message: a.message }).catch(() => null);
        if (n) sent += 1;
      }
    }
  }
  return { companies: companies.length, sent };
}
