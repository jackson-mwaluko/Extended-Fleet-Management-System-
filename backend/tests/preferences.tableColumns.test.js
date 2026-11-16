import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ setting: { findUnique: vi.fn(), upsert: vi.fn(async () => ({})) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const { cleanHidden, columnsKey, getTableColumns, setTableColumns } = await import('../src/controllers/tablePreferenceController.js');

const run = async (handler, req) => {
  let out; let error;
  await handler({ user: { id: 'u1' }, params: {}, body: {}, ...req }, { json: (b) => { out = b; } }, (e) => { error = e; });
  if (error) throw error;
  return out.data;
};

describe("a person's chosen table columns", () => {
  it('keeps a clean, unique, bounded list of column keys', () => {
    expect(cleanHidden([' phone ', 'phone', '', null, 'doc:PASSPORT', 'x'.repeat(81)])).toEqual(['phone', 'doc:PASSPORT']);
    expect(() => cleanHidden('phone')).toThrow();
  });

  it('is saved per person and per table', async () => {
    const data = await run(setTableColumns, { params: { table: 'compliance.drivers' }, body: { hidden: ['phone', 'doc:PASSPORT'] } });
    expect(data).toEqual({ table: 'compliance.drivers', hidden: ['phone', 'doc:PASSPORT'], saved: true });
    expect(db.setting.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'prefs:u1:columns:compliance.drivers' } }));
    expect(columnsKey('u2', 'compliance.trucks')).toBe('prefs:u2:columns:compliance.trucks');
  });

  it('shows everything until something is saved, and survives a broken value', async () => {
    db.setting.findUnique.mockResolvedValueOnce(null);
    expect(await run(getTableColumns, { params: { table: 'compliance.trucks' } })).toEqual({ table: 'compliance.trucks', hidden: [], saved: false });
    db.setting.findUnique.mockResolvedValueOnce({ value: '{broken' });
    expect((await run(getTableColumns, { params: { table: 'compliance.trucks' } })).hidden).toEqual([]);
  });

  it('refuses a table name that is not one', async () => {
    await expect(run(getTableColumns, { params: { table: '../etc' } })).rejects.toThrow();
  });
});
