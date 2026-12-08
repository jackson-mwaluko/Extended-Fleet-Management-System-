import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { formatPhone, phoneVariants } = await import('../src/utils/phone.js');
const { phoneMiddleware, formatPhonesInData } = await import('../src/services/phoneFormat.middleware.js');

describe('formatPhone', () => {
  it.each([
    ['0712345678', '+255 712 345 678'],
    ['712345678', '+255 712 345 678'],
    ['255712345678', '+255 712 345 678'],
    ['+255712345678', '+255 712 345 678'],
    ['+255 712-345-678', '+255 712 345 678'],
    ['00255 712 345 678', '+255 712 345 678'],
    [' 0655 111 222 ', '+255 655 111 222'],
    ['+255 712 345 678', '+255 712 345 678'],
  ])('%s -> %s', (input, expected) => expect(formatPhone(input)).toBe(expected));

  it('leaves foreign numbers and non-numbers as typed', () => {
    expect(formatPhone('+260 977 123 456')).toBe('+260 977 123 456');
    expect(formatPhone(' n/a ')).toBe('n/a');
    expect(formatPhone('12345')).toBe('12345');
    expect(formatPhone(null)).toBeNull();
    expect(formatPhone('')).toBe('');
  });

  it('knows the old ways a number may be stored', () => {
    expect(phoneVariants('+255 712 345 678')).toEqual(expect.arrayContaining(['0712345678', '255712345678', '+255712345678', '+255 712 345 678']));
  });
});

describe('phone middleware', () => {
  const run = async (params) => { await phoneMiddleware(params, async (p) => p); return params; };

  it('formats phones on create, update, upsert and nested writes', async () => {
    const created = await run({ model: 'DriverProfile', action: 'create', args: { data: { externalName: 'X', externalPhone: '0712345678', employee: { create: { personalPhone: '0755111222' } } } } });
    expect(created.args.data.externalPhone).toBe('+255 712 345 678');
    expect(created.args.data.employee.create.personalPhone).toBe('+255 755 111 222');
    const updated = await run({ model: 'User', action: 'update', args: { where: { id: 'u1' }, data: { phone: { set: '0712345678' } } } });
    expect(updated.args.data.phone).toEqual({ set: '+255 712 345 678' });
    const upserted = await run({ model: 'Employee', action: 'upsert', args: { where: { id: 'e1' }, create: { personalPhone: '0712345678' }, update: { alternativePhone: '0755111222' } } });
    expect(upserted.args.create.personalPhone).toBe('+255 712 345 678');
    expect(upserted.args.update.alternativePhone).toBe('+255 755 111 222');
    const many = await run({ model: 'DriverProfile', action: 'createMany', args: { data: [{ externalPhone: '0712345678' }] } });
    expect(many.args.data[0].externalPhone).toBe('+255 712 345 678');
  });

  it('a lookup by phone also finds numbers saved the old way', async () => {
    const found = await run({ model: 'Employee', action: 'findMany', args: { where: { OR: [{ personalPhone: '+255 712 345 678' }, { user: { is: { phone: { equals: '0712345678' } } } }] } } });
    expect(found.args.where.OR[0].personalPhone.in).toEqual(expect.arrayContaining(['0712345678', '+255 712 345 678']));
    expect(found.args.where.OR[1].user.is.phone.in).toEqual(expect.arrayContaining(['+255712345678']));
  });

  it('leaves unique lookups and other fields alone', async () => {
    const unique = await run({ model: 'User', action: 'findUnique', args: { where: { phone: '0712345678' } } });
    expect(unique.args.where.phone).toBe('0712345678');
    const other = await run({ model: 'Vehicle', action: 'update', args: { where: { id: 'v1' }, data: { notes: '0712345678' } } });
    expect(other.args.data.notes).toBe('0712345678');
  });
});

describe('values that are not plain objects pass through untouched', () => {
  it('keeps a Prisma Decimal, a Date and a Buffer as they are', async () => {
    const { Prisma } = await import('@prisma/client');
    const km = new Prisma.Decimal('1200');
    const at = new Date('2026-11-28T10:00:00Z');
    const buf = Buffer.from('x');
    const out = formatPhonesInData({ standardDistanceKm: km, updatedAt: at, file: buf, driverPhone: '0712345678', nested: { distanceKm: km } });
    expect(out.standardDistanceKm).toBe(km); // the same Decimal, not a copy of its fields
    expect(out.updatedAt).toBe(at);
    expect(out.file).toBe(buf);
    expect(out.nested.distanceKm).toBe(km);
    expect(out.driverPhone).not.toBe('0712345678'); // phones are still formatted
  });
});
