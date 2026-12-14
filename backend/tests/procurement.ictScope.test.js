import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * ICT purchasing shares the procurement handlers. ICT staff (and anyone on /api/ict/purchasing)
 * see and act on ICT purchases only; the Workshop routes leave ICT purchases out; only an
 * ICT Admin (or Super Admin) orders and receives for ICT.
 */
const P = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async () => true), companyScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/services/procurement/procurement.service.js', async (orig) => ({
  ...(await orig()),
  purchaseStates: vi.fn(async () => new Map()),
  createPurchaseOrder: vi.fn(async () => ({ id: 'po1' })),
  createPurchaseRequisition: vi.fn(async (input) => ({ id: 'pr-new', ...input })),
}));

const ctl = await import('../src/controllers/workshop/procurementController.js');
const svc = await import('../src/services/procurement/procurement.service.js');

const run = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await handler({ query: {}, params: {}, body: {}, ...req }, res, (e) => { error = e; });
  return { res, error };
};
const ict = { purchaseScope: 'ICT' };
const tech = { id: 'u-tech', role: 'ICT_TECHNICIAN', companyId: 'c1' };
const ictAdmin = { id: 'u-ict', role: 'ICT_ADMIN', companyId: 'c1' };
const wsm = { id: 'u-wsm', role: 'WORKSHOP_MANAGER', companyId: 'c1' };
const PRS = { 'pr-ict': { id: 'pr-ict', companyId: 'c1', category: 'ICT', status: 'APPROVED', lines: [] }, 'pr-ws': { id: 'pr-ws', companyId: 'c1', category: 'PARTS', status: 'APPROVED', lines: [] } };

beforeEach(() => {
  vi.clearAllMocks();
  P.purchaseRequisition = {
    findMany: vi.fn(async () => []),
    findUnique: vi.fn(async ({ where }) => PRS[where.id] || null),
  };
  P.purchaseOrder = { findUnique: vi.fn(async () => null) };
  P.storeWarehouse = { findMany: vi.fn(async () => []) };
  for (const m of ['user', 'vehicle', 'workshopJob', 'materialRequisition']) P[m] = { findMany: vi.fn(async () => []) };
});

describe('ICT purchasing scope', () => {
  it('ICT routes list ICT purchases only; Workshop routes leave them out', async () => {
    await run(ctl.listPurchaseRequisitions, { ...ict, user: tech });
    expect(P.purchaseRequisition.findMany.mock.calls[0][0].where.category).toBe('ICT');
    await run(ctl.listPurchaseRequisitions, { user: wsm });
    expect(P.purchaseRequisition.findMany.mock.calls[1][0].where.category).toEqual({ not: 'ICT' });
  });

  it('an ICT technician raises ICT requests, always as category ICT', async () => {
    P.purchaseRequisition.findUnique = vi.fn(async () => ({ id: 'pr-new', companyId: 'c1', category: 'ICT', status: 'SUBMITTED', lines: [] }));
    const { error } = await run(ctl.createPurchaseRequisitionHandler, { ...ict, user: tech, body: { companyId: 'c1', category: 'PARTS', justification: 'Need laptops', lines: [] } });
    expect(error).toBeNull();
    expect(svc.createPurchaseRequisition).toHaveBeenCalledWith(expect.objectContaining({ category: 'ICT' }), tech);
  });

  it('a purchase outside the caller\'s scope is not found', async () => {
    expect((await run(ctl.getPurchaseRequisition, { ...ict, user: tech, params: { id: 'pr-ws' } })).error?.statusCode).toBe(404);
    expect((await run(ctl.getPurchaseRequisition, { user: wsm, params: { id: 'pr-ict' } })).error?.statusCode).toBe(404);
  });

  it('only an ICT Admin orders for ICT; a technician cannot', async () => {
    expect((await run(ctl.createPurchaseOrderHandler, { ...ict, user: tech, body: { requisitionId: 'pr-ict' } })).error?.message).toMatch(/Only an ICT Admin/);
    await run(ctl.createPurchaseOrderHandler, { ...ict, user: ictAdmin, body: { requisitionId: 'pr-ict' } });
    expect(svc.createPurchaseOrder).toHaveBeenCalledOnce();
    // A Workshop Manager is not an ICT buyer, and does not see ICT requisitions on the Workshop routes.
    expect((await run(ctl.createPurchaseOrderHandler, { user: wsm, body: { requisitionId: 'pr-ict' } })).error?.statusCode).toBe(404);
  });
});
