import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { formatPersonName } = await import('../src/utils/personName.js');
const { nameMiddleware, formatNamesInData } = await import('../src/services/nameFormat.middleware.js');

describe('formatPersonName', () => {
  it.each([
    ['IDDI RASHID  MAHONDI.', 'Iddi Rashid Mahondi'],
    ['selemani nondo', 'Selemani Nondo'],
    ['  MUSSA YUSUFU HONDE. ', 'Mussa Yusufu Honde'],
    ['mary-jane o\'neil', 'Mary-Jane O\'Neil'],
    ['ABDALLAH, JUMA', 'Abdallah Juma'],
    ['Husein Kinero', 'Husein Kinero'],
    ['SHUNTING', 'Shunting'],
  ])('%s -> %s', (input, expected) => expect(formatPersonName(input)).toBe(expected));

  it('leaves empty values alone', () => {
    expect(formatPersonName(null)).toBeNull();
    expect(formatPersonName('   ')).toBe('');
  });
});

describe('name middleware', () => {
  const run = async (params) => { await nameMiddleware(params, async (p) => p); return params; };

  it('formats driver names on create, update, upsert and createMany', async () => {
    const created = await run({ model: 'DriverProfile', action: 'create', args: { data: { externalName: 'IDDI RASHID MAHONDI.', licenceName: 'iddi rashid mahondi', licenceNumber: 'abc' } } });
    expect(created.args.data).toMatchObject({ externalName: 'Iddi Rashid Mahondi', licenceName: 'Iddi Rashid Mahondi', licenceNumber: 'abc' });
    const updated = await run({ model: 'DriverProfile', action: 'update', args: { where: { id: 'd1' }, data: { operationalName: { set: 'HUSEIN  KINERO' } } } });
    expect(updated.args.data.operationalName).toEqual({ set: 'Husein Kinero' });
    const booking = await run({ model: 'TruckBooking', action: 'upsert', args: { where: { id: 'b1' }, create: { driverName: 'PAUL MRUMA' }, update: { driverName: 'paul mruma' } } });
    expect(booking.args.create.driverName).toBe('Paul Mruma');
    expect(booking.args.update.driverName).toBe('Paul Mruma');
    const many = await run({ model: 'DriverProfile', action: 'createMany', args: { data: [{ externalName: 'A B' }] } });
    expect(many.args.data[0].externalName).toBe('A B');
  });

  it('leaves other models and fields as they are', async () => {
    const client = await run({ model: 'Client', action: 'create', args: { data: { name: 'INSIGHT FREIGHT' } } });
    expect(client.args.data.name).toBe('INSIGHT FREIGHT');
    const lookup = await run({ model: 'DriverProfile', action: 'findMany', args: { where: { externalName: 'IDDI' } } });
    expect(lookup.args.where.externalName).toBe('IDDI');
  });
});

describe('values that are not plain objects pass through untouched', () => {
  it('keeps a Prisma Decimal as it is', async () => {
    const { Prisma } = await import('@prisma/client');
    const km = new Prisma.Decimal('1200');
    const data = { standardDistanceKm: km };
    expect(formatNamesInData('Trip', data).standardDistanceKm).toBe(km);
    expect(formatNamesInData('Trip', km)).toBe(km);
  });
});
