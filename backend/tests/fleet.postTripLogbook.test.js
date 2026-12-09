import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The post-trip checklist SHEQ writes is what fills the vehicle logbook:
 * readings become TRIP / FUEL / OIL entries and findings become DEFECT entries,
 * and the trip close-out gets its odometer and distance.
 */

const db = vi.hoisted(() => {
  const fn = () => vi.fn();
  const d = {
    safetyChecklistTemplate: { findFirst: fn() },
    trip: { findUnique: fn() },
    vehicle: { findUnique: fn(), update: fn() },
    tripCompliance: { findUnique: fn(), update: fn() },
    vehicleLogbookEntry: { findFirst: fn(), deleteMany: fn(), createMany: fn() },
    tripDailyUpdate: { findFirst: fn() },
    postTripInspection: { updateMany: fn() },
    postTripInspectionItem: { deleteMany: fn(), createMany: fn() },
    user: { findMany: fn() },
  };
  d.$transaction = vi.fn(async (work) => work(d));
  d.$executeRaw = vi.fn(async () => 0);
  return d;
});
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => null) }));

const { readValue, startOdometer, postTripLogbook, MAX_TRIP_KM } = await import('../src/services/fleet/postTripLogbook.service.js');
const { recordInspection } = await import('../src/controllers/fleet/postTripInspectionController.js');
const { BUILT_IN, prepareItems } = await import('../src/services/fleet/checklistTemplate.service.js');
const { mergeLogbook } = await import('../src/controllers/fleet/logbookController.js');

const inspection = { id: 'pti1', companyId: 'c1', tripId: 't1', vehicleId: 'v1', driverId: 'd1', status: 'PENDING' };
const allFine = () => BUILT_IN.POST_TRIP.filter((i) => i.answerType === 'RATING').map((i) => ({ section: i.section, itemCode: i.code, label: i.label, rating: 5, works: true }));
const req = { user: { id: 'u1' }, ip: '::1' };

beforeEach(() => {
  for (const model of Object.values(db)) if (typeof model === 'object') for (const f of Object.values(model)) f.mockReset?.();
  db.$transaction.mockImplementation(async (work) => work(db));
  db.safetyChecklistTemplate.findFirst.mockResolvedValue(null); // the standard list
  db.trip.findUnique.mockResolvedValue({ id: 't1', number: 'TRP-1' });
  db.vehicle.findUnique.mockResolvedValue({ id: 'v1', registrationNumber: 'T101ABC', currentOdometer: 120000 });
  db.tripCompliance.findUnique.mockResolvedValue({ id: 'tc1', startOdometer: null });
  db.vehicleLogbookEntry.findFirst.mockResolvedValue({ endOdometer: 120500 });
  db.tripDailyUpdate.findFirst.mockResolvedValue(null);
  db.postTripInspection.updateMany.mockResolvedValue({ count: 1 });
  db.user.findMany.mockResolvedValue([]);
});

describe('readings on a checklist', () => {
  it('reads a typed number and refuses nonsense', () => {
    expect(readValue('123,456', 'ODOMETER', 'Odometer')).toBe(123456);
    expect(readValue('', 'FUEL_LITRES', 'Fuel')).toBeNull();
    expect(() => readValue('-4', 'FUEL_LITRES', 'Fuel')).toThrow(/0 or more/);
    expect(() => readValue('9000', 'OIL_LITRES', 'Oil')).toThrow(/too large/);
  });

  it('starts the trip from the close-out, else the last logbook reading, else the first daily update', () => {
    expect(startOdometer({ closeoutStart: 100, lastLogbook: 90, firstDailyUpdate: 80 })).toBe(100);
    expect(startOdometer({ closeoutStart: null, lastLogbook: 90, firstDailyUpdate: 80 })).toBe(90);
    expect(startOdometer({ firstDailyUpdate: '80.4' })).toBe(80);
    expect(startOdometer({})).toBeNull();
  });

  it('turns readings and findings into logbook entries', () => {
    const { entries, odometer } = postTripLogbook({
      inspection, start: 120500, submittedBy: 'u1',
      items: [
        { answerType: 'ODOMETER', value: 121400 }, { answerType: 'FUEL_LITRES', value: 310 }, { answerType: 'OIL_LITRES', value: 0 },
        { answerType: 'READING', label: 'Tyre pressure', value: 110 },
        { answerType: 'RATING', label: 'Headlights', rating: 2, works: false, notes: 'Left one out', maintenanceRequired: true, critical: false },
        { answerType: 'RATING', label: 'Mirrors', rating: 5, works: true, maintenanceRequired: false },
      ],
    });
    expect(odometer).toEqual({ start: 120500, end: 121400, distance: 900 });
    expect(entries.map((e) => e.type)).toEqual(['TRIP', 'FUEL', 'DEFECT']);
    expect(entries[0]).toMatchObject({ startOdometer: 120500, endOdometer: 121400, distanceKm: 900, source: 'POST_TRIP', postTripInspectionId: 'pti1', tripId: 't1' });
    expect(entries[0].notes).toContain('Tyre pressure: 110');
    expect(entries[1]).toMatchObject({ fuelLitres: 310, fuelOdometer: 121400 });
    expect(entries[2].repairDescription).toBe('Headlights — Left one out');
  });

  it('leaves the distance out when the jump is impossible, and says why', () => {
    const { entries, odometer } = postTripLogbook({ inspection, start: 1000, items: [{ answerType: 'ODOMETER', value: 1000 + MAX_TRIP_KM + 1 }] });
    expect(odometer.distance).toBeNull();
    expect(entries[0].notes).toMatch(/distance left out/);
  });
});

describe('SHEQ can ask for readings', () => {
  it('keeps the 21 condition questions and adds the end-of-trip odometer', () => {
    expect(BUILT_IN.POST_TRIP.filter((i) => i.answerType === 'RATING')).toHaveLength(21);
    expect(BUILT_IN.POST_TRIP.at(-1)).toMatchObject({ code: 'END_ODOMETER', answerType: 'ODOMETER' });
  });

  it('saves a reading that cannot ground a truck, and only one odometer', () => {
    const [item] = prepareItems([{ label: 'Fuel bought', answerType: 'FUEL_LITRES', critical: true, componentCodes: ['ENGINE'] }]);
    expect(item).toMatchObject({ answerType: 'FUEL_LITRES', critical: false, componentCodes: [] });
    expect(prepareItems([{ label: 'Brakes', answerType: 'WHATEVER' }])[0].answerType).toBe('RATING');
    expect(() => prepareItems([{ label: 'Odo 1', answerType: 'ODOMETER' }, { label: 'Odo 2', answerType: 'ODOMETER' }])).toThrow(/Only one question can be the odometer/);
  });
});

describe('submitting the checklist writes the logbook', () => {
  it('writes the trip entry, updates the truck and fills the close-out', async () => {
    const result = await recordInspection(inspection, { items: [...allFine(), { itemCode: 'END_ODOMETER', value: '121,400' }] }, req);
    expect(result.logbook).toEqual({ entries: 1, start: 120500, end: 121400, distance: 900 });
    expect(db.vehicleLogbookEntry.deleteMany).toHaveBeenCalledWith({ where: { postTripInspectionId: 'pti1' } });
    expect(db.vehicleLogbookEntry.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: 'TRIP', distanceKm: 900 });
    expect(db.vehicle.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { status: 'INSPECTION_PENDING', currentOdometer: 121400 } });
    expect(db.tripCompliance.update).toHaveBeenCalledWith({ where: { id: 'tc1' }, data: { endOdometer: 121400, startOdometer: 120500, distanceKm: 900 } });
    const saved = db.postTripInspectionItem.createMany.mock.calls[0][0].data;
    expect(saved.find((x) => x.itemCode === 'END_ODOMETER')).toMatchObject({ answerType: 'ODOMETER', value: 121400, rating: null });
  });

  it('refuses an odometer below where the truck was last read', async () => {
    await expect(recordInspection(inspection, { items: [...allFine(), { itemCode: 'END_ODOMETER', value: 119000 }] }, req))
      .rejects.toThrow(/below where this truck's last reading left it/);
    expect(db.postTripInspection.updateMany).not.toHaveBeenCalled();
  });

  it('still accepts a checklist from an older phone that does not know about readings', async () => {
    const result = await recordInspection(inspection, { items: allFine() }, req);
    expect(result.overallRating).toBe(5);
    expect(db.vehicleLogbookEntry.createMany).not.toHaveBeenCalled();
    expect(db.tripCompliance.update).not.toHaveBeenCalled();
  });
});

describe('the logbook page', () => {
  it('lists fuel fills and workshop jobs beside the entries without counting anything twice', () => {
    const { rows, totals } = mergeLogbook(
      [
        { id: 'a', type: 'TRIP', source: 'POST_TRIP', tripId: 't1', distanceKm: 900, entryDate: '2026-11-10' },
        { id: 'b', type: 'FUEL', source: 'POST_TRIP', tripId: 't1', fuelLitres: 300, entryDate: '2026-11-10' }, // also a fill
        { id: 'c', type: 'REPAIR', source: 'MANUAL', workshopJobNumber: 'WJ-1', repairCost: 50000, entryDate: '2026-11-09' }, // the same job
      ],
      [{ id: 'f1', tripId: 't1', litres: 310, totalAmount: 900000, odometer: 121000, filledAt: '2026-11-08' }],
      [{ id: 'j1', jobNumber: 'WJ-1', totalCost: 60000, status: 'RELEASED', createdAt: '2026-11-07' }],
    );
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'fuel-f1', 'job-j1']);
    expect(rows.find((r) => r.id === 'fuel-f1')).toMatchObject({ readOnly: true, source: 'FUEL_RECORD', fuelLitres: 310 });
    expect(totals).toEqual({ distance: 900, fuel: 310, oil: 0, repairCost: 60000, fuelCost: 900000 });
  });
});
