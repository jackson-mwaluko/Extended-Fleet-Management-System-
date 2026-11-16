import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ setting: { findUnique: vi.fn(), upsert: vi.fn() } }));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
const { rotationSeconds, getDashboardRotation, updateDashboardRotation } = await import('../src/controllers/settingsController.js');

const call = async (body) => {
  let out; let error;
  await updateDashboardRotation({ body, user: { id: 'u1' } }, { json: (b) => { out = b; } }, (e) => { error = e; });
  if (error) throw error;
  return out.data;
};

describe('how often a dashboard truck changes', () => {
  it('accepts off (0) or 3 to 300 whole seconds', () => {
    expect(rotationSeconds(0)).toBe(0);
    expect(rotationSeconds('5')).toBe(5);
    expect(rotationSeconds(300)).toBe(300);
    for (const bad of [1, 2, 301, 4.5, 'soon', -5]) expect(rotationSeconds(bad)).toBeNull();
  });

  it('is 5 seconds for every card until the admin says otherwise, and ignores a broken value', async () => {
    db.setting.findUnique.mockResolvedValueOnce(null);
    expect(await getDashboardRotation()).toEqual({ fleet: 5, compliance: 5, sheq: 5, cargo: 5 });
    db.setting.findUnique.mockResolvedValueOnce({ value: '{"fleet":8,"compliance":"x","sheq":0}' });
    expect(await getDashboardRotation()).toEqual({ fleet: 8, compliance: 5, sheq: 0, cargo: 5 });
  });

  it('saves the cards it is given, keeps the others, and refuses a time out of range', async () => {
    db.setting.findUnique.mockResolvedValue({ value: '{"fleet":8}' });
    expect(await call({ compliance: 15 })).toEqual({ fleet: 8, compliance: 15, sheq: 5, cargo: 5 });
    expect(db.setting.upsert.mock.calls[0][0].update.value).toBe('{"fleet":8,"compliance":15,"sheq":5,"cargo":5}');
    await expect(call({ sheq: 1 })).rejects.toThrow(/3 to 300 seconds/);
  });
});
