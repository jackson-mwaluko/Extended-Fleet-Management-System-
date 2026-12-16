/** Mark the original execution as reversed without changing the payment's audit history. */
export function reverseTreasuryLine(tx, { companyId, sourceType, sourceId, executionId, reversedAt, reason }) {
  return tx.paymentBatchItem.updateMany({
    where: { companyId, sourceType, sourceId, executionId, status: 'PAID' },
    data: { status: 'REVERSED', reversedAt, reversalReason: reason },
  });
}
