import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { stockApproval } from '../stores/requisitions.service.js';
import ApiError from '../../utils/ApiError.js';
import { nextWorkshopJobNumber } from '../workshop/intake.service.js';
import { defaultWarehouse, issueStock, warehouseOf } from '../stores/stock.service.js';

const D = (n) => new Decimal(n || 0);

// Shares the WJ counter with workshop intake so both can't hand out one number.
export const nextJobNumber = () => nextWorkshopJobNumber({ pad: 5 });

// Add a part to a job. A part issued from stock goes out of Stores (the
// job's company's main store, or warehouseId) at its average cost, as a
// costed, traceable ISSUE movement (services/stores/stock.service.js).
export async function issuePart(jobId, part, actor) {
  const job = await prisma.workshopJob.findUnique({ where: { id: jobId } });
  if (!job) throw ApiError.notFound('Workshop job not found');
  const qty = D(part.quantity);
  if (!qty.gt(0)) throw ApiError.badRequest('Enter a quantity greater than zero');

  const created = await prisma.$transaction(async (tx) => {
    // Lock the job so two parts added at once can't each recompute partsCost
    // from a parts list missing the other's row (last write would drop one).
    await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${jobId} FOR UPDATE`;
    let unit = D(part.unitCost);
    let name = part.name;
    const fromStock = !!(part.issuedFromStock && part.inventoryItemId);
    if (fromStock) {
      if (await stockApproval(tx, job.companyId, 'JOB')) throw ApiError.conflict('Request these items through Stores so the job parts can be approved before issue');
      const wh = part.warehouseId ? await warehouseOf(tx, job.companyId, part.warehouseId) : await defaultWarehouse(tx, job.companyId);
      const out = await issueStock(tx, {
        companyId: job.companyId, warehouseId: wh.id, itemId: part.inventoryItemId, quantity: Number(qty), actor,
        reason: 'Workshop job', reference: job.jobNumber, jobId: job.id, vehicleId: job.vehicleId, tripId: job.sourceTripId || null,
      });
      unit = D(out.unitCost);
      name = name || out.item.name;
    }
    const total = qty.mul(unit);
    const rec = await tx.workshopPart.create({ data: { companyId: job.companyId, jobId, inventoryItemId: part.inventoryItemId || null, name, quantity: Number(qty), unitCost: unit.toFixed(2), totalCost: total.toFixed(2), issuedFromStock: fromStock } });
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
