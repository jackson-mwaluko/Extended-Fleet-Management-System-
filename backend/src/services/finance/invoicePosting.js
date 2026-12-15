export const ISSUED_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID'];

export const issuedInvoiceWhere = {
  OR: [
    { status: { in: ISSUED_INVOICE_STATUSES } },
    { status: 'CANCELLED', issuedAt: { not: null } },
  ],
};

// Issued invoices are immutable after cancellation. Older records already store
// the date of that transition in updatedAt, so they need no backfill.
export function invoiceCancellationDate(invoice) {
  if (invoice.status !== 'CANCELLED') return null;
  return new Date(Math.max(new Date(invoice.issueDate), new Date(invoice.updatedAt)));
}
