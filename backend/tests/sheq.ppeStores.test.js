import { describe, expect, it, vi } from 'vitest';

// Retest gap 2: SHEQ's PPE stock is the Stores balance, so the two never disagree.
const db = vi.hoisted(() => ({
  inventoryItem: { findMany: vi.fn(async () => [{ id: 'vest', sku: 'PPE-VEST', name: 'Reflective vest', unit: 'pcs', reorderLevel: 2, companyId: 'c1' }]) },
  stockBalance: { findMany: vi.fn(async () => [
    { itemId: 'vest', companyId: 'c1', quantity: 3, reserved: 1, minLevel: null, warehouse: { id: 'hq', name: 'HQ store' } },
    { itemId: 'vest', companyId: 'c1', quantity: 1, reserved: 0, minLevel: 1, warehouse: { id: 'br', name: 'Branch store' } },
  ]) },
  sheqPpeStockItem: { findMany: vi.fn(async () => [{ id: 'old', itemCode: 'PPE-001', itemName: 'Old helmets', quantityOnHand: 4, reorderLevel: 2, isActive: true }]) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { ppeStockRows } = await import('../src/controllers/sheq/deepOperationsController.js');

describe('SHEQ PPE stock', () => {
  it('shows the Stores balance per item and store, free after reservations', async () => {
    const rows = await ppeStockRows({ companyId: { in: ['c1'] } });
    expect(rows[0]).toMatchObject({
      source: 'STORES', itemId: 'vest', itemName: 'Reflective vest', onHand: 4, reserved: 1, quantityOnHand: 3, reorderLevel: 3, lowStock: true,
      warehouses: [{ name: 'HQ store', onHand: 3, free: 2 }, { name: 'Branch store', onHand: 1, free: 1 }],
    });
    expect(db.inventoryItem.findMany.mock.calls[0][0].where.category).toBe('PPE');
  });

  it('keeps stock still held in the old SHEQ list visible, labelled, until it is used up', async () => {
    const rows = await ppeStockRows({ companyId: { in: ['c1'] } });
    expect(rows[1]).toMatchObject({ source: 'SHEQ', heldOutsideStores: true, itemName: 'Old helmets', quantityOnHand: 4 });
    expect(db.sheqPpeStockItem.findMany.mock.calls[0][0].where.quantityOnHand).toEqual({ gt: 0 });
  });
});
