/*
 * Petty cash funds: a cash account (Finance's Cash & Bank, kind CASH) with a
 * custodian, a float it is topped up to, and a low-balance level.
 *
 *   Spending: the custodian's expenses are recorded against the cash account
 *             as before (Finance expenses), so the balance goes down.
 *   Top-ups:  a fund below its float appears in the Treasury queue
 *             (sources.js PETTY_CASH_TOPUP); Treasury pays it like anything
 *             else (prepared, released by someone else, confirmed), as a
 *             transfer from a bank account to the fund.
 *   Alerts:   daily, a fund below its low-balance level tells its custodian
 *             and Treasury.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { treasuryCompanies } from './treasury.service.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { SOURCES } from './sources.js';
import { TREASURY_OPERATORS, canOperate, canViewTreasury } from './access.js';

const bad = (m) => ApiError.badRequest(m);
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

async function shapeFunds(funds) {
  const states = new Map((await SOURCES.PETTY_CASH_TOPUP.shapes(funds)).map((o) => [o.sourceId, o]));
  const accounts = await prisma.finAccount.findMany({ where: { id: { in: funds.map((f) => f.bankAccountId).filter(Boolean) } }, select: { id: true, name: true } });
  const accName = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  return funds.map((f) => {
    const o = states.get(f.id);
    const balance = o ? Number(f.floatAmount) - o.outstanding : null;
    return {
      id: f.id, companyId: f.companyId, name: f.name, currency: f.currency, isActive: f.isActive,
      float: Number(f.floatAmount), lowLevel: Number(f.lowBalanceThreshold), accountId: f.bankAccountId, account: accName[f.bankAccountId] || null,
      custodianId: f.custodianId, custodian: o?.beneficiary || null, balance, topUp: o?.outstanding || 0, low: balance != null && balance < Number(f.lowBalanceThreshold),
    };
  });
}

export async function list(user, { actingCompanyId = null } = {}) {
  if (!canViewTreasury(user)) throw ApiError.forbidden('Treasury only');
  // Funds of the companies Treasury runs that this user can reach (a fund always has a company).
  const ids = (await treasuryCompanies(user, actingCompanyId)).map((c) => c.id);
  const funds = ids.length ? await prisma.pettyCashFund.findMany({ where: { companyId: { in: ids } }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }) : [];
  return { rows: await shapeFunds(funds), canManage: canOperate(user) };
}

async function checkAccount(companyId, accountId, currency) {
  const a = accountId ? await prisma.finAccount.findUnique({ where: { id: accountId } }) : null;
  if (!a || a.companyId !== companyId || !a.isActive) throw bad('Choose an open cash account of this company.');
  if (a.kind !== 'CASH') throw bad('A petty cash fund uses a cash account (Finance → Cash & Bank, kind Cash).');
  if (currency && String(a.currency).toUpperCase() !== String(currency).toUpperCase()) throw bad(`That account is in ${a.currency}.`);
  return a;
}

function amounts(body, current = {}) {
  const float = Number(body.float ?? current.floatAmount);
  const low = Number(body.lowLevel ?? current.lowBalanceThreshold ?? 0);
  if (!(float > 0)) throw bad('Enter the float the fund is topped up to.');
  if (low < 0 || low > float) throw bad('The low-balance level must be between 0 and the float.');
  return { floatAmount: float, lowBalanceThreshold: low };
}

export async function create(req, body = {}) {
  if (!canOperate(req.user)) throw ApiError.forbidden('Only Treasury sets up petty cash funds.');
  const account = await prisma.finAccount.findUnique({ where: { id: String(body.accountId || '') } });
  if (!account || !(await canAccessCompany(req.user, account.companyId))) throw bad('Choose an open cash account.');
  await checkAccount(account.companyId, account.id);
  const name = String(body.name || '').trim();
  if (!name) throw bad('Name the fund (e.g. Head office petty cash).');
  const taken = await prisma.pettyCashFund.findFirst({ where: { bankAccountId: account.id, isActive: true } });
  if (taken) throw bad(`${account.name} already holds the ${taken.name} fund.`);
  if (body.custodianId) {
    const u = await prisma.user.findUnique({ where: { id: body.custodianId }, select: { id: true, isActive: true, role: true, companyId: true } });
    if (!u?.isActive || !(await canAccessCompany(u, account.companyId))) throw bad('The custodian must work for this company.');
  }
  const f = await prisma.pettyCashFund.create({ data: {
    companyId: account.companyId, name: name.slice(0, 120), currency: account.currency, bankAccountId: account.id,
    custodianId: body.custodianId || null, ...amounts(body), createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_PETTY_CASH_CREATE', entity: 'PettyCashFund', entityId: f.id, metadata: { name: f.name, float: Number(f.floatAmount) } }).catch(() => null);
  return (await shapeFunds([f]))[0];
}

export async function update(req, id, body = {}) {
  if (!canOperate(req.user)) throw ApiError.forbidden('Only Treasury changes petty cash funds.');
  const f = await prisma.pettyCashFund.findUnique({ where: { id } });
  if (!f || !(await canAccessCompany(req.user, f.companyId))) throw ApiError.notFound('Fund not found');
  const data = { ...amounts(body, f) };
  if (body.name !== undefined) data.name = String(body.name || '').trim().slice(0, 120) || f.name;
  if (body.custodianId !== undefined) data.custodianId = body.custodianId || null;
  if (body.isActive !== undefined) data.isActive = !!body.isActive;
  const out = await prisma.pettyCashFund.update({ where: { id }, data });
  await logActivity({ userId: req.user.id, action: 'TREASURY_PETTY_CASH_UPDATE', entity: 'PettyCashFund', entityId: id, metadata: { float: Number(out.floatAmount), isActive: out.isActive } }).catch(() => null);
  return (await shapeFunds([out]))[0];
}

/** Daily: funds below their low-balance level tell the custodian and Treasury (once a day). */
export async function runPettyCashAlerts(now = new Date()) {
  const { isEnabled, any } = await moduleEnabledResolver('treasury');
  if (!any) return { low: 0 };
  const funds = (await prisma.pettyCashFund.findMany({ where: { isActive: true } })).filter((f) => isEnabled(f.companyId));
  const rows = (await shapeFunds(funds)).filter((f) => f.low);
  const since = new Date(now.getTime() - 20 * 3600000);
  for (const f of rows) {
    const officers = await companyUsers(f.companyId, TREASURY_OPERATORS.filter((r) => r !== 'SUPER_ADMIN')).catch(() => []);
    for (const userId of [...new Set([f.custodianId, ...officers.map((u) => u.id)].filter(Boolean))]) {
      await notify({
        userId, type: 'SYSTEM', severity: 'WARNING', link: '/treasury/petty-cash', onceSince: since,
        title: `Petty cash low: ${f.name}`, message: `${money(f.balance, f.currency)} left, below ${money(f.lowLevel, f.currency)}. A top-up of ${money(f.topUp, f.currency)} is in the Treasury queue.`,
      }).catch(() => null);
    }
  }
  return { low: rows.length };
}
