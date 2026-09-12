import prisma from '../../config/prisma.js';

// Sequential, human-readable references. Uniqueness is also enforced at the DB
// (unique columns) so a race can only ever fail the insert, never duplicate.
async function nextSeq(model, field, prefix) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-`;
  const last = await prisma[model].findFirst({
    where: { [field]: { startsWith: like } },
    orderBy: { [field]: 'desc' },
    select: { [field]: true },
  });
  let n = 1;
  if (last?.[field]) {
    const tail = String(last[field]).split('-').pop();
    n = (parseInt(tail, 10) || 0) + 1;
  }
  return `${like}${String(n).padStart(6, '0')}`;
}

export const nextPaymentNumber = () => nextSeq('paymentRequest', 'number', 'PR');
export const nextReversalNumber = () => nextSeq('paymentReversal', 'number', 'REV');
export const nextBatchNumber = () => nextSeq('paymentBatch', 'number', 'BAT');

export default { nextPaymentNumber, nextReversalNumber, nextBatchNumber };
