import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

const D = (n) => new Decimal(n || 0);

export async function nextJobNumber() {
  const year = new Date().getFullYear();
  const like = `WJ-${year}-`;
  const last = await prisma.workshopJob.findFirst({ where: { jobNumber: { startsWith: like } }, orderBy: { jobNumber: 'desc' }, select: { jobNumber: true } });
  const n = last?.jobNumber ? (parseInt(last.jobNumber.split('-').pop(), 10) || 0) + 1 : 1;
  return `${like}${String(n).padStart(5, '0')}`;
}

// Add a part to a job. When issued from stock and linked to an inventory item,
// decrement stock and record an OUT movement (Procurement/Inventory integration).
export async function issuePart(jobId, part, actor) {
  const job = await prisma.workshopJob.findUnique({ where: { id: jobId } });
  if (!job) throw ApiError.notFound('Workshop job not found');
  const qty = D(part.quantity);
  const unit = D(part.unitCost);
  const total = qty.mul(unit);

  const created = await prisma.$transaction(async (tx) => {
    if (part.issuedFromStock && part.inventoryItemId) {
      const item = await tx.inventoryItem.findUnique({ where: { id: part.inventoryItemId } });
      if (!item) throw ApiError.badRequest('Inventory item not found');
      if (item.quantity < Number(qty)) throw ApiError.badRequest(`Insufficient stock for ${item.name} (have ${item.quantity})`);
      await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: { decrement: Number(qty) } } });
      await tx.stockMovement.create({ data: { itemId: item.id, type: 'OUT', quantity: Number(qty), reason: 'Workshop job', reference: job.jobNumber, performedBy: actor?.id } });
    }
    const rec = await tx.workshopPart.create({ data: { companyId: job.companyId, jobId, inventoryItemId: part.inventoryItemId || null, name: part.name, quantity: Number(qty), unitCost: unit.toFixed(2), totalCost: total.toFixed(2), issuedFromStock: !!part.issuedFromStock } });
    // Recompute job parts + total cost.
    const parts = await tx.workshopPart.findMany({ where: { jobId } });
    const partsCost = parts.reduce((s, p) => s.plus(D(p.totalCost)), D(0));
    const totalCost = partsCost.plus(D(job.labourCost));
    await tx.workshopJob.update({ where: { id: jobId }, data: { partsCost: partsCost.toFixed(2), totalCost: totalCost.toFixed(2) } });
    return rec;
  });
  return created;
}

export default { nextJobNumber, issuePart };
