import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { audit, lockFinancePeriods, nextNumber, withNumberRetry, writeCompany } from '../../services/finance/guards.js';
import { D, round2 } from '../../services/finance/money.js';
import { currencyTotals, financeSourceLink, ledgerWindow, pendingPosting, postingCandidates, postingToken } from '../../services/finance/glRegister.service.js';

const lineShape = (line, doc) => ({
  id: line.id, doc: doc.sourceKey, date: doc.postedOn, memo: doc.memo, link: financeSourceLink(doc.sourceKey),
  register: doc.register, currency: doc.currency, accountKey: line.accountKey, code: line.code, account: line.account,
  debit: Number(line.debit), credit: Number(line.credit),
});

export const preview = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const { from, to } = ledgerWindow(req.query);
  const { ready, ...status } = await pendingPosting(prisma, companyId, await postingCandidates(companyId, from, to));
  const totals = currencyTotals(ready.flatMap((doc) => doc.lines.map((line) => ({ ...line, currency: doc.currency }))));
  res.json({ success: true, data: { ...status, companyId, documents: ready.length, totals, token: postingToken(ready) } });
});

export const post = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const { from, to } = ledgerWindow(req.body);
  if (typeof req.body?.token !== 'string') throw ApiError.badRequest('Preview the posting register first');
  const register = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await lockFinancePeriods(tx, companyId);
    const candidates = await postingCandidates(companyId, from, to, tx);
    const { ready, unbalanced } = await pendingPosting(tx, companyId, candidates);
    if (postingToken(ready) !== req.body.token) throw ApiError.conflict('The pending postings changed. Refresh the preview and review the totals.');
    if (!ready.length) throw ApiError.conflict('There are no new documents in open periods');
    if (unbalanced.length) throw ApiError.conflict(`Unbalanced source documents: ${unbalanced.slice(0, 5).join(', ')}`);
    return tx.finGlRegister.create({
      data: {
        companyId, number: await nextNumber(tx, 'finGlRegister', companyId, 'GLR'), sourceFrom: from, sourceTo: to, createdById: req.user.id,
        documents: { create: ready.map(({ lines, ...doc }) => ({ ...doc, companyId, lines: { create: lines } })) },
      },
      include: { _count: { select: { documents: true } } },
    });
  }, { timeout: 30_000 }));
  await audit(req, 'POST', 'FinGlRegister', register.id, { companyId, number: register.number, documents: register._count.documents });
  res.status(201).json({ success: true, data: register });
});

export const registers = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const { from, to } = ledgerWindow(req.query);
  const data = await prisma.finGlRegister.findMany({
    where: { companyId, createdAt: { gte: from, lte: to } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { _count: { select: { documents: true } } },
  });
  res.json({ success: true, data });
});

export const registerDetail = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const register = await prisma.finGlRegister.findUnique({
    where: { id: req.params.id, companyId },
    include: { documents: { orderBy: [{ postedOn: 'asc' }, { sourceKey: 'asc' }], include: { lines: { orderBy: { id: 'asc' } } } } },
  });
  if (!register) throw ApiError.notFound('Register not found');
  const { documents, ...header } = register;
  const lines = documents.flatMap((doc) => doc.lines.map((line) => lineShape(line, doc)));
  res.json({ success: true, data: { ...header, lines, totals: currencyTotals(lines) } });
});

export const entries = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const { from, to } = ledgerWindow(req.query);
  const key = typeof req.query.account === 'string' ? req.query.account : '';
  const currency = typeof req.query.currency === 'string' ? req.query.currency : '';
  const accountWhere = key ? { accountKey: key } : {};
  const currencyWhere = currency ? { currency } : {};
  const withBalance = Boolean(key && currency);
  const [periodLines, options, prior] = await Promise.all([
    prisma.finGlLine.findMany({
      where: { ...accountWhere, document: { companyId, ...currencyWhere, postedOn: { gte: from, lte: to } } },
      orderBy: [{ document: { postedOn: 'asc' } }, { id: 'asc' }],
      include: { document: { include: { register: { select: { id: true, number: true } } } } },
    }),
    prisma.finGlLine.findMany({ where: { document: { companyId } }, distinct: ['accountKey'], orderBy: { id: 'desc' }, select: { accountKey: true, code: true, account: true } }),
    withBalance ? prisma.finGlLine.aggregate({ where: { ...accountWhere, document: { companyId, ...currencyWhere, postedOn: { lt: from } } }, _sum: { debit: true, credit: true } }) : null,
  ]);
  const opening = withBalance ? round2(D(prior._sum.debit).minus(D(prior._sum.credit))) : null;
  let balance = D(opening);
  const lines = periodLines.map((line) => {
    const row = lineShape(line, line.document);
    if (!withBalance) return row;
    balance = balance.plus(line.debit).minus(line.credit);
    return { ...row, balance: round2(balance) };
  });
  res.json({ success: true, data: { lines, accounts: options.sort((a, b) => a.account.localeCompare(b.account)), totals: currencyTotals(lines), opening, closing: withBalance ? round2(balance) : null } });
});
