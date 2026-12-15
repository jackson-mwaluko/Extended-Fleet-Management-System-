import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';

export const QUOTE_STAGES = ['DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'REJECTED', 'EXPIRED'];

export function quoteStatus(quote, now = new Date()) {
  return quote.status === 'SENT' && new Date(quote.validUntil) < now ? 'EXPIRED' : quote.status;
}

export function quoteAmounts(lines, rate) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 50) throw ApiError.badRequest('Add between 1 and 50 quotation lines');
  const taxRate = Number(rate ?? 0);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100 || !D(taxRate).equals(D(taxRate).toDecimalPlaces(4))) throw ApiError.badRequest('Enter a tax rate from 0 to 100');
  const clean = lines.map((line, index) => {
    const description = typeof line?.description === 'string' ? line.description.trim() : '';
    const quantity = Number(line?.quantity);
    const unitPrice = Number(line?.unitPrice);
    if (!description || description.length > 300 || !Number.isFinite(quantity) || quantity <= 0 || quantity >= 1e10
      || line?.unitPrice === '' || line?.unitPrice == null || !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice >= 1e14
      || quantity !== round2(quantity) || unitPrice !== round2(unitPrice)) {
      throw ApiError.badRequest(`Check the description, quantity and unit price on line ${index + 1}. Amounts accept up to two decimal places.`);
    }
    return { description, quantity, unitPrice, amount: round2(D(quantity).mul(unitPrice)) };
  });
  const subtotal = clean.reduce((sum, line) => sum.plus(line.amount), D(0));
  const taxAmount = subtotal.mul(taxRate).div(100).toDecimalPlaces(2);
  const total = subtotal.plus(taxAmount);
  if (total.lte(0) || total.gte(1e14)) throw ApiError.badRequest('Enter a positive quotation total under 100 trillion');
  return { lines: clean, subtotal: round2(subtotal), taxRate, taxAmount: round2(taxAmount), total: round2(total) };
}

export function quotationPipeline(quotes, convert, now = new Date()) {
  const buckets = new Map(QUOTE_STAGES.map((status) => [status, { status, count: 0, amount: D(0) }]));
  const unconverted = new Set();
  for (const quote of quotes) {
    const row = buckets.get(quoteStatus(quote, now));
    if (!row) continue;
    row.count += 1;
    const amount = convert(quote.total, quote.currency, quote.createdAt);
    if (amount == null) unconverted.add(quote.currency);
    else row.amount = row.amount.plus(amount);
  }
  const open = ['DRAFT', 'SENT', 'ACCEPTED'].reduce((sum, status) => sum.plus(buckets.get(status).amount), D(0));
  return { openValue: round2(open), stages: [...buckets.values()].map((row) => ({ ...row, amount: round2(row.amount) })), unconverted: [...unconverted].sort() };
}
