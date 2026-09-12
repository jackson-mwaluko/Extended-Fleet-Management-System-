import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

const D = (n) => new Decimal(n || 0);

// ── CSV parsing ───────────────────────────────────────────────────────────────
// Tolerant parser for the common bank-export shape. Handles quoted fields and
// a header row; maps flexible column names to our canonical fields.
export function parseCsv(text) {
  const rows = [];
  let field = '', row = [], inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (field !== '' || row.length) { row.push(field); rows.push(row); row = []; field = ''; }
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const pick = (headerMap, candidates) => { for (const c of candidates) { const k = norm(c); if (k in headerMap) return headerMap[k]; } return -1; };

// Turn raw CSV rows into normalized statement lines.
export function normalizeLines(rows) {
  if (!rows.length) return [];
  const header = rows[0].map(norm);
  const headerMap = {}; header.forEach((h, i) => { if (!(h in headerMap)) headerMap[h] = i; });
  const idxDate = pick(headerMap, ['date', 'valuedate', 'transactiondate', 'postingdate']);
  const idxDesc = pick(headerMap, ['description', 'narration', 'details', 'particulars', 'memo']);
  const idxRef = pick(headerMap, ['reference', 'ref', 'transactionref', 'chequeno', 'transactionid']);
  const idxDebit = pick(headerMap, ['debit', 'withdrawal', 'dr', 'moneyout']);
  const idxCredit = pick(headerMap, ['credit', 'deposit', 'cr', 'moneyin']);
  const idxAmount = pick(headerMap, ['amount', 'value']);
  const idxBalance = pick(headerMap, ['balance', 'runningbalance']);

  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const get = (i) => (i >= 0 && i < row.length ? String(row[i]).trim() : '');
    const num = (s) => { const v = parseFloat(String(s).replace(/[^0-9.-]/g, '')); return Number.isFinite(v) ? v : 0; };
    let debit = num(get(idxDebit));
    let credit = num(get(idxCredit));
    let amount;
    if (idxAmount >= 0 && idxDebit < 0 && idxCredit < 0) {
      amount = num(get(idxAmount));
      if (amount >= 0) credit = amount; else debit = Math.abs(amount);
    }
    amount = D(credit).minus(D(debit)).toNumber();
    const dateStr = get(idxDate);
    const valueDate = dateStr ? new Date(dateStr) : new Date();
    out.push({
      valueDate: Number.isNaN(valueDate.getTime()) ? new Date() : valueDate,
      description: get(idxDesc) || 'Statement line',
      reference: get(idxRef) || null,
      debit: D(debit).toFixed(2),
      credit: D(credit).toFixed(2),
      amount: D(amount).toFixed(2),
      runningBalance: idxBalance >= 0 ? D(num(get(idxBalance))).toFixed(2) : null,
    });
  }
  return out;
}

// ── Auto-matching ──────────────────────────────────────────────────────────────
// Score a statement line against a payment execution. Higher is better.
function scoreMatch(line, exec) {
  let score = 0;
  const lineOut = D(line.amount).lessThan(0); // debit = money out = a payment
  if (!lineOut) return 0; // executions are outgoing payments
  if (D(line.debit).equals(D(exec.paidAmount))) score += 60;
  else return 0; // amount must match exactly to be a candidate
  const ref = String(line.reference || '').toLowerCase();
  const execRefs = [exec.bankReference, exec.transactionReference, exec.mobileMoneyReference, exec.chequeNumber].filter(Boolean).map((x) => String(x).toLowerCase());
  if (ref && execRefs.some((er) => er && (er === ref || er.includes(ref) || ref.includes(er)))) score += 30;
  // Date proximity (within 3 days).
  const days = Math.abs((new Date(line.valueDate) - new Date(exec.paymentDate)) / 86400000);
  if (days <= 1) score += 10; else if (days <= 3) score += 5;
  return score;
}

// Given a statement, propose matches for its unmatched lines against recent
// executions in the same company/account that aren't already reconciled.
export async function suggestMatches(statementId, actor) {
  const stmt = await prisma.bankStatement.findUnique({ where: { id: statementId } });
  if (!stmt) throw ApiError.notFound('Statement not found');
  const lines = await prisma.bankStatementLine.findMany({ where: { statementId, matchStatus: 'UNMATCHED' } });
  const since = new Date(Date.now() - 90 * 86400000);
  const execs = await prisma.paymentExecution.findMany({
    where: { companyId: stmt.companyId, status: 'SUCCESS', paymentDate: { gte: since } },
    select: { id: true, requestId: true, paidAmount: true, paymentDate: true, bankReference: true, transactionReference: true, mobileMoneyReference: true, chequeNumber: true },
  });
  const taken = new Set((await prisma.bankStatementLine.findMany({ where: { statementId, matchedExecutionId: { not: null } }, select: { matchedExecutionId: true } })).map((l) => l.matchedExecutionId));

  let suggested = 0;
  for (const line of lines) {
    let best = null, bestScore = 0;
    for (const ex of execs) {
      if (taken.has(ex.id)) continue;
      const s = scoreMatch(line, ex);
      if (s > bestScore) { bestScore = s; best = ex; }
    }
    if (best && bestScore >= 60) {
      taken.add(best.id);
      suggested++;
      await prisma.bankStatementLine.update({
        where: { id: line.id },
        data: { matchStatus: 'SUGGESTED', matchedExecutionId: best.id, matchedPaymentRequestId: best.requestId, matchScore: bestScore },
      });
    }
  }
  await prisma.bankStatement.update({ where: { id: statementId }, data: { status: 'RECONCILING' } });
  return { suggested, total: lines.length };
}

// Confirm or reject a single line's match.
export async function setLineMatch(lineId, { status, executionId, paymentRequestId }, actor) {
  const line = await prisma.bankStatementLine.findUnique({ where: { id: lineId } });
  if (!line) throw ApiError.notFound('Line not found');
  const data = { matchStatus: status, matchedById: actor.id, matchedAt: new Date() };
  if (status === 'MATCHED' || status === 'MANUAL') {
    if (executionId) data.matchedExecutionId = executionId;
    if (paymentRequestId) data.matchedPaymentRequestId = paymentRequestId;
  }
  if (status === 'IGNORED' || status === 'UNMATCHED') { data.matchedExecutionId = null; data.matchedPaymentRequestId = null; data.matchScore = null; }
  const updated = await prisma.bankStatementLine.update({ where: { id: lineId }, data });
  // Refresh matched count.
  const matched = await prisma.bankStatementLine.count({ where: { statementId: line.statementId, matchStatus: { in: ['MATCHED', 'MANUAL'] } } });
  const total = await prisma.bankStatementLine.count({ where: { statementId: line.statementId } });
  await prisma.bankStatement.update({ where: { id: line.statementId }, data: { matchedCount: matched, status: matched >= total && total > 0 ? 'RECONCILED' : 'RECONCILING' } });
  return updated;
}

// Reconciliation summary: matched vs unmatched value, and difference against the
// statement's declared closing balance.
export async function reconciliationSummary(statementId) {
  const stmt = await prisma.bankStatement.findUnique({ where: { id: statementId } });
  if (!stmt) throw ApiError.notFound('Statement not found');
  const lines = await prisma.bankStatementLine.findMany({ where: { statementId } });
  const acc = { matched: 0, unmatched: 0, ignored: 0, matchedValue: D(0), unmatchedValue: D(0) };
  for (const l of lines) {
    if (['MATCHED', 'MANUAL'].includes(l.matchStatus)) { acc.matched++; acc.matchedValue = acc.matchedValue.plus(D(l.amount)); }
    else if (l.matchStatus === 'IGNORED') acc.ignored++;
    else { acc.unmatched++; acc.unmatchedValue = acc.unmatchedValue.plus(D(l.amount)); }
  }
  const movement = lines.reduce((a, l) => a.plus(D(l.amount)), D(0));
  const computedClosing = D(stmt.openingBalance).plus(movement);
  return {
    lineCount: lines.length,
    matched: acc.matched, unmatched: acc.unmatched, ignored: acc.ignored,
    matchedValue: acc.matchedValue.toFixed(2), unmatchedValue: acc.unmatchedValue.toFixed(2),
    openingBalance: D(stmt.openingBalance).toFixed(2),
    declaredClosing: D(stmt.closingBalance).toFixed(2),
    computedClosing: computedClosing.toFixed(2),
    difference: D(stmt.closingBalance).minus(computedClosing).toFixed(2),
    balanced: D(stmt.closingBalance).minus(computedClosing).abs().lessThanOrEqualTo(D('0.01')),
  };
}

export default { parseCsv, normalizeLines, suggestMatches, setLineMatch, reconciliationSummary };
