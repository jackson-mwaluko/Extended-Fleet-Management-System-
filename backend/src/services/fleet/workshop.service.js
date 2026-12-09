import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { nextWorkshopJobNumber } from '../workshop/intake.service.js';

const D = (n) => new Decimal(n || 0);

// Shares the WJ counter with workshop intake so both can't hand out one number.
export const nextJobNumber = () => nextWorkshopJobNumber({ pad: 5 });

// Add a part to a job. When issued from stock and linked to an inventory item,
// decrement stock and record an OUT movement (Procurement/Inventory integration).
export async function issuePart(jobId, part, actor) {
  const job = await prisma.workshopJob.findUnique({ where: { id: jobId } });
  if (!job) throw ApiError.notFound('Workshop job not found');
  const qty = D(part.quantity);
  const unit = D(part.unitCost);
  const total = qty.mul(unit);

  const created = await prisma.$transaction(async (tx) => {
    // Lock the job so two parts added at once can't each recompute partsCost
    // from a parts list missing the other's row (last write would drop one).
    await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${jobId} FOR UPDATE`;
    if (part.issuedFromStock && part.inventoryItemId) {
      const item = await tx.inventoryItem.findUnique({ where: { id: part.inventoryItemId } });
      if (!item) throw ApiError.badRequest('Inventory item not found');
      // One conditional decrement: two simultaneous issues can't both pass a
      // stock check made on the same read and take the stock below zero.
      const taken = await tx.inventoryItem.updateMany({ where: { id: item.id, quantity: { gte: Number(qty) } }, data: { quantity: { decrement: Number(qty) } } });
      if (taken.count !== 1) {
        const now = await tx.inventoryItem.findUnique({ where: { id: item.id }, select: { quantity: true } });
        throw ApiError.badRequest(`Insufficient stock for ${item.name} (have ${now?.quantity ?? item.quantity})`);
      }
      await tx.stockMovement.create({ data: { itemId: item.id, type: 'OUT', quantity: Number(qty), reason: 'Workshop job', reference: job.jobNumber, performedBy: actor?.id } });
    }
    const rec = await tx.workshopPart.create({ data: { companyId: job.companyId, jobId, inventoryItemId: part.inventoryItemId || null, name: part.name, quantity: Number(qty), unitCost: unit.toFixed(2), totalCost: total.toFixed(2), issuedFromStock: !!part.issuedFromStock } });
    // Recompute job parts + total cost.
    const parts = await tx.workshopPart.findMany({ where: { jobId } });
    const partsCost = parts.reduce((s, p) => s.plus(D(p.totalCost)), D(0));
    const fresh = await tx.workshopJob.findUnique({ where: { id: jobId }, select: { labourCost: true } });
    const totalCost = partsCost.plus(D(fresh?.labourCost ?? job.labourCost));
    await tx.workshopJob.update({ where: { id: jobId }, data: { partsCost: partsCost.toFixed(2), totalCost: totalCost.toFixed(2) } });
    return rec;
  });
  return created;
}

export default { nextJobNumber, issuePart };
